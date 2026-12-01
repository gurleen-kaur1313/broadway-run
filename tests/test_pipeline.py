"""Unit tests for run detection, alignment, censoring and the cohort median."""

import pandas as pd
import pytest

from pipeline.analysis import AlignedRun, fixed_cohort, paired_change, quantile_curve
from pipeline.build_data import assign_runs, build_run, drop_dark_weeks


def weekly(show, start, n, *, previews=0, theatre="Test Theatre", cap=0.8):
    """n consecutive weekly rows; the first `previews` weeks are preview-only."""
    weeks = pd.date_range(start, periods=n, freq="7D")
    return pd.DataFrame(
        {
            "show": show,
            "theatre": theatre,
            "week_ending": weeks,
            "performances": [0 if i < previews else 8 for i in range(n)],
            "previews": [8 if i < previews else 0 for i in range(n)],
            "pct_capacity": cap,
            "weekly_gross": 500_000.0,
            "gross_real": 500_000.0,
            "seats_sold": 8000,
        }
    )


def test_drop_dark_weeks_removes_only_empty_weeks():
    df = weekly("A", "2000-01-02", 3)
    df.loc[1, ["performances", "previews"]] = 0
    assert len(drop_dark_weeks(df)) == 2


def test_long_gap_starts_new_run_short_gap_does_not():
    revival = pd.concat([weekly("A", "1990-01-07", 5), weekly("A", "2000-01-02", 5)])
    hiatus = pd.concat([weekly("B", "1990-01-07", 5), weekly("B", "1990-04-01", 5)])  # ~7-week gap
    df = assign_runs(pd.concat([revival, hiatus]).sort_values(["show", "week_ending"]))
    assert df.loc[df.show == "A", "run_key"].nunique() == 2
    assert df.loc[df.show == "B", "run_key"].nunique() == 1


def test_alignment_starts_at_first_performance_week():
    rows = weekly("A", "2000-01-02", 10, previews=3)
    run = build_run(rows, pd.Timestamp("1985-06-09"), pd.Timestamp("2020-03-01"))
    assert run.preview_weeks == 3
    assert run.opening == pd.Timestamp("2000-01-23")
    assert run.weeks["idx"].tolist() == list(range(7))
    assert not run.left_censored and not run.right_censored


def test_censoring_flags():
    start, end = pd.Timestamp("2000-01-02"), pd.Timestamp("2000-03-05")
    rows = weekly("A", start, 10)
    run = build_run(rows, start, end)
    assert run.left_censored and run.right_censored and run.opening is None


def test_closed_in_previews_is_dropped():
    rows = weekly("A", "2000-01-02", 3, previews=3)
    assert build_run(rows, pd.Timestamp("1985-06-09"), pd.Timestamp("2020-03-01")) is None


def make_run(i, caps):
    return AlignedRun(id=i, show=f"S{i}", theatre="T", open=pd.Timestamp("2000-01-02"),
                      left_censored=False, right_censored=False, cap=caps)


def test_fixed_cohort_removes_survivorship_bias():
    # Three flops close after week 1; two survivors each DROP 10 points.
    flops = [make_run(i, [0.40, 0.40]) for i in range(3)]
    hits = [make_run(10 + i, [0.90, 0.85, 0.80]) for i in range(2)]
    runs = flops + hits

    naive = quantile_curve(runs, range(3), min_n=1)
    assert naive.loc[2, "median"] > naive.loc[0, "median"]  # the misleading rise

    cohort = fixed_cohort(runs, 2)
    assert {r.id for r in cohort} == {10, 11}
    fixed = quantile_curve(cohort, range(3), min_n=1)
    assert fixed.loc[2, "median"] < fixed.loc[0, "median"]  # the true decline

    pc = paired_change(runs, 0, 2)
    assert pc["n"] == 2 and pc["share_up"] == 0
    # short window: start = mean(weeks 0-1) = 0.875, end = mean(weeks 1-2) = 0.825
    assert pc["median_diff"] == pytest.approx(-0.05)


def test_quantile_curve_ignores_gaps():
    runs = [make_run(0, [0.5, None, 0.7]), make_run(1, [0.6, 0.6, 0.6]), make_run(2, [0.7, 0.8, 0.9])]
    c = quantile_curve(runs, range(3), min_n=1)
    assert c.loc[1, "n"] == 2
    assert c.loc[1, "median"] == pytest.approx(0.7)
