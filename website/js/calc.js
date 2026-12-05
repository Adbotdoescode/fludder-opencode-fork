/* Fludder project calculator. Plain script, loaded with defer, no dependencies.
   A project-size slider picks an Agentic Fractalling tree, then water and cost for Fludder and for one big Opus agent.
   The model mirrors engine/water.py. */
(function () {
  "use strict";

  // Same constants as engine/config.py
  const ML_PER_INPUT_TOKEN = 0.02;
  const ML_PER_OUTPUT_TOKEN = 0.12;
  const ML_PER_CACHED_TOKEN = 0.002;
  const WATER_WEIGHT = { haiku: 0.3, opus: 1.0, fable: 2.0 };
  const EXAGGERATION = 1.5;
  const COUNTERFACTUAL_BLOAT = 1.35;
  const PRICES = {
    opus: { input: 4.0, output: 20.0, cacheRead: 0.2, cacheWrite: 5.0 },
    haiku: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
    fable: { input: 8.0, output: 40.0, cacheRead: 0.2, cacheWrite: 10.0 },
  };
  const COLD_CACHE_WRITE = 27000;
  const BOTTLE_ML = 500;
  const SHOWER_ML = 65000;

  // Tree by output tokens of code. leadScale follows the lead effort (EST_EFFORT_SCALE: low 0.8, medium 1.0, high 1.4).
  const SIZES = [
    { max: 3000, leads: 0, workers: 1, leadScale: 0.8, tree: "Trivial: 1 Haiku worker, no tree", example: "a few-line fix or one small file" },
    { max: 20000, leads: 1, workers: 2, leadScale: 0.8, tree: "Small: 1 lead, 2 Haiku workers", example: "one focused change across a handful of files" },
    { max: 80000, leads: 3, workers: 6, leadScale: 1.0, tree: "Medium: 3 leads, 6 Haiku workers", example: "a feature across 2–3 areas" },
    { max: Infinity, leads: 4, workers: 12, leadScale: 1.4, tree: "Large: 4 leads, 12 Haiku workers", example: "a new multi-part project" },
  ];

  const sum = (values) => values.reduce((total, value) => total + value, 0);

  // An agent is [model, input, output, cacheRead, cacheWrite] tokens.
  function waterMl([model, input, output, cacheRead, cacheWrite]) {
    const base =
      input * ML_PER_INPUT_TOKEN +
      cacheWrite * ML_PER_INPUT_TOKEN +
      output * ML_PER_OUTPUT_TOKEN +
      cacheRead * ML_PER_CACHED_TOKEN;
    return base * WATER_WEIGHT[model] * EXAGGERATION;
  }

  function costUsd([model, input, output, cacheRead, cacheWrite]) {
    const price = PRICES[model];
    return (
      input * price.input + output * price.output + cacheRead * price.cacheRead + cacheWrite * price.cacheWrite
    ) / 1e6;
  }

  // Delegator, leads and workers for a job of `tokens` output tokens of code, plus the cold-cache agent.
  function estimate(tokens) {
    const size = SIZES.find((s) => tokens <= s.max);
    const share = tokens / size.workers;
    const delegator = ["opus", 5, Math.round(300 + 0.02 * tokens), 26000, 1600];
    const leads = Array.from({ length: size.leads }, () => [
      "opus",
      5,
      Math.round((500 + (0.06 * tokens) / size.leads) * size.leadScale),
      26000,
      1600,
    ]);
    const workers = Array.from({ length: size.workers }, () => [
      "haiku",
      5,
      Math.round(share),
      Math.round(68000 + 2 * share),
      Math.round(900 + share),
    ]);
    const agents = [delegator, ...leads, ...workers, ["haiku", 0, 0, 0, COLD_CACHE_WRITE]];
    const asOpus = agents.map(([, ...counts]) => ["opus", ...counts]);
    const outputOf = (model) => sum(agents.filter(([m]) => m === model).map(([, , output]) => output));
    const planOut = outputOf("opus");
    const typeOut = outputOf("haiku");
    return {
      size,
      ffWater: sum(agents.map(waterMl)),
      ffCost: sum(agents.map(costUsd)),
      singleWater: sum(asOpus.map(waterMl)) * COUNTERFACTUAL_BLOAT,
      singleCost: sum(asOpus.map(costUsd)) * COUNTERFACTUAL_BLOAT,
      planShare: (planOut / (planOut + typeOut)) * 100,
    };
  }

  function formatVolume(ml) {
    if (ml < 1000) return `${Math.round(ml)} mL`;
    const liters = ml / 1000;
    if (liters < 100) return `${liters.toFixed(1)} L`;
    return `${Math.round(liters)} L`;
  }

  function formatCost(usd) {
    if (usd < 0.1) return `$${usd.toFixed(3)}`;
    return `$${usd.toFixed(2)}`;
  }

  function initCalculator() {
    const slider = document.getElementById("calc-size");
    if (!slider) return;
    const view = {
      tokens: document.getElementById("calc-tokens"),
      tree: document.getElementById("calc-tree"),
      example: document.getElementById("calc-example"),
      singleWater: document.getElementById("calc-single-water"),
      singleCost: document.getElementById("calc-single-cost"),
      singleBar: document.getElementById("calc-single-bar"),
      ffWater: document.getElementById("calc-ff-water"),
      ffCost: document.getElementById("calc-ff-cost"),
      ffBar: document.getElementById("calc-ff-bar"),
      splitLabel: document.getElementById("calc-split-label"),
      splitPlan: document.getElementById("calc-split-plan"),
      splitType: document.getElementById("calc-split-type"),
      saved: document.getElementById("calc-saved"),
      relatable: document.getElementById("calc-relatable"),
    };

    function render() {
      const tokens = 1000 * 500 ** (Number(slider.value) / 100);
      const e = estimate(tokens);
      const tokensText = `≈ ${Math.round(tokens / 1000)}k output tokens of code`;
      const planPct = Math.round(e.planShare);
      const savedMl = e.singleWater - e.ffWater;
      const bottles = Math.max(1, Math.round(savedMl / BOTTLE_ML));
      const showers = savedMl / SHOWER_ML;

      slider.setAttribute("aria-valuetext", `${tokensText}, ${e.size.tree}`);
      view.tokens.textContent = tokensText;
      view.tree.textContent = e.size.tree;
      view.example.textContent = e.size.example;
      view.singleWater.textContent = formatVolume(e.singleWater);
      view.singleCost.textContent = formatCost(e.singleCost);
      view.singleBar.style.width = "100%";
      view.ffWater.textContent = formatVolume(e.ffWater);
      view.ffCost.textContent = formatCost(e.ffCost);
      view.ffBar.style.width = `${((e.ffWater / e.singleWater) * 100).toFixed(1)}%`;
      view.splitLabel.textContent = `Opus ${planPct}% · Haiku ${100 - planPct}%`;
      view.splitPlan.style.width = `${e.planShare}%`;
      view.splitType.style.width = `${100 - e.planShare}%`;
      view.saved.textContent = `${Math.round((1 - e.ffWater / e.singleWater) * 100)}% less water · ${Math.round(
        (1 - e.ffCost / e.singleCost) * 100,
      )}% less cost`;
      view.relatable.textContent =
        savedMl < SHOWER_ML
          ? `Saves about ${bottles} water bottles (500 mL each) on this job`
          : `Saves about ${showers < 10 ? showers.toFixed(1) : Math.round(showers)} showers (65 L each) on this job`;
    }

    slider.addEventListener("input", render);
    render();
  }

  initCalculator();
})();
