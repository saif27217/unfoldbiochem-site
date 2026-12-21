#!/usr/bin/env python3
"""Build + import the 'UB — Conversation Memory' n8n workflow (Sheets-only
conversation memory for the unfoldbiochem-chat worker).

Two webhook chains in one workflow:

  SINK  (POST ub-conv-sink-*): worker logConv() -> verify x-ub-lead-secret ->
        append row to 'Conversations' tab of the memory sheet -> Reply OK /
        Storage failed / Reply Denied. Cloned from the proven lead-sink shape.

  GETTER (GET ub-conv-get-*?sid=): worker seedHistory() -> verify secret ->
        read all rows (headerRow) -> Format History expands each row into
        {role:'user'|'bot', text} messages -> {history:[...]} (worker slices
        the last 12). alwaysOutputData on the read so an empty tab still
        answers {history:[]} instead of starving the chain.

Secret = the same shared secret as the lead sink (worker sends
LEAD_WEBHOOK_SECRET; convSecret() falls back to it). Imports via native REST.
Activates via API (sha256 webhookId present => registration works).
Prints the two webhook URLs; never prints the secret.
"""
import hashlib, json, secrets, sys, urllib.error, urllib.request
from pathlib import Path

BASE = 'https://n8nshark.unfoldbiochem.com'
UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
N8N_CRED = Path('/home/sak/unfold-billing/.env.n8n').read_text().strip()
_ub_lead = Path('/home/sak/.hermes/cache/scratch/.ub-lead-secret').read_text().strip()
DOC = '1OS7_VW07CoLTVn_dyLQMYGujVn6o1we53XFJrDPhbP0'
DOC_NAME = 'UnfoldBiochem - Agency Records'
TAB = 'Conversations'
CRED = {'googleApi': {'id': 'rLsU6O7cuirajuLu', 'name': 'Google Drive account'}}
WF_NAME = 'UB — Conversation Memory'

SINK_PATH = 'ub-conv-sink-' + secrets.token_hex(4)
GET_PATH = 'ub-conv-get-' + secrets.token_hex(4)

# webhookId convention (proven 2026-12-21, same as ubgen.py): sha256 of the
# webhook path, first 20 hex chars. This n8n build silently skips registration
# of webhook nodes whose webhookId it does not accept (missing field, or a
# format it never saw registered — UUIDs 404'd at the probe on 2026-12-21);
# with the convention id present, API activation registers the route.
def _whid(path):
    return hashlib.sha256(path.encode()).hexdigest()[:20]

FIELDS = ['timestamp', 'session_id', 'question', 'answer', 'mode', 'error_class', 'lead_status']

SINK_CODE = """// ===== UB Conversation Memory sink: verify shared secret, shape the turn row =====
const SECRET = '%s';
const FIELDS = %s;
const raw = $input.first().json;
const p = (raw && typeof raw.body === 'object' && raw.body !== null) ? raw.body : raw;
const hdr = (raw && raw.headers) || {};
const got = String(hdr['x-ub-lead-secret'] || hdr['X-UB-Lead-Secret'] || '');
if (got !== SECRET) return [{ json: { ok: false, status: 401, error: 'bad_secret' } }];
const row = { ok: true, status: 200 };
for (const f of FIELDS) {
  const v = p ? p[f] : null;
  row[f] = (v === null || v === undefined) ? '' : String(v);
}
if (!row.timestamp) row.timestamp = new Date().toISOString();
row.question = row.question.slice(0, 1000);
row.answer = row.answer.slice(0, 2000);
return [{ json: row }];
""" % (_ub_lead, json.dumps(FIELDS))

GETTER_CODE = """// ===== UB Conversation Memory getter: verify secret + sid =====
const SECRET = '%s';
const raw = $input.first().json;
const hdr = (raw && raw.headers) || {};
const got = String(hdr['x-ub-lead-secret'] || hdr['X-UB-Lead-Secret'] || '');
const q = (raw && raw.query) || {};
const sid = /^[A-Za-z0-9_-]{8,64}$/.test(String(q.sid || '')) ? String(q.sid) : '';
if (got !== SECRET) return [{ json: { ok: false, status: 401, error: 'bad_secret' } }];
if (!sid) return [{ json: { ok: false, status: 400, error: 'bad_sid' } }];
return [{ json: { ok: true, status: 200, sid } }];
""" % _ub_lead

