OPENCODE HEADLESS API REFERENCE (for a Python/httpx engine)

Sources: packages/protocol/src/groups/*.ts, packages/schema/src/*.ts, packages/server/src, packages/cli/src,
packages/core/src/plugin/provider/claude-agent. Everything below is read from source; nothing was executed.
Items marked UNCERTAIN were not verifiable statically.

1. START THE SERVER AND AUTH

Dev (from repo root, root package.json "dev" = bun run --cwd packages/cli src/index.ts):
  OPENCODE_PASSWORD=secret bun run dev serve --hostname 127.0.0.1 --port 4096
Installed binary: OPENCODE_PASSWORD=secret opencode serve --port 4096
Flags (packages/cli/src/commands/commands.ts): --hostname, --port, --cors <origin> (repeatable),
--service, --stdio (--stdio prints {"url": ...} as JSON).
Defaults: host 127.0.0.1. Port: if --port omitted, binds 4096 and walks up (4097...) if in use.
Stdout prints "server listening on http://host:port". Parse it if you let the port float; pass --port to pin it.

Auth (packages/server/src/middleware/authorization.ts, auth.ts):
  - HTTP Basic, username is always "opencode", password = OPENCODE_PASSWORD (legacy OPENCODE_SERVER_PASSWORD also read).
  - If no env password is set, a random one is generated and printed as "server password <pw>". Always set it.
  - Also accepted: query param ?auth_token=<base64("opencode:password")>.
  - httpx: auth=("opencode", pw). Missing/wrong gives 401 {"_tag":"UnauthorizedError"}.

Project directory (packages/server/src/location.ts requestRef), per request, in priority order:
  1. query param location[directory]=/abs/path
  2. header x-opencode-directory: /abs/path (URL-encoded allowed)
  3. server process cwd
Session creation also takes body field location.directory (see step 2). Existing sessions remember their location.
Endpoints that take LocationQuery (provider/model/agent lists) use the query param form.
UNCERTAIN: whether the header is honored on every route; use the query param on GETs to be safe.

Health: GET /api/info

2. CREATE A SESSION

POST /api/session
Body (all optional): {"id","parentID","title","agent","model":{"providerID","id","variant"},
  "location":{"directory":"/abs/path"},"metadata":{},"permissions":[...]}
Response: {"data": {...Session.Info}}; session id is data.id (string starting "ses_").

  curl -u opencode:secret -X POST localhost:4096/api/session -H 'content-type: application/json' \
    -d '{"title":"task-1","agent":"build","location":{"directory":"/abs/repo"},
         "model":{"providerID":"claude-agent","id":"opus","variant":"high"}}'

Model/agent/variant are set at session creation, NOT in the prompt body. To change later:
  POST /api/session/:id/model  body {"model":{"providerID","id","variant"}}   (204)
  POST /api/session/:id/agent  body {"agent":"plan"}                          (204)
Default agent id is "build". List agents: GET /api/agent (response {"location","data":[Agent.Info]}).

3. SEND A PROMPT

POST /api/session/:sessionID/prompt
Body: {"text":"...", "id"?: msgID (idempotency), "files"?:[{"uri","name"?}], "agents"?, "skills"?,
       "metadata"?:{}, "delivery"?, "resume"?: false to queue without starting}
Response: {"data": SessionInbox.User}. Returns once queued, NOT when the agent finishes.
There is no model/agent/effort field on the prompt. A model reference is {providerID, id, variant?}
(string form "provider/model#variant" exists in Model.Ref.parse, but the API takes the object).
Effort = the model's variant id; valid variants come from the model's `variants` list (step 4).

  curl -u opencode:secret -X POST localhost:4096/api/session/$SID/prompt \
    -H 'content-type: application/json' -d '{"text":"Fix the failing test"}'

Related: POST /api/session/:id/interrupt (stop), POST /api/session/:id/command, GET /api/session/:id.

4. CLAUDE-AGENT PROVIDER (runs through local Claude Code login, no API key)

  - providerID: "claude-agent" (packages/schema/src/provider.ts). Display name "Claude Agent".
  - Built-in plugin id opencode.provider.claude-agent, registered in packages/core/src/plugin/provider.ts,
    activation "auto". No config key, env var or flag in packages/schema/src/config/flag.ts gates it.
  - Requirements: the `claude` binary installed and logged in (`claude auth login`). The plugin never sees a token.
    Skipped on remote environments. Integration method id "claude-login" (type external).
    Missing/unauthenticated state shows as a "needs_auth" connection status on the integration.
  - Optional per-provider settings (provider config): settings.configDir (Claude config dir), plus
    connection env such as ANTHROPIC_BASE_URL via settings/headers/body. See ClaudeQueryOptions.connectionEnv.
  - Model IDs are NOT hardcoded. They come from Claude Code's own model probe (ClaudeProbe.models[].value),
    e.g. aliases like "opus", "sonnet", "haiku" or full ids; "default" is filtered out. The list is cached in
    plugin storage key "models", so it may be empty until the first probe finishes after startup
    (provider.ts triggers a refresh when the list is empty and the integration is connected).
    Tests reference "fable-5-2" and "fable-5-2[1m]" ids, so a fable id appears only if your Claude Code login
    lists it. UNCERTAIN: confirm at startup via the model list; do not assume "claude-fable-5-2".
  - Deprecated/old ids are kept with status "deprecated" (still runnable, hidden from pickers). Check `status`.
  - Effort: supported. Each model's `variants` = the probe's supportedEffortLevels, each {id: effort,
    settings:{effort}}. Valid efforts: low, medium, high, xhigh, max (language-model rejects others).
    Per model, only the levels it advertises are present; use that list. Pass as model.variant.
  - Verify at startup:
      GET /api/provider?location[directory]=/abs/repo       -> {"location","data":[Provider.Info]} look for id "claude-agent"
      GET /api/model?location[directory]=/abs/repo          -> {"location","data":[Model.Info]} (chat models by default)
    Model.Info fields: id, modelID, providerID, name, variants[{id,settings}], status, enabled, limit{context,output},
    cost[], capabilities. Filter providerID=="claude-agent", enabled true, then check wanted id and variant exist.
    Retry for ~30s if the list is empty (probe not finished).
      curl -u opencode:secret 'localhost:4096/api/model?location%5Bdirectory%5D=/abs/repo'
    GET /api/model/default returns the default model.
  - claude-agent runs its own tools via the Claude Code SDK process per session; cost is not priced for subscriptions.

5. EVENTS AND COMPLETION

SSE: GET /api/event[?types=a&types=b] (Accept: text/event-stream). Global across all sessions/locations.
First event is {"type":"server.connected","data":{"stream":"..."}}. Volatile: slow consumers are dropped and
events during a disconnect are lost, so subscribe BEFORE prompting and reconcile via GET messages.
Envelope (each SSE `data:` line is JSON): {"id","created":<ms>,"type","location":{"directory"},"metadata"?,"data":{...}}
Almost all session events have data.sessionID; filter on it.

(a) status:
  session.status          data {sessionID, status:{type:"busy"|"idle"|"retry", ...retry has attempt,message,next}} (ephemeral)
  session.idle            data {sessionID} (deprecated, ephemeral)
  session.execution.started | .succeeded | .failed {error} | .interrupted {reason}   (durable, data {sessionID,...})
  Done = session.execution.succeeded; error = session.execution.failed; also session.step.failed.
(b) usage:
  session.step.ended      data {sessionID, assistantMessageID, finish, cost, tokens}  (per model step)
  session.usage.updated   data {sessionID, cost, tokens}  (ephemeral, running total)
  session.usage.recorded  data {sessionID, source:"title"|"compaction"|"generate", cost, tokens}
  tokens = {"input","output","reasoning","cache":{"read","write"}}
(c) text:
  session.text.delta      data {sessionID, assistantMessageID, ordinal, delta}  (ephemeral stream fragments)
  session.text.ended      data {sessionID, assistantMessageID, ordinal, text}   (full text of a part)
  Also session.reasoning.*, session.tool.called/success/failed, session.step.started {model, agent}.

  curl -N -u opencode:secret localhost:4096/api/event

Wait for completion (simplest, blocking): POST /api/experimental/session/:id/wait -> 204 when the agent stops
running in this server process (returns at once if idle; experimental). Race: call after the prompt returns.
Preferred robust pattern: stream /api/event, wait for session.execution.succeeded|failed|interrupted for the sid.

Read results: GET /api/session/:id/message?order=asc|desc&limit=1..200&cursor=...&type=assistant
  Response {"data":[Message...], "cursor":{"next"?,"previous"?}}. Each message has "type" (user, assistant, synthetic,
  compaction, ...). Assistant message fields: id, type:"assistant", agent, model{providerID,id,variant},
  content:[{type:"text",text}|{type:"reasoning",text}|{type:"tool",...}], finish, cost, tokens{input,output,reasoning,
  cache{read,write}}, error?, time{created,completed}. One run can create several assistant messages (one per step).
  Final text: newest assistant message, join content items with type=="text".
  curl -u opencode:secret 'localhost:4096/api/session/'$SID'/message?order=desc&type=assistant&limit=1'
  Single message: GET /api/session/:id/message/:messageID.

MINIMAL PYTHON FLOW
  c = httpx.Client(base_url=URL, auth=("opencode", PW), timeout=None)
  sid = c.post("/api/session", json={"location":{"directory":d},"model":{"providerID":"claude-agent","id":m,"variant":e}}).json()["data"]["id"]
  (open SSE stream first), c.post(f"/api/session/{sid}/prompt", json={"text":t}); wait for session.execution.*;
  c.get(f"/api/session/{sid}/message", params={"order":"desc","type":"assistant","limit":1}).

Machine-readable spec: the server exposes OpenAPI (operation ids like session.create, session.prompt);
`opencode api <operationID|METHOD path>` calls a running server. UNCERTAIN: exact OpenAPI doc URL (likely /doc or /openapi.json).
