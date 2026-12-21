// mock-groq-test.mjs — verifies the chat worker WITHOUT Groq quota (2026-12-20
// rev): ack short-circuit, ack-before-opener ordering, quota-aware degradation
// (429 -> park reset horizon -> degraded KB answer or queued exchange, never a
// blind retry storm), conversation memory (logConv sink + seedHistory seeding),
// and the 12-turn context window. Groq + n8n sink calls are stubbed at
// globalThis.fetch; KB load from GitHub passes through.
const realFetch = globalThis.fetch;
let groqCalls = [];
let leadPosts = [];  // lead-sink POSTs {body, secret}
let convPosts = [];   // {body, secret, ua}
let convGets = [];    // urls
let mockSeed = [];    // history returned by the conv-get stub
let leadResp = null;  // custom groq {answer, lead} payload for lead-flow tests
let mode = 'ok';
globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes('api.groq.com')) {
    groqCalls.push({ t: Date.now(), body: String(opts.body || '') });
    const n = groqCalls.length;
    if (mode === '429tpm') return new Response(
      JSON.stringify({ error: { message: 'Rate limit reached for model gpt-oss on tokens per minute (TPM): Limit 6000.', type: 'tokens', code: 'rate_limit_exceeded' } }),
      { status: 429, headers: { 'retry-after': '45' } });
    if (mode === '429rpd') return new Response(
      JSON.stringify({ error: { message: 'Rate limit reached for model gpt-oss on requests per day (RPD): Limit 100.', type: 'requests', code: 'rate_limit_exceeded' } }),
      { status: 429, headers: { 'x-ratelimit-reset-requests': '6h12m3.5s' } });
    if (mode === '401') return new Response(JSON.stringify({}), { status: 401 });
    if (mode === 'never') return new Promise(() => {}); // hang — proves the call was never made
    const leadPayload = leadResp || { answer: 'Mock answer: our services span workflow automation and messaging.', lead: null };
    return new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify(leadPayload) } }],
    }), { status: 200 });
  }
  if (u.includes('ub-lead-sink-mock')) {
    leadPosts.push({ body: JSON.parse(String(opts.body || '{}')), secret: opts.headers['x-ub-lead-secret'] });
    return new Response('{"ok":true}');
  }
  if (u.includes('ub-conv-sink-mock')) {
    convPosts.push({ body: JSON.parse(String(opts.body || '{}')), secret: opts.headers['x-ub-lead-secret'], ua: opts.headers['User-Agent'] });
    return new Response('{"ok":true}');
  }
  if (u.includes('ub-conv-get-fail')) return new Response('{"error":"boom"}', { status: 500 });
  if (u.includes('ub-conv-get-mock')) {
    convGets.push(u);
    return new Response(JSON.stringify({ ok: true, history: mockSeed }));
  }
  return realFetch(url, opts);
};

