/* UnfoldBiochem chat assistant — Cloudflare Worker (Phase 2).
 * Grounded LLM answers: server-side retrieval over the skill-FAQ KB ->
 * top excerpts injected into the prompt -> Groq (openai/gpt-oss-20b).
 * The Groq key lives ONLY in the GROQ_API_KEY secret (wrangler secret put).
 *
 * Endpoints:
 *   GET  /        -> {ok:true, service, mode:'phase2'}  (health)
 *   POST /chat    -> {ok:true, answer, sources:[{id,source}]}
 *                     {ok:false, error:'clinical_scope'|'not_covered'}
 *                     429 {ok:false, error:'rate_limited'} when caps are hit
 * Any other failure -> 4xx/5xx; the site widget silently degrades to
 * Phase 1 static retrieval when this Worker is unreachable.
 */
import kb from './kb.js';
import { retrieve, isClinicalScope, openerIntent, TAU } from './retrieve.js';

const ALLOWED_ORIGINS = [
  'https://discover.unfoldbiochem.com',
  'https://saif27217.github.io',
];
const ALLOWED_ORIGIN_RE = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/; // local QA
const MAX_BODY = 8 * 1024;      // 8 KB hard cap
const MAX_QUESTION = 1000;      // chars
const MAX_HISTORY = 4;          // turns forwarded for context
const MAX_HIST_TEXT = 300;      // chars per history message
const GROQ_TIMEOUT_MS = 8000;
const GROQ_MODEL = 'openai/gpt-oss-20b';

/* Rate-limit layer 1: in-isolate memory counters (ip -> {minute, n}).
 * Exact and instant within one isolate; Workers KV reads are edge-cached and
 * can be seconds stale, so KV alone under-counts tight bursts (measured live
 * 2026-12-19: a 12-request burst only added +5 to the KV counter and never
 * tripped the cap). Isolates are ephemeral — cold starts reset this layer;
 * KV (layer 2) remains the durable cross-isolate/backstop counter. */
const memCounters = new Map();

const SYSTEM = `You are the UnfoldBiochem website assistant. Answer the visitor's question using ONLY the source excerpts below. The excerpts are verbatim from UnfoldBiochem's published documentation.

Rules:
- Answer in 2-4 sentences, plain language, no markdown, no bullet lists.
- If the excerpts do not contain the answer, reply with exactly: NOT_COVERED
- Never invent prices, commitments, guarantees, timelines, or client specifics that are not in the excerpts.
- Never imply packages, plans, bundles or inclusions beyond what the excerpts literally state.
- Never give clinical, diagnostic, or treatment advice. If asked, reply with exactly: NOT_COVERED
- For pricing questions, only quote what the excerpts state.`;

function originAllowed(origin) {
  if (!origin) return false;
  return ALLOWED_ORIGINS.includes(origin) || ALLOWED_ORIGIN_RE.test(origin);
}

function corsHeaders(origin) {
  const h = {
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'X-Content-Type-Options': 'nosniff',
  };
  if (originAllowed(origin)) h['Access-Control-Allow-Origin'] = origin;
  else if (origin) h['Access-Control-Allow-Origin'] = ALLOWED_ORIGINS[0]; // harmless echo for rejected origins; browser blocks it anyway
  return h;
}

function json(body, status, origin) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders(origin) },
  });
}

function buildExcerpts(results) {
  return results
    .map((r, i) => {
      const e = r.entry;
      return `[${i + 1}] (source: ${e.source}${e.label ? ', ' + e.label : ''})\nQ: ${e.q}\nA: ${e.a}`;
    })
    .join('\n\n');
}

