import json
import random

from engine import config
from engine.water import WaterMeter

PROMPT = "Build a solar-powered school energy dashboard: Rust sensor ingest, Python forecasting API, SolidJS web UI, and a deploy pipeline for the board's servers."
OPUS = "claude-opus-5-5"
HAIKU = "claude-haiku-5-5"
FABLE = "claude-fable-5-2"
ALLOC_KEYS = ("inputTokens", "outputTokens", "cacheReadTokens", "cacheWriteTokens")
LARGE = (60000, 160000, 60000, 20000)
MEDIUM = (50000, 120000, 50000, 15000)
DELEGATOR_ALLOC = (40000, 50000, 40000, 15000)
WORKER_ALLOC = (30000, 70000, 30000, 8000)
ESCALATION_ALLOC = (30000, 60000, 30000, 10000)

DOMAINS = [
    ("d1", "Sensor ingest", "high", LARGE, 33, "Domain 1: Sensor ingest, Rust service reading inverter and meter data"),
    ("d2", "Forecasting API", "high", LARGE, 34, "Domain 2: Forecasting API, Python model predicting solar output"),
    ("d3", "Web dashboard", "medium", MEDIUM, 35, "Domain 3: Web dashboard, SolidJS charts for students and staff"),
    ("d4", "Deploy pipeline", "medium", MEDIUM, 36, "Domain 4: Deploy pipeline, containers and scripts for board servers"),
]
WORKER_TASKS = {
    "d1": ["Parse Modbus frames", "Write SQLite sink", "Inverter poller", "Meter CSV backfill"],
    "d2": ["Fit forecast model", "Serve forecast endpoint", "Feature engineering"],
    "d3": ["Chart component", "Student view layout", "Staff summary page"],
    "d4": ["Dockerfile", "Board server deploy script"],
}
LOG_LINES = {
    "delegator": [
        "Reading the project rundown",
        "Splitting the brief into 4 domains",
        "Checking domain plans against the budget",
        "Waiting on domain reports",
        "Reviewing escalations",
        "Merging domain outputs",
        "Run is on track",
    ],
    "domain": [
        "Splitting work into worker tasks",
        "Waiting for workers to report",
        "Reviewing worker output",
        "Collecting worker diffs",
        "Checking interfaces with sibling domains",
        "Integration pass started",
        "All workers reported",
    ],
    "worker": [
        "Wrote src/ingest/modbus.rs (142 lines)",
        "Reading project layout",
        "Running cargo check",
        "Updated Cargo.toml with serde and tokio",
        "Patching router config",
        "Generated Dockerfile (34 lines)",
        "Refactoring chart props",
        "Writing CSV export helper",
    ],
    "escalation": [
        "Reviewing blocker from Forecasting API",
        "Searching repo for historical weather data",
        "No historical weather data found in data/",
        "Recommending Environment Canada climate data",
        "Drafting a fix for the forecast model",
        "Fix ready for delegator review",
    ],
}

rng = random.Random(42)
events: list[tuple[float, dict]] = []
windows: list[tuple[str, str, float, float]] = []


def add(t: float, event: dict) -> None:
    events.append((t, event))


def smooth(x: float) -> float:
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


def ramp(start: float, end: float, peak: float = 1.0):
    def curve(t: float) -> float:
        return peak * smooth((t - start) / (end - start))

    return curve


def domain_curve(start: float, end: float):
    def curve(t: float) -> float:
        if t <= 85:
            return 0.7 * smooth((t - start) / (85 - start))
        return 0.7 + 0.3 * smooth((t - 85) / (end - 85))

    return curve


def emit_usage(node_id: str, start: float, end: float, alloc: tuple, curve) -> None:
    times = [start]
    t = start
    while True:
        t += rng.uniform(2, 4)
        if t >= end:
            break
        times.append(t)
    times.append(end)
    prev_f = 0.0
    prev_out = 0
    prev_t = None
    for tt in times:
        if tt == end:
            f = curve(end)
        else:
            f = min(1.0, max(prev_f, curve(tt) + rng.uniform(-0.01, 0.01)))
        counts = {k: int(round(a * f)) for k, a in zip(ALLOC_KEYS, alloc)}
        if prev_t is None or tt == end:
            tps = 0.0
        else:
            tps = round((counts["outputTokens"] - prev_out) / (tt - prev_t), 1)
        add(tt, {"type": "usage", "id": node_id, **counts, "tokensPerSec": tps})
        prev_f = f
        prev_out = counts["outputTokens"]
        prev_t = tt


add(0.0, {"type": "run_started", "runId": "demo", "prompt": PROMPT, "startedAt": 0})

# Delegator
add(0.5, {"type": "node_added", "id": "delegator", "parentId": None, "role": "delegator", "model": OPUS, "effort": "high", "title": "Delegator", "summary": "Plans the run and splits it into domains"})
add(0.5, {"type": "node_status", "id": "delegator", "status": "queued"})
add(1.0, {"type": "node_status", "id": "delegator", "status": "thinking"})
emit_usage("delegator", 1.0, 32.0, DELEGATOR_ALLOC, ramp(1.0, 32.0, 0.6))
add(32.0, {"type": "node_status", "id": "delegator", "status": "done"})
windows.append(("delegator", "delegator", 0.5, 32.0))

