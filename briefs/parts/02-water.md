WATER AND COST MODEL (Domain A implements it; Nerd Mode displays it with sources)

These are published estimates, deliberately pushed toward the high end because the user asked for exaggeration, and labeled as estimates in the UI:
  Google, Gemini median text prompt (May 2025): about 0.26 mL, data-centre cooling only.
  Li et al., GPT-3 medium-length response: about 17 mL, cooling plus power-station water.
  Mistral and Carbone 4, Le Chat full life-cycle analysis (2025): about 45 mL per 400-token reply, roughly 0.11 mL per output token.

Constants to use (all in one config file so they're easy to tune):
  BASE_ML_PER_OUTPUT_TOKEN = 0.12
  BASE_ML_PER_INPUT_TOKEN = 0.02
  BASE_ML_PER_CACHED_TOKEN = 0.002
  MODEL_WATER_WEIGHT = { haiku: 0.3, opus: 1.0, fable: 2.0 }
      Bigger models burn more energy per token, which is why delegating to Haiku saves water.
  EXAGGERATION = 1.5
  WEEKLY_BUDGET_ML = 400000   (400 L; this drives flood height and gloom)

Counterfactual for "if one AI did it all": re-price every token from the run as if Opus on high produced it, multiplied by 1.35 for the context bloat a single agent carries. The difference between that and the actual run is the saved water and saved money.

Prices: take the current per-token prices for Opus 5.5, Haiku 5.5 and Fable 5.2 from the claude-api skill reference. Do not use remembered prices. Put them in the same config file.
  (Delegator: already looked up from the claude-api skill reference, USD per 1M tokens —
     Opus 5.5:  input 4.00, output 20.00, cache read 0.20, cache write 5.00 (1.25× input)
     Haiku 5.5: input 0.10, output 0.50, cache read 0.01, cache write 0.125
     Fable 5.2: input 8.00, output 40.00, cache read 0.20, cache write 10.00
   Use exactly these.)

Relatable units for notifications: a water bottle is 500 mL, a shower is 65 L, a bathtub is 150 L.
