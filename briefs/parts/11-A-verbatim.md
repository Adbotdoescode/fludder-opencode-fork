DOMAIN A: DELEGATION ENGINE (Python, driving the opencode harness)
Lead: Opus 5.5, high effort. Workers: Haiku. Directory: engine/ only.

This is the required Python portion of the project (it earns the workshop points), so it must stay real Python, not a shim. It does not reimplement an agent harness. It orchestrates opencode's harness over HTTP.

1. Build a FastAPI and uvicorn app that implements every endpoint and event in SHARED CONTRACTS. Use httpx for calls to opencode serve. Dependencies go in a pyproject.toml or requirements.txt. Add a one-line run script: python -m engine. Read the opencode server URL and password from environment variables.

2. Orchestrator. Every node in the tree is one opencode session, created and prompted through the opencode server API (see briefs/opencode-api.md):

   • Delegator session: anthropic/claude-opus-5-5, high effort. It returns a JSON plan with at least 3 domains, each with a title, summary, size and tasks.
   • One session per domain lead: Opus, high effort for large domains and medium for small ones. Run these concurrently with asyncio.
   • Each lead returns a list of concrete coding tasks. Each task becomes a worker session on anthropic/claude-haiku-5-5 with reasoning off and the lead's exact instructions as its prompt.
   • If a lead reports a blocker, one anthropic/claude-fable-5-2 session handles only that problem, and its result goes back through the delegator to the owning domain.
   Subscribe once to opencode's SSE event stream and map session id to node id. Emit node_status, usage (including a rolling tokensPerSec) and log events from it.

3. Write water.py with the WATER AND COST MODEL above, producing a water event after each usage update.

4. Replay mode: write every event of a live run to fixtures/<runId>.jsonl with timestamps. Also check in a hand-written fixtures/demo-run.jsonl (about 1 delegator, 4 domains, 2 to 4 workers each, one escalation, about 3 minutes long) so the demo works offline and costs no tokens. The replay endpoint plays it back.

5. Your single check: start the server, curl POST /runs in replay mode, read the SSE stream for a few seconds, confirm it parses, and stop. If opencode serve and Anthropic credentials are available, also make one tiny live run with a 1-line prompt.
