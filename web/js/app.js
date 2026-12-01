// Entry point: loads data, builds controls, computes the shared model, and
// re-renders every linked view on each state change.
/* global d3 */
import { loadData, ERAS, METRICS } from "./data.js";
import { state, setState, subscribe, resetState, effectiveWindow, stateToHash, stateFromHash } from "./state.js";
import { alignedRuns, cohortRuns, quantileCurve, survivalCurve, pairedChange } from "./compute.js";
import { createMainView } from "./mainView.js";
import { createHeatmap } from "./heatmap.js";
import { createMultiples } from "./multiples.js";

const RANGES = [
  { key: 26, label: "6 months" },
  { key: 52, label: "1 year" },
  { key: 104, label: "2 years" },
  { key: 260, label: "5 years" },
];

/** Everything the views need, derived from the data + state. */
function computeModel(data, s) {
  const aligned = alignedRuns(data.runs, s);
  const window = effectiveWindow(s);
  const naive = quantileCurve(aligned, s.metric, 0, s.range);
  const cohort = cohortRuns(aligned, s);
  const curve = s.cohort === "fixed" ? quantileCurve(cohort, s.metric, 0, window[1]) : naive;
  return {
    aligned,
    window,
    naive,
    cohort,
    cohortIds: new Set(cohort.map((r) => r.id)),
    curve,
    survival: survivalCurve(aligned, s.range),
    paired: pairedChange(aligned, s.metric === "change" ? "cap" : s.metric, window),
    baseDomain: METRICS[s.metric].domain(aligned.length ? aligned : data.runs),
  };
}

/** Stretch the gross axis so a selected outlier (e.g. Hamilton) is never clipped. */
function yDomainFor(s, model, data) {
  const [lo, hi] = model.baseDomain;
  if (s.metric !== "gross" || s.selected == null) return [lo, hi];
  const top = d3.max(data.runs[s.selected].gross.slice(0, s.range + 1)) ?? 0;
  return [lo, Math.max(hi, top)];
}

// ---- Controls ---------------------------------------------------------------
function segmented(container, options, key) {
  const group = d3.select(container);
  group
    .selectAll("button")
    .data(options)
    .join("button")
    .attr("type", "button")
    .text((d) => d.label)
    .on("click", (_, d) => setState(key === "range" ? { range: d.key, window: null } : { [key]: d.key }));
  return () =>
    group
      .selectAll("button")
      .classed("active", (d) => d.key === state[key])
      .attr("aria-pressed", (d) => d.key === state[key]);
}

function buildControls(data) {
  const era = d3.select("#era-select").on("change", (e) => setState({ era: e.target.value }));
  era.selectAll("option").data(ERAS).join("option").attr("value", (d) => d.key).text((d) => d.label);

  const theatres = ["all", ...Array.from(new Set(data.runs.map((r) => r.theatre))).sort()];
  const th = d3.select("#theatre-select").on("change", (e) => setState({ theatre: e.target.value }));
  th.selectAll("option")
    .data(theatres)
    .join("option")
    .attr("value", (d) => d)
    .text((d) => (d === "all" ? "Any theatre" : d));

  const aligned = data.runs.filter((r) => !r.lc);
  d3.select("#show-list")
    .selectAll("option")
    .data(aligned)
    .join("option")
    .attr("value", (r) => r.label);
  const byLabel = new Map(aligned.map((r) => [r.label, r.id]));
  d3.select("#show-search").on("change", (e) => {
    const id = byLabel.get(e.target.value);
    if (id != null) setState({ selected: id });
  });

  const updaters = [
    segmented("#metric-group", Object.entries(METRICS).map(([key, m]) => ({ key, label: m.short })), "metric"),
    segmented(
      "#cohort-group",
      [
        { key: "fixed", label: "Fixed cohort" },
        { key: "all", label: "All running" },
      ],
      "cohort"
    ),
    segmented("#range-group", RANGES, "range"),
  ];

  d3.select("#reset").on("click", () => {
    resetState();
    d3.select("#show-search").property("value", "");
  });
  d3.select(window).on("keydown", (e) => {
    if (e.key === "Escape") setState({ selected: null });
  });

  return () => {
    era.property("value", state.era);
    th.property("value", state.theatre);
    updaters.forEach((u) => u());
  };
}

