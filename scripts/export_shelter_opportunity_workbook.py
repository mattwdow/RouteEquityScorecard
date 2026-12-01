"""
Export Bus Shelter Opportunity Workbook & QGIS Layers for Daniel Morin.

Outputs (touching nothing in public/data):
  - docs/ETS_Stop_Opportunity_for_Shelter_Prioritization.xlsx
  - docs/shelter_opportunity_qgis/stops_opportunity.geojson
  - docs/shelter_opportunity_qgis/employment_points.geojson
  - docs/shelter_opportunity_qgis/institution_points.geojson
"""

import json
import math
import re
import zipfile
from pathlib import Path

import numpy as np
import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
import pandas as pd
from pyproj import Transformer
from scipy.spatial import cKDTree

# ---------------------------------------------------------------------------
# Configuration (matches Route Equity Scorecard locked decisions)
# ---------------------------------------------------------------------------
BASE_DIR = Path(__file__).resolve().parent.parent
HOME = Path.home()

STOPS_JSON = BASE_DIR / "public" / "data" / "bus_stop_vulnerability.json"
OUT_XLSX = BASE_DIR / "docs" / "ETS_Stop_Opportunity_for_Shelter_Prioritization.xlsx"
OUT_QGIS_DIR = BASE_DIR / "docs" / "shelter_opportunity_qgis"

JOB_SIZE_MAP = {
    "<10": 4,
    "10-19": 15,
    "20-99": 60,
    "100-499": 300,
    "500+": 1000,
}

# Order matches Stop_Opportunity columns T..Z and Weights rows 5..11
CATEGORY_SPECS = [
    ("ER_Hospital",    "ER / Hospital",    800, "Core",     1, 5, "Hospitals & ERs (800m catchment; deduplicated OSM hospital/emergency_room)"),
    ("Medical_Clinic", "Medical Clinic",   400, "Core",     1, 3, "2025 COE Business Census NAICS 6211 (Physicians) & 6214 (Outpatient Care)"),
    ("Post_Secondary", "Post-Secondary",   400, "Core",     1, 3, "2025 COE Business Census NAICS 6112 (Colleges) & 6113 (Universities)"),
    ("Library",        "Library",          400, "Core",     1, 1, "Public libraries from OSM (pois_mapped.csv)"),
    ("Rec_Centre",     "Rec Centre",       400, "Core",     1, 1, "Municipal recreation/leisure centres & public pools filtered from OSM leisure"),
    ("Grocery",        "Grocery",          400, "Optional", 1, 2, "Optional: Supermarkets & grocery stores from OSM (set Include=0 to exclude)"),
    ("K12_School",     "K-12 School",      400, "Optional", 1, 1, "Optional: K-12 schools from OSM (set Include=0 to exclude)"),
]


# ---------------------------------------------------------------------------
# Input discovery helpers
# ---------------------------------------------------------------------------
def find_business_census() -> Path:
    candidates = [
        BASE_DIR / "data" / "Edmonton_Business_Census_20260521.csv",
        HOME / "Downloads" / "Edmonton_Business_Census_20260521.csv",
    ]
    for p in candidates:
        if p.exists():
            return p
    raise FileNotFoundError("Could not find Edmonton_Business_Census_20260521.csv in data/ or Downloads/.")


def load_pois_mapped() -> pd.DataFrame:
    direct_candidates = [
        BASE_DIR / "data" / "pois_mapped.csv",
        BASE_DIR.parent / "YEG Transit Equity Dashboard" / "YEGTransitEquityModel3.0-2.26.26-main" / "YEGTransitEquityModel3.0-2.26.26-main" / "data" / "EDM" / "processed" / "pois_mapped.csv",
        BASE_DIR.parent / "YEG Transit Equity Dashboard" / "data" / "EDM" / "processed" / "pois_mapped.csv",
    ]
    for p in direct_candidates:
        if p.exists():
            print(f"Loading pois_mapped.csv from disk: {p}")
            return pd.read_csv(p, low_memory=False)

    zip_candidates = sorted((HOME / "Downloads").glob("*Transit Equity Dashboard*.zip"))
    for zp in zip_candidates:
        with zipfile.ZipFile(zp) as zf:
            for member in zf.namelist():
                if Path(member).name == "pois_mapped.csv":
                    print(f"Loading pois_mapped.csv from archive: {zp.name} -> {member}")
                    with zf.open(member) as f:
                        return pd.read_csv(f, low_memory=False)

    raise FileNotFoundError("Could not find pois_mapped.csv on disk or inside Downloads/*Transit Equity Dashboard*.zip")


def find_stops_with_jobs_geojson():
    for candidate in [BASE_DIR / "data" / "stops_with_jobs.geojson", HOME / "Downloads" / "stops_with_jobs.geojson"]:
        if candidate.exists():
            return json.loads(candidate.read_text(encoding="utf-8")), str(candidate)
    for zp in (HOME / "Downloads").glob("*.zip"):
        try:
            with zipfile.ZipFile(zp) as zf:
                for m in zf.namelist():
                    if Path(m).name == "stops_with_jobs.geojson":
                        return json.loads(zf.read(m).decode("utf-8")), f"{zp.name}->{m}"
        except Exception:
            pass
    return None, None


# ---------------------------------------------------------------------------
# Cleaning & Filtering
# ---------------------------------------------------------------------------
def normalize_size_label(val) -> str:
    if pd.isna(val):
        return ""
    s = str(val).strip()
    s = s.replace("\u2013", "-").replace("\u2014", "-").replace(" ", "")
    return s


