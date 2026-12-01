"""Build the dashboard's data file from the raw TidyTuesday Broadway grosses.

Pipeline
--------
1. Download ``grosses.csv`` and ``cpi.csv`` (TidyTuesday, 2020-04-28) if missing.
2. Drop "dark" weeks (no performances and no previews).
3. Split each show's rows into *runs*: a gap of more than ``RUN_GAP_WEEKS``
   weeks starts a new run, so revivals (e.g. two productions of the same
   title years apart) are not glued together.
4. Align every run at its *opening week* (first week with regular
   performances). Preview-only weeks are counted, not plotted.
5. Flag censoring:
   * left-censored  - the run was already playing in the first week of the
     data (June 1985), so its true opening week is unknown;
   * right-censored - the run was still playing in the last week of the data
     (1 March 2020, just before the COVID shutdown), so its true length is
     unknown.
6. Convert weekly gross to March-2020 dollars with the monthly CPI.
7. Write a compact JSON file consumed by the D3 front end.

Run:  python -m pipeline.build_data
"""

from __future__ import annotations

import json
import urllib.request
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parent.parent
RAW_DIR = ROOT / "data" / "raw"
OUT_PATH = ROOT / "web" / "data" / "runs.json"

BASE_URL = (
    "https://raw.githubusercontent.com/rfordatascience/tidytuesday/"
    "master/data/2020/2020-04-28/"
)
RAW_FILES = ("grosses.csv", "cpi.csv")

#: A gap longer than this (in weeks) between two rows of the same title
#: starts a new run. Shorter gaps are summer hiatuses or theatre transfers.
RUN_GAP_WEEKS = 12


# --------------------------------------------------------------------------- #
# Loading
# --------------------------------------------------------------------------- #
def download_raw(raw_dir: Path = RAW_DIR) -> None:
    """Fetch the raw CSVs unless they already exist locally."""
    raw_dir.mkdir(parents=True, exist_ok=True)
    for name in RAW_FILES:
        target = raw_dir / name
        if not target.exists():
            print(f"Downloading {name} ...")
            urllib.request.urlretrieve(BASE_URL + name, target)


def load_grosses(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path, parse_dates=["week_ending"])
    return df.sort_values(["show", "week_ending"]).reset_index(drop=True)


def load_cpi(path: Path) -> pd.Series:
    """Monthly CPI indexed by month period."""
    cpi = pd.read_csv(path, parse_dates=["year_month"])
    return cpi.set_index(cpi["year_month"].dt.to_period("M"))["cpi"]


# --------------------------------------------------------------------------- #
# Cleaning and run detection
# --------------------------------------------------------------------------- #
def drop_dark_weeks(df: pd.DataFrame) -> pd.DataFrame:
    """Remove weeks in which a show gave neither performances nor previews."""
    dark = (df["performances"] == 0) & (df["previews"] == 0)
    return df.loc[~dark].copy()


def assign_runs(df: pd.DataFrame, gap_weeks: int = RUN_GAP_WEEKS) -> pd.DataFrame:
    """Add a ``run_key`` column: one value per continuous production.

    Expects ``df`` sorted by show and week.
    """
    gap = df.groupby("show")["week_ending"].diff().dt.days / 7
    new_run = gap.isna() | (gap > gap_weeks)
    run_number = new_run.groupby(df["show"]).cumsum()
    df = df.copy()
    df["run_key"] = df["show"] + "#" + run_number.astype(int).astype(str)
    return df


def add_real_gross(df: pd.DataFrame, cpi: pd.Series) -> pd.DataFrame:
    """Add ``gross_real``: weekly gross in dollars of the latest CPI month."""
    base = cpi.iloc[-1]
    month = df["week_ending"].dt.to_period("M")
    factor = base / month.map(cpi)
    df = df.copy()
    df["gross_real"] = df["weekly_gross"] * factor.to_numpy()
    return df


@dataclass
class Run:
    show: str
    theatre: str
    opening: pd.Timestamp | None  # None when left-censored
    first_week: pd.Timestamp  # first plotted week (opening, or data start)
    preview_weeks: int
    left_censored: bool
    right_censored: bool
    weeks: pd.DataFrame  # columns: idx, pct_capacity, gross_real, seats_sold


