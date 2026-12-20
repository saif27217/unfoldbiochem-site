/* UnfoldBiochem chat assistant — client-side retrieval (Phase 1).
 * Port of the lab-app pipeline (lab-app/src/utils/chat.ts):
 *   reduceQuery -> substring gate -> token scoring -> TOP_K, follow-up reuse.
 * Single source of truth: loaded lazily by the page (dynamic import) AND by
 * tools/kb-golden.mjs. No dependencies, no network, no keys.
 */

export const TOP_K = 3;
export const TAU = 2; // min score to answer; below -> honest fallback

/* Agency-domain stopwords: generic English + site noise. Content words that
 * matter (cost, need, work, data, ai, time) are deliberately NOT here. */
export const STOPWORDS = new Set([
  // generic function words
  'a','an','the','and','or','but','if','then','else','when','where','why','how',
  'all','any','both','each','few','more','most','other','some','such','no','nor',
  'not','only','own','same','so','than','too','very','just','s','t',
  'is','are','was','were','be','been','being','am','do','does','did','will',
  'would','shall','should','can','could','may','might','must',
  'i','you','he','she','it','we','they','me','him','her','us','them','my',
  'your','his','its','our','their','this','that','these','those','there','here',
  'what','which','who','whom','whose',
  'of','to','in','on','at','by','for','with','about','against','between','into',
  'through','during','before','after','above','below','up','down','out','off',
  'over','under','again','once',
  'don','doesn','didn','won','wouldn','shouldn','cannot','isn','aren','wasn',
  'weren','haven','hasn','hadn',
  // conversational filler + site noise
  'hi','hello','hey','please','thanks','thank','ok','okay','yes','yeah','nope',
  'good','morning','afternoon','evening',
  'tell','say','says','talk','speak','else','much','many','anything','something',
  'nothing','everything','kind','sort','way','get','got','give','like','want',
  'unfoldbiochem','unfold','website','site','page','assistant','chat','question',
  'answer',
]);

/* Light suffix normalization so "cancellations"->"cancellation",
 * "happens"->"happen", "diagnose"->"diagnos" (matches diagnosis/diagnostic). */
export function normalizeToken(t) {
  if (t.length > 4 && t.endsWith('ing')) return t.slice(0, -3);
  if (t.length > 3 && t.endsWith('ed')) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith('es')) return t.slice(0, -2);
  if (t.length > 2 && t.endsWith('s')) return t.slice(0, -1);
  if (t.length > 4 && t.endsWith('e')) return t.slice(0, -1);
  return t;
}

export function reduceQuery(q) {
  const toks = String(q).toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const out = [];
  const seen = new Set();
  for (const raw of toks) {
    if (STOPWORDS.has(raw)) continue;
    const t = normalizeToken(raw);
    if (STOPWORDS.has(t)) continue;
    // keep BOTH forms: normalization can over-strip (e.g. "pricing" -> "pric"
    // via the -ing rule), so the raw form preserves exact matches.
    for (const form of [t, raw]) {
      if (form.length < 2 || seen.has(form)) continue;
      seen.add(form);
      out.push(form);
    }
  }
  return out;
}

/* Opener intents: pure openers ("hi", "who are you", "are you a bot",
 * "good morning") still deserve a real answer. Self-gating: a question with
 * real content ("hi, how much does it cost?") returns null and goes down the
 * normal retrieval path. IDENTITY is checked first so "who are you" never
 * gets the greeting. Content tokens must be identity-vocabulary only for an
 * identity hit ("are you a bot" -> [bot] ok; "...and how much does it cost"
 * -> [cost] rejected). */
const IDENTITY_RE = /\b(?:who|what)\s+(?:are|r)\s+(?:you|u)\b|\bare\s+you\s+(?:a\s+|an\s+)?(?:bot|robot|ai|human|real|person)\b|\bwhat\s+is\s+this\b|\bwho\s+(?:is|are)\s+this\b|\byour\s+name\b/;
const GREET_RE = /^(?:hi+|hello+|hey+|heya|yo|hola|namaste|greetings|good\s+(?:morning|afternoon|evening)|how\s+(?:are|r)\s+(?:you|u)\b|thanks?(?:\s+you)?|thx|ty|ok(?:ay)?|cool|great|nice|sup)\b/;
const IDENTITY_OK = new Set(['bot', 'robot', 'ai', 'human', 'real', 'person', 'name', 'this', 'that']);
export function openerIntent(q) {
  const s = String(q).toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const content = reduceQuery(q);
  if (IDENTITY_RE.test(s) && content.every((t) => IDENTITY_OK.has(t))) return 'identity';
  if (GREET_RE.test(s) && content.length === 0) return 'greeting';
  return null;
}