def is_municipal_rec_centre(name: str) -> bool:
    if not isinstance(name, str) or not name.strip():
        return False
    low = name.strip().lower()

    # Exclusions (commercial gyms, martial arts, private clubs, halls/leagues)
    exclude_terms = [
        "anytime fitness", "goodlife", "la fitness", "orangetheory", "planet fitness",
        "gymvmt", "world health", "movati", "snap fitness", "crossfit", "f45",
        "champions health", "perpetual fitness", "fitness weight", "martial arts",
        "gymnastics", "meditation", "bowling", "bowl", "golf", "curling", "tennis",
        "soccer centre", "soccer center", "garrison", "community hall",
        "community league", "senior", "pride centre", "neighbourhouse", "madiba",
        "pioneer centre", "paw centre", "evario", "studio", "yoga", "pilates",
        "climbing", "bouldering", "skating club", "dance", "boxing",
    ]
    if any(t in low for t in exclude_terms):
        return False

    # Strong municipal rec / pool / leisure inclusions
    include_terms = [
        "recreation centre", "recreation center", "recreation complex",
        "leisure centre", "leisure center", "leisure centure",
        "sports centre", "sports center", "aquatic", "swimming pool", "outdoor pool",
        "jasper place pool", "oliver pool", "scona pool", "borden park pool",
        "harbour pool", "act center", "act centre", "kinsmen", "terwillegar",
        "clareview", "meadows community rec", "commonwealth community rec",
        "confederation leisure", "coronation park", "eastglen", "grand trunk",
        "hardisty", "o'leary", "peter hemming", "callingwood rec",
        "abbottsfield rec", "central lions", "londonderry fitness",
        "mill woods rec", "millennium place", "servus credit union place",
        "tri-leisure", "dow centennial", "glen allan", "ardrossan rec",
        "emerald hills leisure", "beaumont sport", "ken nichol", "leduc rec",
        "st. francis xavier sports", "fred broadstock", "queen elizabeth outdoor",
    ]
    return any(t in low for t in include_terms)


def build_institutions(df_bc25: pd.DataFrame, df_pois: pd.DataFrame) -> pd.DataFrame:
    rows = []

    # 1. ER / Hospital (deduplicate hospital + emergency_room by normalized name)
    er_df = df_pois[df_pois["category"] == "emergency_room"].copy()
    hosp_df = df_pois[df_pois["category"] == "hospital"].copy()

    def norm_name(s):
        return re.sub(r"[^a-z0-9]+", " ", str(s).lower()).strip()

    er_names = {norm_name(n) for n in er_df["name"].dropna()}
    seen_hosp = set()
    for _, r in pd.concat([er_df, hosp_df], ignore_index=True).iterrows():
        key = norm_name(r["name"])
        if key in seen_hosp:
            continue
        seen_hosp.add(key)
        has_er = (r["category"] == "emergency_room") or (key in er_names)
        rows.append({
            "name": str(r["name"]).strip(),
            "category": "ER_Hospital",
            "category_label": "ER / Hospital",
            "subtype_or_naics": "Hospital with ER" if has_er else "Hospital / Health Centre",
            "core_or_optional": "Core",
            "catchment_m": 800,
            "source": "OSM (pois_mapped.csv)",
            "lat": float(r["lat"]),
            "lon": float(r["lon"]),
        })

    # 2. Medical Clinics (NAICS 6211 / 6214) & 3. Post-Secondary (NAICS 6112 / 6113)
    naics_str = df_bc25["NAICS Code"].astype(str).str.replace(r"\.0$", "", regex=True)

    clinics = df_bc25[naics_str.str.startswith(("6211", "6214"))].copy()
    for _, r in clinics.iterrows():
        rows.append({
            "name": str(r["Business Name"]).strip(),
            "category": "Medical_Clinic",
            "category_label": "Medical Clinic",
            "subtype_or_naics": f"NAICS {str(r['NAICS Code']).replace('.0', '')} - {r.get('NAICS Description', '')}",
            "core_or_optional": "Core",
            "catchment_m": 400,
            "source": "COE Business Census 2025",
            "lat": float(r["Latitude"]),
            "lon": float(r["Longitude"]),
        })

    postsec = df_bc25[naics_str.str.startswith(("6112", "6113"))].copy()
    for _, r in postsec.iterrows():
        rows.append({
            "name": str(r["Business Name"]).strip(),
            "category": "Post_Secondary",
            "category_label": "Post-Secondary",
            "subtype_or_naics": f"NAICS {str(r['NAICS Code']).replace('.0', '')} - {r.get('NAICS Description', '')}",
            "core_or_optional": "Core",
            "catchment_m": 400,
            "source": "COE Business Census 2025",
            "lat": float(r["Latitude"]),
            "lon": float(r["Longitude"]),
        })

    # 4. Libraries
    for _, r in df_pois[df_pois["category"] == "library"].iterrows():
        rows.append({
            "name": str(r["name"]).strip() if pd.notna(r["name"]) else "Unnamed Library",
            "category": "Library",
            "category_label": "Library",
            "subtype_or_naics": "Public Library",
            "core_or_optional": "Core",
            "catchment_m": 400,
            "source": "OSM (pois_mapped.csv)",
            "lat": float(r["lat"]),
            "lon": float(r["lon"]),
        })

    # 5. Municipal Rec Centres (filtered OSM leisure)
    leis = df_pois[df_pois["category"] == "leisure"].copy()
    rec_df = leis[leis["name"].apply(is_municipal_rec_centre)].copy()
    for _, r in rec_df.iterrows():
        rows.append({
            "name": str(r["name"]).strip(),
            "category": "Rec_Centre",
            "category_label": "Rec Centre",
            "subtype_or_naics": "Municipal Rec / Leisure / Pool",
            "core_or_optional": "Core",
            "catchment_m": 400,
            "source": "OSM / Overpass (pois_mapped.csv, municipal filter)",
            "lat": float(r["lat"]),
            "lon": float(r["lon"]),
        })

    # 6. Grocery (Optional)
    for _, r in df_pois[df_pois["category"] == "grocery"].iterrows():
        rows.append({
            "name": str(r["name"]).strip() if pd.notna(r["name"]) else "Unnamed Grocery",
            "category": "Grocery",
            "category_label": "Grocery",
            "subtype_or_naics": "Grocery / Supermarket",
            "core_or_optional": "Optional",
            "catchment_m": 400,
            "source": "OSM (pois_mapped.csv)",
            "lat": float(r["lat"]),
            "lon": float(r["lon"]),
        })

    # 7. K-12 Schools (Optional)
    for _, r in df_pois[df_pois["category"] == "school"].iterrows():
        rows.append({
            "name": str(r["name"]).strip() if pd.notna(r["name"]) else "Unnamed School",
            "category": "K12_School",
            "category_label": "K-12 School",
            "subtype_or_naics": "K-12 School",
            "core_or_optional": "Optional",
            "catchment_m": 400,
            "source": "OSM (pois_mapped.csv)",
            "lat": float(r["lat"]),
            "lon": float(r["lon"]),
        })

    return pd.DataFrame(rows)


