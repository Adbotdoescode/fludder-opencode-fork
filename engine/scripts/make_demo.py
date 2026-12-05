"""Generate engine/fixtures/demo-run.jsonl.

Run from the repo root: python -m engine.scripts.make_demo
"""
from __future__ import annotations

import json
import random
from pathlib import Path

from engine.water import WaterMeter, node_ml, WEEKLY_BUDGET_ML

RUN_ID = "demo"
PROMPT = "Build a campus lost-and-found web app"
DURATION_MS = 180000
OUT_PATH = Path(__file__).resolve().parent.parent / "fixtures" / "demo-run.jsonl"

rng = random.Random(42)

OPUS = "claude-opus-5-5"
HAIKU = "claude-haiku-5-5"
FABLE = "claude-fable-5-2"

# Node table: id -> (parentId, role, model, effort, title, summary, start_ms, end_ms, target_tokens)
# Timing is per node: active span from thinking to done.
NODES = {
    "delegator": (None, "delegator", OPUS, "high", "Delegator",
                  "Plans the build and splits it into four domains", 800, 25000, 1_500_000),
    "d1": ("delegator", "domain", OPUS, "high", "Backend API",
           "Domain 1: Backend API, FastAPI service for items, claims and notifications", 15000, 170000, 1_300_000),
    "d2": ("delegator", "domain", OPUS, "high", "Frontend UI",
           "Domain 2: Frontend UI, report-an-item flow, search page and claim screens", 16500, 165000, 1_100_000),
    "d3": ("delegator", "domain", OPUS, "medium", "Data & search",
           "Domain 3: Data and search, Postgres schema, image tags and fuzzy matching", 18000, 172000, 1_000_000),
    "d4": ("delegator", "domain", OPUS, "medium", "Auth & deployment",
           "Domain 4: Auth and deployment, campus SSO login, Docker and hosting", 19500, 150000, 800_000),
    "d1w1": ("d1", "worker", HAIKU, "low", "Item CRUD endpoints", "Builds create, read, update and delete for lost items.", 0, 0, 0),
    "d1w2": ("d1", "worker", HAIKU, "low", "Photo upload", "Accepts item photos and stores them with size checks.", 0, 0, 0),
    "d1w3": ("d1", "worker", HAIKU, "low", "Claim workflow", "Lets a finder submit a claim that the owner can accept or reject.", 0, 0, 0),
    "d1w4": ("d1", "worker", HAIKU, "low", "Email notifications", "Sends an email when a claim or match is created.", 0, 0, 0),
    "d2w1": ("d2", "worker", HAIKU, "low", "Report form", "Builds the report-an-item form with photo and location fields.", 0, 0, 0),
    "d2w2": ("d2", "worker", HAIKU, "low", "Search results grid", "Renders search results as a filterable card grid.", 0, 0, 0),
    "d2w3": ("d2", "worker", HAIKU, "low", "Claim screen", "Shows the claim detail page with status and actions.", 0, 0, 0),
    "d3w1": ("d3", "worker", HAIKU, "low", "Schema & migrations", "Creates item, tag and claim tables with indexes.", 0, 0, 0),
    "d3w2": ("d3", "worker", HAIKU, "low", "Image tagging", "Attaches machine-generated tags to uploaded photos.", 0, 0, 0),
    "d3w3": ("d3", "worker", HAIKU, "low", "Fuzzy matcher", "Scores candidate matches between descriptions and tags.", 0, 0, 0),
    "d4w1": ("d4", "worker", HAIKU, "low", "SSO login", "Wires campus SSO into the session middleware.", 0, 0, 0),
    "d4w2": ("d4", "worker", HAIKU, "low", "Dockerfile & deploy", "Writes the Dockerfile and deploy script for hosting.", 0, 0, 0),
}

WORKER_TOKENS = (300_000, 1_200_000)
ESC_TARGET = 900_000
ESC_ID = "esc1"


def split_usage(total):
    cache_read = int(total * 0.62)
    inp = int(total * 0.22)
    cache_write = int(total * 0.06)
    output = total - cache_read - inp - cache_write
    return inp, output, cache_read, cache_write


def node_model(nid):
    if nid == ESC_ID:
        return FABLE
    return NODES[nid][2] if nid in NODES else HAIKU


def scale_factor(targets):
    total = 0.0
    for nid, (_, _, tokens) in targets.items():
        inp, out, cr, cw = split_usage(tokens)
        total += node_ml(node_model(nid), inp, out, cr, cw)
    return (0.85 * WEEKLY_BUDGET_ML) / total


