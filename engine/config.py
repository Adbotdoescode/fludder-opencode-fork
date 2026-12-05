import os
from pathlib import Path

OPENCODE_URL = os.environ.get("OPENCODE_URL", "http://127.0.0.1:4096")
OPENCODE_PASSWORD = os.environ.get("OPENCODE_PASSWORD", "station")
OPENCODE_PROVIDER = os.environ.get("OPENCODE_PROVIDER", "claude-agent")

ENGINE_HOST = os.environ.get("ENGINE_HOST", "127.0.0.1")
ENGINE_PORT = int(os.environ.get("ENGINE_PORT", "8787"))

ENGINE_DIR = Path(__file__).resolve().parent
FIXTURES_DIR = ENGINE_DIR / "fixtures"
SANDBOX_DIR = ENGINE_DIR / "sandbox"
DEMO_FIXTURE = FIXTURES_DIR / "demo-run.jsonl"
SMALL_DEMO_FIXTURE = FIXTURES_DIR / "demo-small.jsonl"
REPLAY_SPEEDUP = 3.0
HEARTBEAT_SECONDS = 15.0

MAX_DOMAINS = 4
MAX_WORKERS_PER_DOMAIN = 3

BASE_ML_PER_OUTPUT_TOKEN = 0.12
BASE_ML_PER_INPUT_TOKEN = 0.02
BASE_ML_PER_CACHED_TOKEN = 0.002
MODEL_WATER_WEIGHT = {"haiku": 0.3, "opus": 1.0, "fable": 2.0}
EXAGGERATION = 1.5
# Flood scale: the city is fully flooded when TODAY's total (all runs) reaches this.
# 250 L/day is our chosen 'heavy but sustainable' day of agent use under the deliberately high water model; tune in Settings.
DAILY_BUDGET_ML = 250000
# legacy name kept for the API/event field 'weeklyBudgetMl' (now holds the daily budget)
WEEKLY_BUDGET_ML = DAILY_BUDGET_ML

COUNTERFACTUAL_MODEL = "claude-opus-5-5"
COUNTERFACTUAL_BLOAT = 1.35

FRIENDLY_MODEL = {"opus": "claude-opus-5-5", "haiku": "claude-haiku-5-5", "fable": "claude-fable-5-2"}

PRICES = {
    "claude-opus-5-5": {"input": 4.00, "output": 20.00, "cacheRead": 0.20, "cacheWrite": 5.00},
    "claude-haiku-5-5": {"input": 0.10, "output": 0.50, "cacheRead": 0.01, "cacheWrite": 0.125},
    "claude-fable-5-2": {"input": 8.00, "output": 40.00, "cacheRead": 0.20, "cacheWrite": 10.00},
}
PRICES_NOTE = "From the claude-api skill reference, cached 2026-11-03. Cache write = 1.25x input (5-minute cache)."

RELATABLE_UNITS_ML = {"waterBottle": 500, "shower": 65000, "bathtub": 150000}

SOURCES = [
    {
        "label": "Google, Gemini median text prompt (May 2025), data-centre cooling only",
        "value": "about 0.26 mL per prompt",
        "url": "https://cloud.google.com/blog/products/infrastructure/measuring-the-environmental-impact-of-ai-inference",
    },
    {
        "label": "Li et al., 'Making AI Less Thirsty', GPT-3 medium-length response, cooling plus power-station water",
        "value": "about 17 mL per response",
        "url": "https://arxiv.org/abs/2304.03271",
    },
    {
        "label": "Mistral and Carbone 4, Le Chat life-cycle analysis (2025)",
        "value": "about 45 mL per 400-token reply, roughly 0.11 mL per output token",
        "url": "https://mistral.ai/news/our-contribution-to-a-global-environmental-standard-for-ai",
    },
]
SOURCES_NOTE = "estimates, deliberately high"

# Planner: size -> (max domains, max workers per domain)
SIZE_SHAPE = {"trivial": (0, 1), "small": (1, 2), "medium": (3, 2), "large": (4, 3)}
LEAD_EFFORT = {"trivial": "low", "small": "low", "medium": "medium", "large": "high"}
DELEGATOR_EFFORT = "medium"
SCAN_MAX_ENTRIES = 200
SCAN_SKIP_DIRS = {".git", "node_modules", ".venv", "venv", "__pycache__", ".next", "dist", "build", "target", ".turbo", ".cache", ".idea", ".vscode"}
SCAN_MANIFESTS = ["package.json", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "pom.xml", "build.gradle", "Gemfile", "composer.json", "Makefile"]
# Per-agent token expectations, averaged from recorded live runs (engine/fixtures/run_3c4fa2155f.jsonl).
EST_TOKENS = {
    "lead": {"input": 5, "output": 500, "cacheRead": 26000, "cacheWrite": 1600},
    "worker": {"input": 5, "output": 600, "cacheRead": 68000, "cacheWrite": 900},
}
EST_EFFORT_SCALE = {"low": 0.8, "medium": 1.0, "high": 1.4}  # scales output tokens
# The first agent of a model family writes the harness prompt into the cache instead of reading it (measured ~27k tokens).
EST_COLD_CACHE_WRITE = 27000

# Any location (engine/locations.py): one Nominatim lookup, one Overpass request, one agent session per build.
LOCATION_USER_AGENT = "Fludder/0.1 (hackathon demo)"
NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
# Public Overpass servers, asked in order until one answers (they are often down or busy one at a time).
OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
# Fallback when every Overpass server is down: a plain box from the main API (50,000 nodes at most).
OSM_MAP_URL = "https://api.openstreetmap.org/api/0.6/map.json"
# Buildings and trees are mapped this far (metres) from the place; roads and land cover go on to the flood edge so fog hides the rim.
LOCATION_BUILD_RADIUS = 600
LOCATION_CONTEXT_RADIUS = 880
LOCATION_CANDIDATES = 16
# the planner model, on low effort: it only picks the hero, typical heights and a palette
LOCATION_MODEL = "opus"
LOCATION_EFFORT = "low"
LOCATION_AGENT_TIMEOUT = 180
# Expected tokens of one build before any real build exists to average. Measured on the first live build
# (CN Tower, Toronto) with the harness prompt already cached; a cold cache writes about 27k tokens instead of reading them.
LOCATION_EST_TOKENS = {"input": 5, "output": 800, "cacheRead": 26000, "cacheWrite": 3600}