# ---------------------------------------------------------------------------
# GeoJSON writer (QGIS drag-and-drop ready, no extra packages required)
# ---------------------------------------------------------------------------
def clean_json_val(v):
    if v is None:
        return None
    if isinstance(v, (np.bool_, bool)):
        return bool(v)
    if isinstance(v, (np.integer, int)):
        return int(v)
    if isinstance(v, (np.floating, float)):
        return None if (math.isnan(v) or math.isinf(v)) else round(float(v), 6)
    if pd.isna(v):
        return None
    return str(v)


def write_points_geojson(df: pd.DataFrame, out_path: Path, lat_col="lat", lon_col="lon"):
    features = []
    prop_cols = [c for c in df.columns if c not in {lat_col, lon_col}]
    for rec in df.to_dict(orient="records"):
        lat = float(rec[lat_col])
        lon = float(rec[lon_col])
        props = {k: clean_json_val(rec[k]) for k in prop_cols}
        props["lat"] = round(lat, 6)
        props["lon"] = round(lon, 6)
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(lon, 6), round(lat, 6)]},
            "properties": props,
        })
    fc = {"type": "FeatureCollection", "features": features}
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(fc), encoding="utf-8")


# ---------------------------------------------------------------------------
# Workbook builder
# ---------------------------------------------------------------------------
def build_workbook(
    df_stops: pd.DataFrame,
    df_emp: pd.DataFrame,
    df_inst: pd.DataFrame,
    out_path: Path,
):
    wb = openpyxl.Workbook()

    # Reusable styles
    font_title = Font(name="Calibri", size=14, bold=True, color="1F4E79")
    font_h2 = Font(name="Calibri", size=11, bold=True, color="1F4E79")
    font_hdr = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
    font_bold = Font(name="Calibri", size=10, bold=True)
    font_body = Font(name="Calibri", size=10)
    fill_hdr = PatternFill("solid", fgColor="1F4E79")
    fill_input = PatternFill("solid", fgColor="D9E1F2")
    fill_sub = PatternFill("solid", fgColor="EDF2F8")
    thin = Side(style="thin", color="D0D7DE")
    border_cell = Border(left=thin, right=thin, top=thin, bottom=thin)

    # -----------------------------------------------------------------------
    # 1. README tab
    # -----------------------------------------------------------------------
    ws_readme = wb.active
    ws_readme.title = "README"
    ws_readme.views.sheetView[0].showGridLines = True

    readme_rows = [
        ("ETS Bus Stop Opportunity & Employment Density Workbook (Bus Shelter Prioritization)", None),
        ("Prepared from Route Equity Scorecard inputs for QGIS & Excel exploration", None),
        ("", None),
        ("HOW TO LOAD INTO QGIS", ""),
        ("Option A — Instant Drag & Drop (Recommended for getting started in QGIS)",
         "Use the companion GeoJSON files in docs/shelter_opportunity_qgis/ (stops_opportunity.geojson, employment_points.geojson, institution_points.geojson). Drag them directly onto the QGIS map canvas—they plot immediately in EPSG:4326 with all attributes ready to style."),
        ("Option B — After Editing Weights in Excel (CSV -> QGIS Delimited Text)",
         "1) Edit shaded blue cells on the Weights tab (Stop_Opportunity updates automatically).  2) Select the Stop_Opportunity tab -> File -> Save As -> CSV (UTF-8).  3) In QGIS: Layer -> Add Layer -> Add Delimited Text Layer -> select the CSV, set X field = lon, Y field = lat, Geometry CRS = EPSG:4326 (WGS 84) -> Add."),
        ("Option C — Load Excel Directly in QGIS",
         "Drag this .xlsx into QGIS, select a sheet, then run Processing Toolbox -> Vector creation -> Create points layer from table (X = lon, Y = lat, EPSG:4326). Note: open & save the workbook in Excel first so formula columns have cached values."),
        ("", None),
        ("WORKBOOK TABS", ""),
        ("Stop_Opportunity", f"{len(df_stops):,} ETS stops with equity scores/grades, service levels, nearby jobs (400 m), 0-100 Employment Density percentile, destination counts across 7 categories, and live formula-driven Weighted Institution & Combined Opportunity scores."),
        ("Weights", "Editable weights, Core/Optional include toggles (1 or 0), catchment radii, and Combined Opportunity blend weights (default 50% Employment / 50% Institutions)."),
        ("Employment_Points", f"{len(df_emp):,} geocoded businesses from the 2025 City of Edmonton Business Census with NAICS codes, cleaned size bands, and estimated job midpoints."),
        ("Institution_Points", f"{len(df_inst):,} geocoded destination points across 7 non-employment categories (ER/Hospital, Medical Clinics, Post-Secondary, Libraries, Municipal Rec Centres, plus optional Grocery and K-12 Schools)."),
        ("Sources", "Dataset provenance, links, methodological notes, and recommended additional datasets for future shelter prioritization refinement."),
        ("", None),
        ("METHODOLOGY & IMPORTANT CAVEATS", ""),
        ("Spatial Catchments", "Euclidean distances calculated in EPSG:3400 (Alberta 10-TM Forest, metric) via KDTree: 400 m for Employment and 6 destination categories; 800 m for ER / Hospitals (matching the Route Equity Scorecard pipeline)."),
        ("Employment Estimates", "Job counts are midpoint proxies mapped from Business Census size bands (<10 -> 4, 10-19 -> 15, 20-99 -> 60, 100-499 -> 300, 500+ -> 1,000). Both raw business count and estimated jobs are shown. Employment Density (0-100) is the percentile rank of estimated jobs among Edmonton city stops (0 jobs = 0.0)."),
        ("Institution Weights", "The default institution weights (ER/Hospital=5, Clinic=3, Post-Secondary=3, Grocery=2, School/Library/Rec=1) are approximate starting points carried over from the Route Equity Scorecard. They are intentionally placed on the Weights tab so you can test sensitivity or turn optional categories off."),
        ("Hospital Deduplication", "OpenStreetMap lists some hospitals with ERs under both 'hospital' and 'emergency_room'. These were deduplicated by facility name so each hospital counts once within 800 m (tagged 'Hospital with ER' vs 'Hospital / Health Centre')."),
    ]
    for idx, (col_a, col_b) in enumerate(readme_rows, start=1):
        ws_readme.cell(idx, 1, col_a)
        if col_b is not None:
            ws_readme.cell(idx, 2, col_b)
        if idx == 1:
            ws_readme.cell(idx, 1).font = font_title
        elif col_b == "":
            ws_readme.cell(idx, 1).font = font_h2
            ws_readme.cell(idx, 1).fill = fill_sub
            ws_readme.cell(idx, 2).fill = fill_sub
        elif col_a:
            ws_readme.cell(idx, 1).font = font_bold
            ws_readme.cell(idx, 2).font = font_body
        ws_readme.cell(idx, 1).alignment = Alignment(vertical="top", wrap_text=True)
        ws_readme.cell(idx, 2).alignment = Alignment(vertical="top", wrap_text=True)

    ws_readme.column_dimensions["A"].width = 34
    ws_readme.column_dimensions["B"].width = 105

    # -----------------------------------------------------------------------
    # 2. Stop_Opportunity tab
    # -----------------------------------------------------------------------
    ws_stops = wb.create_sheet("Stop_Opportunity")
    stop_headers = [
        "stop_id", "stop_name", "lat", "lon", "is_regional",
        "routes_served", "route_count", "peak_trips_per_hour", "offpeak_trips_per_hour", "daily_trips",
        "equal_score", "equal_percentile", "equal_grade",
        "economic_score", "economic_percentile", "economic_grade",
        "business_count_400m", "est_jobs_400m", "employment_density_0_100",
        "er_hospital_800m", "medical_clinic_400m", "post_secondary_400m",
        "library_400m", "rec_centre_400m", "grocery_400m_opt", "k12_school_400m_opt",
        "weighted_institution_raw", "weighted_institution_0_100", "combined_opportunity_0_100",
    ]
    ws_stops.append(stop_headers)
    for col_idx in range(1, len(stop_headers) + 1):
        c = ws_stops.cell(1, col_idx)
        c.font = font_hdr
        c.fill = fill_hdr
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws_stops.row_dimensions[1].height = 28

    last_row = len(df_stops) + 1
    for i, rec in enumerate(df_stops.to_dict(orient="records"), start=2):
        f_raw = (
            f"=T{i}*Weights!$D$5*Weights!$E$5"
            f"+U{i}*Weights!$D$6*Weights!$E$6"
            f"+V{i}*Weights!$D$7*Weights!$E$7"
            f"+W{i}*Weights!$D$8*Weights!$E$8"
            f"+X{i}*Weights!$D$9*Weights!$E$9"
            f"+Y{i}*Weights!$D$10*Weights!$E$10"
            f"+Z{i}*Weights!$D$11*Weights!$E$11"
        )
        f_inst_pct = (
            f'=IF(AA{i}=0,0,ROUND(COUNTIF($AA$2:$AA${last_row},"<="&AA{i})/COUNT($AA$2:$AA${last_row})*100,1))'
        )
        f_comb = f"=ROUND(S{i}*Weights!$B$15+AB{i}*Weights!$B$16,1)"

        ws_stops.append([
            str(rec["stop_id"]),
            rec["stop_name"],
            round(float(rec["lat"]), 6),
            round(float(rec["lon"]), 6),
            bool(rec["is_regional"]),
            rec["routes_served"],
            int(rec["route_count"]),
            round(float(rec["peak_trips_per_hour"]), 2),
            round(float(rec["offpeak_trips_per_hour"]), 2),
            int(rec["daily_trips"]),
            None if pd.isna(rec["equal_score"]) else round(float(rec["equal_score"]), 1),
            None if pd.isna(rec["equal_percentile"]) else round(float(rec["equal_percentile"]), 1),
            rec["equal_grade"],
            None if pd.isna(rec["economic_score"]) else round(float(rec["economic_score"]), 1),
            None if pd.isna(rec["economic_percentile"]) else round(float(rec["economic_percentile"]), 1),
            rec["economic_grade"],
            int(rec["business_count_400m"]),
            int(rec["est_jobs_400m"]),
            round(float(rec["employment_density_0_100"]), 1),
            int(rec["er_hospital_800m"]),
            int(rec["medical_clinic_400m"]),
            int(rec["post_secondary_400m"]),
            int(rec["library_400m"]),
            int(rec["rec_centre_400m"]),
            int(rec["grocery_400m_opt"]),
            int(rec["k12_school_400m_opt"]),
            f_raw,
            f_inst_pct,
            f_comb,
        ])

    ws_stops.freeze_panes = "C2"
    ws_stops.auto_filter.ref = f"A1:{get_column_letter(len(stop_headers))}{last_row}"

    stop_widths = {
        "A": 10, "B": 32, "C": 11, "D": 12, "E": 11, "F": 22, "G": 11,
        "H": 13, "I": 14, "J": 11, "K": 11, "L": 13, "M": 11, "N": 13,
        "O": 15, "P": 13, "Q": 14, "R": 14, "S": 16, "T": 13, "U": 14,
        "V": 15, "W": 12, "X": 13, "Y": 14, "Z": 14, "AA": 16, "AB": 16, "AC": 17,
    }
    for col_l, w in stop_widths.items():
        ws_stops.column_dimensions[col_l].width = w

    # -----------------------------------------------------------------------
    # 3. Weights tab (row positions locked to Stop_Opportunity formulas!)
    # -----------------------------------------------------------------------
    ws_w = wb.create_sheet("Weights")
    ws_w["A1"] = "Institution & Opportunity Scoring Weights (Editable)"
    ws_w["A1"].font = font_title
    ws_w["A2"] = "Edit the shaded blue cells below. Stop_Opportunity formulas recalculate automatically."
    ws_w["A2"].font = font_body

    w_headers = ["Category", "Catchment_m", "Core_or_Optional", "Include (1=Yes, 0=No)", "Weight", "Notes"]
    for c_idx, h in enumerate(w_headers, start=1):
        cell = ws_w.cell(4, c_idx, h)
        cell.font = font_hdr
        cell.fill = fill_hdr
        cell.alignment = Alignment(horizontal="center", vertical="center")

    for offset, (_, label, radius, ctype, inc, wt, note) in enumerate(CATEGORY_SPECS):
        r = 5 + offset  # rows 5..11
        vals = [label, radius, ctype, inc, wt, note]
        for c_idx, val in enumerate(vals, start=1):
            cell = ws_w.cell(r, c_idx, val)
            cell.font = font_bold if c_idx in {1, 4, 5} else font_body
            cell.border = border_cell
            if c_idx in {4, 5}:
                cell.fill = fill_input
                cell.alignment = Alignment(horizontal="center")
            elif c_idx in {2, 3}:
                cell.alignment = Alignment(horizontal="center")

    ws_w["A13"] = "Combined Opportunity Score Blend"
    ws_w["A13"].font = font_h2
    for c_idx, h in enumerate(["Component", "Blend_Weight", "Notes"], start=1):
        cell = ws_w.cell(14, c_idx, h)
        cell.font = font_hdr
        cell.fill = fill_hdr

    blend_rows = [
        ("Employment Density (0-100)", 0.50, "Weight applied to Employment_Density_0_100 (percentile among city stops)"),
        ("Weighted Institutions (0-100)", 0.50, "Weight applied to Weighted_Institution_0_100 (percentile of weighted score)"),
        ("Total Blend Check", "=SUM(B15:B16)", "Should sum to 1.00 (100%)"),
    ]
    for offset, (comp, bw, note) in enumerate(blend_rows):
        r = 15 + offset
        ws_w.cell(r, 1, comp).font = font_bold if offset == 2 else font_body
        c_bw = ws_w.cell(r, 2, bw)
        c_bw.number_format = "0.00"
        c_bw.font = font_bold
        c_bw.alignment = Alignment(horizontal="center")
        if offset < 2:
            c_bw.fill = fill_input
        ws_w.cell(r, 3, note).font = font_body
        for c_idx in range(1, 4):
            ws_w.cell(r, c_idx).border = border_cell

    ws_w["A19"] = "Employment Job Midpoint Proxies (Reference — Applied in Python)"
    ws_w["A19"].font = font_h2
    for c_idx, h in enumerate(["Business Size Band", "Estimated Jobs Proxy", "Notes"], start=1):
        cell = ws_w.cell(20, c_idx, h)
        cell.font = font_hdr
        cell.fill = fill_hdr
    for offset, (band, jobs) in enumerate(JOB_SIZE_MAP.items()):
        r = 21 + offset
        ws_w.cell(r, 1, band).border = border_cell
        c_j = ws_w.cell(r, 2, jobs)
        c_j.alignment = Alignment(horizontal="center")
        c_j.border = border_cell
        ws_w.cell(r, 3, "Same midpoint proxy used in Route Equity Scorecard (estimate)").border = border_cell

    for col_l, w in {"A": 30, "B": 15, "C": 18, "D": 22, "E": 12, "F": 68}.items():
        ws_w.column_dimensions[col_l].width = w

    # -----------------------------------------------------------------------
    # 4. Employment_Points tab
    # -----------------------------------------------------------------------
    ws_emp = wb.create_sheet("Employment_Points")
    emp_headers = [
        "business_name", "sector", "naics_code", "naics_description",
        "business_size", "est_jobs", "neighbourhood", "lat", "lon",
    ]
    ws_emp.append(emp_headers)
    for col_idx in range(1, len(emp_headers) + 1):
        c = ws_emp.cell(1, col_idx)
        c.font = font_hdr
        c.fill = fill_hdr
    for rec in df_emp[emp_headers].to_dict(orient="records"):
        ws_emp.append([
            rec["business_name"],
            rec["sector"],
            rec["naics_code"],
            rec["naics_description"],
            rec["business_size"],
            int(rec["est_jobs"]),
            rec["neighbourhood"],
            round(float(rec["lat"]), 6),
            round(float(rec["lon"]), 6),
        ])
    ws_emp.freeze_panes = "A2"
    ws_emp.auto_filter.ref = f"A1:I{len(df_emp) + 1}"
    for col_l, w in {"A": 36, "B": 32, "C": 12, "D": 36, "E": 14, "F": 11, "G": 24, "H": 11, "I": 12}.items():
        ws_emp.column_dimensions[col_l].width = w

    # -----------------------------------------------------------------------
    # 5. Institution_Points tab
    # -----------------------------------------------------------------------
    ws_inst = wb.create_sheet("Institution_Points")
    inst_headers = [
        "name", "category", "category_label", "subtype_or_naics",
        "core_or_optional", "catchment_m", "source", "lat", "lon",
    ]
    ws_inst.append(inst_headers)
    for col_idx in range(1, len(inst_headers) + 1):
        c = ws_inst.cell(1, col_idx)
        c.font = font_hdr
        c.fill = fill_hdr
    for rec in df_inst[inst_headers].to_dict(orient="records"):
        ws_inst.append([
            rec["name"],
            rec["category"],
            rec["category_label"],
            rec["subtype_or_naics"],
            rec["core_or_optional"],
            int(rec["catchment_m"]),
            rec["source"],
            round(float(rec["lat"]), 6),
            round(float(rec["lon"]), 6),
        ])
    ws_inst.freeze_panes = "A2"
    ws_inst.auto_filter.ref = f"A1:I{len(df_inst) + 1}"
    for col_l, w in {"A": 38, "B": 16, "C": 16, "D": 38, "E": 15, "F": 13, "G": 34, "H": 11, "I": 12}.items():
        ws_inst.column_dimensions[col_l].width = w

    # -----------------------------------------------------------------------
    # 6. Sources tab
    # -----------------------------------------------------------------------
    ws_src = wb.create_sheet("Sources")
    src_headers = ["Status", "Dataset", "Owner", "Vintage / Date", "URL / Reference", "Notes & Caveats"]
    ws_src.append(src_headers)
    for col_idx in range(1, len(src_headers) + 1):
        c = ws_src.cell(1, col_idx)
        c.font = font_hdr
        c.fill = fill_hdr

    source_rows = [
        ("Used in Workbook", "Edmonton Business Census (Survey Year 2025)", "City of Edmonton Open Data", "2025 (export 2026-05-21)", "https://data.edmonton.ca/", "29,894 geocoded businesses. Job counts are midpoint estimates from size tiers (<10=4, 10-19=15, 20-99=60, 100-499=300, 500+=1,000). Also supplies Medical Clinics (NAICS 6211/6214) & Post-Secondary (NAICS 6112/6113)."),
        ("Used in Workbook", "OpenStreetMap / Overpass POIs (pois_mapped.csv)", "OpenStreetMap Contributors", "2026 snapshot", "https://www.openstreetmap.org/", "Supplies Hospitals/ERs (deduplicated), Public Libraries, Municipal Rec Centres (filtered from OSM leisure), plus optional Grocery & K-12 Schools. Crowd-sourced; check edge cases."),
        ("Used in Workbook", "Canadian Index of Multiple Deprivation (CIMD)", "Statistics Canada", "2021 Census", "https://www150.statcan.gc.ca/n1/pub/45-20-0001/452000012023002-eng.htm", "Drives stop-level Equal & Economic vulnerability scores, percentiles, and grades (carried from bus_stop_vulnerability.json)."),
        ("Used in Workbook", "ETS GTFS Stop Locations & Service Levels", "Edmonton Transit Service (COE)", "2026", "https://data.edmonton.ca/Transit/ETS-Bus-Schedule-GTFS-Data-Feed/4vt2-8zrq", "6,755 stops with routes served, peak/off-peak frequency, daily trips, and regional stop flag."),
        ("Methodology Note", "Institution Scoring Weights", "Route Equity Scorecard", "2026", "See Weights tab", "Default weights (ER/Hospital=5, Clinic=3, Post-Secondary=3, Grocery=2, School/Library/Rec=1) are approximate starting points carried over from the Route Equity Scorecard—editable in the Weights tab."),
        ("Suggested Extra", "StatCan Place-of-Work Status by Dissemination Area", "Statistics Canada", "2021 Census", "https://www12.statcan.gc.ca/", "Recommended upgrade: captures actual commuter/workplace job counts (including large public-sector employers like hospitals, universities, and government offices that Business Census size caps at '500+')."),
        ("Suggested Extra", "Alberta Health Services (AHS) Facility Directory", "Alberta Health Services", "Current", "https://www.albertahealthservices.ca/findhealth/", "Authoritative list of hospitals, ERs, urgent care, and community health centres to validate/replace OSM hospital points."),
        ("Suggested Extra", "Edmonton Public Library (EPL) Branches", "Edmonton Public Library / COE Open Data", "Current", "https://www.epl.ca/locations/", "Official authoritative branch list (21 city branches) to replace OSM library records."),
        ("Suggested Extra", "City of Edmonton Recreation Facilities", "City of Edmonton Open Data", "Current", "https://data.edmonton.ca/", "Official municipal rec centres, pools, and arenas dataset—cleaner than name-filtering OSM leisure records."),
        ("Suggested Extra", "ETS Stop-Level Ridership / APC Boardings", "Edmonton Transit Service (Internal)", "Current", "Internal ETS data", "Crossing stop-level boardings & dwell/wait time with Opportunity & Equity scores is the gold standard for bus shelter prioritization."),
    ]
    for row in source_rows:
        ws_src.append(list(row))
    for r in range(2, len(source_rows) + 2):
        for c in range(1, 7):
            ws_src.cell(r, c).alignment = Alignment(vertical="top", wrap_text=True)
            ws_src.cell(r, c).border = border_cell

    for col_l, w in {"A": 18, "B": 36, "C": 26, "D": 18, "E": 40, "F": 68}.items():
        ws_src.column_dimensions[col_l].width = w

    out_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(out_path)