// ---- Text read-outs ---------------------------------------------------------
function renderReadout(s, model) {
  const m = METRICS[s.metric === "change" ? "cap" : s.metric];
  const [a, b] = model.window;
  const p = model.paired;
  const naiveAt = (w) => model.naive[w]?.med;
  const cohortAt = (w) => model.curve[w]?.med;
  const el = d3.select("#readout");

  if (!model.aligned.length) {
    el.html("<p>No shows match these filters.</p>");
    return;
  }
  const lines = [];
  lines.push(
    s.cohort === "fixed"
      ? `<p><b>Fixed cohort.</b> The bold median uses only the <b>${model.cohort.length}</b> shows (of ${model.aligned.length}) that were still running at week ${b}, so every week from 0 to ${b} compares the <i>same</i> shows. The dashed line is the median of whichever shows happened to still be running.</p>`
      : `<p><b>All running.</b> Each week's median uses whichever shows were still running then, so the mix of shows changes from week to week. Shows that close are usually the weaker ones, so this line can rise even if no show is gaining.</p>`
  );
  if (p.n >= 3) {
    const dir = p.medianDiff > 0 ? "gained" : "lost";
    lines.push(
      `<p><b>Same shows, week ${a} vs week ${b}:</b> the typical show ${dir} <b>${m.diff(Math.abs(p.medianDiff)).replace(/^[+−]/, "")}</b> (${m.fmt(p.medianStart)} → ${m.fmt(p.medianEnd)}); <b>${d3.format(".0%")(p.shareUp)}</b> of the ${p.n} shows that played through week ${b} went up.</p>`
    );
  }
  const nA = naiveAt(a);
  const nB = naiveAt(b);
  if (s.metric !== "gross" && nA != null && nB != null && cohortAt(b) != null && s.cohort === "fixed") {
    lines.push(
      `<p class="muted">For comparison, the "whoever is still running" median moves ${METRICS[s.metric].diff(nB - nA)} over the same weeks. Shows closing explain the difference between the two lines.</p>`
    );
  }
  el.html(lines.join(""));
}

function renderSelection(s, data) {
  const el = d3.select("#selection");
  if (s.selected == null) {
    el.classed("empty", true).html(`<p class="muted">Click a line or a small chart, or search for a show, to follow one run in every view.</p>`);
    return;
  }
  const r = data.runs[s.selected];
  const fmt = d3.timeFormat("%b %-d, %Y");
  const last = d3.timeWeek.offset(r.open ?? data.calendar[r.c0], r.last);
  const status = r.rc ? "still running when Broadway shut down (Mar 2020)" : `last week ${fmt(last)}`;
  el.classed("empty", false).html(`
    <div class="sel-head"><span class="sel-swatch"></span><strong>${r.show}</strong>
      <button type="button" id="clear-sel" aria-label="Clear selection">clear ✕</button></div>
    <p>${r.theatre}<br>Opened ${r.open ? fmt(r.open) : "before June 1985"}${r.pv ? ` after ${r.pv} preview week${r.pv > 1 ? "s" : ""}` : ""}<br>
       ${d3.format(",")(r.len)} weeks · ${status}<br>
       Opening month: ${d3.format(".0%")(r.base)} of seats filled</p>`);
  el.select("#clear-sel").on("click", () => setState({ selected: null }));
}

function renderTable(s, model) {
  const m = METRICS[s.metric];
  const step = Math.max(1, Math.round(s.range / 26));
  const rows = model.curve.filter((p) => p.w % step === 0 && p.med != null);
  const tbody = d3.select("#median-table tbody");
  d3.select("#median-table caption").text(
    `Median ${m.short} by week (${s.cohort === "fixed" ? `fixed cohort of ${model.cohort.length} shows` : "all running shows"})`
  );
  tbody
    .selectAll("tr")
    .data(rows)
    .join("tr")
    .html(
      (p) =>
        `<td>${p.w}</td><td>${p.n}</td><td>${m.fmt(p.q1)}</td><td><b>${m.fmt(p.med)}</b></td><td>${m.fmt(p.q3)}</td><td>${
          model.naive[p.w]?.med != null ? m.fmt(model.naive[p.w].med) : "–"
        }</td>`
    );
}

