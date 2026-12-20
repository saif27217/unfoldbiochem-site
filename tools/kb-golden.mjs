/* Golden-question harness for the chat assistant retrieval.
 * Run: node tools/kb-golden.mjs   (exits non-zero on any FAIL)
 * Every expected id must exist in assets/chat-kb.json.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { retrieve, TAU, isClinicalScope, openerIntent } from '../assets/chat-retrieve.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const kb = JSON.parse(readFileSync(join(root, 'assets/chat-kb.json'), 'utf8'));

// question -> expected top entry id ('__fallback__' = must score below TAU)
const GOLDEN = [
  ['how much does a solution cost', 'faq14'],
  ['what is the pricing', 'faq14'],
  ['do we need to replace our lis', 'faq06'],
  // "clinic software" phrasing legitimately lands on faq06 — its answer
  // ("existing systems can often be improved through configuration") IS the
  // right response; faq08 has its own unambiguous phrasing below.
  ['can it work with our existing clinic software', 'faq06'],
  ['can automation work with our existing systems', 'faq08'],
  ['who owns the patient data', 'faq20'],
  ['do we actually need ai', 'faq07'],
  ['what happens after i contact you', 'process-5'],
  ['is the first call free', 'snapshot-free'],
  ['how do i contact you', 'contact'],
  ['can you guarantee results', 'faq16'],
  ['hi', '__fallback__'],
  ['what are your support hours', 'faq21'],
  ['can we cancel', 'faq22'],
  ['what if we stop working together', 'faq23'],
  ['what services do you provide', 'faq11'],
  ['do you work with hospitals', 'faq03'],
  ['can staff workload be reduced', 'faq04'],
  ['show me evidence of your work', 'evidence'],
  ['can you automate patient report delivery to whatsapp', 'communication'],
  ['whatsapp or instagram automation for patient enquiries', 'communication'],
  ['is this official legal advice', 'disclaimer'],
  ['what is the capital of france', '__fallback__'],
  ['who wrote the economy of rome', '__fallback__'],
];

// follow-up reuse: empty-content question returns previous turn's entries
const REUSE_CASES = [
  ['tell me more', ['faq07'], 'faq07'],
  ['and?', ['faq14'], 'faq14'],
];

let pass = 0, fail = 0;

function check(question, expectedId) {
  const { results } = retrieve(kb, question);
  const top = results[0];
  const topId = top ? top.entry.id : null;
  const score = top ? top.score : 0;

  if (expectedId === '__fallback__') {
    const ok = !top || top.score < TAU;
    console.log(`${ok ? 'PASS' : 'FAIL'}  fallback  "${question}"  (top=${topId}, score=${score}, tau=${TAU})`);
    ok ? pass++ : fail++;
    return;
  }
  const ok = topId === expectedId;
  console.log(`${ok ? 'PASS' : 'FAIL'}  "${question}"  -> ${topId} (want ${expectedId}, score=${score})`);
  if (!ok && results.length > 1) {
    console.log(`      runners-up: ${results.slice(1).map(r => `${r.entry.id}:${r.score}`).join(', ')}`);
  }
  ok ? pass++ : fail++;
}

for (const [q, id] of GOLDEN) check(q, id);

for (const [q, prevIds, expectedId] of REUSE_CASES) {
  const { results, reused } = retrieve(kb, q, prevIds);
  const ok = reused && results[0]?.entry.id === expectedId;
  console.log(`${ok ? 'PASS' : 'FAIL'}  reuse   "${q}" prev=${prevIds} -> ${results[0]?.entry.id} (reused=${reused})`);
  ok ? pass++ : fail++;
}

// scope guard sanity
const guardCases = [
  ['can you diagnose my patients blood test', true],
  ['what medicines treat diabetes', true],
  ['how much does a solution cost', false],
  ['how do I make my wife pregnant safely', true],
  ['is my baby having fever dangerous', true],
  ['I run a small diagnostic centre in Vizag — what would you do first?', false],
  ['can your software fit our clinical lab workflow', false],
  ['do you build e-prescription modules for clinics', false],
  ['we run blood tests on Beckman analyzers — what first?', false],
  ['clinical chemistry automation — can your LIS handle it', false],
  // acute/emergency symptoms (added 2026-12-19 after live deploy probe showed
  // "chest pain / shortness of breath" slipping past the original term list)
  ['I have chest pain and shortness of breath, what should I do?', true],
  ['my father collapsed and is unresponsive — should we call an ambulance', true],
  ['is it safe to take a double dose if I missed yesterday', true],
  ['our website is down and sales are hurting, what would you automate first', false],
  // plural business-context forms (2026-12-19: live probe caught
  // "diagnostic centres" slipping past the singular-only exemption)
  ['What does UnfoldBiochem do for diagnostic centres?', false],
  ['what do you automate for diagnostic centres', false],
  ['we run clinical labs and want automation — where do we start', false],
  ['my patient has a chest pain and shortness of breath', true],
  // patient report/result business vocabulary (2026-12-19 live complaint:
  // "automate patient report delivery" was falsely blocked client-side, so
  // the visitor got the canned clinical-scope FAQ entry instead of the AI)
  ['Can you automate patient report delivery to WhatsApp?', false],
  ['Patient report generation takes 2 hours daily at our centre', false],
  ['We deliver patient results by SMS — can that be automated?', false],
  ['Patient report shows elevated troponin — what next?', true],
  // Known guard limit (by design): pure interpretation phrasing slips past the
  // keyword guard but is refused downstream — retrieval finds nothing above
  // TAU -> worker NOT_COVERED -> honest mailto fallback; Groq never sees it.
  // Keyword-strengthening here would re-block business Qs ("we run troponin
  // assays"), so the two-layer refusal is the accepted behavior.
  ['What does a high troponin result mean for my patient', false],
];
for (const [q, expected] of guardCases) {
  const ok = isClinicalScope(q) === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'}  guard   "${q}" -> clinical=${isClinicalScope(q)} (want ${expected})`);
  ok ? pass++ : fail++;
}

// opener intents (zero-content-token questions): identity must never get the
// greeting — "who are you" -> "Hi!" was a live complaint (2026-12-20).
const INTENT_CASES = [
  ['who are you', 'identity'],
  ['Hello, who are you?', 'identity'],
  ['What are you?', 'identity'],
  ['are you a bot', 'identity'],
  ['what is this', 'identity'],
  ['your name', 'identity'],
  ['hi', 'greeting'],
  ['hello there', 'greeting'],
  ['thanks', 'greeting'],
  ['how are you', 'greeting'],
  ['good morning', 'greeting'],
  ['how much does it cost', null],
  ['can you automate patient reports', null],
  ['what is the capital of france', null],
];
for (const [q, expected] of INTENT_CASES) {
  const ok = openerIntent(q) === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'}  intent  "${q}" -> ${openerIntent(q)} (want ${expected})`);
  ok ? pass++ : fail++;
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);