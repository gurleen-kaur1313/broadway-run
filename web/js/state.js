// Single shared state object + tiny pub/sub. Every view re-renders from this.

export const DEFAULTS = Object.freeze({
  era: "all",        // opening era filter: "all" | "1985" | "1990" | "2000" | "2010"
  theatre: "all",    // theatre name or "all"
  metric: "cap",     // "cap" | "change" | "gross"
  cohort: "fixed",   // "fixed" (survivor-consistent median) | "all" (everyone still running)
  range: 52,         // x-axis extent in weeks since opening
  window: null,      // brushed [startWeek, endWeek] or null
  selected: null,    // run id
  sort: "above",     // small-multiples sort key
});

export const state = { ...DEFAULTS };

const listeners = [];

export function subscribe(fn) {
  listeners.push(fn);
}

export function setState(patch) {
  const changed = Object.keys(patch).filter((k) => state[k] !== patch[k]);
  if (!changed.length) return;
  Object.assign(state, patch);
  listeners.forEach((fn) => fn(state, changed));
}

export function resetState() {
  setState({ ...DEFAULTS });
}

/** Week window actually used for computations: the brush, or the whole visible range. */
export function effectiveWindow(s = state) {
  return s.window ?? [0, s.range];
}

// ---- Shareable URLs: the view state lives in the location hash ------------------
const HASH_KEYS = ["era", "theatre", "metric", "cohort", "range", "window", "selected", "sort"];

export function stateToHash(s = state) {
  const params = new URLSearchParams();
  for (const k of HASH_KEYS) {
    if (s[k] === DEFAULTS[k]) continue;
    params.set(k, Array.isArray(s[k]) ? s[k].join("-") : String(s[k]));
  }
  const str = params.toString();
  return str ? `#${str}` : "";
}

export function stateFromHash(hash) {
  const params = new URLSearchParams(hash.replace(/^#/, ""));
  const patch = {};
  for (const k of HASH_KEYS) {
    if (!params.has(k)) continue;
    const v = params.get(k);
    if (k === "range" || k === "selected") patch[k] = Number(v);
    else if (k === "window") {
      const [a, b] = v.split("-").map(Number);
      if (Number.isFinite(a) && Number.isFinite(b) && b > a) patch.window = [a, b];
    } else patch[k] = v;
  }
  return patch;
}
