/* Fludder Agentic Fractalling diagram. Plain script, loaded with defer, no dependencies.
   Sections in order: presets, state, SVG helpers, drawing, visibility, size and step wiring, bootstrap. */
(function () {
  "use strict";

  const figure = document.getElementById("dg");
  const svg = document.getElementById("dg-svg");
  if (!figure || !svg) return;

  const NS = "http://www.w3.org/2000/svg";
  const LAYERS = ["edges", "packets", "nodes", "extras"];
  const SIZE_ORDER = ["trivial", "small", "medium", "large"];
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const readout = document.getElementById("dg-readout");
  const sizeButtons = [...figure.querySelectorAll(".dg-size")];
  const steps = [...document.querySelectorAll(".fw-step")];
  // The <title> and <desc> stay across renders; everything else is rebuilt.
  const head = [...svg.children];

  // An empty lead list means no tree: one Haiku worker straight under the Delegator.
  const PRESETS = {
    trivial: { readout: "Trivial: 1 Delegator, 1 Haiku worker, no tree", leads: [] },
    small: {
      readout: "Small: 1 Delegator, 1 domain lead, 2 Haiku workers",
      leads: [{ title: "Project scaffold", file: "src/main.py", workers: 2 }],
    },
    medium: {
      readout: "Medium: 1 Delegator, 3 domain leads, 6 Haiku workers",
      leads: [
        { title: "API", file: "api/routes.py", workers: 2 },
        { title: "Web UI", file: "web/App.tsx", workers: 2 },
        { title: "Docs", file: "docs/README.md", workers: 2 },
      ],
    },
    large: {
      readout: "Large: 1 Delegator, 4 domain leads, 12 Haiku workers",
      leads: [
        { title: "Sensor ingest", file: "ingest/modbus.rs", workers: 3 },
        { title: "Forecast API", file: "api/forecast.py", workers: 3 },
        { title: "Dashboard", file: "web/Chart.tsx", workers: 3 },
        { title: "Deploy", file: "deploy/Dockerfile", workers: 3 },
      ],
    },
  };

  let step = Number(figure.dataset.step) || 1;
  let userChoseSize = false;
  let cycleStarted = false;

  // Attribute values are stringified here so callers can pass numbers directly.
  function make(tag, attrs, text) {
    const node = document.createElementNS(NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, String(value));
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function label(cls, x, y, text) {
    return make("text", { class: cls, x, y, "text-anchor": "middle" }, text);
  }

  function edge(d, tier, from, focus, cls = "dg-edge") {
    return make("path", { class: cls, d, "data-tier": tier, "data-from": from, "data-focus": focus });
  }

  function tag(cx, top, file, from, focus) {
    const group = make("g", { class: "dg-tag", "data-from": from, "data-focus": focus });
    group.append(make("rect", { class: "dg-tag-box", x: cx - 64, y: top, width: 128, height: 20, rx: 6 }), label("dg-tag-text", cx, top + 14, file));
    return group;
  }

  // Lead centres spread under the Delegator and tighten when there are many leads.
  function leadCenters(count) {
    const spacing = Math.min(150, 592 / count);
    return Array.from({ length: count }, (_, i) => 320 + (i - (count - 1) / 2) * spacing);
  }

  function drawBackbone(layers, current) {
    const scan = make("g", { class: "dg-node dg-node--scan", "data-tier": "scan", "data-from": 1, "data-focus": 1 });
    scan.append(
      make("rect", { class: "dg-box", x: 24, y: 28, width: 150, height: 56, rx: 12 }),
      label("dg-label", 99, 52, "Project scan"),
      label("dg-sub", 99, 70, "tree · README · manifests"),
    );
    const delegator = make("g", { class: "dg-node dg-node--delegator", "data-tier": "delegator", "data-from": 1, "data-focus": 2 });
    delegator.append(
      make("rect", { class: "dg-box", x: 230, y: 24, width: 180, height: 64, rx: 14 }),
      label("dg-label", 320, 50, "Delegator"),
      label("dg-sub", 320, 70, "Opus · plans, no code"),
    );
    layers.edges.append(edge("M174 56 H230", "scan", 1, 1));
    layers.nodes.append(scan, delegator, meter(current));
  }

  // The meter shows all four sizes with the current one highlighted, so the readout has a visual anchor.
  function meter(current) {
    const group = make("g", { class: "dg-meter", "data-from": 2, "data-focus": 2 });
    group.append(make("text", { class: "dg-meter-cap", x: 446, y: 24, "text-anchor": "start" }, "job size"));
    SIZE_ORDER.forEach((name, i) => {
      const chip = make("g", { class: name === current ? "dg-meter-chip is-current" : "dg-meter-chip", "data-size": name });
      chip.append(
        make("rect", { class: "dg-meter-box", x: 446 + i * 43, y: 32, width: 40, height: 24, rx: 7 }),
        make("text", { class: "dg-meter-text", x: 466 + i * 43, y: 48, "text-anchor": "middle" }, name),
      );
      group.append(chip);
    });
    return group;
  }

  function drawTrivial(layers, workerPaths) {
    const d = "M320 88 C320 150 320 170 320 224";
    const worker = make("g", { class: "dg-node dg-node--worker", "data-tier": "worker", "data-from": 2, "data-focus": 4 });
    worker.append(
      make("circle", { class: "dg-box", cx: 320, cy: 250, r: 26 }),
      label("dg-label", 320, 254, "Haiku"),
      label("dg-sub", 320, 296, "one worker, no tree"),
    );
    layers.edges.append(edge(d, "worker", 2, 4));
    layers.nodes.append(worker, tag(320, 306, "hello.py", 3, 4));
    workerPaths.push(d);

    const lock = make("g", { class: "dg-lock", "data-from": 4, "data-focus": 4 });
    lock.append(label("dg-lock-text", 320, 350, "nothing to share, nothing to lock"));
    layers.extras.append(lock);
  }

  function drawLeads(layers, leads, cxs, workerPaths) {
    const workers = leads.map((lead, i) => drawLead(layers, lead, cxs[i], workerPaths));
    drawLock(layers, workers[0]);
  }

  // Returns the worker centres and groups so the file lock can reference the first lead's workers.
  function drawLead(layers, lead, cx, workerPaths) {
    const group = make("g", { class: "dg-node dg-node--lead", "data-tier": "lead", "data-from": 2, "data-focus": 3 });
    group.append(
      make("rect", { class: "dg-box", x: cx - 64, y: 176, width: 128, height: 54, rx: 12 }),
      label("dg-label", cx, 199, lead.title),
      label("dg-sub", cx, 217, "Opus lead"),
    );
    layers.edges.append(edge(`M320 88 C320 132 ${cx} 132 ${cx} 176`, "lead", 2, 3));
    layers.nodes.append(group, tag(cx, 238, lead.file, 3, 3));

    const n = lead.workers;
    return Array.from({ length: n }, (_, j) => {
      const wx = cx + (j - (n - 1) / 2) * 44;
      const worker = make("g", { class: "dg-node dg-node--worker", "data-tier": "worker", "data-from": 2, "data-focus": 4 });
      worker.append(make("circle", { class: "dg-box", cx: wx, cy: 330, r: 17 }), label("dg-label dg-label--sm", wx, 333, "Haiku"));
      const d = `M${cx} 258 C${cx} 290 ${wx} 282 ${wx} 313`;
      layers.edges.append(edge(d, "worker", 2, 4));
      layers.nodes.append(worker);
      workerPaths.push(d);
      return { x: wx, group: worker };
    });
  }

  // Two workers of the first lead write the same file, so the second one waits for the lock.
  function drawLock(layers, [first, second]) {
    const mx = (first.x + second.x) / 2;
    const glyph = make("g", { class: "dg-lock-glyph" });
    glyph.append(
      make("rect", { x: mx - 4, y: 391, width: 8, height: 7, rx: 1.5 }),
      make("path", { d: `M${mx - 2.5} 391 v-2.5 a2.5 2.5 0 0 1 5 0 v2.5` }),
    );
    const lock = make("g", { class: "dg-lock", "data-from": 4, "data-focus": 4 });
    lock.append(
      make("path", { class: "dg-lock-line", d: `M${first.x} 347 L${mx} 380` }),
      make("path", { class: "dg-lock-line", d: `M${second.x} 347 L${mx} 380` }),
      make("path", { class: "dg-lock-file", d: `M${mx - 9} 380 h12 l6 6 v16 h-18 z` }),
      glyph,
      label("dg-lock-text", Math.max(mx, 92), 424, "shared file: one at a time"),
      label("dg-sub", second.x, 362, "waits"),
    );
    second.group.classList.add("is-waiting");
    layers.extras.append(lock);
  }

  // Fable only appears when there is a tree. Trivial jobs get an idle node and no edge.
  function drawFable(layers, lastCx) {
    const trivial = lastCx === undefined;
    const fable = make("g", {
      class: trivial ? "dg-node dg-node--fable is-idle" : "dg-node dg-node--fable",
      "data-tier": "fable",
      "data-from": 5,
      "data-focus": 5,
    });
    fable.append(
      make("rect", { class: "dg-box", x: 448, y: 440, width: 168, height: 52, rx: 12 }),
      label("dg-label", 532, 462, "Fable"),
      label("dg-sub", 532, 480, trivial ? "no leads, not needed" : "only for a blocker"),
    );
    layers.nodes.append(fable);
    if (trivial) return;
    const bend = Math.min(lastCx + 64 + 60, 630);
    layers.edges.append(edge(`M${lastCx + 64} 203 C${bend} 203 ${bend} 400 532 440`, "fable", 5, 5, "dg-edge dg-edge--fable"));
  }

  function drawControls(layers) {
    const control = make("g", { class: "dg-control", "data-from": 6, "data-focus": 6 });
    const pills = [
      ["estimate", 80, 168, "Estimate · Continue"],
      ["talk", 260, 168, "Talk to the Delegator"],
      ["stop", 440, 120, "STOP ALL"],
    ];
    pills.forEach(([name, x, width, text]) => {
      const pill = make("g", { class: `dg-pill dg-pill--${name}` });
      pill.append(make("rect", { class: "dg-pill-box", x, y: 508, width, height: 32, rx: 16 }), label("dg-pill-text", x + width / 2, 529, text));
      control.append(pill);
    });
    layers.extras.append(control);
  }

  // Packets ride each worker edge. They are skipped entirely under reduced motion.
  function drawPackets(layers, paths) {
    if (reduceMotion.matches) return;
    paths.forEach((d) => {
      const packet = make("circle", { class: "dg-packet", r: 3.5, "data-from": 4, "data-focus": 4 });
      packet.append(make("animateMotion", { dur: "1.8s", repeatCount: "indefinite", begin: `${(Math.random() * 1.8).toFixed(2)}s`, path: d }));
      layers.packets.append(packet);
    });
  }

  function render(current) {
    const leads = PRESETS[current].leads;
    const cxs = leadCenters(leads.length);
    const workerPaths = [];
    const layers = Object.fromEntries(LAYERS.map((name) => [name, make("g", { class: "dg-layer", "data-layer": name })]));

    drawBackbone(layers, current);
    if (leads.length === 0) drawTrivial(layers, workerPaths);
    else drawLeads(layers, leads, cxs, workerPaths);
    drawFable(layers, cxs.at(-1));
    drawControls(layers);
    drawPackets(layers, workerPaths);
    svg.replaceChildren(...head, ...Object.values(layers));
    applyVisibility();
  }

  // Each element with data-from is on from that step, and full strength on its data-focus step.
  function applyVisibility() {
    svg.querySelectorAll("[data-from]").forEach((el) => {
      el.classList.toggle("is-on", step >= Number(el.dataset.from));
      el.classList.toggle("is-focus", step === Number(el.dataset.focus));
    });
  }

  function showSize(next) {
    figure.dataset.size = next;
    render(next);
    sizeButtons.forEach((btn) => btn.setAttribute("aria-checked", String(btn.dataset.size === next)));
    readout.textContent = PRESETS[next].readout;
  }

  // One-shot sequence on the first visit to step 2. A click from the user stops it at the next tick.
  function cycleSizes(queue) {
    const next = queue[0];
    if (!next || userChoseSize) return;
    showSize(next);
    setTimeout(() => cycleSizes(queue.slice(1)), 1100);
  }

  function setStep(next) {
    step = next;
    figure.dataset.step = String(next);
    steps.forEach((li) => li.classList.toggle("is-active", Number(li.dataset.step) === next));
    applyVisibility();
    if (next !== 2 || cycleStarted) return;
    cycleStarted = true;
    if (!reduceMotion.matches) cycleSizes(SIZE_ORDER);
  }

  sizeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      userChoseSize = true;
      showSize(btn.dataset.size);
    });
  });

  steps.forEach((li) => {
    li.addEventListener("click", () => setStep(Number(li.dataset.step)));
    li.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      setStep(Number(li.dataset.step));
    });
  });

  showSize("large");
  setStep(step);

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setStep(Number(entry.target.dataset.step));
        });
      },
      { rootMargin: "-50% 0px -40% 0px", threshold: 0 },
    );
    steps.forEach((li) => observer.observe(li));
  } else {
    setStep(6);
  }
})();