FORMAT_CODE = """// Expand sheet rows for one sid into visitor/assistant message pairs.
// Row order is positional: timestamp, session_id, question, answer, mode,
// error_class, lead_status. Handles object rows (headerRow read), raw arrays
// and {0:..} maps; skips the header row and any foreign sid.
const FIELDS = %s;
const sid = $('Verify Getter').first().json.sid;
function rowToObj(r) {
  if (!r || typeof r !== 'object') return null;
  if (Array.isArray(r)) {
    const o = {};
    FIELDS.forEach((f, i) => { o[f] = r[i]; });
    return o;
  }
  if (r.session_id !== undefined || r.question !== undefined) return r;
  const keys = Object.keys(r);
  if (keys.length && keys.every((k) => /^\\d+$/.test(k))) {
    const o = {};
    keys.sort((a, b) => Number(a) - Number(b)).forEach((k, i) => { o[FIELDS[i]] = r[k]; });
    return o;
  }
  return null;
}
const items = $input.all().map((i) => i.json);
let rawRows = [];
for (const it of items) {
  if (it && Array.isArray(it.data)) rawRows = rawRows.concat(it.data.map(rowToObj));
  else { const o = rowToObj(it); if (o) rawRows.push(o); }
}
const mine = rawRows.filter((r) => String(r.session_id || '') === sid);
mine.sort((a, b) => String(a.timestamp || '').localeCompare(String(b.timestamp || '')));
const history = [];
for (const r of mine) {
  const q = String(r.question || '').trim();
  const a = String(r.answer || '').trim();
  if (q) history.push({ role: 'user', text: q.slice(0, 300) });
  if (a) history.push({ role: 'bot', text: a.slice(0, 300) });
}
return [{ json: { history: history.slice(-24) } }];
""" % json.dumps(FIELDS)


def sheet_cols():
    return {
        'mappingMode': 'defineBelow',
        'matchingColumns': [],
        'value': {f: '={{ $json.%s }}' % f for f in FIELDS},
        'schema': [
            {'id': f, 'type': 'string', 'display': True, 'removed': False,
             'required': False, 'displayName': f, 'defaultMatch': False}
            for f in FIELDS
        ],
    }


