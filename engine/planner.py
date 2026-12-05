import json
import os
import re
from collections.abc import Iterator
from itertools import islice
from pathlib import Path

from engine import config, water

FILE_COUNT_CAP = 5000
README_NAMES = ("README.md", "README", "readme.md")


def scan_project(directory: str) -> dict:
    root = Path(directory)
    paths = list(islice(_walk_files(root), FILE_COUNT_CAP))
    tree = sorted(paths, key=lambda p: (p.count("/"), p))[: config.SCAN_MAX_ENTRIES]
    readme_name = next((name for name in README_NAMES if (root / name).is_file()), None)
    readme = "\n".join(_head(root / readme_name, 2000).splitlines()[:40])[:2000] if readme_name else ""
    manifests = {name: _head(root / name, 1200) for name in config.SCAN_MANIFESTS if (root / name).is_file()}
    return {
        "tree": tree,
        "fileCount": len(paths),
        "truncated": len(paths) > len(tree),
        "readme": readme,
        "manifests": manifests,
        "empty": not paths,
    }


def format_scan(scan: dict) -> str:
    if scan["empty"]:
        return "The project folder is empty (new project)."
    shown = f", showing first {len(scan['tree'])}" if scan["truncated"] else ""
    lines = [f"Files ({scan['fileCount']} total{shown}):", *scan["tree"]]
    if scan["readme"]:
        lines += ["", "README (head):", scan["readme"]]
    for name, text in scan["manifests"].items():
        lines += ["", f"--- {name} ---", text]
    return "\n".join(lines)


def plan_prompt(user_prompt: str, scan_text: str) -> str:
    return (
        "You are the delegator of a multi-agent coding run. Do not write code and do not use tools.\n"
        f"Project scan:\n{scan_text}\n\n"
        f"Request: {user_prompt}\n\n"
        "FIRST classify the task size, THEN plan only as much tree as that size allows:\n"
        '- trivial = a question, or a one-file / few-line change -> no domains. Either answer it yourself in "answer" '
        '(questions only), or give exactly one "direct" task for a single junior worker.\n'
        "- small = one focused change touching a handful of files -> exactly 1 domain, at most 2 tasks.\n"
        "- medium = a feature spanning 2-3 separable areas -> 2 or 3 domains, at most 2 tasks each.\n"
        "- large = a new multi-part project or a wide cross-cutting change -> up to 4 domains, at most 3 tasks each.\n"
        "Prefer the SMALLEST size that fits: every extra agent costs water and money. Each task must name the exact "
        'relative file paths it will create or edit ("files"); two tasks should not share a file unless unavoidable.\n'
        "Reply with ONLY a JSON object:\n"
        '{"size":"trivial|small|medium|large","reason":"one plain sentence","answer":null,"direct":null,'
        '"domains":[{"title":"short name","summary":"one line","tasks":[{"title":"short task","files":["rel/path"],'
        '"instructions":"what to do"}]}]}\n'
        'For trivial: "domains": [] and either "answer":"..." or "direct":{"title","files","instructions"}.'
    )


def normalize_plan(parsed: dict | None, user_prompt: str) -> dict:
    raw = parsed or {}
    answer = str(raw.get("answer") or "").strip() or None
    direct = _task(raw.get("direct"))
    raw_domains = raw.get("domains")
    domains = [d for d in raw_domains if isinstance(d, dict)] if isinstance(raw_domains, list) else []
    size = str(raw.get("size") or "").strip().lower()
    if size not in config.SIZE_SHAPE:
        size = _infer_size(len(domains), bool(answer or direct))
    reason = str(raw.get("reason") or "").strip()
    if size == "trivial":
        if answer is None and direct is None:
            direct = {"title": user_prompt[:60], "files": [], "instructions": user_prompt}
        return {"size": size, "reason": reason, "answer": answer, "direct": direct, "domains": []}

    max_domains, max_tasks = config.SIZE_SHAPE[size]
    normalized = [_domain(d, i, max_tasks) for i, d in enumerate(domains[:max_domains], 1)]
    if not normalized:
        size = "small"
        reason = reason or "No usable plan came back, so one domain covers the request."
        normalized = [
            {
                "title": "Implementation",
                "summary": user_prompt[:80],
                "tasks": [{"title": user_prompt[:60], "files": [], "instructions": user_prompt}],
            }
        ]
    return {"size": size, "reason": reason, "answer": None, "direct": None, "domains": normalized}


