// View 1: every run aligned at its opening week, plus median, IQR band and a
// "shows still running" strip that hosts the week-window brush.
/* global d3 */
import { METRICS } from "./data.js";
import { separateLabels } from "./compute.js";
import { COLORS, tooltip } from "./ui.js";

const MARGIN = { top: 22, right: 168, bottom: 30, left: 56 };
const STRIP = { height: 96, top: 10, bottom: 34 };
const HOVER_PX = 9; // max pixel distance for hovering a line

export function createMainView(root, data, { onSelect, onWindow }) {
  const wrap = d3.select(root).append("div").attr("class", "plot-wrap");
  const canvas = wrap.append("canvas").attr("class", "lines-canvas").attr("aria-hidden", true);
  const svg = wrap.append("svg").attr("class", "main-svg").attr("role", "img");
  const stripSvg = d3.select(root).append("svg").attr("class", "strip-svg");

  const g = svg.append("g");
  const gGrid = g.append("g").attr("class", "grid");
  const gWindow = g.append("g");
  const gBand = g.append("path").attr("class", "iqr-band");
  const gNaive = g.append("path").attr("class", "median-naive");
  const gMedian = g.append("path").attr("class", "median-line");
  const gSelected = g.append("path").attr("class", "selected-line");
  const gHover = g.append("path").attr("class", "hover-line");
  const gCross = g.append("line").attr("class", "crosshair");
  const gLabels = g.append("g").attr("class", "direct-labels");
  const gX = g.append("g").attr("class", "axis x-axis");
  const gY = g.append("g").attr("class", "axis y-axis");
  const xTitle = g.append("text").attr("class", "axis-title").attr("text-anchor", "end");
  const yTitle = g.append("text").attr("class", "axis-title").attr("text-anchor", "start");
  const overlay = g.append("rect").attr("class", "overlay").attr("fill", "transparent");

  const sg = stripSvg.append("g");
  const sArea = sg.append("path").attr("class", "survival-area");
  const sCohort = sg.append("g").attr("class", "cohort-marker");
  const sX = sg.append("g").attr("class", "axis x-axis");
  const sY = sg.append("g").attr("class", "axis y-axis");
  const sTitle = sg.append("text").attr("class", "axis-title");
  const sHint = sg.append("text").attr("class", "brush-hint");
  const gBrush = sg.append("g").attr("class", "brush");

  let current = null; // { s, model, x, y }
  let hoveredId = null;

  const brush = d3.brushX().on("end", (event) => {
    if (!event.sourceEvent || !current) return; // ignore programmatic moves
    if (!event.selection) return onWindow(null);
    let [a, b] = event.selection.map(current.x.invert).map(Math.round);
    if (b - a < 2) b = Math.min(current.s.range, a + 2);
    onWindow([a, b]);
  });

  function lineFor(run, metric, x, y, range) {
    const m = METRICS[metric];
    const [lo, hi] = y.domain();
    return d3
      .line()
      .defined((w) => m.value(run, w) != null)
      .x((w) => x(w))
      .y((w) => y(Math.max(lo, Math.min(hi, m.value(run, w)))))(d3.range(0, Math.min(run.last, range) + 1));
  }

  function drawCanvas(s, model, x, y, iw, ih) {
    const dpr = window.devicePixelRatio || 1;
    const node = canvas.node();
    node.width = (iw + MARGIN.left + MARGIN.right) * dpr;
    node.height = (ih + MARGIN.top + MARGIN.bottom) * dpr;
    node.style.width = `${iw + MARGIN.left + MARGIN.right}px`;
    node.style.height = `${ih + MARGIN.top + MARGIN.bottom}px`;
    const ctx = node.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, MARGIN.left * dpr, MARGIN.top * dpr);
    ctx.clearRect(-MARGIN.left, -MARGIN.top, node.width, node.height);
    ctx.lineWidth = 1;
    ctx.lineJoin = "round";
    const m = METRICS[s.metric];
    const [lo, hi] = y.domain();
    // Non-cohort runs first (lighter), cohort runs on top.
    const ordered = [...model.aligned].sort((p, q) => model.cohortIds.has(p.id) - model.cohortIds.has(q.id));
    for (const r of ordered) {
      const inCohort = model.cohortIds.has(r.id);
      ctx.strokeStyle = COLORS.context;
      ctx.globalAlpha = s.cohort === "fixed" ? (inCohort ? 0.16 : 0.035) : 0.09;
      ctx.beginPath();
      let pen = false;
      for (let w = 0; w <= Math.min(r.last, s.range); w++) {
        const v = m.value(r, w);
        if (v == null) {
          pen = false;
          continue;
        }
        const px = x(w);
        const py = y(Math.max(lo, Math.min(hi, v)));
        if (pen) ctx.lineTo(px, py);
        else ctx.moveTo(px, py);
        pen = true;
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function render(s, model) {
    const width = Math.max(280, root.clientWidth);
    MARGIN.right = width < 640 ? 104 : 168; // room for direct labels
    const iw = width - MARGIN.left - MARGIN.right;
    const ih = Math.max(260, Math.min(420, Math.round(iw * 0.55)));
    const metric = METRICS[s.metric];
    const x = d3.scaleLinear().domain([0, s.range]).range([0, iw]);
    const y = d3.scaleLinear().domain(model.yDomain).range([ih, 0]).nice();
    current = { s, model, x, y, iw, ih };

    svg.attr("width", width).attr("height", ih + MARGIN.top + MARGIN.bottom);
    svg.attr("aria-label", `Line chart of ${metric.label} by week since opening for ${model.aligned.length} shows`);
    g.attr("transform", `translate(${MARGIN.left},${MARGIN.top})`);
    drawCanvas(s, model, x, y, iw, ih);

    // Axes + grid
    gGrid.call(d3.axisLeft(y).ticks(6).tickSize(-iw).tickFormat("")).call((a) => a.select(".domain").remove());
    gY.call(d3.axisLeft(y).ticks(6).tickFormat(metric.axisFmt)).call((a) => a.select(".domain").remove());
    gX.attr("transform", `translate(0,${ih})`).call(d3.axisBottom(x).ticks(Math.min(13, s.range / 4, iw / 45)));
    xTitle.attr("x", iw).attr("y", ih + 28).text("Weeks since opening →");
    yTitle.attr("x", -MARGIN.left + 2).attr("y", -12).text(`↑ ${metric.label}`);

    // Brushed window highlight
    const win = s.window;
    const wr = gWindow.selectAll("rect").data(win ? [win] : []);
    wr.join("rect")
      .attr("class", "window-rect")
      .attr("x", (d) => x(d[0]))
      .attr("width", (d) => Math.max(1, x(d[1]) - x(d[0])))
      .attr("y", 0)
      .attr("height", ih);

    // Median + IQR band
    const defined = (p) => p.med != null;
    gBand.attr(
      "d",
      d3.area().defined(defined).x((p) => x(p.w)).y0((p) => y(p.q1)).y1((p) => y(p.q3))(model.curve)
    );
    gMedian.attr("d", d3.line().defined(defined).x((p) => x(p.w)).y((p) => y(p.med))(model.curve));
    gNaive
      .attr("d", s.cohort === "fixed" ? d3.line().defined(defined).x((p) => x(p.w)).y((p) => y(p.med))(model.naive) : null);

    // Selected show
    const sel = s.selected != null ? data.runs[s.selected] : null;
    gSelected.attr("d", sel && !sel.lc ? lineFor(sel, s.metric, x, y, s.range) : null);
    drawHover();

    // Direct labels at line ends
    const lastDefined = (curve) => [...curve].reverse().find(defined);
    const labels = [];
    const medEnd = lastDefined(model.curve);
    if (medEnd)
      labels.push({
        cls: "label-median",
        text: s.cohort === "fixed" ? (width < 640 ? `median (${model.cohort.length})` : `median of ${model.cohort.length} survivors`) : "median, all running",
        x: x(medEnd.w),
        y: y(medEnd.med),
      });
    const naiveEnd = s.cohort === "fixed" ? lastDefined(model.naive) : null;
    if (naiveEnd) labels.push({ cls: "label-naive", text: width < 640 ? "all running" : "median, all running", x: x(naiveEnd.w), y: y(naiveEnd.med) });
    if (sel && !sel.lc) {
      const lastW = d3.range(Math.min(sel.last, s.range), -1, -1).find((w) => metric.value(sel, w) != null);
      if (lastW != null)
        labels.push({ cls: "label-selected", text: sel.show, x: x(lastW), y: y(Math.max(y.domain()[0], Math.min(y.domain()[1], metric.value(sel, lastW)))) });
    }
    separateLabels(labels, 13, [6, ih - 4]);
    gLabels
      .selectAll("text")
      .data(labels)
      .join("text")
      .attr("class", (d) => d.cls)
      .attr("x", (d) => d.x + 6)
      .attr("y", (d) => d.y)
      .attr("dy", "0.32em")
      .text((d) => d.text);

    overlay.attr("width", iw).attr("height", ih);
    renderStrip(s, model, x, iw);
  }

  function renderStrip(s, model, x, iw) {
    const width = iw + MARGIN.left + MARGIN.right;
    const sih = STRIP.height - STRIP.top - STRIP.bottom;
    stripSvg.attr("width", width).attr("height", STRIP.height);
    sg.attr("transform", `translate(${MARGIN.left},${STRIP.top})`);
    const ys = d3
      .scaleLinear()
      .domain([0, d3.max(model.survival, (d) => d.n) || 1])
      .range([sih, 0])
      .nice();
    sArea.attr("d", d3.area().x((d) => x(d.w)).y0(sih).y1((d) => ys(d.n)).curve(d3.curveStepAfter)(model.survival));
    sX.attr("transform", `translate(0,${sih})`).call(d3.axisBottom(x).ticks(Math.min(13, s.range / 4, iw / 45)));
    sY.call(d3.axisLeft(ys).ticks(2)).call((a) => a.select(".domain").remove());
    sTitle.attr("x", iw + 8).attr("y", 8).text("shows still running");
    sHint
      .attr("x", iw + 8)
      .attr("y", 24)
      .text(s.window ? "drag to move, click outside to clear" : "← drag to pick weeks");

    // Marker: how many shows survive to the end of the window (the fixed cohort)
    const end = model.window[1];
    const surv = model.survival[Math.min(end, model.survival.length - 1)];
    const mk = sCohort.selectAll("g").data(s.cohort === "fixed" && surv ? [surv] : []).join((enter) => {
      const e = enter.append("g");
      e.append("line");
      e.append("text");
      return e;
    });
    mk.select("line").attr("x1", x(end)).attr("x2", x(end)).attr("y1", 0).attr("y2", sih);
    mk.select("text")
      .attr("x", x(end) - 4)
      .attr("y", ys(surv?.n ?? 0) - 4)
      .attr("text-anchor", "end")
      .text(surv ? `${surv.n} reach week ${end}` : "");

    brush.extent([
      [0, 0],
      [iw, sih],
    ]);
    gBrush.call(brush);
    gBrush.call(brush.move, s.window ? s.window.map(x) : null);
  }

  // ---- Hover & click -------------------------------------------------------
  function nearestRun(mx, my) {
    const { s, model, x, y } = current;
    const w = Math.round(x.invert(mx));
    const m = METRICS[s.metric];
    const [lo, hi] = y.domain();
    let best = null;
    let bestD = HOVER_PX;
    for (const r of model.aligned) {
      const v = m.value(r, w);
      if (v == null) continue;
      const d = Math.abs(y(Math.max(lo, Math.min(hi, v))) - my);
      if (d < bestD) {
        bestD = d;
        best = r;
      }
    }
    return { w, run: best };
  }

  function drawHover() {
    if (!current) return;
    const { s, x, y } = current;
    const r = hoveredId != null ? data.runs[hoveredId] : null;
    gHover.attr("d", r && r.id !== s.selected ? lineFor(r, s.metric, x, y, s.range) : null);
  }

  overlay
    .on("mousemove", (event) => {
      const [mx, my] = d3.pointer(event);
      const { s, model, x, ih } = current;
      const { w, run } = nearestRun(mx, my);
      const m = METRICS[s.metric];
      hoveredId = run ? run.id : null;
      drawHover();
      overlay.style("cursor", run ? "pointer" : "crosshair");
      gCross.attr("x1", x(w)).attr("x2", x(w)).attr("y1", 0).attr("y2", ih).style("opacity", 1);
      const p = model.curve[w];
      const html = run
        ? `<strong>${run.show}</strong><span>${run.theatre} · opened ${d3.timeFormat("%b %Y")(run.open)}</span>
           <span>Week ${w}: <b>${m.fmt(m.value(run, w))}</b>${p && p.med != null ? ` (median ${m.fmt(p.med)})` : ""}</span>
           <em>click to select</em>`
        : `<strong>Week ${w} since opening</strong>` +
          (p && p.med != null
            ? `<span>Median: <b>${m.fmt(p.med)}</b></span><span>Middle 50%: ${m.fmt(p.q1)} – ${m.fmt(p.q3)}</span><span>${p.n} shows in this median</span>`
            : `<span>${s.cohort === "fixed" ? "Outside the fixed cohort's window" : "Too few shows"}</span>`);
      tooltip.show(event, html);
    })
    .on("mouseleave", () => {
      hoveredId = null;
      drawHover();
      gCross.style("opacity", 0);
      tooltip.hide();
    })
    .on("click", (event) => {
      const [mx, my] = d3.pointer(event);
      const { run } = nearestRun(mx, my);
      onSelect(run ? run.id : null);
    });

  return { render };
}
