// Pure computations shared by the views. No DOM access here.
/* global d3 */
import { ERAS, METRICS } from "./data.js";
import { effectiveWindow } from "./state.js";

const eraOf = (key) => ERAS.find((e) => e.key === key);

/** Runs that pass the era / theatre filters. Left-censored runs (opening unknown) are excluded. */
export function alignedRuns(runs, s) {
  const era = eraOf(s.era);
  return runs.filter(
    (r) =>
      !r.lc &&
      r.year >= era.from &&
      r.year <= era.to &&
      (s.theatre === "all" || r.theatre === s.theatre)
  );
}

/**
 * Runs for the calendar heatmap. Left-censored runs have real calendar data, so
 * they count unless a filter needs their (unknown) opening date or week index.
 */
export function heatmapRuns(runs, s) {
  const needsOpening = s.era !== "all" || s.window != null;
  return runs.filter(
    (r) =>
      (!r.lc || !needsOpening) &&
      (s.era === "all" || alignedRuns([r], s).length) &&
      (s.theatre === "all" || r.theatre === s.theatre)
  );
}

/**
 * The cohort behind the median line.
 *
 * "fixed": only shows that were still running at the END of the week window.
 * Every week of the median, from week 0 up to that point, is then computed
 * over the same set of shows, so a rise or fall reflects shows changing, not
 * weak shows dropping out (survivorship bias).
 *
 * "all": every show running in a given week, so membership changes week by week.
 */
export function cohortRuns(runs, s) {
  if (s.cohort !== "fixed") return runs;
  const [, end] = effectiveWindow(s);
  return runs.filter((r) => r.last >= end);
}

/** Quartiles of `metric` across `runs` for each week in [from, to]. */
export function quantileCurve(runs, metricKey, from, to, minN = 3) {
  const m = METRICS[metricKey];
  const out = [];
  for (let w = from; w <= to; w++) {
    const vals = [];
    for (const r of runs) {
      const v = m.value(r, w);
      if (v != null) vals.push(v);
    }
    if (vals.length < minN) {
      out.push({ w, n: vals.length, q1: null, med: null, q3: null });
      continue;
    }
    vals.sort(d3.ascending);
    out.push({
      w,
      n: vals.length,
      q1: d3.quantileSorted(vals, 0.25),
      med: d3.quantileSorted(vals, 0.5),
      q3: d3.quantileSorted(vals, 0.75),
    });
  }
  return out;
}

/** Number of runs still playing at each week 0..maxW. */
export function survivalCurve(runs, maxW) {
  const counts = new Array(maxW + 1).fill(0);
  for (const r of runs) {
    for (let w = 0; w <= Math.min(r.last, maxW); w++) counts[w]++;
  }
  return counts.map((n, w) => ({ w, n }));
}

/** Mean of a run's metric over weeks [a, b], ignoring gaps. */
function meanOver(r, metricKey, a, b) {
  const m = METRICS[metricKey];
  let sum = 0;
  let n = 0;
  for (let w = a; w <= b; w++) {
    const v = m.value(r, w);
    if (v != null) {
      sum += v;
      n++;
    }
  }
  return n ? sum / n : null;
}

/**
 * Paired, within-show change across the window: for every show that played
 * through the whole window, compare its start (first 4 weeks of the window)
 * with its end (last 4 weeks). Because each show is compared with itself,
 * shows closing cannot move this number.
 */
export function pairedChange(runs, metricKey, [a, b]) {
  const k = Math.max(0, Math.min(3, Math.floor((b - a) / 2)));
  const diffs = [];
  for (const r of runs) {
    if (r.last < b) continue;
    const start = meanOver(r, metricKey, a, a + k);
    const end = meanOver(r, metricKey, b - k, b);
    if (start != null && end != null) diffs.push({ r, start, end, d: end - start });
  }
  return {
    n: diffs.length,
    medianStart: d3.median(diffs, (x) => x.start),
    medianEnd: d3.median(diffs, (x) => x.end),
    medianDiff: d3.median(diffs, (x) => x.d),
    shareUp: diffs.length ? diffs.filter((x) => x.d > 0).length / diffs.length : null,
  };
}

/**
 * How far a run sits above (+) or below (−) the reference median over the window,
 * averaged across the weeks where both exist. Needs enough shared weeks
 * (8, or half the window if shorter) so that 1-2 week engagements don't dominate.
 */
export function departure(r, metricKey, curve, [a, b]) {
  const minWeeks = Math.max(2, Math.min(8, Math.floor((b - a + 1) / 2)));
  const m = METRICS[metricKey];
  let sum = 0;
  let n = 0;
  for (const p of curve) {
    if (p.w < a || p.w > b || p.med == null) continue;
    const v = m.value(r, p.w);
    if (v != null) {
      sum += v - p.med;
      n++;
    }
  }
  return n >= minWeeks ? sum / n : null;
}

/** Push apart vertically-overlapping direct labels (simple 1-D relaxation). */
export function separateLabels(labels, minGap = 13, [lo, hi] = [-Infinity, Infinity]) {
  const sorted = labels.filter((l) => l.y != null).sort((p, q) => p.y - q.y);
  for (let iter = 0; iter < 30; iter++) {
    let moved = false;
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i].y - sorted[i - 1].y;
      if (gap < minGap) {
        const push = (minGap - gap) / 2;
        sorted[i - 1].y -= push;
        sorted[i].y += push;
        moved = true;
      }
    }
    sorted.forEach((l) => (l.y = Math.max(lo, Math.min(hi, l.y))));
    if (!moved) break;
  }
  return sorted;
}
