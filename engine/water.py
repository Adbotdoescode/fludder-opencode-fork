from engine import config, store


def model_key(model: str) -> str:
    lowered = model.lower()
    if "haiku" in lowered:
        return "haiku"
    if "fable" in lowered:
        return "fable"
    return "opus"


def friendly_model(model: str) -> str:
    return config.FRIENDLY_MODEL[model_key(model)]


def water_ml(model: str, input_tokens: int, output_tokens: int, cache_read: int, cache_write: int) -> float:
    base = (
        input_tokens * config.BASE_ML_PER_INPUT_TOKEN
        + cache_write * config.BASE_ML_PER_INPUT_TOKEN
        + output_tokens * config.BASE_ML_PER_OUTPUT_TOKEN
        + cache_read * config.BASE_ML_PER_CACHED_TOKEN
    )
    return base * config.MODEL_WATER_WEIGHT[model_key(model)] * config.EXAGGERATION


def cost_usd(model: str, input_tokens: int, output_tokens: int, cache_read: int, cache_write: int) -> float:
    price = config.PRICES[friendly_model(model)]
    return (
        input_tokens * price["input"]
        + output_tokens * price["output"]
        + cache_read * price["cacheRead"]
        + cache_write * price["cacheWrite"]
    ) / 1e6


class WaterMeter:
    def __init__(self, baseline_ml: float = 0.0):
        # water already used earlier today by other runs; drives the daily flood level
        self.baseline_ml = baseline_ml
        self.models: dict[str, str] = {}
        self.usage: dict[str, dict] = {}

    def set_model(self, node_id: str, model: str) -> None:
        self.models[node_id] = model

    def apply_usage(self, event: dict) -> dict:
        self.usage[event["id"]] = event
        return self.water_event()

    def water_event(self) -> dict:
        total = 0.0
        cost = 0.0
        counterfactual = 0.0
        counterfactual_cost = 0.0
        for node_id, u in self.usage.items():
            counts = (u["inputTokens"], u["outputTokens"], u["cacheReadTokens"], u["cacheWriteTokens"])
            total += water_ml(self.models.get(node_id, "opus"), *counts)
            cost += cost_usd(self.models.get(node_id, "opus"), *counts)
            counterfactual += water_ml(config.COUNTERFACTUAL_MODEL, *counts) * config.COUNTERFACTUAL_BLOAT
            counterfactual_cost += cost_usd(config.COUNTERFACTUAL_MODEL, *counts) * config.COUNTERFACTUAL_BLOAT
        return {
            "type": "water",
            "totalMl": round(total, 1),
            "counterfactualMl": round(counterfactual, 1),
            "savedMl": round(max(0.0, counterfactual - total), 1),
            "costUsd": round(cost, 4),
            "counterfactualCostUsd": round(counterfactual_cost, 4),
            "weeklyBudgetMl": config.WEEKLY_BUDGET_ML,
            "todayMl": round(self.baseline_ml + total, 1),
            "budgetPeriod": "day",
        }

    def node_water_ml(self, node_id: str) -> float:
        u = self.usage.get(node_id)
        if u is None:
            return 0.0
        return water_ml(
            self.models.get(node_id, "opus"),
            u["inputTokens"],
            u["outputTokens"],
            u["cacheReadTokens"],
            u["cacheWriteTokens"],
        )


def constants_payload() -> dict:
    return {
        "baseMlPerOutputToken": config.BASE_ML_PER_OUTPUT_TOKEN,
        "baseMlPerInputToken": config.BASE_ML_PER_INPUT_TOKEN,
        "baseMlPerCachedToken": config.BASE_ML_PER_CACHED_TOKEN,
        "modelWaterWeight": config.MODEL_WATER_WEIGHT,
        "exaggeration": config.EXAGGERATION,
        "weeklyBudgetMl": config.WEEKLY_BUDGET_ML,
        "counterfactualModel": config.COUNTERFACTUAL_MODEL,
        "counterfactualBloat": config.COUNTERFACTUAL_BLOAT,
        "prices": config.PRICES,
        "pricesNote": config.PRICES_NOTE,
        "relatableUnitsMl": config.RELATABLE_UNITS_ML,
        "sources": config.SOURCES,
        "note": config.SOURCES_NOTE,
        "defaults": store.WATER_DEFAULTS,
    }