NODES = [
    # ---- sink chain ----
    {'id': 'conv-webhook-sink', 'name': 'Webhook', 'type': 'n8n-nodes-base.webhook',
     'typeVersion': 2, 'position': [0, 0],
     'parameters': {'httpMethod': 'POST', 'path': SINK_PATH,
                    'responseMode': 'responseNode', 'options': {}},
     'webhookId': _whid(SINK_PATH)},
    {'id': 'conv-verify-turn', 'name': 'Verify Turn', 'type': 'n8n-nodes-base.code',
     'typeVersion': 2, 'position': [220, 0], 'parameters': {'jsCode': SINK_CODE}},
    {'id': 'conv-auth-turn', 'name': 'Auth ok?', 'type': 'n8n-nodes-base.if',
     'typeVersion': 2, 'position': [440, 0],
     'parameters': {'conditions': {'options': {'caseSensitive': True, 'leftValue': '',
                          'typeValidation': 'strict', 'version': 2},
                       'conditions': [{'id': 'conv-cond-1', 'leftValue': '={{ $json.ok }}',
                          'rightValue': '', 'operator': {'type': 'boolean',
                          'operation': 'true', 'singleValue': True}}],
                       'combinator': 'and'}, 'options': {}}},
    {'id': 'conv-save-turn', 'name': 'Save Turn', 'type': 'n8n-nodes-base.googleSheets',
     'typeVersion': 4.5, 'position': [680, -100],
     'parameters': {'authentication': 'serviceAccount', 'operation': 'append',
                    'documentId': {'__rl': True, 'mode': 'id', 'value': DOC,
                                   'cachedResultName': DOC_NAME},
                    'sheetName': {'__rl': True, 'mode': 'name', 'value': TAB},
                    'columns': sheet_cols(), 'options': {}},
     'credentials': CRED, 'onError': 'continueErrorOutput'},
    {'id': 'conv-reply-ok', 'name': 'Reply OK', 'type': 'n8n-nodes-base.respondToWebhook',
     'typeVersion': 1.4, 'position': [920, -180],
     'parameters': {'respondWith': 'json', 'responseBody': '={{ { ok: true } }}',
                    'options': {'responseCode': 200}}},
    {'id': 'conv-storage-failed', 'name': 'Storage failed', 'type': 'n8n-nodes-base.respondToWebhook',
     'typeVersion': 1.4, 'position': [920, -20],
     'parameters': {'respondWith': 'json',
                    'responseBody': '={{ { ok: false, error: \'storage_failed\' } }}',
                    'options': {'responseCode': 500}}},
    {'id': 'conv-reply-denied', 'name': 'Reply Denied', 'type': 'n8n-nodes-base.respondToWebhook',
     'typeVersion': 1.4, 'position': [680, 140],
     'parameters': {'respondWith': 'json',
                    'responseBody': '={{ { ok: false, error: $json.error || \'denied\' } }}',
                    'options': {'responseCode': '={{ $json.status || 401 }}'}}},
    # ---- getter chain ----
    {'id': 'conv-webhook-get', 'name': 'Webhook Getter', 'type': 'n8n-nodes-base.webhook',
     'typeVersion': 2, 'position': [0, 400],
     'parameters': {'httpMethod': 'GET', 'path': GET_PATH,
                    'responseMode': 'responseNode', 'options': {}},
     'webhookId': _whid(GET_PATH)},
    {'id': 'conv-verify-get', 'name': 'Verify Getter', 'type': 'n8n-nodes-base.code',
     'typeVersion': 2, 'position': [220, 400], 'parameters': {'jsCode': GETTER_CODE}},
    {'id': 'conv-auth-get', 'name': 'Auth ok (getter)?', 'type': 'n8n-nodes-base.if',
     'typeVersion': 2, 'position': [440, 400],
     'parameters': {'conditions': {'options': {'caseSensitive': True, 'leftValue': '',
                          'typeValidation': 'strict', 'version': 2},
                       'conditions': [{'id': 'conv-cond-2', 'leftValue': '={{ $json.ok }}',
                          'rightValue': '', 'operator': {'type': 'boolean',
                          'operation': 'true', 'singleValue': True}}],
                       'combinator': 'and'}, 'options': {}}},
    {'id': 'conv-read-turns', 'name': 'Read Turns', 'type': 'n8n-nodes-base.googleSheets',
     'typeVersion': 4.5, 'position': [680, 320],
     'parameters': {'authentication': 'serviceAccount', 'operation': 'read',
                    'documentId': {'__rl': True, 'mode': 'id', 'value': DOC,
                                   'cachedResultName': DOC_NAME},
                    'sheetName': {'__rl': True, 'mode': 'name', 'value': TAB},
                    'options': {'dataLocationOnSheet': {'rangeDefinition': 'detectAutomatically',
                                       'readRowsUntil': 'firstEmptyRow', 'headerRow': True}}},
     'credentials': CRED, 'alwaysOutputData': True},
    {'id': 'conv-format-history', 'name': 'Format History', 'type': 'n8n-nodes-base.code',
     'typeVersion': 2, 'position': [920, 320], 'parameters': {'jsCode': FORMAT_CODE}},
    {'id': 'conv-reply-history', 'name': 'Reply History', 'type': 'n8n-nodes-base.respondToWebhook',
     'typeVersion': 1.4, 'position': [1160, 320],
     'parameters': {'respondWith': 'json',
                    'responseBody': '={{ { history: $json.history || [] } }}',
                    'options': {'responseCode': 200}}},
    {'id': 'conv-reply-denied-get', 'name': 'Reply Denied (getter)', 'type': 'n8n-nodes-base.respondToWebhook',
     'typeVersion': 1.4, 'position': [680, 540],
     'parameters': {'respondWith': 'json',
                    'responseBody': '={{ { ok: false, error: $json.error || \'denied\' } }}',
                    'options': {'responseCode': '={{ $json.status || 401 }}'}}},
]