def build_run(rows: pd.DataFrame, data_start: pd.Timestamp, data_end: pd.Timestamp) -> Run | None:
    """Turn the rows of one run into a ``Run`` aligned at opening week.

    Returns ``None`` for productions that closed during previews.
    """
    left = rows["week_ending"].iloc[0] == data_start
    right = rows["week_ending"].iloc[-1] == data_end
    performing = rows["performances"] > 0
    if not performing.any():
        return None

    first_perf = performing.to_numpy().argmax()
    if left:
        # Opening is before the data begins; plot from the first observed week.
        start_pos, opening = 0, None
    else:
        start_pos, opening = first_perf, rows["week_ending"].iloc[first_perf]

    plotted = rows.iloc[start_pos:]
    first_week = plotted["week_ending"].iloc[0]
    idx = ((plotted["week_ending"] - first_week).dt.days / 7).round().astype(int)

    weeks = pd.DataFrame(
        {
            "idx": idx.to_numpy(),
            "pct_capacity": plotted["pct_capacity"].to_numpy(),
            "gross_real": plotted["gross_real"].to_numpy(),
            "seats_sold": plotted["seats_sold"].to_numpy(),
        }
    )
    return Run(
        show=rows["show"].iloc[0],
        theatre=plotted["theatre"].mode().iloc[0],
        opening=opening,
        first_week=first_week,
        preview_weeks=int(first_perf) if not left else 0,
        left_censored=bool(left),
        right_censored=bool(right),
        weeks=weeks,
    )


def build_runs(df: pd.DataFrame) -> tuple[list[Run], int]:
    """Build every run. Returns (runs, number closed in previews)."""
    data_start, data_end = df["week_ending"].min(), df["week_ending"].max()
    runs, closed_in_previews = [], 0
    for _, rows in df.groupby("run_key", sort=False):
        run = build_run(rows, data_start, data_end)
        if run is None:
            closed_in_previews += 1
        else:
            runs.append(run)
    runs.sort(key=lambda r: (r.first_week, r.show))
    return runs, closed_in_previews


# --------------------------------------------------------------------------- #
# Serialisation
# --------------------------------------------------------------------------- #
def _dense(weeks: pd.DataFrame, column: str, digits: int) -> list:
    """Dense list indexed by week since opening; ``None`` for gaps."""
    out: list = [None] * (int(weeks["idx"].max()) + 1)
    for i, v in zip(weeks["idx"], weeks[column]):
        out[i] = round(float(v), digits) if digits else int(round(float(v)))
    return out


def runs_to_json(runs: list[Run], data_start: pd.Timestamp, data_end: pd.Timestamp,
                 meta_extra: dict) -> dict:
    def cal_index(ts: pd.Timestamp) -> int:
        return int(round((ts - data_start).days / 7))

    n_cal = cal_index(data_end) + 1
    calendar = [(data_start + pd.Timedelta(weeks=i)).strftime("%Y-%m-%d") for i in range(n_cal)]

    out_runs = []
    for i, r in enumerate(runs):
        out_runs.append(
            {
                "id": i,
                "show": r.show,
                "theatre": r.theatre,
                "open": r.opening.strftime("%Y-%m-%d") if r.opening is not None else None,
                "c0": cal_index(r.first_week),
                "pv": r.preview_weeks,
                "lc": r.left_censored,
                "rc": r.right_censored,
                "cap": _dense(r.weeks, "pct_capacity", 3),
                # thousands of March-2020 dollars
                "gross": _dense(r.weeks.assign(gross_real=r.weeks["gross_real"] / 1000), "gross_real", 0),
            }
        )

    meta = {
        "data_start": data_start.strftime("%Y-%m-%d"),
        "data_end": data_end.strftime("%Y-%m-%d"),
        "n_runs": len(runs),
        "n_aligned": sum(not r.left_censored for r in runs),
        "n_left_censored": sum(r.left_censored for r in runs),
        "n_right_censored": sum(r.right_censored for r in runs),
        "run_gap_weeks": RUN_GAP_WEEKS,
        **meta_extra,
    }
    return {"meta": meta, "calendar": calendar, "runs": out_runs}


def build(raw_dir: Path = RAW_DIR, out_path: Path = OUT_PATH) -> dict:
    download_raw(raw_dir)
    raw = load_grosses(raw_dir / "grosses.csv")
    cpi = load_cpi(raw_dir / "cpi.csv")

    df = drop_dark_weeks(raw)
    df = assign_runs(df)
    df = add_real_gross(df, cpi)
    runs, closed_in_previews = build_runs(df)

    payload = runs_to_json(
        runs,
        df["week_ending"].min(),
        df["week_ending"].max(),
        {
            "n_raw_rows": int(len(raw)),
            "n_dark_weeks_dropped": int(len(raw) - len(df)),
            "n_closed_in_previews": closed_in_previews,
            "cpi_base_month": str(cpi.index[-1]),
        },
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, separators=(",", ":")))
    size_kb = out_path.stat().st_size / 1024
    print(f"Wrote {out_path.relative_to(ROOT)} ({size_kb:,.0f} KB, {len(runs)} runs)")
    return payload


if __name__ == "__main__":
    np.seterr(all="ignore")
    build()
