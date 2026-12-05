"""Generate engine/fixtures/demo-small.jsonl: a right-sized replay for short prompts.

1 delegator (Opus) -> 1 domain lead (Opus, medium) -> 2 Haiku workers. ~150 s in the file (~50 s on screen at 3x).
Run: engine/.venv/bin/python -m engine.tools.make_small_demo
"""
import json

from engine import config
from engine.water import WaterMeter

NODES = [
    # id, parent, role, model, effort, title, summary, start, end, (in, out, cache_read, cache_write)
    ("delegator", None, "delegator", "claude-opus-5-5", "high", "Delegator", "Sizes the project and plans the smallest tree that fits", 1, 40, (18000, 2600, 9000, 4000)),
    ("d1", "delegator", "domain", "claude-opus-5-5", "medium", "Project scaffold", "Domain 1: project scaffold, entry point and README", 14, 120, (22000, 3400, 12000, 5000)),
    ("d1w1", "d1", "worker", "claude-haiku-5-5", "low", "Create project files", "Worker: package manifest, entry point and folder layout", 30, 95, (26000, 9000, 14000, 6000)),
    ("d1w2", "d1", "worker", "claude-haiku-5-5", "low", "Write README", "Worker: README with setup and run steps", 38, 105, (15000, 5200, 8000, 3000)),
]
LOGS = [
    (3, "delegator", "Scanning the project folder"),
    (9, "delegator", "Sized as SMALL: 1 domain, 2 workers — skipping a big tree saves water"),
    (20, "d1", "Splitting the scaffold into two worker tasks"),
    (45, "d1w1", "Writing package manifest and entry point"),
    (60, "d1w2", "Drafting README"),
    (100, "d1", "Both workers reported back; checking the result"),
    (125, "delegator", "Done: project scaffold ready"),
]


def main() -> None:
    events: list[tuple[float, dict]] = [(0, {"type": "run_started", "runId": "demo", "prompt": "make a project", "startedAt": 0})]
    for node_id, parent, role, model, effort, title, summary, start, end, alloc in NODES:
        events.append((start, {"type": "node_added", "id": node_id, "parentId": parent, "role": role, "model": model, "effort": effort, "title": title, "summary": summary}))
        events.append((start + 0.5, {"type": "node_status", "id": node_id, "status": "thinking"}))
        if role == "worker":
            events.append((start + 6, {"type": "node_status", "id": node_id, "status": "coding"}))
        steps = max(1, int((end - start) / 3))
        for i in range(1, steps + 1):
            f = i / steps
            out_so_far = alloc[1] * f
            events.append((start + i * 3, {
                "type": "usage", "id": node_id,
                "inputTokens": int(alloc[0] * f), "outputTokens": int(out_so_far),
                "cacheReadTokens": int(alloc[2] * f), "cacheWriteTokens": int(alloc[3] * f),
                "tokensPerSec": round(alloc[1] / (end - start), 1),
            }))
        events.append((end, {"type": "node_status", "id": node_id, "status": "done"}))
    events += [(t, {"type": "log", "id": i, "text": text}) for t, i, text in LOGS]
    events.append((150, {"type": "run_done", "runId": "demo", "durationMs": 150000}))
    events.sort(key=lambda item: item[0])

    meter = WaterMeter()
    lines: list[dict] = []
    for t, event in events:
        lines.append({"t": t, "event": event})
        if event["type"] == "node_added":
            meter.set_model(event["id"], event["model"])
        if event["type"] == "usage":
            lines.append({"t": t, "event": meter.apply_usage(event)})
    path = config.FIXTURES_DIR / "demo-small.jsonl"
    path.write_text("\n".join(json.dumps(line) for line in lines) + "\n")
    print(f"wrote {path} ({len(lines)} lines, {meter.water_event()['totalMl'] / 1000:.2f} L)")


if __name__ == "__main__":
    main()
