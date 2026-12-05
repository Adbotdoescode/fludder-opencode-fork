"""Delegation Station water and cost model.

All per-token water figures are estimates. Tune the constants below.
"""
from __future__ import annotations

BASE_ML_PER_OUTPUT_TOKEN = 0.12
BASE_ML_PER_INPUT_TOKEN = 0.02
BASE_ML_PER_CACHED_TOKEN = 0.002
MODEL_WATER_WEIGHT = {"haiku": 0.3, "opus": 1.0, "fable": 2.0}
EXAGGERATION = 1.5
WEEKLY_BUDGET_ML = 400000
COUNTERFACTUAL_BLOAT = 1.35

# USD per 1M tokens, keyed by model family.
PRICES = {
    "opus": {"input": 4.00, "output": 20.00, "cacheRead": 0.20, "cacheWrite": 5.00},
    "haiku": {"input": 0.10, "output": 0.50, "cacheRead": 0.01, "cacheWrite": 0.125},
    "fable": {"input": 8.00, "output": 40.00, "cacheRead": 0.20, "cacheWrite": 10.00},
}

UNITS = {"bottleMl": 500, "showerMl": 65000, "bathtubMl": 150000}

SOURCES = [
    {
        "label": "Google, Gemini apps median text prompt",
        "detail": "Aug 2025 technical paper on May 2025 data: ~0.26 mL per prompt, data-centre cooling only.",
        "url": "https://cloud.google.com/blog/products/infrastructure/measuring-the-environmental-impact-of-ai-inference",
    },
    {
        "label": "Li, Yang, Islam & Ren, Making AI Less Thirsty (2023)",
        "detail": "~17 mL per GPT-3 medium-length response, including power-station water.",
        "url": "https://arxiv.org/abs/2304.03271",
    },
    {
        "label": "Mistral AI & Carbone 4, life-cycle analysis of Le Chat (2025)",
        "detail": "~45 mL per 400-token reply, ~0.11 mL per output token.",
        "url": "https://mistral.ai/news/our-contribution-to-a-global-environmental-standard-for-ai",
    },
    {
        "label": "Anthropic API pricing (Opus 5.5, Haiku 5.5, Fable 5.2)",
        "detail": "USD per 1M tokens.",
        "url": "https://docs.anthropic.com/en/docs/about-claude/pricing",
    },
    {
        "label": "Delegation Station estimate",
        "detail": "Per-token water constants are pushed toward the high end and multiplied by EXAGGERATION; model weights reflect larger models using more energy per token. These are estimates.",
    },
]


def family(model: str) -> str:
    name = model.lower()
    if "haiku" in name:
        return "haiku"
    if "fable" in name:
        return "fable"
    return "opus"


def node_ml(model, input, output, cache_read, cache_write) -> float:
    tokens = (
        input * BASE_ML_PER_INPUT_TOKEN
        + output * BASE_ML_PER_OUTPUT_TOKEN
        + (cache_read + cache_write) * BASE_ML_PER_CACHED_TOKEN
    )
    return tokens * MODEL_WATER_WEIGHT[family(model)] * EXAGGERATION


def node_cost(model, input, output, cache_read, cache_write) -> float:
    price = PRICES[family(model)]
    return (
        input * price["input"]
        + output * price["output"]
        + cache_read * price["cacheRead"]
        + cache_write * price["cacheWrite"]
    ) / 1_000_000


def constants() -> dict:
    return {
        "BASE_ML_PER_OUTPUT_TOKEN": BASE_ML_PER_OUTPUT_TOKEN,
        "BASE_ML_PER_INPUT_TOKEN": BASE_ML_PER_INPUT_TOKEN,
        "BASE_ML_PER_CACHED_TOKEN": BASE_ML_PER_CACHED_TOKEN,
        "MODEL_WATER_WEIGHT": MODEL_WATER_WEIGHT,
        "EXAGGERATION": EXAGGERATION,
        "WEEKLY_BUDGET_ML": WEEKLY_BUDGET_ML,
        "COUNTERFACTUAL_BLOAT": COUNTERFACTUAL_BLOAT,
        "PRICES": PRICES,
        "UNITS": UNITS,
        "sources": SOURCES,
    }


class WaterMeter:
    def __init__(self):
        self.nodes = {}

    def update(self, node_id, model, input, output, cache_read, cache_write) -> dict:
        self.nodes[node_id] = (model, input, output, cache_read, cache_write)

        total_ml = sum(node_ml(*usage) for usage in self.nodes.values())
        cost_usd = sum(node_cost(*usage) for usage in self.nodes.values())
        counterfactual_ml = (
            sum(node_ml("opus", *usage[1:]) for usage in self.nodes.values()) * COUNTERFACTUAL_BLOAT
        )
        counterfactual_cost = (
            sum(node_cost("opus", *usage[1:]) for usage in self.nodes.values()) * COUNTERFACTUAL_BLOAT
        )

        return {
            "type": "water",
            "totalMl": round(total_ml, 3),
            "counterfactualMl": round(counterfactual_ml, 3),
            "savedMl": round(counterfactual_ml - total_ml, 3),
            "costUsd": round(cost_usd, 5),
            "counterfactualCostUsd": round(counterfactual_cost, 5),
            "weeklyBudgetMl": WEEKLY_BUDGET_ML,
        }