def usage_events(nid, start, end, total):
    events = []
    t = start
    role = "escalation" if nid == ESC_ID else NODES[nid][1]
    lo, hi = {"worker": (40, 120), "escalation": (30, 70)}.get(role, (20, 60))
    tps_base = rng.uniform(lo, hi)
    while t < end:
        t += rng.randint(500, 1000)
        if t >= end:
            break
        frac = min(1.0, (t - start) / max(1, end - start))
        inp, out, cr, cw = split_usage(int(total * frac))
        tps = min(hi, max(lo, tps_base + rng.uniform(-8, 8)))
        tps_base = tps
        events.append((t, {"type": "usage", "id": nid, "inputTokens": inp, "outputTokens": out,
                           "cacheReadTokens": cr, "cacheWriteTokens": cw, "tokensPerSec": round(tps, 1)}))
    inp, out, cr, cw = split_usage(total)
    events.append((end, {"type": "usage", "id": nid, "inputTokens": inp, "outputTokens": out,
                         "cacheReadTokens": cr, "cacheWriteTokens": cw, "tokensPerSec": 0.0}))
    return events


def main():
    rows = []

    def add(t, event):
        rows.append((t, event))

    add(0, {"type": "run_started", "runId": RUN_ID, "prompt": PROMPT, "startedAt": 0})

    # Timing first: every node's active span runs from its "thinking" status to its "done" status.
    worker_end = {
        "d1w1": 92000, "d1w2": 110000, "d1w3": 128000, "d1w4": 158000,
        "d2w1": 96000, "d2w2": 118000, "d2w3": 140000,
        "d3w1": 100000, "d3w2": 112000, "d3w3": 165000,
        "d4w1": 105000, "d4w2": 120000,
    }
    domain_add = {"d1": 14000, "d2": 15500, "d3": 17000, "d4": 18500}
    workers_by_domain = {"d1": ["d1w1", "d1w2", "d1w3", "d1w4"], "d2": ["d2w1", "d2w2", "d2w3"],
                         "d3": ["d3w1", "d3w2", "d3w3"], "d4": ["d4w1", "d4w2"]}
    targets = {"delegator": (800, 25000, NODES["delegator"][8]), ESC_ID: (100200, 135000, ESC_TARGET)}
    worker_add = {}
    for did, wids in workers_by_domain.items():
        base = domain_add[did] + rng.randint(8000, 12000)
        for i, wid in enumerate(wids):
            worker_add[wid] = base + i * 1200
            targets[wid] = (worker_add[wid] + 1000, worker_end[wid], rng.randint(*WORKER_TOKENS))
        domain_done = max(worker_end[w] for w in wids) + rng.randint(3000, 6000)
        targets[did] = (domain_add[did] + 1000, domain_done, NODES[did][8])

    factor = scale_factor(targets)
    targets = {nid: (s, e, int(tok * factor)) for nid, (s, e, tok) in targets.items()}

    # Node creation and status events.
    add(200, {"type": "node_added", "id": "delegator", "parentId": None, "role": "delegator",
              "model": OPUS, "effort": "high", "title": "Delegator",
              "summary": "Plans the build and splits it into four domains"})
    add(200, {"type": "node_status", "id": "delegator", "status": "queued"})
    add(800, {"type": "node_status", "id": "delegator", "status": "thinking"})
    add(25000, {"type": "node_status", "id": "delegator", "status": "done", "note": "Plan ready"})

    for did, t0 in domain_add.items():
        parent, role, model, effort, title, summary, _, _, _ = NODES[did]
        add(t0, {"type": "node_added", "id": did, "parentId": parent, "role": role, "model": model,
                 "effort": effort, "title": title, "summary": summary})
        add(t0, {"type": "node_status", "id": did, "status": "queued"})
        add(t0 + 1000, {"type": "node_status", "id": did, "status": "thinking"})
        wids = workers_by_domain[did]
        for wid in wids:
            parent, role, model, effort, title, summary, _, _, _ = NODES[wid]
            t_add = worker_add[wid]
            add(t_add, {"type": "node_added", "id": wid, "parentId": parent, "role": role, "model": model,
                        "effort": effort, "title": title, "summary": summary})
            add(t_add, {"type": "node_status", "id": wid, "status": "queued"})
            add(t_add + 1000, {"type": "node_status", "id": wid, "status": "thinking"})
            add(t_add + 4000 + rng.randint(0, 1000), {"type": "node_status", "id": wid, "status": "coding"})
            add(targets[wid][1], {"type": "node_status", "id": wid, "status": "done"})
        add(worker_add[wids[0]], {"type": "node_status", "id": did, "status": "coding"})
        add(targets[did][1], {"type": "node_status", "id": did, "status": "done"})

    # Escalation from d3.
    add(99000, {"type": "log", "id": "d3", "text": "Blocked: fuzzy matching gives too many false matches on free-text descriptions."})
    add(99000, {"type": "escalation", "fromId": "d3", "toId": ESC_ID,
                "reason": "Fuzzy matching of free-text item descriptions against image tags gives too many false matches"})
    add(99200, {"type": "node_added", "id": ESC_ID, "parentId": "d3", "role": "escalation", "model": FABLE,
                "effort": "high", "title": "Escalation: fuzzy matching",
                "summary": "Fable resolves a blocker: matching vague descriptions like 'blue water bottle' against tagged photos"})
    add(99200, {"type": "node_status", "id": ESC_ID, "status": "queued"})
    add(100200, {"type": "node_status", "id": ESC_ID, "status": "thinking"})
    add(110000, {"type": "node_status", "id": ESC_ID, "status": "coding"})
    add(135000, {"type": "log", "id": ESC_ID, "text": "Use trigram similarity on normalized descriptions plus a tag-overlap score; threshold 0.42 cut false matches by 80% in a quick check."})
    add(135000, {"type": "node_status", "id": ESC_ID, "status": "done"})
    add(137000, {"type": "log", "id": "d3", "text": "Applying the trigram and tag-overlap fix to the matcher."})

    # Logs across the run.
    logs = [
        (1500, "delegator", "Splitting into 4 domains: backend, frontend, data, auth/deploy"),
        (14500, "d1", "Backend plan: FastAPI with Postgres, items, claims and notifications as separate routers"),
        (15800, "d2", "Frontend plan: React app with report, search and claim screens"),
        (17200, "d3", "Data plan: Postgres schema first, then tagging and matching"),
        (18800, "d4", "Auth plan: SSO through the campus provider, Docker for hosting"),
        (30000, "d1w1", "Added POST /items with photo upload, 3 files changed"),
        (42000, "d2w1", "Report form has photo, location and description fields with validation"),
        (51000, "d3w1", "Schema migration creates items, tags and claims tables"),
        (60000, "d4w1", "SSO middleware reads the campus session cookie"),
        (68000, "d1w2", "Photo uploads capped at 8 MB with content-type checks"),
        (75000, "d2w2", "Search grid filters by category, date and building"),
        (82000, "d3w2", "Tagger attaches color, object and brand tags to photos"),
        (90000, "d1w3", "Claim workflow: states are pending, accepted and rejected"),
        (96000, "d2w3", "Claim screen shows photo, status and accept or reject buttons"),
        (104000, "d4w2", "Dockerfile builds in two stages, deploy script pushes to the host"),
        (110000, "d1w4", "Email notification template added for new claims"),
        (120000, "d3w3", "Fuzzy matcher first pass: plain string similarity on descriptions"),
        (131000, "d2w3", "Claim screen responsive at phone width"),
        (148000, "d1w4", "Notifications retry on SMTP failure, 3 attempts"),
        (152000, "d4w2", "Deploy script tested against staging host"),
        (160000, "d3w3", "Matcher uses trigram and tag overlap, tests pass locally"),
        (targets["d1"][1] - 1500, "d1", "Backend merged, all routes return the documented shapes"),
        (targets["d4"][1] - 1500, "d4", "Auth and deployment domain complete"),
        (targets["d3"][1] - 1500, "d3", "Matcher fix verified, data domain complete"),
        (176000, "delegator", "All four domains finished, assembling the final build"),
    ]
    for t, nid, text in logs:
        add(t, {"type": "log", "id": nid, "text": text})

    # Usage events and per-event water updates.
    usage = []
    for nid, (start, end, tokens) in targets.items():
        usage.extend(usage_events(nid, start, end, tokens))

    rows.extend(usage)
    rows.sort(key=lambda row: row[0])  # stable: node_added stays before same-t status

    meter = WaterMeter()
    lines = []
    last_water = None
    for t, event in rows:
        lines.append((t, event))
        if event["type"] == "usage":
            model = node_model(event["id"])
            water = meter.update(event["id"], model, event["inputTokens"], event["outputTokens"],
                                 event["cacheReadTokens"], event["cacheWriteTokens"])
            lines.append((t, water))
            last_water = water

    add_end = DURATION_MS
    lines.append((add_end, {"type": "run_done", "runId": RUN_ID, "durationMs": DURATION_MS}))
    lines.sort(key=lambda row: row[0])

    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUT_PATH.open("w") as out:
        for t, event in lines:
            out.write(json.dumps({"t": int(t), "event": event}) + "\n")

    print(f"lines: {len(lines)}")
    print(f"totalMl: {last_water['totalMl']}")
    print(f"savedMl: {last_water['savedMl']}")
    print(f"costUsd: {last_water['costUsd']}")


if __name__ == "__main__":
    main()
