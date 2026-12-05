import copy
import json
import math
import os
import time
import uuid
from pathlib import Path

from engine import config

DATA_DIR = config.ENGINE_DIR / "data"
HISTORY_LIMIT = 200

WATER_KEYS = {
    "baseMlPerOutputToken": "BASE_ML_PER_OUTPUT_TOKEN",
    "baseMlPerInputToken": "BASE_ML_PER_INPUT_TOKEN",
    "baseMlPerCachedToken": "BASE_ML_PER_CACHED_TOKEN",
    "exaggeration": "EXAGGERATION",
    "weeklyBudgetMl": "WEEKLY_BUDGET_ML",
    "counterfactualBloat": "COUNTERFACTUAL_BLOAT",
    "modelWaterWeight": "MODEL_WATER_WEIGHT",
}
POSITIVE_WATER_KEYS = {"exaggeration", "weeklyBudgetMl"}
WATER_DEFAULTS = {camel: copy.deepcopy(getattr(config, attr)) for camel, attr in WATER_KEYS.items()}


def load(name: str, default):
    try:
        return json.loads((DATA_DIR / name).read_text())
    except (OSError, ValueError):
        return default


def save(name: str, value) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    path = DATA_DIR / name
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(value, indent=2))
    os.replace(tmp, path)


def create_project(name: str, path: str) -> dict:
    project = {
        "id": "prj_" + uuid.uuid4().hex[:8],
        "name": name,
        "path": str(Path(path).expanduser().resolve()) if path.strip() else path,
        "createdAt": round(time.time() * 1000),
    }
    save("projects.json", [*list_projects(), project])
    return project


def list_projects() -> list[dict]:
    return load("projects.json", [])


def get_project(project_id: str) -> dict | None:
    return next((p for p in list_projects() if p["id"] == project_id), None)


def delete_project(project_id: str) -> bool:
    projects = list_projects()
    remaining = [p for p in projects if p["id"] != project_id]
    if len(remaining) == len(projects):
        return False
    save("projects.json", remaining)
    return True


def record_run(entry: dict) -> None:
    others = [h for h in history() if h["id"] != entry["id"]]
    save("runs.json", [entry, *others][:HISTORY_LIMIT])


def history() -> list[dict]:
    return load("runs.json", [])


def get_history(run_id: str) -> dict | None:
    return next((h for h in history() if h["id"] == run_id), None)


def settings() -> dict:
    value = load("settings.json", {})
    return value if isinstance(value, dict) else {}


def saved_water() -> dict:
    value = settings().get("water")
    return value if isinstance(value, dict) else {}


def load_settings() -> None:
    for camel, value in saved_water().items():
        if camel not in WATER_KEYS:
            continue
        try:
            setattr(config, WATER_KEYS[camel], checked_water_value(camel, value))
        except ValueError:
            continue


def apply_water(patch: dict) -> None:
    updates = {camel: checked_water_value(camel, patch[camel]) for camel in WATER_KEYS if camel in patch}
    for camel, value in updates.items():
        setattr(config, WATER_KEYS[camel], value)
    overrides = {**saved_water(), **{camel: getattr(config, WATER_KEYS[camel]) for camel in updates}}
    save("settings.json", {**settings(), "water": overrides})


def reset_water() -> None:
    for camel, attr in WATER_KEYS.items():
        setattr(config, attr, copy.deepcopy(WATER_DEFAULTS[camel]))
    save("settings.json", {k: v for k, v in settings().items() if k != "water"})


def checked_water_value(camel: str, value):
    if camel == "modelWaterWeight":
        if not isinstance(value, dict) or not all(isinstance(k, str) and is_finite(v) and v >= 0 for k, v in value.items()):
            raise ValueError("modelWaterWeight must be an object mapping model names to numbers >= 0")
        return {**config.MODEL_WATER_WEIGHT, **value}
    if camel in POSITIVE_WATER_KEYS:
        if not is_finite(value) or value <= 0:
            raise ValueError(f"{camel} must be a finite number > 0")
        return value
    if not is_finite(value) or value < 0:
        raise ValueError(f"{camel} must be a finite number >= 0")
    return value


def is_finite(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)
