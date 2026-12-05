# opencode v2.4.5 headless HTTP reference (for Domain A)

Derived from reading the source (packages/protocol/src/groups/*, packages/schema/src/*, packages/core/src/variant.ts, packages/server/src/*). Not yet exercised live — verify with one curl each before relying on a field.

KEY FACTS
- The prompt call takes NO model. Model + agent + effort ("variant") are set on the SESSION (at create, or via a separate call).
- The prompt call is NOT blocking. It returns once queued; wait via /wait or the event stream, then read messages.

## 1. Start + auth
- From repo root: `bun run dev serve --port 4096` (root `dev` script = `bun run --cwd packages/cli src/index.ts`). Installed binary: `opencode serve --port 4096`.
- Flags: `--hostname`, `--port`, `--cors <origin>` (repeatable). Default host 127.0.0.1; pass `--port 4096` explicitly (otherwise it may hop ports).
- Password env: `OPENCODE_PASSWORD` (fallback `OPENCODE_SERVER_PASSWORD`). If unset, a random one is printed as `server password <pw>`.
- Auth = HTTP Basic, username `opencode`: httpx `auth=("opencode", pw)`. Also `?auth_token=<base64(opencode:pw)>`.
- CORS defaults allow http://localhost:* and 127.0.0.1:* (browser only; Python needs none).
- Env: `OPENCODE_CONFIG_CONTENT` (inline JSON config), `OPENCODE_DISABLE_MODELS_FETCH`.

```bash
OPENCODE_PASSWORD=secret bun run dev serve --port 4096
B="http://127.0.0.1:4096"; A="-u opencode:secret"
```

## 2. Create session
`POST /api/session` — all fields optional:
`{id, parentID, title, agent, model: {id, providerID, variant?}, location: {directory: "/abs/path"}, metadata, permissions: [{action, resource, effect: "allow"|"deny"|"ask"}]}`
Response `{"data": Session.Info}`; session id = `data.id` (`ses_…`). Default agent `build`; `GET /api/agent` lists agents.

```bash
curl -s $A -X POST $B/api/session -H 'content-type: application/json' -d '{
  "title":"worker-1","agent":"build",
  "model":{"providerID":"anthropic","id":"claude-haiku-5-5","variant":"low"},
  "location":{"directory":"/abs/project"},
  "permissions":[{"action":"*","resource":"*","effect":"allow"}]}'
```
(`*` wildcard in permissions unconfirmed — if a run stalls, answer `permission.asked` events: `POST /api/session/:id/permission/:requestID/reply {"decision":"always"}`.)

## 3. Prompt / model / effort
- `POST /api/session/:id/prompt` body `{text, files?, agents?, skills?, metadata?, id?, delivery?: "steer"|"queue", resume?}` → `{"data": SessionInbox.User}` immediately.
- Change model/effort: `POST /api/session/:id/model` `{"model":{"providerID":"anthropic","id":"claude-opus-5-5","variant":"high"}}` → 204.
- Change agent: `POST /api/session/:id/agent` `{"agent":"build"}` → 204.
- Effort = `model.variant`. For Claude ≥5 adaptive models: `low|medium|high|xhigh|max`. Read real list from `GET /api/model` → `variants[].id`. Omitting variant = provider default. "Reasoning off" for workers: use `variant:"low"` (thinking cannot be disabled on Claude 5.x models).
- Wait: `POST /api/experimental/session/:id/wait` → 204 when idle.
- Read reply: `GET /api/session/:id/message?type=assistant&order=desc&limit=1` → `data[0].content[]` items with `type=="text"` (`.text`), plus `tokens`, `cost`, `finish`. One turn may produce several assistant messages (one per tool step) — fetch more (`limit=50`, order asc) and join text if needed.

## 4. Event stream (SSE)
- `GET /api/event` (optional repeated `?types=a&types=b`). Frames `data: <json>\n\n`; `: heartbeat` every 15 s; first event `server.connected`.
- Envelope `{id, created, type, data, location?, metadata?, durable?}`. Session id is `data.sessionID` on every `session.*` event.
- Usage: `session.step.ended` → `data.{sessionID, assistantMessageID, finish, cost, tokens}`, `tokens = {input, output, reasoning, cache: {read, write}}` (per model call — accumulate). `session.usage.updated` → running session totals `{cost, tokens}`. `session.step.failed` may carry tokens.
- Text: `session.text.delta` → `data.{sessionID, assistantMessageID, ordinal, delta}`; `session.text.ended` → `data.text` (full block). Also `session.reasoning.*`, `session.tool.*` (tool events ⇒ map to node status "coding").
- Busy/idle: `session.execution.started` (busy) / `.succeeded` / `.failed` (`data.error`) / `.interrupted`. (`session.status` exists in schema but isn't emitted — don't rely on it.)

```bash
curl -sN $A "$B/api/event?types=session.step.ended&types=session.text.ended&types=session.execution.started&types=session.execution.succeeded&types=session.execution.failed&types=permission.asked"
```

## 5. Models + credentials
- `GET /api/model` (chat models: `id, modelID, providerID, name, variants[{id}], enabled, status, limit`), `GET /api/model/default`, `GET /api/provider`, `GET /api/provider/anthropic`. Use `id` for `Model.Ref.id` (check against `modelID`).
- Anthropic key: `ANTHROPIC_API_KEY` in the server's env, or `POST /api/integration/anthropic/connect/key {"key":"sk-ant-..."}`.
- If models.dev doesn't list claude-opus-5-5 / claude-haiku-5-5 / claude-fable-5-2, define them via `OPENCODE_CONFIG_CONTENT` provider.models config, or fall back to whatever newest Opus/Haiku the server lists (log the substitution).

```bash
curl -s $A $B/api/model | jq '.data[]|select(.providerID=="anthropic")|{id,modelID,variants:[.variants[].id]}'
```