function renderTitles(s, model) {
  const [a, b] = model.window;
  d3.select("#main-sub").text(
    `${model.aligned.length} shows lined up at their opening week · ${METRICS[s.metric].label}`
  );
  d3.select("#heat-sub").text(
    s.window
      ? `Only weeks ${a}–${b} of each run count · filters apply`
      : "Every show-week in the data · filters apply"
  );
  d3.select("#window-chip")
    .classed("hidden", !s.window)
    .text(s.window ? `Weeks ${a}–${b} ✕` : "")
    .on("click", () => setState({ window: null }));
}

/** Drop hash values that do not refer to real options or runs. */
function sanitize(patch, data) {
  const ok = {
    era: (v) => ERAS.some((e) => e.key === v),
    theatre: (v) => v === "all" || data.runs.some((r) => r.theatre === v),
    metric: (v) => v in METRICS,
    cohort: (v) => v === "fixed" || v === "all",
    range: (v) => RANGES.some((r) => r.key === v),
    selected: (v) => Number.isInteger(v) && v >= 0 && v < data.runs.length,
    sort: (v) => ["above", "below", "short", "long", "recent"].includes(v),
    window: () => true,
  };
  const clean = Object.fromEntries(Object.entries(patch).filter(([k, v]) => ok[k]?.(v)));
  const range = clean.range ?? state.range;
  if (clean.window && (clean.window[0] < 0 || clean.window[1] > range)) delete clean.window;
  return clean;
}

// ---- Boot ---------------------------------------------------------------------
async function main() {
  const data = await loadData();
  d3.select("#data-note").text(
    `${d3.format(",")(data.meta.n_raw_rows)} weekly rows · ${data.meta.n_runs} runs · ${data.meta.data_start} to ${data.meta.data_end}. ` +
      `${data.meta.n_left_censored} runs already open in June 1985 are left out of the aligned views (opening unknown); ` +
      `${data.meta.n_right_censored} runs still open in March 2020 are marked “+”.`
  );

  const syncControls = buildControls(data);
  const views = [];
  const main = createMainView(document.getElementById("main-view"), data, {
    onSelect: (id) => setState({ selected: id }),
    onWindow: (w) => setState({ window: w }),
  });
  const heat = createHeatmap(document.getElementById("heatmap"), data);
  const mult = createMultiples(document.getElementById("multiples"), data, {
    onSelect: (id) => setState({ selected: id }),
    onSort: (sort) => setState({ sort }),
  });
  views.push(main, mult);

  let model = null;
  const MODEL_KEYS = ["era", "theatre", "metric", "cohort", "range", "window"];
  const HEAT_KEYS = ["era", "theatre", "window", "selected"];

  function update(s, changed) {
    if (!model || changed.some((k) => MODEL_KEYS.includes(k))) model = computeModel(data, s);
    model.yDomain = yDomainFor(s, model, data);
    syncControls();
    views.forEach((v) => v.render(s, model));
    if (changed.some((k) => HEAT_KEYS.includes(k))) heat.render(s);
    renderReadout(s, model);
    renderSelection(s, data);
    renderTable(s, model);
    renderTitles(s, model);
  }
  subscribe(update);
  subscribe(() => history.replaceState(null, "", stateToHash() || location.pathname));
  Object.assign(state, sanitize(stateFromHash(location.hash), data));
  update(state, Object.keys(state));

  let t;
  window.addEventListener("resize", () => {
    clearTimeout(t);
    t = setTimeout(() => update(state, ["resize", ...HEAT_KEYS]), 150);
  });
  document.body.classList.remove("loading");
}

main().catch((err) => {
  console.error(err);
  d3.select("#main-view").html(
    `<p class="error">Could not load data/runs.json. Run <code>python run.py</code> from the project folder (it builds the data and starts a local server).</p>`
  );
});