const { default: handler, __internal } = await import('/home/sak/projects/unfoldbiochem-site/worker/src/worker.js');
const { ACK_ANSWERS, _memQuota } = __internal;
const ctxStub = { waitUntil: (p) => p && p.catch(() => {}) };
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  cond ? pass++ : fail++;
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && extra ? '  [' + extra + ']' : ''}`);
};
const quotaReset = () => { _memQuota.state = null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ipN = 0;
const chat = async (body, extraEnv) => {
  const req = new Request('https://unfoldbiochem-chat.test/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: 'https://discover.unfoldbiochem.com', 'cf-connecting-ip': `203.0.113.${ipN++}` },
    body: JSON.stringify(body),
  });
  const res = await handler.fetch(req, { GROQ_API_KEY: 'mock-…key', ...(extraEnv || {}) }, ctxStub);
  return { status: res.status, d: await res.json().catch(() => null) };
};

// warm the KB module cache once (real GitHub fetch, no Groq)
await chat({ question: 'hi', history: [], prevIds: [], sid: 'mockwarm1' });

// 1. ack: zero Groq calls, canned bridge answer
mode = 'ok'; quotaReset(); groqCalls = [];
let r = await chat({ question: 'Nice', history: [], prevIds: [], sid: 'mockack01' });
ok('ack "Nice": canned bridge, 0 groq calls',
  r.status === 200 && ACK_ANSWERS.includes(r.d?.answer) && groqCalls.length === 0,
  `calls=${groqCalls.length} ans="${(r.d?.answer || '').slice(0, 50)}"`);

r = await chat({ question: 'thanks so much', history: [], prevIds: [], sid: 'mockack02' });
ok('ack "thanks so much": bridge wins over greeting opener, 0 groq calls',
  r.status === 200 && ACK_ANSWERS.includes(r.d?.answer) && groqCalls.length === 0,
  `calls=${groqCalls.length} ans="${(r.d?.answer || '').slice(0, 50)}"`);

// 2. ack skipped when the assistant's last message asked something
mode = 'ok'; quotaReset(); groqCalls = [];
r = await chat({ question: 'Nice', history: [{ role: 'user', text: 'do you do whatsapp?' }, { role: 'bot', text: 'Yes we do — want a free Workflow Snapshot?' }], prevIds: [], sid: 'mockack03' });
ok('pending bot question: groq consulted, answer not canned',
  groqCalls.length === 1 && r.d?.ok === true && !ACK_ANSWERS.includes(r.d?.answer),
  `calls=${groqCalls.length} ans="${(r.d?.answer || '').slice(0, 50)}"`);

// 3. substance goes to Groq exactly once
quotaReset(); groqCalls = [];
r = await chat({ question: 'what services do you offer for labs?', history: [], prevIds: [], sid: 'mocksub01' });
ok('substance: 1 groq call, ok answer',
  groqCalls.length === 1 && r.d?.ok === true && (r.d?.answer || '').startsWith('Mock answer'),
  `calls=${groqCalls.length} err=${r.d?.error}`);

// 4. 429 TPM -> horizon parked at retry-after, degraded/queued reply, NO blind retry
mode = '429tpm'; quotaReset(); groqCalls = [];
r = await chat({ question: 'pricing details please?', history: [], prevIds: [], sid: 'mock42901' });
ok('429 tpm: exactly 1 groq call (no retry storm)',
  groqCalls.length === 1 && r.status === 200 && r.d?.ok === true && (r.d?.queued === true || r.d?.degraded === true),
  `calls=${groqCalls.length} status=${r.status} queued=${r.d?.queued} degraded=${r.d?.degraded} err=${r.d?.error}`);
{
  const st = _memQuota.state;
  const left = st ? st.until - Date.now() : -1;
  ok('429 tpm: horizon parked ~45s (retry-after honoured)',
    st && st.kind === 'tpm' && left > 40000 && left <= 46000,
    `kind=${st?.kind} left=${Math.round(left / 1000)}s`);
}

// 5. 429 RPD -> horizon parsed from x-ratelimit-reset-requests ("6h12m3.5s")
mode = '429rpd'; quotaReset(); groqCalls = [];
r = await chat({ question: 'timelines for a pilot?', history: [], prevIds: [], sid: 'mock42902' });
ok('429 rpd: exactly 1 groq call, degraded/queued reply',
  groqCalls.length === 1 && r.status === 200 && r.d?.ok === true && (r.d?.queued === true || r.d?.degraded === true),
  `calls=${groqCalls.length} status=${r.status} err=${r.d?.error}`);
{
  const st = _memQuota.state;
  const expectMs = (6 * 3600 + 12 * 60 + 3.5) * 1000;
  const left = st ? st.until - Date.now() : -1;
  ok('429 rpd: horizon ~6h12m from reset header',
    st && st.kind === 'rpd' && Math.abs(left - expectMs) < 5000,
    `kind=${st?.kind} left=${Math.round(left / 1000)}s expect=${expectMs / 1000}s`);
}

// 6. quota parked BEFORE the call -> Groq skipped entirely; nonsense question
//    queues (saved for the recovery cron), and the queue row hits the conv sink.
mode = 'ok'; quotaReset(); groqCalls = []; convPosts = [];
_memQuota.state = { until: Date.now() + 10 * 60 * 1000, kind: 'rpd' };
r = await chat(
  { question: 'quantum flux capacitor calibration for my blender', history: [], prevIds: [], sid: 'mockq0001' },
  { CONV_WEBHOOK_URL: 'https://n8nshark.unfoldbiochem.com/webhook/ub-conv-sink-mock', CONV_WEBHOOK_SECRET: 's3cret' },
);
await sleep(150); // let waitUntil'd logConv settle
ok('quota parked: 0 groq calls, honest queued answer',
  groqCalls.length === 0 && r.d?.ok === true && r.d?.queued === true && /saved your question/i.test(r.d?.answer || ''),
  `calls=${groqCalls.length} queued=${r.d?.queued} ans="${(r.d?.answer || '').slice(0, 60)}"`);
ok('quota parked: queued row in conv sink (mode=queued, secret + browser UA)',
  convPosts.length === 1 && convPosts[0].body.mode === 'queued' && convPosts[0].body.session_id === 'mockq0001' &&
  convPosts[0].secret === 's3cret' && /Mozilla/.test(convPosts[0].ua || ''),
  `rows=${convPosts.length} mode=${convPosts[0]?.body?.mode}`);
quotaReset();

// 7. quota parked + confident KB match -> degraded KB answer, still 0 groq calls
mode = 'ok'; quotaReset(); groqCalls = [];
_memQuota.state = { until: Date.now() + 10 * 60 * 1000, kind: 'rpd' };
r = await chat({ question: 'what services do you offer for labs?', history: [], prevIds: [], sid: 'mockq0002' });
ok('quota parked + KB: degraded or queued, 0 groq calls',
  groqCalls.length === 0 && r.d?.ok === true && (r.d?.degraded === true || r.d?.queued === true),
  `calls=${groqCalls.length} degraded=${r.d?.degraded} queued=${r.d?.queued}`);
quotaReset();

// 8. 401: non-retryable, single call, raw error (not a quota signal)
mode = '401'; quotaReset(); groqCalls = [];
r = await chat({ question: 'how do we get started?', history: [], prevIds: [], sid: 'mock40101' });
ok('401: no retry, 502 upstream_401, no quota state parked',
  r.status === 502 && r.d?.error === 'upstream_401' && groqCalls.length === 1 && !_memQuota.state,
  `calls=${groqCalls.length} err=${r.d?.error} quota=${JSON.stringify(_memQuota.state)}`);

// 9. real openers unaffected
mode = 'ok'; quotaReset(); groqCalls = [];
r = await chat({ question: 'hi', history: [], prevIds: [], sid: 'mockop01' });
ok('opener "hi": greeting KB entry, 0 groq calls',
  r.status === 200 && r.d?.ok === true && groqCalls.length === 0 && !ACK_ANSWERS.includes(r.d?.answer),
  `calls=${groqCalls.length} ans="${(r.d?.answer || '').slice(0, 50)}"`);

r = await chat({ question: 'are you a bot?', history: [], prevIds: [], sid: 'mockop02' });
ok('opener "are you a bot?": identity KB entry, 0 groq calls',
  r.status === 200 && r.d?.ok === true && groqCalls.length === 0 && !ACK_ANSWERS.includes(r.d?.answer),
  `calls=${groqCalls.length} ans="${(r.d?.answer || '').slice(0, 50)}"`);

// 10. conversation memory: groq success -> one conv-sink row with full metadata
mode = 'ok'; quotaReset(); groqCalls = []; convPosts = [];
r = await chat(
  { question: 'what services do you offer for labs?', history: [], prevIds: [], sid: 'mockconv01' },
  { CONV_WEBHOOK_URL: 'https://n8nshark.unfoldbiochem.com/webhook/ub-conv-sink-mock', CONV_WEBHOOK_SECRET: 's3cret' },
);
await sleep(150);
ok('conv sink: groq success logged (mode, sid, question, answer)',
  convPosts.length === 1 && convPosts[0].body.mode === 'groq' && convPosts[0].body.session_id === 'mockconv01' &&
  /services/i.test(convPosts[0].body.question || '') && /Mock answer/.test(convPosts[0].body.answer || '') &&
  typeof convPosts[0].body.timestamp === 'string',
  `rows=${convPosts.length} ${JSON.stringify(convPosts[0]?.body || {}).slice(0, 120)}`);

// 11. new-session seeding: empty client history + stable sid -> conv-get hop,
//     seeded turns reach the Groq prompt
mode = 'ok'; quotaReset(); groqCalls = []; convGets = [];
mockSeed = [
  { role: 'user', text: 'SEEDQ1 do you integrate with LIS?' },
  { role: 'bot', text: 'SEEDA1 yes — integration is part of our workflow services.' },
];
r = await chat(
  { question: 'and pricing?', history: [], prevIds: [], sid: 'mockseed01' },
  { CONV_GET_URL: 'https://n8nshark.unfoldbiochem.com/webhook/ub-conv-get-mock' },
);
ok('seed: conv-get fetched once with the sid',
  convGets.length === 1 && convGets[0].includes('sid=mockseed01'),
  `gets=${convGets.length} url=${convGets[0] || ''}`);
ok('seed: seeded history reached the groq prompt',
  groqCalls.length === 1 && groqCalls[0].body.includes('SEEDQ1') && groqCalls[0].body.includes('SEEDA1') && r.d?.ok === true,
  `calls=${groqCalls.length} hasSeed=${groqCalls[0]?.body.includes('SEEDQ1')}`);

// 11b. seed failure is graceful: conv-get 500 -> conversation proceeds anyway
mode = 'ok'; quotaReset(); groqCalls = []; convGets = [];
r = await chat(
  { question: 'what services do you offer for labs?', history: [], prevIds: [], sid: 'mockseed02' },
  { CONV_GET_URL: 'https://n8nshark.unfoldbiochem.com/webhook/ub-conv-get-fail' },
);
ok('seed failure: graceful, groq still answers',
  r.status === 200 && r.d?.ok === true && groqCalls.length === 1,
  `status=${r.status} err=${r.d?.error}`);

// 12. context window: 14 turns (28 entries) -> worker forwards exactly the
//     last 12 (h09q..h14a); h08a and earlier are dropped.
mode = 'ok'; quotaReset(); groqCalls = [];
{
  const hist = [];
  for (let i = 1; i <= 14; i++) {
    const n = String(i).padStart(2, '0');
    hist.push({ role: 'user', text: `h${n}q` }, { role: 'bot', text: `h${n}a` });
  }
  r = await chat({ question: 'what services do you offer for labs?', history: hist, prevIds: [], sid: 'mockwin01' });
  const b = groqCalls[0]?.body || '';
  ok('window: 14 turns -> last 12 forwarded (h09q..h14a in, h08a and earlier out)',
    groqCalls.length === 1 && b.includes('h09q') && b.includes('h14q') && !b.includes('h08a') && !b.includes('h01q'),
    `calls=${groqCalls.length} h09q=${b.includes('h09q')} h14q=${b.includes('h14q')} h08a=${b.includes('h08a')} h01q=${b.includes('h01q')}`);
}

/* ── 13. Ten-message email collection + no-estimate rule (Sak 2026-12-21) ──
 * Per-sid answered-exchange counter in KV (ub:turns:<sid>): >= 10 the model is
 * told to ask for an email (EMAIL_ASK_NOTE in the prompt); email on file
 * (ub:email:<sid>) or past the 15-message hard cap -> fixed continue-over-email
 * reply with zero Groq calls. Extracted lead emails are stored in KV (30d) and
 * POSTed to the lead sink (n8n -> Website Leads sheet col M). The system prompt
 * bans quoting estimates over chat (proposal path only). */
const mkKV = (seed = {}) => { const m = new Map(Object.entries(seed)); return {
  get: async (k) => (m.has(k) ? m.get(k) : null),
  put: async (k, v) => { m.set(k, String(v)); },
  _m: m,
}; };
{ // 10th answered exchange -> EMAIL_ASK_NOTE appended to the system prompt
  const kv = mkKV({ 'ub:turns:mockem10': '9' });
  groqCalls = [];
  const r = await chat({ question: 'What services do you offer for clinical labs?', sid: 'mockem10' }, { UB_RL: kv });
  ok('ask-note fires at 10 answered exchanges', r.status === 200 && r.d.ok &&
    groqCalls.length === 1 && groqCalls[0].body.includes('[runtime] This visitor has exchanged 10 or more messages'));
}
{ // below the threshold: no email ask
  const kv = mkKV({ 'ub:turns:mockem08': '8' });
  groqCalls = [];
  await chat({ question: 'What services do you offer for clinical labs?', sid: 'mockem08' }, { UB_RL: kv });
  ok('no email ask before 10 exchanges', groqCalls.length === 1 && !groqCalls[0].body.includes('[runtime] This visitor has exchanged 10 or more messages'));
}
{ // email on file -> fixed reply, zero Groq calls
  const kv = mkKV({ 'ub:email:mockem12': 'visitor@example.com' });
  groqCalls = [];
  const r = await chat({ question: 'Can you tell me more about your automation services?', sid: 'mockem12' }, { UB_RL: kv });
  ok('email on file -> continue-over-email reply, no Groq', r.status === 200 && r.d.ok &&
    /email|written|reply/i.test(r.d.answer) && groqCalls.length === 0);
}
{ // hard cap (16th exchange, no email yet) -> fixed reply, zero Groq calls
  const kv = mkKV({ 'ub:turns:mockem16': '15' });
  groqCalls = [];
  const r = await chat({ question: 'What is your experience with COBAS analyzers?', sid: 'mockem16' }, { UB_RL: kv });
  ok('hard cap past 15 exchanges -> fixed reply, no Groq', r.status === 200 && r.d.ok &&
    /email/i.test(r.d.answer) && groqCalls.length === 0);
}
{ // visitor replies with email -> extracted into lead, KV ub:email set, sink POSTed
  const kv = mkKV();
  groqCalls = []; leadPosts = [];
  leadResp = { answer: 'Thank you — we will continue over email shortly.', lead: {
    visitor_type: 'client', organisation_type: 'diagnostic_lab', organisation_name: 'Mock Lab',
    primary_problem: 'QC turnaround', current_process: 'manual', business_impact: 'delays',
    interested_service: 'automation', purchase_intent: 'evaluating', next_step: 'email follow-up',
    email: 'visitor@example.com', lead_status: 'human_follow_up',
  } };
  const r = await chat({ question: 'Sure, my email is visitor@example.com', sid: 'mockem17' },
    { UB_RL: kv, LEAD_WEBHOOK_URL: 'https://ub-lead-sink-mock/webhook', LEAD_WEBHOOK_SECRET: 's3cret' });
  await sleep(150); // waitUntil fired
  leadResp = null;
  ok('extracted email -> KV ub:email (30d) + lead sink POST', r.status === 200 && r.d.ok &&
    kv._m.get('ub:email:mockem17') === 'visitor@example.com' &&
    leadPosts.length === 1 && leadPosts[0].body.email === 'visitor@example.com' &&
    leadPosts[0].body.session_id === 'mockem17' && leadPosts[0].secret === 's3cret');
}
{ // malformed email in lead -> stored empty, no KV key
  const kv = mkKV();
  groqCalls = []; leadPosts = [];
  leadResp = { answer: 'Noted.', lead: {
    visitor_type: 'client', organisation_type: '', organisation_name: '',
    primary_problem: '', current_process: '', business_impact: '',
    interested_service: '', purchase_intent: '', next_step: '',
    email: 'not-an-email', lead_status: 'exploring',
  } };
  await chat({ question: 'My email is not-an-email', sid: 'mockem18' },
    { UB_RL: kv, LEAD_WEBHOOK_URL: 'https://ub-lead-sink-mock/webhook', LEAD_WEBHOOK_SECRET: 's3cret' });
  await sleep(150);
  leadResp = null;
  ok('malformed email dropped (no KV key, sink email empty)',
    !kv._m.has('ub:email:mockem18') && leadPosts.length === 1 && leadPosts[0].body.email === '');
}
{ // no-estimate rule baked into the system prompt
  groqCalls = [];
  await chat({ question: 'What services do you offer for clinical labs?' });
  const sys = groqCalls[0].body;
  ok('system prompt bans estimate quoting over chat',
    sys.includes("We don't provide estimates over chat") && sys.includes('Never claim you can give an estimate'));
}

/* ── 14. Lead accumulation (Sak 2026-12-21): a field captured on any turn is
 * never lost from later rows. logLead merges with the previous state (blank
 * model output falls back to the last known value), the model is shown the
 * accumulated KNOWN LEAD DATA block, an established status never regresses to
 * unqualified, and the merged state dedupes (no row when nothing changed). */
const LEAD_ENV = (kv) => ({ UB_RL: kv, LEAD_WEBHOOK_URL: 'https://ub-lead-sink-mock/webhook', LEAD_WEBHOOK_SECRET: 's3cret' });
const blankLead = (over = {}) => ({
  visitor_type: '', organisation_type: '', organisation_name: '',
  primary_problem: '', current_process: '', business_impact: '',
  interested_service: '', purchase_intent: '', next_step: '',
  email: '', lead_status: 'unqualified', ...over,
});
{ // turn 1 captures the problem; turn 2 adds a field; turn 2's row must keep the problem
  const kv = mkKV();
  groqCalls = []; leadPosts = [];
  leadResp = { answer: 'Mock answer.', lead: blankLead({ primary_problem: 'sample tracking backlog', lead_status: 'exploring' }) };
  await chat({ question: 'We have a sample tracking backlog', sid: 'mockacc01' }, LEAD_ENV(kv));
  leadResp = { answer: 'Mock answer 2.', lead: blankLead({ next_step: 'send proposal', lead_status: 'exploring' }) };
  await chat({ question: 'ok, what next?', sid: 'mockacc01' }, LEAD_ENV(kv));
  await sleep(150);
  leadResp = null;
  ok('accumulation: later row keeps previously captured primary_problem',
    leadPosts.length === 2 && leadPosts[1].body.primary_problem === 'sample tracking backlog' &&
    leadPosts[1].body.next_step === 'send proposal' && leadPosts[1].body.lead_status === 'exploring',
    `posts=${leadPosts.length} pp="${leadPosts[1]?.body?.primary_problem}" ns="${leadPosts[1]?.body?.next_step}"`);
  ok('accumulation: KV holds merged state',
    JSON.parse(kv._m.get('ub:lead:mockacc01')).primary_problem === 'sample tracking backlog');
}
{ // KNOWN LEAD DATA block reaches the model on the next turn
  const kv = mkKV({ 'ub:lead:mockacc02': JSON.stringify(blankLead({ primary_problem: 'LIMS integration', lead_status: 'exploring' })) });
  groqCalls = []; leadPosts = [];
  leadResp = { answer: 'Mock.', lead: null };
  await chat({ question: 'what next?', sid: 'mockacc02' }, { UB_RL: kv });
  leadResp = null;
  ok('known-lead block injected into system prompt',
    groqCalls.length === 1 && groqCalls[0].body.includes('KNOWN LEAD DATA') &&
    groqCalls[0].body.includes('primary_problem: LIMS integration'),
    `calls=${groqCalls.length} hasBlock=${groqCalls[0]?.body.includes('KNOWN LEAD DATA')}`);
}
{ // status never regresses to unqualified when an established one exists
  const kv = mkKV();
  groqCalls = []; leadPosts = [];
  leadResp = { answer: 'Mock.', lead: blankLead({ primary_problem: 'automation', next_step: 'snapshot', lead_status: 'snapshot_requested' }) };
  await chat({ question: 'lets do the snapshot', sid: 'mockacc03' }, LEAD_ENV(kv));
  leadResp = { answer: 'Mock 2.', lead: blankLead({ next_step: 'ok' }) }; // unqualified incoming
  await chat({ question: 'ok, and what else is included?', sid: 'mockacc03' }, LEAD_ENV(kv));
  await sleep(150);
  leadResp = null;
  ok('status never regresses to unqualified',
    leadPosts.length === 2 && leadPosts[1].body.lead_status === 'snapshot_requested',
    `posts=${leadPosts.length} st=${leadPosts[1]?.body?.lead_status}`);
}
{ // merged state identical to prev -> no new row (no sheet spam)
  const kv = mkKV({ 'ub:lead:mockacc04': JSON.stringify(blankLead({ primary_problem: 'QC backlog', lead_status: 'exploring' })) });
  groqCalls = []; leadPosts = [];
  leadResp = { answer: 'Mock.', lead: blankLead({ lead_status: 'exploring' }) }; // merges == prev
  await chat({ question: 'still thinking about it', sid: 'mockacc04' }, LEAD_ENV(kv));
  await sleep(150);
  leadResp = null;
  ok('merge dedupe: no new row when nothing changed', leadPosts.length === 0, `posts=${leadPosts.length}`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);