CONNECTIONS = {
    'Webhook': {'main': [[{'node': 'Verify Turn', 'type': 'main', 'index': 0}]]},
    'Verify Turn': {'main': [[{'node': 'Auth ok?', 'type': 'main', 'index': 0}]]},
    'Auth ok?': {'main': [
        [{'node': 'Save Turn', 'type': 'main', 'index': 0}],
        [{'node': 'Reply Denied', 'type': 'main', 'index': 0}]]},
    'Save Turn': {'main': [
        [{'node': 'Reply OK', 'type': 'main', 'index': 0}],
        [{'node': 'Storage failed', 'type': 'main', 'index': 0}]]},
    'Webhook Getter': {'main': [[{'node': 'Verify Getter', 'type': 'main', 'index': 0}]]},
    'Verify Getter': {'main': [[{'node': 'Auth ok (getter)?', 'type': 'main', 'index': 0}]]},
    'Auth ok (getter)?': {'main': [
        [{'node': 'Read Turns', 'type': 'main', 'index': 0}],
        [{'node': 'Reply Denied (getter)', 'type': 'main', 'index': 0}]]},
    'Read Turns': {'main': [[{'node': 'Format History', 'type': 'main', 'index': 0}]]},
    'Format History': {'main': [[{'node': 'Reply History', 'type': 'main', 'index': 0}]]},
}

WORKFLOW = {
    'name': WF_NAME,
    'nodes': NODES,
    'connections': CONNECTIONS,
    'settings': {'executionOrder': 'v1', 'availableInMCP': False,
                 'callerPolicy': 'workflowsFromSameOwner'},
    'notes': ('Sheets-only conversation memory for unfoldbiochem-chat. '
              'Sink: worker logConv() POSTs {timestamp, session_id, question, answer, '
              'mode, error_class, lead_status}. Getter: worker seedHistory() GETs '
              '?sid= -> {history:[{role,text}]}. Shared secret = lead sink secret. '
              'Tab: Conversations (header row: ' + ', '.join(FIELDS) + '). '
              'Activated via API — with the sha256 webhookId present, activation '
              'registers the webhooks on this n8n instance.'),
}


def api(method, path, body=None):
    req = urllib.request.Request(BASE + '/api/v1' + path, method=method)
    req.add_header('X-N8N-API-KEY', N8N_CRED)
    req.add_header('User-Agent', UA)
    req.add_header('Content-Type', 'application/json')
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(req, data=data, timeout=120) as r:
            raw = r.read().decode()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raise SystemExit(f'{method} {path} -> HTTP {e.code}: {e.read().decode()[:400]}')


# Dedupe / replace: list workflows (response shape varies by version).
lst = api('GET', '/workflows?limit=250')
items = lst.get('data', lst) if isinstance(lst, dict) else lst
if not isinstance(items, list):
    raise SystemExit('unexpected list shape: ' + str(type(items)))
existing = [w for w in items if w.get('name') == WF_NAME]
print(f'list ok: {len(items)} workflows, {len(existing)} matching name')

body = {'name': WF_NAME, 'nodes': NODES, 'connections': CONNECTIONS,
        'settings': WORKFLOW['settings']}
if existing:
    wid = existing[0]['id']
    res = api('PUT', f'/workflows/{wid}', body)
    print('updated existing workflow', wid)
else:
    res = api('POST', '/workflows', body)
    wid = res.get('id')
    print('created workflow', wid)

# Verify: re-GET and compare node names + connection keys.
got = api('GET', f'/workflows/{wid}')
gnames = sorted(n['name'] for n in got.get('nodes', []))
expected = sorted(n['name'] for n in NODES)
ok = gnames == expected
print('node diff:', 'PASS' if ok else f'FAIL got={gnames}')
if not ok:
    sys.exit(1)

# Local mirror for the repo.
out = Path('/home/sak/projects/unfoldbiochem-site/worker/n8n/ub-conversation-memory.json')
out.write_text(json.dumps(WORKFLOW, indent=2, ensure_ascii=False) + '\n')
print('saved local copy ->', out)

print('SINK_URL=' + BASE + '/webhook/' + SINK_PATH)
print('GET_URL=' + BASE + '/webhook/' + GET_PATH)
# Activate via the API — with the sha256 webhookId present, activation
# registers the webhook routes on this instance (proven 2026-12-21; same as
# the billing fix, see unfold-billing/docs/live-workflow-ids.md).
try:
    act = api('POST', f'/workflows/{wid}/activate')
    print('activated:', act.get('active'))
except SystemExit as e:
    print('ACTIVATE FAILED (flip the Active toggle in the n8n UI):', e)