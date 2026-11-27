"""
Phase 44: Boardings Data Integration (BdHr details)
Ingests the 'BdHr details' tab from:
  data/Route Performance Review - Sep 2026 Weekday (Week 10).xlsx
Reconciles route IDs with public/data/golden_route_record.json,
validates service-hour-weighted Bd/Hr against Excel's Total column,
and exports:
  - data/boardings_sep2026_weekday.json
  - docs/boardings_equity_alignment.csv
"""

from __future__ import annotations

import csv
import json
import math
import re
from pathlib import Path
from typing import Any

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
EXCEL_PATH = ROOT / "data" / "Route Performance Review - Sep 2026 Weekday (Week 10).xlsx"
GOLDEN_PATH = ROOT / "public" / "data" / "golden_route_record.json"
OUT_JSON = ROOT / "data" / "boardings_sep2026_weekday.json"
OUT_CSV = ROOT / "docs" / "boardings_equity_alignment.csv"

SUMMARY_LABELS = {
    "100s", "500s", "700s", "900s",
    "Crosstown", "Frequent", "System",
    "Total", "Grand Total", "Average", "Sum", "Route",
}

PERIODS = ["early", "am_peak", "midday", "pm_peak", "early_eve", "late_eve", "owl"]


def to_float(val: Any) -> float | None:
    if val is None:
        return None
    if isinstance(val, (int, float)):
        if math.isnan(val) or math.isinf(val):
            return None
        return float(val)
    s = str(val).strip()
    if not s or s.startswith("#") or s.lower() in ("n/a", "na", "-"):
        return None
    try:
        return float(s)
    except ValueError:
        return None


def norm_route_id(raw: Any) -> str:
    s = str(raw).strip()
    if s.endswith(".0"):
        s = s[:-2]
    # Strip leading zeros for purely numeric IDs (e.g., "004" -> "4")
    if s.isdigit():
        return str(int(s))
    return s.lstrip("0") or "0"


def safe_div(num: float | None, den: float | None) -> float | None:
    if num is None or den is None or den <= 0:
        return None
    return num / den


def round_opt(val: float | None, digits: int = 2) -> float | None:
    return round(val, digits) if val is not None else None


def parse_bdhr_details() -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    wb = openpyxl.load_workbook(EXCEL_PATH, data_only=True, read_only=True)
    ws = wb["BdHr details"]
    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    routes_raw: list[dict[str, Any]] = []
    summaries: list[dict[str, Any]] = []

    # Data begins at Row 5 (index 4)
    # Block 1 (Boardings): cols 1..7 = PERIODS, col 8 = Total
    # Block 2 (Service Hours): cols 10..16 = PERIODS, col 17 = Total
    # Block 3 (Bd/Hr): cols 19..25 = PERIODS, col 26 = Total
    # Metadata: col 28 = Comments, 29 = From, 30 = To, 31 = Category, 32 = Count of Time Periods
    for idx, row in enumerate(rows[4:], start=5):
        if not row or row[0] is None:
            continue
        raw_label = str(row[0]).strip()
        if raw_label.endswith(".0"):
            raw_label = raw_label[:-2]
        if not raw_label:
            continue

        boardings = {p: to_float(row[1 + i]) for i, p in enumerate(PERIODS)}
        boardings_total = to_float(row[8])

        hours = {p: to_float(row[10 + i]) for i, p in enumerate(PERIODS)}
        hours_total = to_float(row[17])

        bdhr = {p: to_float(row[19 + i]) for i, p in enumerate(PERIODS)}
        bdhr_total = to_float(row[26])

        # Derived Peak (AM Peak + PM Peak) and Off-Peak (Midday + Early Eve + Late Eve)
        peak_b = sum(v for v in (boardings["am_peak"], boardings["pm_peak"]) if v is not None)
        peak_h = sum(v for v in (hours["am_peak"], hours["pm_peak"]) if v is not None)
        offpeak_b = sum(
            v for v in (boardings["midday"], boardings["early_eve"], boardings["late_eve"]) if v is not None
        )
        offpeak_h = sum(
            v for v in (hours["midday"], hours["early_eve"], hours["late_eve"]) if v is not None
        )

        rec = {
            "excel_row": idx,
            "raw_route": raw_label,
            "route_id": norm_route_id(raw_label),
            "boardings": boardings,
            "boardings_total": boardings_total,
            "service_hours": hours,
            "service_hours_total": hours_total,
            "bdhr": bdhr,
            "bdhr_total": bdhr_total,
            "peak_boardings": round(peak_b, 2) if peak_h > 0 else None,
            "peak_service_hours": round(peak_h, 4) if peak_h > 0 else None,
            "peak_bd_per_hr": round_opt(safe_div(peak_b, peak_h)),
            "off_peak_boardings": round(offpeak_b, 2) if offpeak_h > 0 else None,
            "off_peak_service_hours": round(offpeak_h, 4) if offpeak_h > 0 else None,
            "off_peak_bd_per_hr": round_opt(safe_div(offpeak_b, offpeak_h)),
            "comments": str(row[28]).strip() if len(row) > 28 and row[28] is not None else None,
            "category_excel": str(row[31]).strip() if len(row) > 31 and row[31] is not None else None,
        }

        if raw_label in SUMMARY_LABELS:
            summaries.append(rec)
        else:
            routes_raw.append(rec)

    return routes_raw, summaries


