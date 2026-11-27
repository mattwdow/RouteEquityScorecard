"""
Phase 44/45 Standalone Analysis:
Joins Sep 2026 Weekday Bd/Hr data with the 'frequency' tab and golden_route_record.json.
Evaluates routes against proposed Service Standard Productivity Thresholds under two lenses:
  1. Equity Grade Lens: High Equity = Grade A and B
  2. Stability Ranking Lens: Always High Equity = Bedrock Essential (Monte Carlo stability)

Exports:
  - public/data/boardings_performance_standalone.json (completely isolated from live scorecard)
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
EXCEL_PATH = ROOT / "data" / "Route Performance Review - Sep 2026 Weekday (Week 10).xlsx"
BOARDINGS_JSON = ROOT / "data" / "boardings_sep2026_weekday.json"
OUT_JSON = ROOT / "public" / "data" / "boardings_performance_standalone.json"

# Service Productivity Minimum Thresholds (Boardings per Hour)
# From docs/service_standard_policy_thresholds.md
# Keyed by headway tier: 20, 30, 60 (<=15 is Crowding-Governed)
THRESHOLDS = {
    "low": {
        "peak": {20: 25, 30: 20, 60: 15},
        "off_peak": {20: 20, 30: 15, 60: 12},
    },
    "moderate": {
        "peak": {20: 20, 30: 15, 60: 12},
        "off_peak": {20: 15, 30: 12, 60: 10},
    },
    "high": {
        "peak": {20: 15, 30: 12, 60: 10},
        "off_peak": {20: 12, 30: 10, 60: 8},
    },
}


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
    if s.isdigit():
        return str(int(s))
    return s.lstrip("0") or "0"


def bucket_headway(minutes: float | None) -> str:
    """Bucket scheduled headway into policy tiers: '<=15', '20', '30', '60', or 'Unknown'."""
    if minutes is None or minutes <= 0:
        return "Unknown"
    if minutes <= 15.0:
        return "<=15"
    if minutes <= 22.5:
        return "20"
    if minutes <= 45.0:
        return "30"
    return "60"


def parse_frequency_tab() -> dict[str, dict[str, float | None]]:
    """
    Reads the 'frequency' tab. Note that routes appear twice (two directions).
    We take the minimum headway (most frequent direction) per period, matching service standard evaluation.
    """
    wb = openpyxl.load_workbook(EXCEL_PATH, data_only=True, read_only=True)
    ws = wb["frequency"]
    rows = list(ws.iter_rows(values_only=True))
    wb.close()

    # Header R1: ['Route', 'Early Morn', 'AM Peak', 'AM Offpeak', 'Midday', 'PM Peak', 'PM Offpeak', 'Early Eve', 'Late Eve', 'Owl']
    freq_map: dict[str, dict[str, list[float]]] = {}
    for row in rows[1:]:
        if not row or row[0] is None:
            continue
        rid = norm_route_id(row[0])
        entry = freq_map.setdefault(rid, {"am_peak": [], "pm_peak": [], "midday": [], "early_eve": [], "late_eve": []})
        for col_idx, key in ((2, "am_peak"), (4, "midday"), (5, "pm_peak"), (7, "early_eve"), (8, "late_eve")):
            if col_idx < len(row):
                v = to_float(row[col_idx])
                if v is not None and v > 0:
                    entry[key].append(v)

    result: dict[str, dict[str, float | None]] = {}
    for rid, d in freq_map.items():
        peak_vals = d["am_peak"] + d["pm_peak"]
        offpeak_vals = d["midday"] + d["early_eve"]
        result[rid] = {
            "peak_headway_min": min(peak_vals) if peak_vals else None,
            "off_peak_headway_min": min(offpeak_vals) if offpeak_vals else None,
            "midday_headway_min": min(d["midday"]) if d["midday"] else None,
        }
    return result


def evaluate_period(
    bdhr: float | None,
    headway_tier: str,
    period: str,
    vuln_tier: str,
) -> dict[str, Any]:
    """
    Evaluates a single period ('peak' or 'off_peak') against both Standard (low) and applicable vuln_tier minimums.
    """
    if headway_tier == "<=15":
        return {
            "governed_by": "Crowding",
            "standard_min": None,
            "equity_min": None,
            "below_standard": False,
            "below_equity_min": False,
            "protected_by_variance": False,
        }
    if headway_tier not in ("20", "30", "60") or bdhr is None:
        return {
            "governed_by": "Unknown",
            "standard_min": None,
            "equity_min": None,
            "below_standard": False,
            "below_equity_min": False,
            "protected_by_variance": False,
        }

    tier_int = int(headway_tier)
    std_min = THRESHOLDS["low"][period][tier_int]
    eq_min = THRESHOLDS[vuln_tier][period][tier_int]
    below_std = bdhr < std_min
    below_eq = bdhr < eq_min
    protected = below_std and not below_eq

    return {
        "governed_by": "Productivity",
        "standard_min": std_min,
        "equity_min": eq_min,
        "below_standard": below_std,
        "below_equity_min": below_eq,
        "protected_by_variance": protected,
    }


def classify_route(
    is_high_equity: bool,
    peak_eval: dict[str, Any],
    offpeak_eval: dict[str, Any],
) -> str:
    """
    Assigns a single overall policy status for the route:
      - Crowding-Governed (<=15 min): Both peak and off-peak are <=15 min (or active periods are <=15 min)
      - Underperforming (High Equity): Below applicable equity-adjusted floor in Peak or Off-Peak, and High Equity
      - Underperforming (Lower Equity): Below applicable floor in Peak or Off-Peak, and not High Equity
      - Protected by Equity Variance: Below Standard floor in Peak or Off-Peak, but meets equity-adjusted floor
      - Meeting Standard: Meets Standard floor in all productivity-governed periods
    """
    govs = {peak_eval["governed_by"], offpeak_eval["governed_by"]}
    if "Productivity" not in govs:
        if "Crowding" in govs:
            return "Crowding-Governed (<=15 min)"
        return "Unclassified"

    below_eq = peak_eval["below_equity_min"] or offpeak_eval["below_equity_min"]
    below_std = peak_eval["below_standard"] or offpeak_eval["below_standard"]
    protected = (peak_eval["protected_by_variance"] or offpeak_eval["protected_by_variance"]) and not below_eq

    if below_eq:
        return "Underperforming (High Equity)" if is_high_equity else "Underperforming (Lower Equity)"
    if protected:
        return "Protected by Equity Variance"
    if below_std:
        return "Underperforming (High Equity)" if is_high_equity else "Underperforming (Lower Equity)"
    return "Meeting Standard"


def main() -> None:
    data = json.loads(BOARDINGS_JSON.read_text(encoding="utf-8"))
    routes = data["routes_reconciled"]
    freq_map = parse_frequency_tab()

    enriched: list[dict[str, Any]] = []
    for r in routes:
        rid = r["norm_route_id"]
        f = freq_map.get(rid, {})
        pk_hw = f.get("peak_headway_min")
        op_hw = f.get("off_peak_headway_min")
        pk_tier = bucket_headway(pk_hw)
        op_tier = bucket_headway(op_hw)

        grade = r.get("grade") or "N/A"
        stability = r.get("stability_class") or "Unknown"

        # Lens 1: Grade A and B = High Equity, Grade C = Moderate, Grade D/E/Regional = Low
        is_high_equity_grade = grade in ("A", "B")
        vuln_tier_grade = "high" if grade in ("A", "B") else ("moderate" if grade == "C" else "low")

        # Lens 2: Stability Ranking = Always High Equity (Bedrock Essential)
        is_always_high_equity = stability == "Bedrock Essential"
        vuln_tier_stability = "high" if is_always_high_equity else (
            "moderate" if stability in ("Policy Swing Corridor", "Moderate Stability") else "low"
        )

        pk_eval_grade = evaluate_period(r.get("peak_bd_per_hr"), pk_tier, "peak", vuln_tier_grade)
        op_eval_grade = evaluate_period(r.get("off_peak_bd_per_hr"), op_tier, "off_peak", vuln_tier_grade)
        status_grade = classify_route(is_high_equity_grade, pk_eval_grade, op_eval_grade)

        pk_eval_stab = evaluate_period(r.get("peak_bd_per_hr"), pk_tier, "peak", vuln_tier_stability)
        op_eval_stab = evaluate_period(r.get("off_peak_bd_per_hr"), op_tier, "off_peak", vuln_tier_stability)
        status_stability = classify_route(is_always_high_equity, pk_eval_stab, op_eval_stab)

        # Also flag routes that fall below Standard (Low Social Vulnerability) floor regardless of variance
        below_standard_any = pk_eval_grade["below_standard"] or op_eval_grade["below_standard"]

        enriched.append({
            **r,
            "peak_headway_min": pk_hw,
            "off_peak_headway_min": op_hw,
            "peak_headway_tier": pk_tier,
            "off_peak_headway_tier": op_tier,
            "is_high_equity_grade": is_high_equity_grade,
            "is_always_high_equity": is_always_high_equity,
            "below_standard_any": below_standard_any,
            "policy_status_grade": status_grade,
            "policy_status_stability": status_stability,
            "peak_standard_min": pk_eval_grade["standard_min"],
            "peak_equity_min": pk_eval_grade["equity_min"],
            "off_peak_standard_min": op_eval_grade["standard_min"],
            "off_peak_equity_min": op_eval_grade["equity_min"],
        })

    # Compute summary counts
    def summarize_by(key: str) -> dict[str, dict[str, Any]]:
        out: dict[str, dict[str, Any]] = {}
        for r in enriched:
            k = r[key]
            b = out.setdefault(k, {"routes": 0, "boardings": 0.0, "service_hours": 0.0})
            b["routes"] += 1
            b["boardings"] += r["weekday_boardings"] or 0.0
            b["service_hours"] += r["weekday_service_hours"] or 0.0
        for b in out.values():
            b["boardings"] = round(b["boardings"], 1)
            b["service_hours"] = round(b["service_hours"], 1)
        return out

    payload = {
        "metadata": {
            "source_excel": EXCEL_PATH.name,
            "total_routes": len(enriched),
            "total_weekday_boardings": round(sum(r["weekday_boardings"] or 0 for r in enriched), 1),
            "total_weekday_service_hours": round(sum(r["weekday_service_hours"] or 0 for r in enriched), 1),
            "high_equity_grade_count": sum(1 for r in enriched if r["is_high_equity_grade"]),
            "always_high_equity_count": sum(1 for r in enriched if r["is_always_high_equity"]),
            "below_standard_count": sum(1 for r in enriched if r["below_standard_any"]),
            "summary_by_grade_status": summarize_by("policy_status_grade"),
            "summary_by_stability_status": summarize_by("policy_status_stability"),
        },
        "routes": enriched,
    }
    OUT_JSON.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    print(f"Exported {len(enriched)} routes to {OUT_JSON}")
    print("\n=== LENS 1: GRADE A & B (HIGH EQUITY) ===")
    for k, v in payload["metadata"]["summary_by_grade_status"].items():
        print(f"  {k:32s}: {v['routes']:3d} routes | {v['boardings']:10,.1f} boardings")

    print("\n=== LENS 2: STABILITY RANKING (ALWAYS HIGH EQUITY = BEDROCK ESSENTIAL) ===")
    for k, v in payload["metadata"]["summary_by_stability_status"].items():
        print(f"  {k:32s}: {v['routes']:3d} routes | {v['boardings']:10,.1f} boardings")

    print("\n=== ALL ROUTES BELOW STANDARD FLOOR (Peak or Off-Peak) ===")
    below_std = sorted(
        [r for r in enriched if r["below_standard_any"]],
        key=lambda r: (not r["is_high_equity_grade"], r["weekday_bd_per_hr"] or 999),
    )
    for r in below_std:
        print(
            f"  Rt {r['route_id']:>4} | Gr {r['grade']:1s} | {r['stability_class']:22s} | "
            f"PkHW={r['peak_headway_tier']:>4} OpHW={r['off_peak_headway_tier']:>4} | "
            f"Bd/Hr={r['weekday_bd_per_hr']:5.1f} (Pk {r['peak_bd_per_hr']}, Op {r['off_peak_bd_per_hr']}) | "
            f"Bds={r['weekday_boardings']:7,.1f} | {r['policy_status_grade']} | {r['name']}"
        )

    print("\n=== ALWAYS HIGH EQUITY (BEDROCK ESSENTIAL) ROUTES SUMMARY ===")
    bedrock = sorted(
        [r for r in enriched if r["is_always_high_equity"]],
        key=lambda r: r["weekday_bd_per_hr"] or 999,
    )
    print(f"  Count: {len(bedrock)} routes | Boardings: {sum(r['weekday_boardings'] or 0 for r in bedrock):,.1f}")
    for r in bedrock[:10]:
        print(
            f"  Rt {r['route_id']:>4} | Gr {r['grade']:1s} | PkHW={r['peak_headway_tier']:>4} OpHW={r['off_peak_headway_tier']:>4} | "
            f"Bd/Hr={r['weekday_bd_per_hr']:5.1f} (Pk {r['peak_bd_per_hr']}, Op {r['off_peak_bd_per_hr']}) | "
            f"Bds={r['weekday_boardings']:7,.1f} | {r['policy_status_stability']} | {r['name']}"
        )


if __name__ == "__main__":
    main()
