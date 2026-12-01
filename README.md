# Anatomy of a Broadway Run

An interactive, linked three-view D3 dashboard that lines up every Broadway production from 1985 to 2020 at its opening week. It lets you see what a "typical" run looks like, how far a single show departs from it, and when in the year theatres fill up.

**Live dashboard:** <https://gurleen-kaur1313.github.io/broadway-run/>

Data: [TidyTuesday 2020-04-28 Broadway Weekly Grosses](https://github.com/rfordatascience/tidytuesday/tree/master/data/2020/2020-04-28) (Playbill, cleaned by Alex Cookson). There are 47,524 show-weeks, June 1985 to March 2020.

---

## Quick start

```bash
# 0. get the code
git clone https://github.com/gurleen-kaur1313/broadway-run.git
cd broadway-run

# 1. (optional) create a virtual environment
python3 -m venv .venv && source .venv/bin/activate

# 2. install dependencies
pip install -r requirements.txt

# 3. build the data and open the dashboard
python run.py
```

`run.py` downloads the raw CSVs into `data/raw/` if they are missing. It then builds `web/data/runs.json` (first run only, a few seconds), serves `web/` at <http://localhost:8000>, and opens your browser.

| Command | What it does |
|---|---|
| `python run.py` | build data if needed, serve and open the dashboard |
| `python run.py --port 8050 --no-browser` | other port, no browser tab |
| `python run.py --rebuild` | force the data pipeline to run again |
| `python -m pipeline.build_data` | only run the data pipeline |
| `python -m pipeline.findings` | recompute the report's numbers and write `docs/findings.md` |
| `python -m pytest` | run the unit tests |

Requirements: Python 3.10+ and a modern browser. D3 v7.9.0 is bundled in `web/vendor/`, so the dashboard works offline once the data is built.

> The page has to be served over HTTP (it uses ES modules and `fetch`). Opening `web/index.html` straight from disk will not work, so use `python run.py`.

---

## Example usage

1. **What does a normal run look like?** Open the dashboard. The bold line is the median % of seats filled, by week since opening, for shows still alive at week 52. The grey band is the middle 50%.
2. **See the survivorship trap.** Compare the bold line with the dashed one. The dashed "whoever is still running" median *rises* over the first year. The fixed-cohort median and the paired readout under the chart show that the same shows actually *lose* about 6 points. Switch **Median over → All running** to see the naive version alone.
3. **Pick a week window.** Drag on the grey *shows still running* strip under the main chart (e.g. weeks 0–8). The median is recomputed for the shows that survived that window. The heatmap then shows only those weeks of each run, and the small multiples re-sort by how far each show sits from the median inside the window.
4. **Follow one show.** Type *Hamilton* in *Find a show*, or click any line or small chart. It turns red in view 1, gets a card in view 3, and red dots mark its weeks on the calendar heatmap.
5. **Switch the measure.** *change vs opening* indexes every show to its own opening month, which removes big-house vs small-house differences. *weekly gross* is in March-2020 dollars.
6. **Share a view.** Every setting is stored in the URL hash, e.g. `http://localhost:8000/#window=0-8&selected=1112`.

Keyboard: every control is a native button or select. `Esc` clears the selection. *Show the median as a table* gives the numbers behind the main chart.

---

## Project structure

```
broadway-run/
├── run.py                     # one-command launcher (build + serve)
├── requirements.txt
├── pipeline/
│   ├── build_data.py          # raw CSV -> runs aligned at opening week -> web/data/runs.json
│   ├── analysis.py            # cohort median, paired change, survival (Python mirror of compute.js)
│   └── findings.py            # numbers quoted in the report -> docs/findings.md
├── tests/test_pipeline.py     # run splitting, alignment, censoring, survivorship fix
├── data/raw/                  # grosses.csv, cpi.csv (auto-downloaded)
├── docs/findings.md           # generated findings
└── web/
    ├── index.html
    ├── css/style.css
    ├── vendor/d3.v7.min.js
    ├── data/runs.json         # generated (~650 KB)
    └── js/
        ├── app.js             # boot, controls, shared model, text read-outs
        ├── state.js           # single state object, pub/sub, URL hash
        ├── data.js            # loading + metric definitions
        ├── compute.js         # pure functions: filters, cohort, quantiles, paired change
        ├── mainView.js        # view 1: aligned runs (canvas) + median/IQR (SVG) + brush strip
        ├── heatmap.js         # view 2: week-of-year x year heatmap
        ├── multiples.js       # view 3: small multiples
        └── ui.js              # colours, tooltip
```

### Architecture

```
grosses.csv ─┐   pipeline/build_data.py (pandas)          browser (D3 v7)
cpi.csv ─────┴─> clean -> split runs -> align -> JSON ──> state.js ─> app.js computeModel()
                                                              ▲              │
                                         user events ─────────┘   ┌──────────┼───────────┐
                                                                  ▼          ▼           ▼
                                                             mainView    heatmap    multiples
```

The Python step does the heavy, one-off cleaning. The browser holds a single state object. Every interaction (filter, brush, click, toggle) updates it, a shared model is recomputed (cohort, quantile curves, survival, paired change), and all views re-render from that model. That shared model is what keeps the three views linked.

---

## Preprocessing

| Step | Why |
|---|---|
| Drop 59 "dark" weeks (no performances, no previews) | they are closures, not 0% houses |
| Split a title into separate **runs** when it disappears for more than 12 weeks | revivals (e.g. *Cats* 1982 vs 2016) are different productions; shorter gaps are hiatuses or transfers |
| Week 0 = first week with regular performances; preview weeks are counted, not plotted | aligns every run at its opening |
| Drop 8 productions that closed in previews | they never opened |
| **Left-censored**: 19 runs already playing in June 1985 | opening unknown, so excluded from aligned views (kept in the heatmap when no opening-based filter is on) |
| **Right-censored**: 24 runs still playing on 1 March 2020 | length unknown; marked "+" and only placed in a fixed cohort if they had already passed the window's end |
| Gross converted to March-2020 dollars using monthly CPI-U | 35 years of inflation would otherwise dominate |
| % capacity kept as reported (can exceed 100% with standing room); the axis stops at 110% | 6 of 47k rows go above 105% |

---

## Response to the proposal feedback (survivorship)

> *"As shows end, the median will change… Do you intend to compute the median at the time of selecting a brush window?"*

Yes. The median is recomputed every time the brush moves:

- **Fixed cohort (default).** When the window is weeks *a–b*, the bold median and IQR band use only the shows still running at week *b*. Every point from week 0 to *b* therefore describes the **same set of shows**. With no brush, the window is the whole visible range (e.g. 0–52).
- **Comparison line.** The dashed line is the naive median of *whoever is still running*, drawn on the same axes so the bias is visible rather than hidden.
- **Survival strip.** The strip under the chart shows how many shows are still running at each week, so readers can see the membership shrink. A marker reports the cohort size ("186 reach week 52").
- **Paired change.** The text readout compares each surviving show with *itself* (start vs end of the window) and reports the median change and the share of shows that went up. Closures cannot move this number.
- **Change-vs-opening measure.** This indexes each show to its own opening month, so differences in level between shows drop out too.

Result: over weeks 0→52 the naive median rises 7 points (77% → 84%), but the 186 shows that survived the year *lost* a median of 6 points, and only 28% of them gained. See `docs/findings.md`.

---

## Design notes (short)

- **Encoding.** Position on a common scale (y = % seats, x = weeks since opening) for the main task of comparing shapes. Lightness only for the heatmap. A single hue (red) for the selected show.
- **Scalability.** About 1,300 runs and 47k points are drawn on a `<canvas>` at low alpha, so density shows up as darkness. The median, band and selection sit in SVG on top. Small multiples are capped at 48 cards and sorted to put the most informative ones first.
- **Colour.** Ink-black median, neutral grey context, one accent (#c0435a), and a 5-class ColorBrewer Blues heatmap with labelled bins. The accent stays separable from the grey context under deuteranopia simulation (ΔE about 20). The heatmap bins are monotone in lightness, so they also read in greyscale. Identity is never carried by colour alone: lines are labelled directly, and the selected show also has a card, a direct label and a thicker stroke.
- **Interaction.** Overview first (aligned runs), then filter (era, theatre, brush), then details on demand (hover tooltips, the selection card, the table view). All views are linked.

## Limitations

- % capacity is not attendance. A smaller theatre can be "fuller" with fewer people.
- Run splitting by gap is a heuristic. A few transfers with long gaps may be split, and quick returns may be merged.
- Right-censoring is handled by exclusion, not by a survival model (e.g. Kaplan–Meier).
- No genre field (musical vs play) is available in this dataset.