def aggregate_ab_branches(routes_raw: list[dict[str, Any]], golden_ids: set[str]) -> dict[str, dict[str, Any]]:
    """
    Returns a map of normalized route_id -> boardings record ready to join with golden_route_record.json.
    If a route like 1A / 1B is not in golden_ids but its parent '1' is, aggregates A + B branches.
    """
    by_id: dict[str, dict[str, Any]] = {}
    branch_groups: dict[str, list[dict[str, Any]]] = {}

    for rec in routes_raw:
        rid = rec["route_id"]
        if rid in golden_ids:
            by_id[rid] = {**rec, "is_aggregated_branch": False, "source_branches": [rec["raw_route"]]}
        else:
            m = re.match(r"^(\d+)[AB]$", rid)
            if m and m.group(1) in golden_ids:
                branch_groups.setdefault(m.group(1), []).append(rec)
            else:
                by_id[rid] = {**rec, "is_aggregated_branch": False, "source_branches": [rec["raw_route"]]}

    for parent_id, branches in branch_groups.items():
        b_periods = {}
        h_periods = {}
        bdhr_periods = {}
        for p in PERIODS:
            bp = [b["boardings"][p] for b in branches if b["boardings"][p] is not None]
            hp = [b["service_hours"][p] for b in branches if b["service_hours"][p] is not None]
            b_periods[p] = sum(bp) if bp else None
            h_periods[p] = sum(hp) if hp else None
            bdhr_periods[p] = safe_div(b_periods[p], h_periods[p])

        b_tot = sum(b["boardings_total"] or 0.0 for b in branches)
        h_tot = sum(b["service_hours_total"] or 0.0 for b in branches)
        peak_b = sum(b["peak_boardings"] or 0.0 for b in branches)
        peak_h = sum(b["peak_service_hours"] or 0.0 for b in branches)
        off_b = sum(b["off_peak_boardings"] or 0.0 for b in branches)
        off_h = sum(b["off_peak_service_hours"] or 0.0 for b in branches)

        by_id[parent_id] = {
            "excel_row": [b["excel_row"] for b in branches],
            "raw_route": "+".join(b["raw_route"] for b in branches),
            "route_id": parent_id,
            "is_aggregated_branch": True,
            "source_branches": [b["raw_route"] for b in branches],
            "boardings": b_periods,
            "boardings_total": round(b_tot, 2),
            "service_hours": h_periods,
            "service_hours_total": round(h_tot, 4),
            "bdhr": bdhr_periods,
            "bdhr_total": round_opt(safe_div(b_tot, h_tot)),
            "peak_boardings": round(peak_b, 2) if peak_h > 0 else None,
            "peak_service_hours": round(peak_h, 4) if peak_h > 0 else None,
            "peak_bd_per_hr": round_opt(safe_div(peak_b, peak_h)),
            "off_peak_boardings": round(off_b, 2) if off_h > 0 else None,
            "off_peak_service_hours": round(off_h, 4) if off_h > 0 else None,
            "off_peak_bd_per_hr": round_opt(safe_div(off_b, off_h)),
            "comments": "; ".join(b["comments"] for b in branches if b["comments"]) or None,
            "category_excel": branches[0]["category_excel"],
        }

    return by_id


