// View 2: calendar heatmap, week of year × year, median % of seats filled.
/* global d3 */
import { heatmapRuns } from "./compute.js";
import { COLORS, CAP_THRESHOLDS, CAP_BIN_LABELS, tooltip } from "./ui.js";

const MARGIN = { top: 18, right: 8, bottom: 8, left: 36 };
const N_WEEKS = 52;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function createHeatmap(root, data) {
  const years = d3.range(d3.min(data.calYear), d3.max(data.calYear) + 1);
  const color = d3.scaleThreshold().domain(CAP_THRESHOLDS).range(COLORS.seq);

  // Legend (HTML, so it wraps and stays readable)
  const legend = d3.select(root).append("div").attr("class", "legend");
  legend.append("span").attr("class", "legend-title").text("Median seats filled:");
  COLORS.seq.forEach((c, i) => {
    const item = legend.append("span").attr("class", "legend-item");
    item.append("i").style("background", c);
    item.append("span").text(CAP_BIN_LABELS[i]);
  });
  const noData = legend.append("span").attr("class", "legend-item");
  noData.append("i").attr("class", "swatch-empty");
  noData.append("span").text("no data");

  const svg = d3.select(root).append("svg").attr("class", "heatmap-svg").attr("role", "img");
  const g = svg.append("g");
  const gCells = g.append("g");
  const gFoot = g.append("g").attr("class", "footprint");
  const gAxes = g.append("g").attr("class", "axis");

  function aggregate(s) {
    const cells = new Map(); // key -> values[]
    const [a, b] = s.window ?? [0, Infinity];
    for (const r of heatmapRuns(data.runs, s)) {
      for (let i = 0; i < r.cap.length; i++) {
        const v = r.cap[i];
        if (v == null || (s.window && (i < a || i > b))) continue;
        const c = r.c0 + i;
        const key = data.calYear[c] * 100 + data.calWoy[c];
        let arr = cells.get(key);
        if (!arr) cells.set(key, (arr = []));
        arr.push(v);
      }
    }
    return Array.from(cells, ([key, vals]) => ({
      year: Math.floor(key / 100),
      woy: key % 100,
      n: vals.length,
      med: d3.median(vals),
    }));
  }

  function render(s) {
    const width = Math.max(260, root.clientWidth);
    const iw = width - MARGIN.left - MARGIN.right;
    const cw = iw / N_WEEKS;
    const ch = Math.max(5, Math.min(9, cw * 0.8));
    const ih = ch * years.length;
    svg.attr("width", width).attr("height", ih + MARGIN.top + MARGIN.bottom);
    svg.attr("aria-label", "Heatmap of median seats filled by week of year and year");
    g.attr("transform", `translate(${MARGIN.left},${MARGIN.top})`);

    const x = (woy) => woy * cw;
    const y = (year) => (year - years[0]) * ch;
    const cells = aggregate(s);

    gCells
      .selectAll("rect")
      .data(cells, (d) => d.year * 100 + d.woy)
      .join("rect")
      .attr("x", (d) => x(d.woy))
      .attr("y", (d) => y(d.year))
      .attr("width", Math.max(1, cw - 1))
      .attr("height", Math.max(1, ch - 1))
      .attr("fill", (d) => color(d.med))
      .on("mousemove", (event, d) => {
        const date = d3.timeDay.offset(new Date(d.year, 0, 1), d.woy * 7);
        tooltip.show(
          event,
          `<strong>Week of ${d3.timeFormat("%b %-d, %Y")(date)}</strong>
           <span>Median seats filled: <b>${d3.format(".0%")(d.med)}</b></span>
           <span>${d.n} show-weeks${s.window ? ` (weeks ${s.window[0]}–${s.window[1]} of their runs)` : ""}</span>`
        );
      })
      .on("mouseleave", tooltip.hide);

    // Calendar footprint of the selected show
    const sel = s.selected != null ? data.runs[s.selected] : null;
    const foot = [];
    if (sel) {
      const seen = new Set();
      sel.cap.forEach((v, i) => {
        if (v == null) return;
        const c = sel.c0 + i;
        const key = data.calYear[c] * 100 + data.calWoy[c];
        if (!seen.has(key)) {
          seen.add(key);
          foot.push({ year: data.calYear[c], woy: data.calWoy[c] });
        }
      });
    }
    // A small accent dot per week keeps the underlying cell colour readable.
    gFoot
      .selectAll("circle")
      .data(foot)
      .join("circle")
      .attr("cx", (d) => x(d.woy) + (cw - 1) / 2)
      .attr("cy", (d) => y(d.year) + (ch - 1) / 2)
      .attr("r", Math.max(1.2, Math.min(cw, ch) * 0.22));

    // Axes: years every 5, month starts along the top
    gAxes.selectAll("*").remove();
    gAxes
      .selectAll(".yl")
      .data(years.filter((yr) => yr % 5 === 0 || yr === years[0] || yr === years[years.length - 1]))
      .join("text")
      .attr("x", -5)
      .attr("y", (yr) => y(yr) + ch / 2)
      .attr("dy", "0.32em")
      .attr("text-anchor", "end")
      .text((yr) => yr);
    gAxes
      .selectAll(".ml")
      .data(MONTHS)
      .join("text")
      .attr("x", (_, i) => x((d3.timeDay.count(new Date(2001, 0, 1), new Date(2001, i, 1))) / 7))
      .attr("y", -6)
      .text((m) => m);
  }

  return { render };
}
