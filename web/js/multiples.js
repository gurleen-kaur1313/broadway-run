// View 3: small multiples, one mini chart per show, on the same scales as View 1.
/* global d3 */
import { METRICS } from "./data.js";
import { departure } from "./compute.js";

const MAX_CARDS = 48;
const SPARK = { w: 150, h: 50 };

export const SORTS = [
  { key: "above", label: "Most above the median" },
  { key: "below", label: "Most below the median" },
  { key: "short", label: "Shortest run first" },
  { key: "long", label: "Longest run first" },
  { key: "recent", label: "Most recent opening" },
];

export function createMultiples(root, data, { onSelect, onSort }) {
  const head = d3.select(root).append("div").attr("class", "multiples-head");
  const sortSel = head.append("label").attr("class", "inline-control");
  sortSel.append("span").text("Sort");
  const select = sortSel.append("select").attr("id", "sort-select");
  select
    .selectAll("option")
    .data(SORTS)
    .join("option")
    .attr("value", (d) => d.key)
    .text((d) => d.label);
  select.on("change", (event) => onSort(event.target.value));
  const count = head.append("span").attr("class", "multiples-count");
  const grid = d3.select(root).append("div").attr("class", "multiples-grid");

  function sortRuns(runs, s, dep) {
    const by = {
      above: (p, q) => d3.descending(dep.get(p.id) ?? -Infinity, dep.get(q.id) ?? -Infinity),
      below: (p, q) => d3.ascending(dep.get(p.id) ?? Infinity, dep.get(q.id) ?? Infinity),
      short: (p, q) => d3.ascending(p.len, q.len) || d3.ascending(p.open, q.open),
      long: (p, q) => d3.descending(p.len, q.len),
      recent: (p, q) => d3.descending(p.open, q.open),
    }[s.sort];
    return [...runs].sort(by);
  }

  function render(s, model) {
    select.property("value", s.sort);
    const m = METRICS[s.metric];
    const win = model.window;

    // In departure sorts only shows that have data inside the window make sense.
    const dep = new Map(model.aligned.map((r) => [r.id, departure(r, s.metric, model.curve, win)]));
    let pool = model.aligned;
    if (s.sort === "above" || s.sort === "below") pool = pool.filter((r) => dep.get(r.id) != null);
    let list = sortRuns(pool, s, dep).slice(0, MAX_CARDS);
    if (s.selected != null && !list.some((r) => r.id === s.selected) && !data.runs[s.selected].lc) {
      list = [data.runs[s.selected], ...list.slice(0, MAX_CARDS - 1)];
    }
    count.text(`showing ${list.length} of ${pool.length} shows`);

    const x = d3.scaleLinear().domain([0, s.range]).range([1, SPARK.w - 1]);
    const y = d3.scaleLinear().domain(model.yDomain).range([SPARK.h - 2, 2]).nice();
    const [lo, hi] = y.domain();
    const clamp = (v) => Math.max(lo, Math.min(hi, v));
    const medPath = d3.line().defined((p) => p.med != null).x((p) => x(p.w)).y((p) => y(p.med))(model.curve);

    const cards = grid
      .selectAll("button.card")
      .data(list, (r) => r.id)
      .join((enter) => {
        const b = enter.append("button").attr("class", "card").attr("type", "button");
        b.append("span").attr("class", "card-title");
        b.append("span").attr("class", "card-meta");
        const sv = b.append("svg").attr("viewBox", `0 0 ${SPARK.w} ${SPARK.h}`).attr("aria-hidden", true);
        sv.append("rect").attr("class", "window-rect");
        sv.append("path").attr("class", "spark-median");
        sv.append("path").attr("class", "spark-line");
        return b;
      })
      .order()
      .classed("is-selected", (r) => r.id === s.selected)
      .on("click", (_, r) => onSelect(r.id === s.selected ? null : r.id));

    cards.select(".card-title").text((r) => r.show).attr("title", (r) => r.show);
    cards.select(".card-meta").text((r) => {
      const d = dep.get(r.id);
      const len = `${d3.format(",")(r.len)} wk${r.len === 1 ? "" : "s"}${r.rc ? "+" : ""}`;
      return `${r.year} · ${len}${d != null ? ` · ${m.diff(d)}` : ""}`;
    });
    cards.attr("aria-label", (r) => `${r.label}, ran ${r.len} weeks. Select to highlight.`);
    cards
      .select(".window-rect")
      .attr("x", s.window ? x(win[0]) : 0)
      .attr("width", s.window ? Math.max(1, x(win[1]) - x(win[0])) : 0)
      .attr("height", SPARK.h);
    cards.select(".spark-median").attr("d", medPath);
    cards.select(".spark-line").attr("d", (r) =>
      d3
        .line()
        .defined((w) => m.value(r, w) != null)
        .x(x)
        .y((w) => y(clamp(m.value(r, w))))(d3.range(0, Math.min(r.last, s.range) + 1))
    );
  }

  return { render };
}