def normalize_tasks(raw: object, limit: int) -> list[dict]:
    if not isinstance(raw, list):
        return []
    return [task for task in map(_task, raw) if task is not None][:limit]


def count_agents(plan: dict) -> tuple[int, int]:
    if plan["size"] == "trivial":
        return (0, 1) if plan["direct"] else (0, 0)
    return len(plan["domains"]), sum(len(d["tasks"]) for d in plan["domains"])


def estimate(plan: dict, spent: dict | None = None) -> dict:
    domains, workers = count_agents(plan)
    delegator = (0, 0, 0, 0) if spent is None else (
        spent["inputTokens"],
        spent["outputTokens"],
        spent["cacheReadTokens"],
        spent["cacheWriteTokens"],
    )
    lead_scale = config.EST_EFFORT_SCALE[config.LEAD_EFFORT[plan["size"]]]
    lead_tokens = config.EST_TOKENS["lead"]
    lead = (lead_tokens["input"], round(lead_tokens["output"] * lead_scale), lead_tokens["cacheRead"], lead_tokens["cacheWrite"])
    worker_tokens = config.EST_TOKENS["worker"]
    worker_scale = config.EST_EFFORT_SCALE["low"]
    worker = (worker_tokens["input"], round(worker_tokens["output"] * worker_scale), worker_tokens["cacheRead"], worker_tokens["cacheWrite"])
    entries = [
        ("opus", delegator),
        *(("opus", lead) for _ in range(domains)),
        *(("haiku", worker) for _ in range(workers)),
        # Opus is already warm from the delegator; the first Haiku worker pays the cold cache write
        *([("haiku", (0, 0, 0, config.EST_COLD_CACHE_WRITE))] if workers else []),
    ]
    counterfactual = config.COUNTERFACTUAL_MODEL
    ml = sum((water.water_ml(model, *counts) for model, counts in entries), 0.0)
    cost = sum((water.cost_usd(model, *counts) for model, counts in entries), 0.0)
    single_ml = sum((water.water_ml(counterfactual, *counts) for _, counts in entries), 0.0) * config.COUNTERFACTUAL_BLOAT
    single_cost = sum((water.cost_usd(counterfactual, *counts) for _, counts in entries), 0.0) * config.COUNTERFACTUAL_BLOAT
    return {
        "size": plan["size"],
        "domains": domains,
        "workers": workers,
        "expectedTokens": sum(sum(counts) for _, counts in entries),
        "expectedWaterMl": round(ml, 1),
        "expectedCostUsd": round(cost, 4),
        "singleAgentWaterMl": round(single_ml, 1),
        "singleAgentCostUsd": round(single_cost, 4),
        "reason": plan["reason"],
    }


def big_tree_saving_ml(plan: dict, spent: dict | None) -> float:
    max_domains, max_tasks = config.SIZE_SHAPE["large"]
    big = {
        "size": "large",
        "reason": "",
        "answer": None,
        "direct": None,
        "domains": [
            {"title": "", "summary": "", "tasks": [{"title": "", "files": [], "instructions": ""} for _ in range(max_tasks)]}
            for _ in range(max_domains)
        ],
    }
    saving = estimate(big, spent)["expectedWaterMl"] - estimate(plan, spent)["expectedWaterMl"]
    return round(max(0.0, saving), 1)