function buildUser(question, history) {
  let ctx = '';
  if (history && history.length) {
    ctx =
      'Recent conversation (for context only):\n' +
      history.map((m) => `${m.role === 'user' ? 'Visitor' : 'Assistant'}: ${m.text}`).join('\n') +
      '\n\n';
  }
  return `${ctx}Visitor question: ${question}`;
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
      return json({ ok: true, service: 'unfoldbiochem-chat', mode: 'phase2', entries: kb.entries.length }, 200, origin);
    }

    if (url.pathname !== '/chat') return json({ ok: false, error: 'not_found' }, 404, origin);
    if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405, origin);
    if (!originAllowed(origin)) return json({ ok: false, error: 'origin_denied' }, 403, origin);

    // Rate limiting — two layers. 429 -> the site widget silently degrades to
    // Phase 1 static retrieval (askWorker returns null on !res.ok).
    //   L1 in-isolate memory counter: exact and instant per isolate; catches
    //      tight single-client bursts that KV alone misses (edge-cached KV
    //      reads under-count — measured live 2026-12-19: 12-request burst
    //      added only +5 to the KV counter and never tripped the cap).
    //   L2 Workers KV (optional UB_RL binding): durable cross-isolate per-IP
    //      and global daily counters; best-effort/eventually consistent.
    // No binding -> L1 still runs; the Groq free-tier quota stays the outer
    // blast-radius bound.
    {
      const ip = request.headers.get('cf-connecting-ip') || 'unknown';
      const minute = Math.floor(Date.now() / 60000);
      const day = new Date().toISOString().slice(0, 10);
      const capMin = Number(env.RL_PER_MIN) || 8;      // per IP, per minute
      const capDay = Number(env.RL_GLOBAL_DAY) || 400; // site-wide, per day
      let mem = memCounters.get(ip);
      if (!mem || mem.minute !== minute) {
        if (memCounters.size > 5000) memCounters.clear(); // naive bound on isolate memory
        mem = { minute, n: 0 };
        memCounters.set(ip, mem);
      }
      mem.n += 1;
      const limit429 = () => new Response(JSON.stringify({ ok: false, error: 'rate_limited' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '60', ...corsHeaders(origin) },
      });
      if (mem.n > capMin) return limit429();
      if (env.UB_RL) {
        const ipKey = `rl:${ip}:${minute}`;
        const dayKey = `rl:day:${day}`;
        const [ipRaw, dayRaw] = await Promise.all([env.UB_RL.get(ipKey), env.UB_RL.get(dayKey)]);
        const ipN = Number(ipRaw) || 0;
        const dayN = Number(dayRaw) || 0;
        if (ipN >= capMin || dayN >= capDay) return limit429();
        await Promise.all([
          env.UB_RL.put(ipKey, String(ipN + 1), { expirationTtl: 300 }),
          env.UB_RL.put(dayKey, String(dayN + 1), { expirationTtl: 86400 }),
        ]);
      }
    }

    // Body cap: declared length first, then actual read (chunked bodies).
    const declared = Number(request.headers.get('content-length') || 0);
    if (declared > MAX_BODY) return json({ ok: false, error: 'body_too_large' }, 413, origin);

    let body;
    try {
      const text = await request.text();
      if (text.length > MAX_BODY * 2) return json({ ok: false, error: 'body_too_large' }, 413, origin);
      body = JSON.parse(text);
    } catch {
      return json({ ok: false, error: 'bad_json' }, 400, origin);
    }

    const question = String(body.question || '').trim().slice(0, MAX_QUESTION);
    if (!question) return json({ ok: false, error: 'empty_question' }, 400, origin);

    const history = (Array.isArray(body.history) ? body.history : [])
      .slice(-MAX_HISTORY)
      .map((m) => ({
        role: m && m.role === 'user' ? 'user' : 'bot',
        text: String((m && m.text) || '').slice(0, MAX_HIST_TEXT),
      }))
      .filter((m) => m.text);

    const prevIds = Array.isArray(body.prevIds) ? body.prevIds.map(String).slice(0, 4) : [];

    // Scope guard: clinical/diagnostic questions never reach the model.
    if (isClinicalScope(question)) return json({ ok: false, error: 'clinical_scope' }, 200, origin);

    // Server-side retrieval (same module + KB the site uses).
    const out = retrieve(kb, question, prevIds);
    // Pure openers ("who are you", "hi"): answer from the matching KB entry
    // instead of burning a Groq call on guaranteed NOT_COVERED. openerIntent
    // is self-gating; real questions return null and go down the normal path.
    const intent = openerIntent(question);
    if (intent) {
      const e = kb.entries.find((x) => x.id === (intent === 'identity' ? 'assistant-identity' : 'greeting'));
      if (e) return json({ ok: true, answer: e.a, sources: [{ id: e.id, source: e.source }] }, 200, origin);
    }

    // Groq key needed only from here on — openers and clinical-scope answers
    // above work even if the key is missing or rotated out.
    if (!env.GROQ_API_KEY) return json({ ok: false, error: 'server_not_configured' }, 500, origin);

    const top = out.results[0];
    const confident = out.results.filter((r) => r.score >= 1);
    const excerpts = top && top.score >= TAU ? buildExcerpts(confident) : '(no confident excerpts)';

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), GROQ_TIMEOUT_MS);
    try {
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          model: GROQ_MODEL,
          messages: [
            { role: 'system', content: `${SYSTEM}\n\nSOURCE EXCERPTS:\n${excerpts}` },
            { role: 'user', content: buildUser(question, history) },
          ],
          temperature: 0.2,
          max_tokens: 900,
          reasoning_effort: 'low',
        }),
      });
      clearTimeout(timer);

      if (!res.ok) return json({ ok: false, error: `upstream_${res.status}` }, 502, origin);
      const d = await res.json();
      const raw = String(d.choices?.[0]?.message?.content || '').trim();
      // Sentinel check BEFORE markdown stripping — stripping eats the
      // underscore in NOT_COVERED and would leak it as a real answer.
      if (!raw || /NOT_?COVERED/i.test(raw)) {
        return json({ ok: false, error: 'not_covered' }, 200, origin);
      }
      let answer = raw.replace(/(\*{1,3}|`{1,3}|#{1,6})/g, '').replace(/\n{2,}/g, '\n').trim();
      if (!answer) return json({ ok: false, error: 'not_covered' }, 200, origin);

      const sources = confident
        .filter((r) => r.score >= TAU)
        .map((r) => ({ id: r.entry.id, source: r.entry.source }));
      return json({ ok: true, answer: answer.slice(0, 1200), sources }, 200, origin);
    } catch (err) {
      clearTimeout(timer);
      const aborted = err && (err.name === 'AbortError' || /abort/i.test(String(err)));
      return json({ ok: false, error: aborted ? 'timeout' : 'worker_error' }, aborted ? 504 : 502, origin);
    }
  },
};