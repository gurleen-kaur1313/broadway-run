// Loads runs.json and decorates each run with derived fields and metric accessors.
/* global d3 */

export const ERAS = [
  { key: "all", label: "Any year", from: -Infinity, to: Infinity },
  { key: "1985", label: "1985–89", from: 1985, to: 1989 },
  { key: "1990", label: "1990s", from: 1990, to: 1999 },
  { key: "2000", label: "2000s", from: 2000, to: 2009 },
  { key: "2010", label: "2010–20", from: 2010, to: 2020 },
];

const pct = d3.format(".0%");
const pts = (v) => `${v >= 0 ? "+" : "−"}${Math.abs(Math.round(v * 100))} pts`;
const money = (k) => `$${d3.format(".3~s")(k * 1000).replace("G", "B")}`;

/**
 * Metrics the user can switch between. `value(run, week)` returns a number or null.
 * `change` is each show measured against its own opening month, which removes
 * between-show differences (big vs small houses, hits vs flops) from the picture.
 */
export const METRICS = {
  cap: {
    label: "% of seats filled",
    short: "seats filled",
    value: (r, i) => r.cap[i] ?? null,
    fmt: pct,
    axisFmt: pct,
    domain: () => [0, 1.1],
    diff: pts,
  },
  change: {
    label: "Change in seats filled vs. the show's own opening month",
    short: "change vs opening",
    value: (r, i) => (r.cap[i] == null ? null : r.cap[i] - r.base),
    fmt: pts,
    axisFmt: (v) => (v === 0 ? "0" : pts(v).replace(" pts", "")),
    domain: () => [-0.6, 0.4],
    diff: pts,
  },
  gross: {
    label: "Weekly gross (March-2020 dollars)",
    short: "weekly gross",
    value: (r, i) => r.gross[i] ?? null,
    fmt: money,
    axisFmt: money,
    domain: (runs) => [0, d3.quantile(runs.flatMap((r) => r.gross.filter((v) => v != null)), 0.995)],
    diff: (v) => `${v >= 0 ? "+" : "−"}${money(Math.abs(v))}`,
  },
};

export async function loadData(url = "data/runs.json") {
  const raw = await d3.json(url);
  const calendar = raw.calendar.map((s) => d3.timeParse("%Y-%m-%d")(s));
  // Pre-compute calendar year and week-of-year (0..51) for the heatmap.
  const calYear = calendar.map((d) => d.getFullYear());
  const calWoy = calendar.map((d) => Math.min(51, Math.floor(d3.timeDay.count(d3.timeYear(d), d) / 7)));

  const runs = raw.runs.map((r) => {
    const open = r.open ? d3.timeParse("%Y-%m-%d")(r.open) : null;
    const firstMonth = r.cap.slice(0, 4).filter((v) => v != null);
    return {
      ...r,
      open,
      year: open ? open.getFullYear() : null,
      len: r.cap.length, // weeks from opening to last observed week (inclusive)
      last: r.cap.length - 1,
      base: d3.mean(firstMonth),
      label: `${r.show} (${open ? open.getFullYear() : "before 1985"})`,
    };
  });
  return { meta: raw.meta, calendar, calYear, calWoy, runs };
}
