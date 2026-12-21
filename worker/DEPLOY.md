# Deploying the chat Worker

`wrangler deploy` (v4.176.x) fails with error 6003/6111 "Invalid format for
Authorization header" against scoped API tokens (`cfat_*`) that curl accepts.
Use the REST API directly instead:

```bash
tok='<CLOUDFLARE_API_TOKEN>'            # Workers Scripts: Edit permission
acc='b64e29dc21913539f32e1df057f5e95d'  # Saifdkhan2000@gmail.com account
cd worker && curl -s -X PUT \
  "https://api.cloudflare.com/client/v4/accounts/$acc/workers/scripts/unfoldbiochem-chat" \
  -H "Authorization: Bearer $tok" \
  --form-string 'metadata={"main_module":"worker.js","compatibility_date":"2024-11-01","bindings":[{"type":"kv_namespace","name":"UB_RL","namespace_id":"b99f74ef9e3740a9bb0ae274bde18c75"}]}' \
  -F 'worker.js=@src/worker.js;type=application/javascript+module;filename=worker.js' \
  -F 'kb.js=@src/kb.js;type=application/javascript+module;filename=kb.js' \
  -F 'retrieve.js=@src/retrieve.js;type=application/javascript+module;filename=retrieve.js'
```

Notes:
- Every module part needs `type=application/javascript+module` or the API
  rejects it with 10021 "Main module must be an ES module".
- Secrets (GROQ_API_KEY, LEAD_WEBHOOK_URL, LEAD_WEBHOOK_SECRET, CONV_*) live
  on the script and survive uploads — never include them in metadata.
- The `/user/tokens/verify` endpoint returns a bogus "Invalid API Token" for
  scoped tokens; validate with `GET /client/v4/accounts` instead.
- Verify after deploy: `GET https://unfoldbiochem-chat.saifdkhan2000.workers.dev/health`
  then `node test/mock-groq-test.mjs` (26 tests) for logic regressions.