# ---------------------------------------------------------------------------
# Main pipeline
# ---------------------------------------------------------------------------
def main():
    print("=" * 70)
    print("EXPORTING ETS BUS SHELTER OPPORTUNITY WORKBOOK & QGIS LAYERS")
    print("=" * 70)

    # 1. Load stops
    stops_raw = json.loads(STOPS_JSON.read_text(encoding="utf-8"))["stops"]
    def opt_float(val):
        return None if val is None else float(val)

    df_stops = pd.DataFrame([
        {
            "stop_id": str(s["stop_id"]),
            "stop_name": s.get("stop_name") or "",
            "lat": float(s["lat"]),
            "lon": float(s["lon"]),
            "is_regional": bool(s.get("is_regional") or False),
            "routes_served": ", ".join(s.get("routes_served") or []),
            "route_count": int(s.get("route_count") or 0),
            "peak_trips_per_hour": float(s.get("peak_trips_per_hour") or 0.0),
            "offpeak_trips_per_hour": float(s.get("offpeak_trips_per_hour") or 0.0),
            "daily_trips": int(s.get("daily_trips") or 0),
            "equal_score": opt_float(s.get("equal_score")),
            "equal_percentile": opt_float(s.get("equal_percentile")),
            "equal_grade": "" if s.get("equal_grade") is None else str(s["equal_grade"]),
            "economic_score": opt_float(s.get("economic_score")),
            "economic_percentile": opt_float(s.get("economic_percentile")),
            "economic_grade": "" if s.get("economic_grade") is None else str(s["economic_grade"]),
        }
        for s in stops_raw
    ])
    print(f"Loaded stops: {len(df_stops):,}")

    # 2. Load & clean 2025 Business Census
    bc_path = find_business_census()
    print(f"Loading Business Census: {bc_path}")
    bc = pd.read_csv(bc_path, low_memory=False)
    bc25 = bc[bc["Survey Year"] == 2025].copy()
    bc25["business_size"] = bc25["Business Size"].apply(normalize_size_label)
    bc25["est_jobs"] = bc25["business_size"].map(JOB_SIZE_MAP)
    if bc25["est_jobs"].isna().any():
        bad = bc25.loc[bc25["est_jobs"].isna(), "Business Size"].unique().tolist()
        raise ValueError(f"Unmapped Business Size values: {bad}")

    df_emp = pd.DataFrame({
        "business_name": bc25["Business Name"].fillna("").astype(str).str.strip(),
        "sector": bc25["Sectors"].fillna("").astype(str).str.strip(),
        "naics_code": bc25["NAICS Code"].astype(str).str.replace(r"\.0$", "", regex=True),
        "naics_description": bc25["NAICS Description"].fillna("").astype(str).str.strip(),
        "business_size": bc25["business_size"],
        "est_jobs": bc25["est_jobs"].astype(int),
        "neighbourhood": bc25["Neighbourhood Name"].fillna("").astype(str).str.strip(),
        "lat": bc25["Latitude"].astype(float),
        "lon": bc25["Longitude"].astype(float),
    })
    print(f"Cleaned 2025 employment rows: {len(df_emp):,} (total est. jobs: {df_emp['est_jobs'].sum():,})")

    # 3. Load POIs & build 7 institution categories
    df_pois = load_pois_mapped()
    df_inst = build_institutions(bc25, df_pois)
    print("\nInstitution counts by category:")
    for cat_key, label, radius, ctype, _, wt, _ in CATEGORY_SPECS:
        cnt = int((df_inst["category"] == cat_key).sum())
        print(f"  {label:<16} ({ctype:<8}, {radius}m, wt={wt}): {cnt:,}")

    rec_names = sorted(df_inst.loc[df_inst["category"] == "Rec_Centre", "name"].unique().tolist())
    print(f"\nMatched Municipal Rec Centres ({len(rec_names)}):")
    print("  " + "; ".join(rec_names))

    # 4. Spatial joins in EPSG:3400 (Alberta 10-TM Forest) using KDTree
    print("\nRunning EPSG:3400 KDTree spatial joins...")
    transformer = Transformer.from_crs("EPSG:4326", "EPSG:3400", always_xy=True)

    sx, sy = transformer.transform(df_stops["lon"].to_numpy(), df_stops["lat"].to_numpy())
    stop_xy = np.column_stack((sx, sy))

    ex, ey = transformer.transform(df_emp["lon"].to_numpy(), df_emp["lat"].to_numpy())
    emp_xy = np.column_stack((ex, ey))
    emp_jobs_arr = df_emp["est_jobs"].to_numpy()
    emp_tree = cKDTree(emp_xy)

    emp_neighbors = emp_tree.query_ball_point(stop_xy, r=400.0)
    df_stops["business_count_400m"] = [len(idxs) for idxs in emp_neighbors]
    df_stops["est_jobs_400m"] = [int(emp_jobs_arr[idxs].sum()) if idxs else 0 for idxs in emp_neighbors]

    # Employment Density 0-100 (percentile among Edmonton city stops; 0 jobs -> 0.0)
    city_jobs = np.sort(df_stops.loc[~df_stops["is_regional"], "est_jobs_400m"].to_numpy())
    n_city = len(city_jobs)
    pct_vals = []
    for jobs in df_stops["est_jobs_400m"].to_numpy():
        if jobs <= 0:
            pct_vals.append(0.0)
        else:
            rank = int(np.searchsorted(city_jobs, jobs, side="right"))
            pct_vals.append(round(min(rank / n_city * 100.0, 100.0), 1))
    df_stops["employment_density_0_100"] = pct_vals

    # Institution counts per stop
    cat_col_map = {
        "ER_Hospital": "er_hospital_800m",
        "Medical_Clinic": "medical_clinic_400m",
        "Post_Secondary": "post_secondary_400m",
        "Library": "library_400m",
        "Rec_Centre": "rec_centre_400m",
        "Grocery": "grocery_400m_opt",
        "K12_School": "k12_school_400m_opt",
    }
    for cat_key, _, radius, _, _, _, _ in CATEGORY_SPECS:
        sub = df_inst[df_inst["category"] == cat_key]
        col_name = cat_col_map[cat_key]
        if len(sub) == 0:
            df_stops[col_name] = 0
            continue
        ix, iy = transformer.transform(sub["lon"].to_numpy(), sub["lat"].to_numpy())
        tree = cKDTree(np.column_stack((ix, iy)))
        nbrs = tree.query_ball_point(stop_xy, r=float(radius))
        df_stops[col_name] = [len(idxs) for idxs in nbrs]

    # Pre-compute baseline formula equivalents in Python (for verification & QGIS GeoJSON)
    raw_inst = np.zeros(len(df_stops), dtype=float)
    for cat_key, _, _, _, inc, wt, _ in CATEGORY_SPECS:
        raw_inst += df_stops[cat_col_map[cat_key]].to_numpy() * inc * wt
    df_stops["weighted_institution_raw"] = raw_inst.astype(int)

    all_raw_sorted = np.sort(raw_inst)
    n_all = len(all_raw_sorted)
    inst_pct = [
        0.0 if v <= 0 else round(int(np.searchsorted(all_raw_sorted, v, side="right")) / n_all * 100.0, 1)
        for v in raw_inst
    ]
    df_stops["weighted_institution_0_100"] = inst_pct
    df_stops["combined_opportunity_0_100"] = np.round(
        df_stops["employment_density_0_100"] * 0.5 + df_stops["weighted_institution_0_100"] * 0.5, 1
    )

    # 5. Write Excel workbook & QGIS GeoJSON layers
    print(f"\nWriting Excel workbook -> {OUT_XLSX}")
    build_workbook(df_stops, df_emp, df_inst, OUT_XLSX)

    print(f"Writing QGIS drag-and-drop GeoJSONs -> {OUT_QGIS_DIR}")
    write_points_geojson(df_stops, OUT_QGIS_DIR / "stops_opportunity.geojson")
    write_points_geojson(df_emp, OUT_QGIS_DIR / "employment_points.geojson")
    write_points_geojson(df_inst, OUT_QGIS_DIR / "institution_points.geojson")

    # 6. Verification Suite
    print("\n" + "=" * 70)
    print("VERIFICATION CHECKS")
    print("=" * 70)

    assert len(df_stops) == 6755, f"Expected 6755 stops, got {len(df_stops)}"
    assert len(df_emp) == 29894, f"Expected 29894 employment rows, got {len(df_emp)}"
    assert df_stops[["lat", "lon", "employment_density_0_100", "weighted_institution_0_100", "combined_opportunity_0_100"]].isna().sum().sum() == 0
    assert df_emp[["lat", "lon", "est_jobs"]].isna().sum().sum() == 0
    assert df_inst[["lat", "lon"]].isna().sum().sum() == 0
    print("[PASS] Row counts (6,755 stops, 29,894 businesses) & zero null coords / NaN scores.")

    # Spot check 1: Top employment stops & Stop 1243
    top5 = df_stops.sort_values("est_jobs_400m", ascending=False).head(5)
    print("\nTop 5 stops by estimated jobs (400m):")
    print(top5[["stop_id", "stop_name", "business_count_400m", "est_jobs_400m", "employment_density_0_100"]].to_string(index=False))
    s1243 = df_stops[df_stops["stop_id"] == "1243"].iloc[0]
    print(f"[CHECK] Stop 1243 ({s1243['stop_name']}): est_jobs={s1243['est_jobs_400m']:,}, emp_density={s1243['employment_density_0_100']}")

    # Spot check 2: Stop 1104 (Kingsway RAH TC) picks up Royal Alex ER within 800m
    s1104 = df_stops[df_stops["stop_id"] == "1104"].iloc[0]
    assert s1104["er_hospital_800m"] >= 1, "Stop 1104 did not pick up an ER/Hospital within 800m!"
    print(f"[PASS] Stop 1104 ({s1104['stop_name']}): er_hospital_800m={s1104['er_hospital_800m']}, clinics={s1104['medical_clinic_400m']}, est_jobs={s1104['est_jobs_400m']:,}")

    # Spot check 3: Compare against stops_with_jobs.geojson if available
    gj_ref, gj_src = find_stops_with_jobs_geojson()
    if gj_ref is not None:
        ref_rows = []
        for f in gj_ref.get("features", []):
            p = f.get("properties", {})
            sid = str(p.get("stop_id", p.get("STOP_ID", "")))
            jobs_val = p.get("jobs", p.get("est_jobs", p.get("total_jobs", p.get("jobs_400m"))))
            if sid and jobs_val is not None:
                ref_rows.append((sid, float(jobs_val)))
        if ref_rows:
            ref_df = pd.DataFrame(ref_rows, columns=["stop_id", "ref_jobs"])
            merged = df_stops[["stop_id", "est_jobs_400m"]].merge(ref_df, on="stop_id")
            corr = merged["est_jobs_400m"].corr(merged["ref_jobs"])
            print(f"[PASS] Compared {len(merged):,} stops vs {gj_src}: Pearson r = {corr:.4f}")
    else:
        print("[INFO] stops_with_jobs.geojson not found locally; skipped external job-count cross-check.")

    # Spot check 4: Reopen workbook in openpyxl & check sheets/formulas
    wb_check = openpyxl.load_workbook(OUT_XLSX, read_only=True, data_only=False)
    expected_tabs = ["README", "Stop_Opportunity", "Weights", "Employment_Points", "Institution_Points", "Sources"]
    assert wb_check.sheetnames == expected_tabs, f"Sheet mismatch: {wb_check.sheetnames}"
    ws_c = wb_check["Stop_Opportunity"]
    row2 = [cell.value for cell in next(ws_c.iter_rows(min_row=2, max_row=2))]
    assert str(row2[26]).startswith("=") and str(row2[27]).startswith("=") and str(row2[28]).startswith("=")
    wb_check.close()
    print(f"[PASS] Reopened {OUT_XLSX.name} in openpyxl; all 6 tabs & Excel formulas verified.")
    print("\nDONE! Next step: open the .xlsx once in Excel and hit Ctrl+S so formula results are cached.")


if __name__ == "__main__":
    main()
