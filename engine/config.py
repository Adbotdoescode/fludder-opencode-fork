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
REPLAY_SPEEDUP = 3.0
HEARTBEAT_SECONDS = 15.0

MAX_DOMAINS = 4
MAX_WORKERS_PER_DOMAIN = 3

BASE_ML_PER_OUTPUT_TOKEN = 0.12
BASE_ML_PER_INPUT_TOKEN = 0.02
BASE_ML_PER_CACHED_TOKEN = 0.002
MODEL_WATER_WEIGHT = {"haiku": 0.3, "opus": 1.0, "fable": 2.0}
EXAGGERATION = 1.5
WEEKLY_BUDGET_ML = 400000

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