function wordHit(text, t) {
  const words = text.split(/[^a-z0-9]+/);
  for (const w of words) {
    if (!w || w.length < 2) continue;
    if (w === t) return true;
    // prefix match only for tokens >= 5 chars, else "work" matches "workflow"
    if (t.length >= 5 && w.startsWith(t)) return true;
    if (t.startsWith(w)) return true; // longer query token over a shorter entry word
  }
  return false;
}

export function scoreEntry(entry, tokens) {
  const q = entry.q.toLowerCase();
  const a = entry.a.toLowerCase();
  const tags = entry.tags.join(' ').toLowerCase();
  const hay = q + ' ' + a + ' ' + tags;
  let score = 0;
  for (const t of tokens) {
    // question hit 3, tag hit 1, substring-anywhere 1 — q+tag agreement is
    // the strongest signal and must beat a single generic question hit.
    let s = 0;
    if (wordHit(q, t)) s += 3;
    if (wordHit(tags, t)) s += 1;
    if (hay.includes(t)) s += 1;
    score += s;
  }
  return score;
}

/**
 * retrieve(kb, question, prevIds)
 * @returns {{results: Array<{entry:object, score:number}>, reused: boolean}}
 */
export function retrieve(kb, question, prevIds = []) {
  const tokens = reduceQuery(question);

  // Follow-up with no content words: reuse the previous turn's entries
  // (port of the lab-app's `codes` carry-over).
  if (tokens.length === 0) {
    if (prevIds && prevIds.length) {
      const byId = new Map(kb.entries.map(e => [e.id, e]));
      const results = prevIds
        .map(id => byId.get(id))
        .filter(Boolean)
        .slice(0, TOP_K)
        .map(entry => ({ entry, score: 99 }));
      if (results.length) return { results, reused: true };
    }
    return { results: [], reused: false };
  }

  const scored = kb.entries
    .map(entry => ({ entry, score: scoreEntry(entry, tokens) }))
    .filter(r => r.score > 0) // substring gate
    .sort((a, b) => b.score - a.score || a.entry.q.length - b.entry.q.length);

  return { results: scored.slice(0, TOP_K), reused: false };
}

/** True when the question is clinical/diagnostic -> scope guard, no KB answer. */
export function isClinicalScope(question) {
  // Business-context exemptions: clinical vocabulary describing the visitor's
  // own lab operations is not a request for medical advice.
  const stripped = String(question)
    .replace(/diagnostic\s+(centres?|centers?|lab\w*|laborator\w*|clinic\w*|hospital\w*|chain\w*|business|suites?|network\w*|test\w*)\b/gi, ' ')
    .replace(/clinical\s+(lab\w*|laborator\w*|chemistry|biochemistry|patholog\w*|sample\w*|workflow\w*|software\w*|system\w*|solution\w*|platform\w*|suites?|centres?|centers?|business)\b/gi, ' ')
    .replace(/\be-?prescription\s+(software|module\w*|workflow\w*|system\w*|solution\w*|platform\w*|management)\b/gi, ' ')
    .replace(/blood\s+tests?\s+(on|using|via|with|from|analy[sz]er\w*|machine\w*|equipment|automated)\b/gi, ' ')
    /* patient reports/results are core lab-operations vocabulary — strip when
     * followed by a business-context word (delivery, generation, automation…)
     * so "automate patient report delivery" passes while "patient report shows
     * elevated X" still blocks. */
    .replace(/patient\s+(reports?|results?|data|records?|samples?|specimens?)\s+(delivery|deliver\w*|generation|generat\w*|automat\w*|integrat\w*|portal\w*|management|handling|workflow\w*|system\w*|module\w*|app\w*|digitis\w*|dispatch\w*|sending|upload\w*|process\w*|distribut\w*|track\w*|alert\w*|print\w*|archiv\w*|export\w*|sync\w*)\b/gi, ' ');
  const CLINICAL = /\b(clinical|diagnos\w*|medic\w*|medicinat\w*|disease\w*|treatment|therap\w*|medicine|symptom\w*|doctor|prescri\w+|drug\w*|dose|dosage|diabet\w*|cancer|tumou?r|infection\w*|virus|bacteria\w*|fracture|blood\s+test\w*|patient\s+(report|result|condition)|health\s+(issue|problem|advice)|pregnan\w*|fertilit\w*|menstruat\w*|conceive\w*|conception|miscarriage|abortif\w*|fever\w*|ivf|chest\s+pain|stomach\s+pain|abdominal\s+pain|severe\s+pain|acute\s+pain|headache|shortness\s+of\s+breath|difficulty\s+breathing|breathless|unconsciou\w*|seizure\w*|epileps\w*|stroke|overdose|poison\w*|bleed\w*|haemorrhag\w*|hemorrhag\w*|heart\s+attack|cardiac\s+arrest|suicide|self-?harm|ambulance|trauma|injur\w*)\b/i;
  return CLINICAL.test(stripped);
}