def decision_line(plan: dict, est: dict, saving_ml: float) -> str:
    size = plan["size"].upper()
    if plan["size"] == "trivial" and plan["direct"] is None:
        line = f"Sized as {size}: answered directly, no agents needed."
    else:
        if plan["size"] == "trivial":
            body = "no delegation, 1 worker does it directly"
        else:
            body = f"{_count(est['domains'], 'domain')}, {_count(est['workers'], 'worker')}"
        if saving_ml > 0:
            body += f" — skipping a big tree saves ~{_volume(saving_ml)}"
        line = f"Sized as {size}: {body}."
    return f"{line} {plan['reason']}" if plan["reason"] else line


def lead_prompt(domain: dict, user_prompt: str, scan_text: str, max_tasks: int) -> str:
    planned = [{"title": t["title"], "files": t["files"], "instructions": t["instructions"]} for t in domain["tasks"]]
    return (
        f'You lead domain "{domain["title"]}" ({domain["summary"]}) of the request below.\n'
        f"Request: {user_prompt}\n"
        f"Planned tasks: {json.dumps(planned)}\n"
        f"Project scan:\n{scan_text}\n\n"
        "Do not write code and do not use tools. Rewrite each planned task as a concrete, self-contained brief for a "
        "junior worker model that will see ONLY that brief: exact relative file paths, what to write in each, and any "
        f"interface it must match. Keep the same number of tasks (at most {max_tasks}) and the same files unless a file "
        'is clearly wrong. If something truly blocks this domain describe it in "blocker", otherwise null.\n'
        'Reply ONLY JSON: {"tasks":[{"title":"...","files":["rel/path"],"instructions":"..."}],"blocker":null}'
    )


def worker_prompt(task: dict, context_line: str, note: str = "") -> str:
    if task["files"]:
        files = "Files you may create or edit (touch nothing else):\n" + "\n".join(f"- {p}" for p in task["files"])
    else:
        files = "Choose the minimal files needed."
    lines = [f"Project: {context_line}", f"Your task: {task['title']}", files, task["instructions"]]
    if note:
        lines.append(note)
    lines.append("Work only inside the current directory. Keep it minimal. Do not write tests. Finish with one line summarizing what you wrote.")
    return "\n\n".join(lines)


def _walk_files(root: Path) -> Iterator[str]:
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames if d not in config.SCAN_SKIP_DIRS and not d.startswith("."))
        rel_dir = Path(dirpath).relative_to(root)
        yield from ((rel_dir / name).as_posix() for name in sorted(filenames))


def _head(path: Path, chars: int) -> str:
    try:
        with path.open(encoding="utf-8", errors="replace") as f:
            return f.read(chars)
    except OSError:
        return ""


def _infer_size(domain_count: int, has_answer_or_direct: bool) -> str:
    if domain_count == 0:
        return "trivial" if has_answer_or_direct else "small"
    if domain_count == 1:
        return "small"
    if domain_count <= 3:
        return "medium"
    return "large"


def _domain(raw: dict, index: int, max_tasks: int) -> dict:
    title = str(raw.get("title") or "").strip() or f"Domain {index}"
    summary = str(raw.get("summary") or "").strip()
    tasks = normalize_tasks(raw.get("tasks"), max_tasks) or [
        {"title": title[:60], "files": [], "instructions": summary or title}
    ]
    return {"title": title, "summary": summary, "tasks": tasks}


def _task(raw: object) -> dict | None:
    if isinstance(raw, str):
        raw = {"instructions": raw}
    if not isinstance(raw, dict):
        return None
    instructions = str(raw.get("instructions") or raw.get("title") or "").strip()
    if not instructions:
        return None
    title = str(raw.get("title") or "").strip() or instructions
    return {"title": title[:60], "files": _files(raw.get("files")), "instructions": instructions}


def _files(raw: object) -> list[str]:
    if not isinstance(raw, list):
        return []
    paths = [re.sub(r"^(?:\./|/)+", "", p.strip()) for p in raw if isinstance(p, str)]
    return [p for p in paths if p][:12]


def _count(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


def _volume(ml: float) -> str:
    return f"{ml:.0f} mL" if ml < 1000 else f"{ml / 1000:.1f} L"