def main() -> None:
    routes_raw, summaries = parse_bdhr_details()

    # Parity check: recomputed total Bd/Hr vs Excel's Total Bd/Hr
    max_diff = 0.0
    mismatches = []
    for r in routes_raw:
        recomp = safe_div(r["boardings_total"], r["service_hours_total"])
        if recomp is not None and r["bdhr_total"] is not None:
            diff = abs(recomp - r["bdhr_total"])
            if diff > max_diff:
                max_diff = diff
            if diff > 0.05:
                mismatches.append((r["raw_route"], round(recomp, 3), round(r["bdhr_total"], 3), round(diff, 3)))

    with GOLDEN_PATH.open(encoding="utf-8") as f:
        golden = json.load(f)
    golden_routes = golden["routes"]
    golden_map = {norm_route_id(r["route_id"]): r for r in golden_routes}
    golden_ids = set(golden_map.keys())

    reconciled = aggregate_ab_branches(routes_raw, golden_ids)

    matched_rows: list[dict[str, Any]] = []
    unmatched_bdhr: list[str] = []

    for rid, brec in sorted(reconciled.items(), key=lambda kv: (int(kv[0]) if kv[0].isdigit() else 999999, kv[0])):
        g = golden_map.get(rid)
        if not g:
            unmatched_bdhr.append(brec["raw_route"])
            continue
        matched_rows.append({
            "route_id": g["route_id"],
            "norm_route_id": rid,
            "source_branches": "+".join(brec["source_branches"]),
            "name": g.get("name"),
            "category": g.get("category"),
            "is_regional": g.get("is_regional"),
            "grade": g.get("grade"),
            "composite_score": round_opt(g.get("composite_score")),
            "cimd_vuln_score": round_opt(g.get("cimd_vuln_score"), 3),
            "pillar_1_vulnerability": round_opt(g.get("pillar_1_vulnerability")),
            "pillar_2_temporal": round_opt(g.get("pillar_2_temporal")),
            "pillar_3_monopoly": round_opt(g.get("pillar_3_monopoly")),
            "pillar_4_opportunity": round_opt(g.get("pillar_4_opportunity")),
            "stability_class": g.get("stability_class"),
            "weekday_boardings": round_opt(brec["boardings_total"]),
            "weekday_service_hours": round_opt(brec["service_hours_total"]),
            "weekday_bd_per_hr": round_opt(brec["bdhr_total"]),
            "peak_boardings": brec["peak_boardings"],
            "peak_service_hours": round_opt(brec["peak_service_hours"]),
            "peak_bd_per_hr": brec["peak_bd_per_hr"],
            "off_peak_boardings": brec["off_peak_boardings"],
            "off_peak_service_hours": round_opt(brec["off_peak_service_hours"]),
            "off_peak_bd_per_hr": brec["off_peak_bd_per_hr"],
            "early_bd_per_hr": round_opt(brec["bdhr"]["early"]),
            "am_peak_bd_per_hr": round_opt(brec["bdhr"]["am_peak"]),
            "midday_bd_per_hr": round_opt(brec["bdhr"]["midday"]),
            "pm_peak_bd_per_hr": round_opt(brec["bdhr"]["pm_peak"]),
            "early_eve_bd_per_hr": round_opt(brec["bdhr"]["early_eve"]),
            "late_eve_bd_per_hr": round_opt(brec["bdhr"]["late_eve"]),
            "owl_bd_per_hr": round_opt(brec["bdhr"]["owl"]),
            "off_peak_to_peak_ratio": round_opt(safe_div(brec["off_peak_bd_per_hr"], brec["peak_bd_per_hr"]), 3),
        })

    # Write standalone JSON
    payload = {
        "metadata": {
            "source_file": EXCEL_PATH.name,
            "source_tab": "BdHr details",
            "raw_route_rows": len(routes_raw),
            "summary_rows": len(summaries),
            "reconciled_matched_routes": len(matched_rows),
            "unmatched_bdhr_routes": unmatched_bdhr,
            "max_bdhr_recalc_diff": round(max_diff, 4),
        },
        "summaries": summaries,
        "routes_raw": routes_raw,
        "routes_reconciled": matched_rows,
    }
    OUT_JSON.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    # Write joined CSV
    if matched_rows:
        fieldnames = list(matched_rows[0].keys())
        with OUT_CSV.open("w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=fieldnames)
            writer.writeheader()
            writer.writerows(matched_rows)

    # Print verification summary
    print(f"Parsed {len(routes_raw)} raw route rows and {len(summaries)} summary rows from 'BdHr details'.")
    print(f"Max Bd/Hr recalculation diff vs Excel Total: {max_diff:.4f} (mismatches > 0.05: {len(mismatches)})")
    if mismatches:
        print("Mismatches:", mismatches[:10])
    print(f"Matched {len(matched_rows)} routes with golden_route_record.json. Unmatched BdHr: {unmatched_bdhr}")

    # Grade-level summary stats for reporting
    by_grade: dict[str, list[dict[str, Any]]] = {}
    for r in matched_rows:
        by_grade.setdefault(r["grade"] or "N/A", []).append(r)

    print("\n--- GRADE SUMMARY ---")
    for g in ["A", "B", "C", "D", "F"]:
        grp = by_grade.get(g, [])
        if not grp:
            continue
        tot_b = sum(r["weekday_boardings"] or 0 for r in grp)
        tot_h = sum(r["weekday_service_hours"] or 0 for r in grp)
        w_bdhr = tot_b / tot_h if tot_h else 0
        pk_b = sum(r["peak_boardings"] or 0 for r in grp)
        pk_h = sum(r["peak_service_hours"] or 0 for r in grp)
        op_b = sum(r["off_peak_boardings"] or 0 for r in grp)
        op_h = sum(r["off_peak_service_hours"] or 0 for r in grp)
        print(
            f"Grade {g}: n={len(grp):2d} | Boardings={tot_b:10,.1f} | Hours={tot_h:8,.1f} | "
            f"W-Bd/Hr={w_bdhr:5.2f} | Peak={pk_b/pk_h if pk_h else 0:5.2f} | Off-Peak={op_b/op_h if op_h else 0:5.2f}"
        )

    # High-Equity (A/B) Lowest Bd/Hr (Lifeline candidates for Phase 45)
    ab = [r for r in matched_rows if r["grade"] in ("A", "B") and r["weekday_bd_per_hr"] is not None]
    ab_low = sorted(ab, key=lambda r: r["weekday_bd_per_hr"])[:10]
    ab_high = sorted(ab, key=lambda r: r["weekday_bd_per_hr"], reverse=True)[:10]
    print("\n--- TOP 10 HIGH-EQUITY (A/B) LOWEST BD/HR (LIFELINE CANDIDATES) ---")
    for r in ab_low:
        print(
            f"  Rt {r['route_id']:>4} ({r['grade']}, {r['stability_class']}): "
            f"Bd/Hr={r['weekday_bd_per_hr']:5.1f} (Pk {r['peak_bd_per_hr']}, OffPk {r['off_peak_bd_per_hr']}) | "
            f"Boardings={r['weekday_boardings']:7,.1f} | {r['name']}"
        )
    print("\n--- TOP 10 HIGH-EQUITY (A/B) HIGHEST BD/HR (BACKBONE CORRIDORS) ---")
    for r in ab_high:
        print(
            f"  Rt {r['route_id']:>4} ({r['grade']}, {r['stability_class']}): "
            f"Bd/Hr={r['weekday_bd_per_hr']:5.1f} (Pk {r['peak_bd_per_hr']}, OffPk {r['off_peak_bd_per_hr']}) | "
            f"Boardings={r['weekday_boardings']:7,.1f} | {r['name']}"
        )

    # Low-Equity (D/F) Lowest Bd/Hr (Potential reduction candidates)
    df = [r for r in matched_rows if r["grade"] in ("D", "F") and r["weekday_bd_per_hr"] is not None]
    df_low = sorted(df, key=lambda r: r["weekday_bd_per_hr"])[:10]
    print("\n--- TOP 10 LOW-EQUITY (D/F) LOWEST BD/HR ---")
    for r in df_low:
        print(
            f"  Rt {r['route_id']:>4} ({r['grade']}, {r['stability_class']}): "
            f"Bd/Hr={r['weekday_bd_per_hr']:5.1f} (Pk {r['peak_bd_per_hr']}, OffPk {r['off_peak_bd_per_hr']}) | "
            f"Boardings={r['weekday_boardings']:7,.1f} | {r['name']}"
        )


if __name__ == "__main__":
    main()
