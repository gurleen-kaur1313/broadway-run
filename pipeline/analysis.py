"""Reusable analysis functions (Python mirror of web/js/compute.js).

The dashboard computes these on the fly in the browser; this module lets us
compute the same quantities in Python for the report and for unit tests.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd


@dataclass
class AlignedRun:
    id: int
    show: str
    theatre: str
    open: pd.Timestamp | None
    left_censored: bool
    right_censored: bool
    cap: list  # % capacity by week since opening (None for gaps)
    gross: list = field(default_factory=list)

    @property
    def last(self) -> int:
        """Index of the last observed week (run length - 1)."""
        return len(self.cap) - 1

    @property
    def base(self) -> float:
        """Mean capacity in the opening month (weeks 0-3)."""
        vals = [v for v in self.cap[:4] if v is not None]
        return float(np.mean(vals)) if vals else np.nan


def load_runs(path: Path) -> tuple[dict, list[AlignedRun]]:
    payload = json.loads(Path(path).read_text())
    runs = [
        AlignedRun(
            id=r["id"],
            show=r["show"],
            theatre=r["theatre"],
            open=pd.Timestamp(r["open"]) if r["open"] else None,
            left_censored=r["lc"],
            right_censored=r["rc"],
            cap=r["cap"],
            gross=r["gross"],
        )
        for r in payload["runs"]
    ]
    return payload["meta"], runs


def value(run: AlignedRun, week: int, metric: str = "cap") -> float | None:
    if week > run.last:
        return None
    if metric == "cap":
        return run.cap[week]
    if metric == "change":
        v = run.cap[week]
        return None if v is None else v - run.base
    if metric == "gross":
        return run.gross[week]
    raise ValueError(metric)


def fixed_cohort(runs: list[AlignedRun], end_week: int) -> list[AlignedRun]:
    """Shows still running at ``end_week``: the same set for every week 0..end_week."""
    return [r for r in runs if r.last >= end_week]


def quantile_curve(runs: list[AlignedRun], weeks: range, metric: str = "cap", min_n: int = 3) -> pd.DataFrame:
    """Q1 / median / Q3 of ``metric`` across ``runs`` for each week."""
    rows = []
    for w in weeks:
        vals = np.array([v for r in runs if (v := value(r, w, metric)) is not None], dtype=float)
        if len(vals) < min_n:
            rows.append((w, len(vals), np.nan, np.nan, np.nan))
        else:
            q1, med, q3 = np.quantile(vals, [0.25, 0.5, 0.75])
            rows.append((w, len(vals), q1, med, q3))
    return pd.DataFrame(rows, columns=["week", "n", "q1", "median", "q3"]).set_index("week")


def paired_change(runs: list[AlignedRun], start: int, end: int, metric: str = "cap") -> dict:
    """Within-show change from the first to the last 4 weeks of the window."""
    k = max(0, min(3, (end - start) // 2))

    def mean_over(r, a, b):
        vals = [v for w in range(a, b + 1) if (v := value(r, w, metric)) is not None]
        return float(np.mean(vals)) if vals else None

    diffs = []
    for r in fixed_cohort(runs, end):
        s, e = mean_over(r, start, start + k), mean_over(r, end - k, end)
        if s is not None and e is not None:
            diffs.append((s, e))
    if not diffs:
        return {"n": 0}
    arr = np.array(diffs)
    d = arr[:, 1] - arr[:, 0]
    return {
        "n": len(diffs),
        "median_start": float(np.median(arr[:, 0])),
        "median_end": float(np.median(arr[:, 1])),
        "median_diff": float(np.median(d)),
        "share_up": float((d > 0).mean()),
    }


def survival_share(runs: list[AlignedRun], week: int, data_end: pd.Timestamp) -> tuple[float, int]:
    """Share of runs that reached ``week``, among runs that *could* have been
    observed that long (opened at least ``week`` weeks before the data ends).
    Returns (share, number of eligible runs)."""
    eligible = [r for r in runs if r.open is not None and (data_end - r.open).days / 7 >= week]
    if not eligible:
        return np.nan, 0
    return sum(r.last >= week for r in eligible) / len(eligible), len(eligible)
