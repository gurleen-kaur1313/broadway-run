// Shared colours and the tooltip. Colours mirror the CSS custom properties.
/* global d3 */

export const COLORS = {
  ink: "#1b2233",       // median / typical run
  context: "#8a94a8",   // faint lines for all shows (drawn with low alpha)
  accent: "#c0435a",    // the one selected show
  // ColorBrewer 5-class Blues: monotone in lightness, safe for colour-blind readers and greyscale.
  seq: ["#eff3ff", "#bdd7e7", "#6baed6", "#3182bd", "#08519c"],
  empty: "#f3f3f1",
};

/** Seat-share bins for the heatmap (shared with the legend). */
export const CAP_THRESHOLDS = [0.6, 0.7, 0.8, 0.9];
export const CAP_BIN_LABELS = ["under 60%", "60–70%", "70–80%", "80–90%", "90%+"];

const tip = d3.select("body").append("div").attr("class", "tooltip").attr("role", "status").style("opacity", 0);

export const tooltip = {
  show(event, html) {
    tip.html(html).style("opacity", 1);
    const { innerWidth, innerHeight } = window;
    const node = tip.node();
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    let left = event.clientX + 14;
    let top = event.clientY + 14;
    if (left + w > innerWidth - 8) left = event.clientX - w - 14;
    if (top + h > innerHeight - 8) top = event.clientY - h - 14;
    tip.style("left", `${left}px`).style("top", `${top}px`);
  },
  hide() {
    tip.style("opacity", 0);
  },
};