# Domains and workers
add_times = iter(sorted(rng.uniform(86, 125) for _ in range(12)))
for domain_id, domain_title, effort, alloc, added, summary in DOMAINS:
    add(added, {"type": "node_added", "id": domain_id, "parentId": "delegator", "role": "domain", "model": OPUS, "effort": effort, "title": domain_title, "summary": summary})
    add(added, {"type": "node_status", "id": domain_id, "status": "queued"})
    add(added + 1, {"type": "node_status", "id": domain_id, "status": "thinking"})
    worker_done: list[float] = []
    tasks = WORKER_TASKS[domain_id]
    for index, task in enumerate(tasks):
        worker_id = f"{domain_id}w{index + 1}"
        t_add = next(add_times)
        t_think = t_add + rng.uniform(2, 5)
        t_code = t_think + rng.uniform(4, 10)
        if domain_id == "d2" and index == len(tasks) - 1:
            t_done = rng.uniform(405, 450)
        else:
            t_done = max(t_code + 60, rng.uniform(150, 330))
        factor = rng.uniform(0.7, 1.3)
        worker_alloc = tuple(round(x * factor) for x in WORKER_ALLOC)
        add(t_add, {"type": "node_added", "id": worker_id, "parentId": domain_id, "role": "worker", "model": HAIKU, "effort": "low", "title": task, "summary": f"Worker on {domain_title}: {task}"})
        add(t_add, {"type": "node_status", "id": worker_id, "status": "queued"})
        add(t_think, {"type": "node_status", "id": worker_id, "status": "thinking"})
        add(t_code, {"type": "node_status", "id": worker_id, "status": "coding"})
        emit_usage(worker_id, t_code, t_done, worker_alloc, ramp(t_code, t_done))
        add(t_done, {"type": "node_status", "id": worker_id, "status": "done"})
        windows.append((worker_id, "worker", t_add, t_done))
        worker_done.append(t_done)
    domain_done = max(worker_done) + rng.uniform(3, 8)
    emit_usage(domain_id, added + 1, domain_done, alloc, domain_curve(added + 1, domain_done))
    add(domain_done, {"type": "node_status", "id": domain_id, "status": "done"})
    windows.append((domain_id, "domain", added, domain_done))

# Escalation from Forecasting API
add(325.0, {"type": "node_added", "id": "d2esc", "parentId": "d2", "role": "escalation", "model": FABLE, "effort": "high", "title": "Escalation: Forecasting API", "summary": "Fable resolves a blocker: no historical weather data in the repo"})
add(325.0, {"type": "escalation", "fromId": "d2", "toId": "d2esc", "reason": "Forecast model needs historical weather data the repo does not have"})
add(326.0, {"type": "node_status", "id": "d2esc", "status": "thinking"})
emit_usage("d2esc", 326.0, 368.0, ESCALATION_ALLOC, ramp(326.0, 368.0))
add(368.0, {"type": "node_status", "id": "d2esc", "status": "done"})
windows.append(("d2esc", "escalation", 325.0, 368.0))
add(369.0, {"type": "escalation", "fromId": "d2esc", "toId": "delegator", "reason": "Use Environment Canada historical climate data, cache CSVs under data/"})
add(372.0, {"type": "node_status", "id": "delegator", "status": "thinking"})
add(372.0, {"type": "log", "id": "delegator", "text": "Relaying fix to Forecasting API: use Environment Canada climate data"})
emit_usage("delegator", 372.0, 380.0, DELEGATOR_ALLOC, lambda t: 0.6 + 0.4 * smooth((t - 372.0) / 8.0))
add(375.0, {"type": "escalation", "fromId": "delegator", "toId": "d2", "reason": "fix relayed"})
add(380.0, {"type": "node_status", "id": "delegator", "status": "done"})
windows.append(("delegator", "delegator", 372.0, 380.0))
add(535.0, {"type": "node_status", "id": "delegator", "status": "done", "note": "run complete"})

# Logs
t = 2.0
while t <= 530:
    active = [(node_id, role) for node_id, role, start, end in windows if start <= t <= end]
    if active:
        node_id, role = rng.choice(active)
        add(round(t, 3), {"type": "log", "id": node_id, "text": rng.choice(LOG_LINES[role])})
    t += rng.uniform(3, 6)

add(540.0, {"type": "run_done", "runId": "demo", "durationMs": 180000})

events.sort(key=lambda item: item[0])

# Water scaling: first pass measures the raw total, second pass writes the water events.
measure = WaterMeter()
for _, event in events:
    if event["type"] == "node_added":
        measure.set_model(event["id"], event["model"])
    if event["type"] == "usage":
        measure.apply_usage(event)
# demo ends just past the sustainable quota: puddles, storm, 80% warning, then over
scale = 1.04 * config.DAILY_BUDGET_ML / measure.water_event()["totalMl"]
for _, event in events:
    if event["type"] != "usage":
        continue
    for key in ALLOC_KEYS:
        event[key] = int(round(event[key] * scale))
    event["tokensPerSec"] = round(event["tokensPerSec"] * scale, 1)

meter = WaterMeter()
lines: list[dict] = []
for t, event in events:
    lines.append({"t": round(t, 3), "event": event})
    if event["type"] == "node_added":
        meter.set_model(event["id"], event["model"])
    if event["type"] == "usage":
        lines.append({"t": round(t, 3), "event": meter.apply_usage(event)})

config.FIXTURES_DIR.mkdir(parents=True, exist_ok=True)
config.DEMO_FIXTURE.write_text("".join(json.dumps(line) + "\n" for line in lines))

final = meter.water_event()
total_tokens = sum(sum(u[key] for key in ALLOC_KEYS) for u in meter.usage.values())
print(f"lines: {len(lines)}")
print(f"total tokens: {total_tokens}")
print(f"final totalMl: {final['totalMl']}")
print(f"savedMl: {final['savedMl']}")
print(f"scale: {scale:.6f}")
