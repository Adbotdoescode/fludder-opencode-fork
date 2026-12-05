/* Flood Fill marketing site. Plain script, loaded with defer, no dependencies.
   Sections in order: JS marker, OS and chip detection, pointer glint, scroll (nav, flood, glint),
   reveal, rain, water calculator, copy buttons, footer year. */
(function () {
  "use strict";

  // 1. Mark the page as JS-enabled. CSS only hides .reveal content when html.js is present.
  const root = document.documentElement;
  root.classList.add("js");

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const coarsePointer = window.matchMedia("(pointer: coarse)");
  const darkScheme = window.matchMedia("(prefers-color-scheme: dark)");
  const nav = document.querySelector(".nav");

  // 2. OS and chip detection. The page ships with data-os="mac" (download CTA); "other" swaps in the source build.
  function detectOS() {
    const ua = navigator.userAgent || "";
    const platform = navigator.platform || "";
    const uaPlatform = navigator.userAgentData && navigator.userAgentData.platform;
    // iPadOS reports a desktop Mac UA. Only a touch-capable "MacIntel" is an iPad, so it is not a Mac.
    const isTouchDevice =
      /iPhone|iPad|iPod|Android/i.test(ua) || (/Mac/i.test(platform) && navigator.maxTouchPoints > 1);
    const isMac = uaPlatform ? uaPlatform === "macOS" : /Mac/i.test(platform || ua);
    return isMac && !isTouchDevice ? "mac" : "other";
  }

  // The download is built for Apple Silicon only. WebGL reports the GPU of the Mac: Intel on Intel Macs,
  // Apple on Apple Silicon. Some browsers throw or hide the debug extension, so the probe is guarded.
  function looksLikeIntelMac() {
    try {
      const gl = document.createElement("canvas").getContext("webgl");
      if (!gl) return false;
      const debug = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = debug ? String(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)) : "";
      const lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      return /Intel/i.test(renderer) && !/Apple/i.test(renderer);
    } catch {
      return false;
    }
  }

  function initOS() {
    root.dataset.os = detectOS();
    if (root.dataset.os !== "mac" || !looksLikeIntelMac()) return;
    root.dataset.arch = "intel";
    document.getElementById("arch-note").removeAttribute("hidden");
  }

  // 3. Pointer glint for chrome rims. A port of packages/app/src/delegation/fx/chrome/pointer.ts.
  // Each .cr element within GLINT_RANGE px of the pointer gets --cr-px/py/near/shift; chrome.css draws the glint.
  const GLINT_RANGE = 240;
  const glint = { x: -9999, y: -9999, seen: false, queued: false, lit: new Set() };

  function glintAllowed() {
    return !reduceMotion.matches && !coarsePointer.matches;
  }

  function onPointerMove(event) {
    if (!glintAllowed()) return;
    glint.x = event.clientX;
    glint.y = event.clientY;
    glint.seen = true;
    if (glint.queued) return;
    glint.queued = true;
    requestAnimationFrame(flushGlint);
  }

  function flushGlint() {
    glint.queued = false;
    if (!glintAllowed()) return;

    // Read every rect first, then write, so the browser lays out once.
    const next = [];
    document.querySelectorAll(".cr").forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const dx = Math.max(rect.left - glint.x, 0, glint.x - rect.right);
      const dy = Math.max(rect.top - glint.y, 0, glint.y - rect.bottom);
      const near = Math.max(0, 1 - Math.hypot(dx, dy) / GLINT_RANGE);
      if (near <= 0) return;
      const px = glint.x - rect.left;
      const py = glint.y - rect.top;
      next.push({
        el,
        px,
        py,
        near,
        shift: (px / rect.width - 0.5) * 70 + (py / rect.height - 0.5) * 24,
      });
    });

    const keep = new Set(next.map((item) => item.el));
    glint.lit.forEach((el) => {
      if (!keep.has(el)) el.style.setProperty("--cr-near", "0");
    });
    glint.lit = keep;
    next.forEach((item) => {
      item.el.style.setProperty("--cr-px", `${item.px.toFixed(1)}px`);
      item.el.style.setProperty("--cr-py", `${item.py.toFixed(1)}px`);
      item.el.style.setProperty("--cr-near", item.near.toFixed(3));
      item.el.style.setProperty("--cr-shift", `${item.shift.toFixed(1)}deg`);
    });
  }

  // 4 and 5. Scroll drives the nav state, the flood level and the glint refresh (elements move under a still
  // pointer). One rAF-throttled frame serves all three. Reads come first, then writes.
  let scrollQueued = false;

  function requestScrollFrame() {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(onScrollFrame);
  }

  function onScrollFrame() {
    scrollQueued = false;
    const y = window.scrollY;
    const span = root.scrollHeight - window.innerHeight;
    const progress = span > 0 ? Math.min(1, Math.max(0, y / span)) : 0;
    nav.classList.toggle("is-scrolled", y > 8);
    root.style.setProperty("--flood", progress.toFixed(3));
    if (glint.seen) flushGlint();
  }

  // 6. Reveal on scroll. Without IntersectionObserver or with reduced motion, everything shows at once.
  function initReveal() {
    const items = Array.from(document.querySelectorAll(".reveal"));
    if (!("IntersectionObserver" in window) || reduceMotion.matches) {
      items.forEach((el) => el.classList.add("is-in"));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-in");
          observer.unobserve(entry.target);
        }),
      { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
    );
    items.forEach((el) => observer.observe(el));
  }

  // 7. Rain on the hero canvas. Streaks lean with the wind; the bottom 35% fades so the rain dissolves
  // before the hero ends. The loop pauses offscreen and when the tab is hidden.
  function initRain() {
    const canvas = document.getElementById("rain");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const rain = { width: 0, height: 0, drops: [], frame: 0, last: 0, heroVisible: true, sizeQueued: false };

    function spawn() {
      const len = 10 + Math.random() * 16;
      return {
        x: Math.random() * rain.width,
        y: Math.random() * rain.height,
        len,
        speed: 380 + Math.random() * 380,
        alpha: 0.18 + Math.random() * 0.27,
      };
    }

    function size() {
      rain.sizeQueued = false;
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      rain.width = rect.width;
      rain.height = rect.height;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      rain.drops = Array.from({ length: Math.min(180, Math.floor(rect.width / 9)) }, spawn);
    }

    function requestSize() {
      if (rain.sizeQueued) return;
      rain.sizeQueued = true;
      requestAnimationFrame(size);
    }

    function draw(dt) {
      const rgb = darkScheme.matches ? "150, 200, 240" : "92, 150, 200";
      ctx.clearRect(0, 0, rain.width, rain.height);
      ctx.lineWidth = 1.1;
      rain.drops.forEach((drop) => {
        drop.y += drop.speed * dt;
        drop.x += 0.12 * drop.speed * dt;
        if (drop.y > rain.height) {
          drop.x = Math.random() * rain.width;
          drop.y = -drop.len;
        }
        const falloff = Math.min(1, Math.max(0, (1 - drop.y / rain.height) / 0.35));
        ctx.strokeStyle = `rgba(${rgb}, ${(drop.alpha * falloff).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(drop.x - 0.12 * drop.len, drop.y - drop.len);
        ctx.lineTo(drop.x, drop.y);
        ctx.stroke();
      });
    }

    function tick(now) {
      if (reduceMotion.matches) {
        ctx.clearRect(0, 0, rain.width, rain.height);
        rain.frame = 0;
        return;
      }
      const dt = rain.last ? Math.min(0.05, (now - rain.last) / 1000) : 0;
      rain.last = now;
      draw(dt);
      rain.frame = requestAnimationFrame(tick);
    }

    function start() {
      if (rain.frame || document.hidden || !rain.heroVisible) return;
      rain.last = 0;
      rain.frame = requestAnimationFrame(tick);
    }

    function stop() {
      cancelAnimationFrame(rain.frame);
      rain.frame = 0;
    }

    size();
    start();
    window.addEventListener("resize", requestSize);
    document.addEventListener("visibilitychange", () => (document.hidden ? stop() : start()));
    if ("IntersectionObserver" in window) {
      const observer = new IntersectionObserver((entries) => {
        rain.heroVisible = entries[0].isIntersecting;
        if (rain.heroVisible) return start();
        stop();
      });
      observer.observe(canvas);
    }
  }

  // 8. Water calculator. Same numbers as engine/config.py: 0.12 mL per output token, 1.5x exaggeration.
  const ML_PER_TOKEN = 0.12;
  const EXAGGERATION = 1.5;
  const HAIKU_WEIGHT = 0.3;
  const OPUS_SHARE = 0.15;
  const BLOAT = 1.35;
  const DAILY_BUDGET_ML = 250000;
  const BOTTLE_ML = 500;
  const SHOWER_ML = 65000;
  const oneDecimal = new Intl.NumberFormat("en-CA", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const whole = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 });

  function formatTokens(tokens) {
    if (tokens >= 1000000) return `${Number((tokens / 1000000).toFixed(2))}M`;
    return `${Math.round(tokens / 1000)}k`;
  }

  function formatVolume(ml) {
    if (ml < 1000) return `${whole.format(ml)} mL`;
    const liters = ml / 1000;
    if (liters < 100) return `${oneDecimal.format(liters)} L`;
    return `${whole.format(liters)} L`;
  }

  function initCalculator() {
    const input = document.getElementById("calc-tokens");
    if (!input) return;
    const view = {
      tokens: document.getElementById("calc-tokens-out"),
      big: document.getElementById("calc-big"),
      ff: document.getElementById("calc-ff"),
      bigBar: document.getElementById("calc-big-bar"),
      ffBar: document.getElementById("calc-ff-bar"),
      saved: document.getElementById("calc-saved"),
      relatable: document.getElementById("calc-relatable"),
      budget: document.getElementById("calc-budget"),
      budgetBar: document.getElementById("calc-budget-bar"),
    };

    function render() {
      const tokens = Number(input.value);
      const big = tokens * BLOAT * ML_PER_TOKEN * EXAGGERATION;
      const ff = tokens * (OPUS_SHARE + (1 - OPUS_SHARE) * HAIKU_WEIGHT) * ML_PER_TOKEN * EXAGGERATION;
      const saved = big - ff;
      const budgetPct = (ff / DAILY_BUDGET_ML) * 100;
      const tokensText = `${formatTokens(tokens)} tokens`;

      input.setAttribute("aria-valuetext", tokensText);
      view.tokens.textContent = tokensText;
      view.big.textContent = formatVolume(big);
      view.ff.textContent = formatVolume(ff);
      view.bigBar.style.width = "100%";
      view.ffBar.style.width = `${((ff / big) * 100).toFixed(2)}%`;
      view.saved.textContent = `${formatVolume(saved)} saved · ${Math.round((saved / big) * 100)}% less water`;
      view.relatable.textContent =
        saved >= SHOWER_ML
          ? `≈ ${(saved / SHOWER_ML).toFixed(1)} showers saved`
          : `≈ ${Math.round(saved / BOTTLE_ML)} water bottles saved`;
      view.budget.textContent = `${budgetPct.toFixed(1)}%`;
      view.budgetBar.style.width = `${Math.min(100, budgetPct).toFixed(2)}%`;
    }

    input.addEventListener("input", render);
    render();
  }

  // 9. Copy buttons. Without the async clipboard API (plain HTTP), the command text is selected instead.
  function initCopyButtons() {
    document.querySelectorAll(".copy-btn[data-copy]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!navigator.clipboard) {
          selectCommand(btn);
          return;
        }
        navigator.clipboard.writeText(btn.dataset.copy).then(
          () => markCopied(btn),
          () => selectCommand(btn),
        );
      });
    });
  }

  function markCopied(btn) {
    btn.dataset.copied = "true";
    btn.setAttribute("aria-label", "Copied");
    setTimeout(() => {
      btn.removeAttribute("data-copied");
      btn.setAttribute("aria-label", "Copy command");
    }, 1600);
  }

  function selectCommand(btn) {
    const code = btn.parentElement.querySelector("code");
    const range = document.createRange();
    range.selectNodeContents(code);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // Bootstrap
  initOS();
  window.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("scroll", requestScrollFrame, { passive: true });
  window.addEventListener("resize", requestScrollFrame);
  window.addEventListener("load", requestScrollFrame);
  requestScrollFrame();
  initReveal();
  initRain();
  initCalculator();
  initCopyButtons();
  document.getElementById("year").textContent = String(new Date().getFullYear());
})();
