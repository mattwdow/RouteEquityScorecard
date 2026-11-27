# Boardings vs. Route Equity Alignment Analysis (Sep 2026 Weekday)

> **Source Data:** `data/Route Performance Review - Sep 2026 Weekday (Week 10).xlsx` (`BdHr details` tab) joined with `public/data/golden_route_record.json` (October 2026 live baseline).
> **Pipeline:** `scripts/ingest_boardings_bdhr.py`
> **Outputs:** `data/boardings_sep2026_weekday.json` and `docs/boardings_equity_alignment.csv`

---

## 1. Reconciliation & Data Quality Summary

- **Raw Excel Rows Parsed:** `119` individual ETS weekday bus route rows and `7` group summary rows (`100s`, `500s`, `700s`, `900s`, `Crosstown`, `Frequent`, `System`).
- **A/B Branch Aggregation:** `1A` + `1B`, `509A` + `509B`, and `918A` + `918B` were aggregated into their parent routes (`1`, `509`, `918`) using service-hour-weighted `Bd/Hr` (`sum(boardings) / sum(service_hours)`). Raw A/B rows remain preserved in `data/boardings_sep2026_weekday.json`.
- **Route Match Rate:** **116 / 116 reconciled routes (100%)** matched `public/data/golden_route_record.json` (`0` unmatched boardings routes). The remaining `62` routes in `golden_route_record.json` are regional routes, LRT lines, and school/special services not tracked in the municipal weekday bus `BdHr details` sheet.
- **Mathematical Parity:** Recomputing `Total Boardings / Total Service Hours` across all 119 raw rows matched Excel's `Total Bd/Hr` column with a maximum discrepancy of **`0.0000`** (`0` mismatches > `0.05`).

---

## 2. Weekday Productivity by Equity Grade

High-equity corridors carry the overwhelming majority of Edmonton's weekday bus ridership and sustain the strongest off-peak productivity.

| Equity Grade | Routes | Weekday Boardings | Service Hours | Weighted Bd/Hr | Peak Bd/Hr | Off-Peak Bd/Hr | Off-Peak / Peak Ratio |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Grade A** | 21 | 107,868.5 | 2,263.3 | **47.66** | 53.79 | 46.38 | 0.86 |
| **Grade B** | 26 | 57,461.5 | 1,317.5 | **43.61** | 49.50 | 40.32 | 0.81 |
| **Grade C** | 24 | 42,911.0 | 1,024.6 | **41.88** | 51.41 | 35.74 | 0.70 |
| **Grade D** | 23 | 21,748.0 | 655.5 | **33.18** | 39.33 | 28.81 | 0.73 |
| **Grade E** | 21 | 13,451.5 | 338.4 | **39.75** | 48.02 | 31.54 | 0.66 |
| **Regional** | 1 | 1,008.5 | 29.4 | **34.36** | 40.48 | 33.67 | 0.83 |
| **Total Matched** | **116** | **244,449.0** | **5,628.7** | **43.43** | — | — | — |

### Key Takeaways
1. **Equity Corridors Are Edmonton's Ridership Engine:** Grade A and B routes represent `40.5%` of matched routes (`47 / 116`) but carry **`67.6%` of all weekday bus boardings** (`165,330` of `244,449`).
2. **All-Day Demand Follows Social Vulnerability:** Grade A routes retain **`86%`** of their peak productivity during off-peak hours (`46.38` vs. `53.79 Bd/Hr`), compared to **`66%`** on Grade E routes (`31.54` vs. `48.02 Bd/Hr`). This confirms that riders in high-vulnerability corridors rely on transit all day rather than only during 9-to-5 peak commutes.

---

## 3. High-Equity Lifeline Candidates (Phase 45 Policy Variance Watchlist)

These Grade A/B routes post the lowest weekday `Bd/Hr` among high-equity corridors. Under standard (Low Social Vulnerability) productivity minimums (`20–25 Bd/Hr` Peak, `12–20 Bd/Hr` Off-peak), the top of this list is exposed to service reduction pressure unless protected by the proposed **High Social Vulnerability** variance (`10–15 Bd/Hr` Peak, `8–12 Bd/Hr` Off-peak):

| Route | Name | Grade | Stability Class | Weekday Bd/Hr | Peak Bd/Hr | Off-Peak Bd/Hr | Weekday Boardings |
| :--- | :--- | :---: | :--- | :---: | :---: | :---: | :---: |
| **111** | Concordia - Westmount | B | Policy Swing Corridor | **14.5** | 19.29 | 14.09 | 262.0 |
| **921** | Jasper Place - Westview Village | B | Policy Swing Corridor | **20.1** | 24.32 | 17.63 | 594.5 |
| **508** | Meadows - Mill Woods | B | Policy Swing Corridor | **23.1** | 29.55 | 19.28 | 826.5 |
| **706** | Leger - Southgate | B | Policy Swing Corridor | **26.7** | 36.81 | 21.42 | 701.0 |
| **917** | West Edmonton Mall - Lewis Farms | B | Moderate Stability | **26.7** | 32.95 | 23.71 | 1,288.0 |

---

## 4. High-Equity Backbone Corridors

These Grade A/B routes combine high social vulnerability with the highest weekday productivity in the network, making them top priorities for crowding relief and service protection:

| Route | Name | Grade | Stability Class | Weekday Bd/Hr | Peak Bd/Hr | Off-Peak Bd/Hr | Weekday Boardings |
| :--- | :--- | :---: | :--- | :---: | :---: | :---: | :---: |
| **114** | West Clareview - Coliseum | B | Policy Swing Corridor | **72.2** | 77.94 | 69.16 | 6,136.5 |
| **008** | Abbottsfield - Downtown - University | A | Bedrock Essential | **67.6** | 79.36 | 67.23 | 13,552.0 |
| **110X** | Eaux Claires - Downtown | B | Policy Swing Corridor | **64.3** | 63.92 | 65.08 | 5,206.0 |
| **003** | Westmount - Stadium | A | Policy Swing Corridor | **61.1** | 80.29 | 53.07 | 3,218.0 |
| **009** | Southgate - Eaux Claires | A | Bedrock Essential | **53.8** | 62.06 | 54.03 | 9,568.5 |

---

## 5. Next Steps (Phase 44 Task 4 & Phase 45)

- **Phase 44 Task 4 (UI Surfacing):** When ready, join `weekday_boardings`, `weekday_bd_per_hr`, `peak_bd_per_hr`, and `off_peak_bd_per_hr` into `public/data/golden_route_record.json` and expose sortable columns in `RouteDirectoryPage.tsx`.
- **Phase 45 (Policy Threshold Simulation):** Pair `docs/boardings_equity_alignment.csv` with the `frequency` tab from the same workbook to assign each route's headway tier (`<=15`, `20`, `30`, `60` min) and simulate exact route/rider counts protected by the Social Vulnerability variance.
