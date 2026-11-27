'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';

interface RoutePerfRecord {
  route_id: string;
  norm_route_id: string;
  source_branches: string;
  name: string;
  category: string;
  grade: string;
  composite_score: number;
  cimd_vuln_score: number;
  stability_class: string;
  weekday_boardings: number;
  weekday_service_hours: number;
  weekday_bd_per_hr: number;
  peak_bd_per_hr: number | null;
  off_peak_bd_per_hr: number | null;
  off_peak_to_peak_ratio: number | null;
  peak_headway_min: number | null;
  off_peak_headway_min: number | null;
  peak_headway_tier: string;
  off_peak_headway_tier: string;
  is_high_equity_grade: boolean;
  is_always_high_equity: boolean;
  below_standard_any: boolean;
  policy_status_grade: string;
  policy_status_stability: string;
  peak_standard_min: number | null;
  peak_equity_min: number | null;
  off_peak_standard_min: number | null;
  off_peak_equity_min: number | null;
}

interface StandalonePayload {
  metadata: {
    source_excel: string;
    total_routes: number;
    total_weekday_boardings: number;
    total_weekday_service_hours: number;
    high_equity_grade_count: number;
    always_high_equity_count: number;
    below_standard_count: number;
  };
  routes: RoutePerfRecord[];
}

type EquityLens = 'grade' | 'stability';
type PeriodView = 'all_day' | 'peak' | 'off_peak';
type SortField = 'route_id' | 'grade' | 'composite_score' | 'weekday_bd_per_hr' | 'peak_bd_per_hr' | 'off_peak_bd_per_hr' | 'weekday_boardings';

const STATUS_COLORS: Record<string, string> = {
  'Protected by Equity Variance': '#d97706', // amber-600
  'Underperforming (High Equity)': '#dc2626', // red-600
  'Underperforming (Lower Equity)': '#e11d48', // rose-600
  'Crowding-Governed (<=15 min)': '#2563eb', // blue-600
  'Meeting Standard': '#059669', // emerald-600
  'Unclassified': '#64748b', // slate-500
};

const GRADE_COLORS: Record<string, string> = {
  A: '#047857',
  B: '#0d9488',
  C: '#d97706',
  D: '#ea580c',
  E: '#dc2626',
  Regional: '#64748b',
};

export default function BoardingsPerformancePage() {
  const [data, setData] = useState<StandalonePayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [lens, setLens] = useState<EquityLens>('grade');
  const [periodView, setPeriodView] = useState<PeriodView>('all_day');
  const [colorBy, setColorBy] = useState<'status' | 'grade'>('status');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [gradeFilter, setGradeFilter] = useState<string>('ALL');
  const [onlyAlwaysHighEquity, setOnlyAlwaysHighEquity] = useState<boolean>(false);
  const [search, setSearch] = useState<string>('');

  const [hoveredRoute, setHoveredRoute] = useState<RoutePerfRecord | null>(null);
  const [selectedRoute, setSelectedRoute] = useState<RoutePerfRecord | null>(null);

  const [sortField, setSortField] = useState<SortField>('weekday_bd_per_hr');
  const [sortAsc, setSortAsc] = useState<boolean>(true);

  useEffect(() => {
    fetch('/data/boardings_performance_standalone.json')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((json: StandalonePayload) => setData(json))
      .catch((err) => setError(err.message));
  }, []);

  const getStatus = (r: RoutePerfRecord) =>
    lens === 'grade' ? r.policy_status_grade : r.policy_status_stability;

  const getBdHr = (r: RoutePerfRecord) => {
    if (periodView === 'peak') return r.peak_bd_per_hr ?? 0;
    if (periodView === 'off_peak') return r.off_peak_bd_per_hr ?? 0;
    return r.weekday_bd_per_hr ?? 0;
  };

  const filteredRoutes = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.routes.filter((r) => {
      if (statusFilter !== 'ALL' && getStatus(r) !== statusFilter) return false;
      if (gradeFilter !== 'ALL' && r.grade !== gradeFilter) return false;
      if (onlyAlwaysHighEquity && !r.is_always_high_equity) return false;
      if (q && !r.route_id.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [data, lens, statusFilter, gradeFilter, onlyAlwaysHighEquity, search]);

  const sortedRoutes = useMemo(() => {
    const copy = [...filteredRoutes];
    copy.sort((a, b) => {
      let va: number | string = a[sortField] ?? -1;
      let vb: number | string = b[sortField] ?? -1;
      if (sortField === 'route_id') {
        const na = parseInt(a.norm_route_id, 10);
        const nb = parseInt(b.norm_route_id, 10);
        if (!isNaN(na) && !isNaN(nb)) {
          va = na;
          vb = nb;
        }
      }
      if (va < vb) return sortAsc ? -1 : 1;
      if (va > vb) return sortAsc ? 1 : -1;
      return 0;
    });
    return copy;
  }, [filteredRoutes, sortField, sortAsc]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortAsc(!sortAsc);
    } else {
      setSortField(field);
      setSortAsc(field === 'weekday_bd_per_hr' || field === 'route_id');
    }
  };

  const activeInspection = hoveredRoute || selectedRoute;

  // Scatter 1 geometry: Equity Composite Score (0..100) vs Bd/Hr (0..90)
  const W = 560;
  const H = 360;
  const PAD = { top: 24, right: 24, bottom: 44, left: 52 };
  const plotW = W - PAD.left - PAD.right;
  const plotH = H - PAD.top - PAD.bottom;

  const xEq = (score: number) => PAD.left + (Math.max(0, Math.min(100, score)) / 100) * plotW;
  const yBd = (val: number) => PAD.top + plotH - (Math.max(0, Math.min(90, val)) / 90) * plotH;

  // Scatter 2 geometry: Peak Bd/Hr (0..90) vs Off-Peak Bd/Hr (0..90)
  const xPk = (val: number) => PAD.left + (Math.max(0, Math.min(90, val)) / 90) * plotW;
  const yOp = (val: number) => PAD.top + plotH - (Math.max(0, Math.min(90, val)) / 90) * plotH;

  const bubbleRadius = (boardings: number) => {
    const r = Math.sqrt(Math.max(100, boardings)) * 0.11;
    return Math.max(4, Math.min(16, r));
  };

  const getPointColor = (r: RoutePerfRecord) =>
    colorBy === 'status'
      ? STATUS_COLORS[getStatus(r)] || '#64748b'
      : GRADE_COLORS[r.grade] || '#64748b';

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 p-8 text-slate-900">
        <div className="mx-auto max-w-3xl rounded-xl border border-red-200 bg-white p-6">
          <h1 className="text-lg font-bold text-red-700">Failed to load boardings performance data</h1>
          <p className="mt-2 text-sm text-slate-600">{error}</p>
        </div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="min-h-screen bg-slate-50 p-8 text-slate-600">
        <div className="mx-auto max-w-6xl">Loading September 2026 weekday boardings analysis...</div>
      </div>
    );
  }

  const bedrockRoutes = data.routes.filter((r) => r.is_always_high_equity);
  const bedrockBoardings = bedrockRoutes.reduce((acc, r) => acc + (r.weekday_boardings || 0), 0);
  const belowStdRoutes = data.routes.filter((r) => r.below_standard_any);
  const belowStdBoardings = belowStdRoutes.reduce((acc, r) => acc + (r.weekday_boardings || 0), 0);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-5">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
              Standalone Productivity and Equity Workspace
            </div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
              ETS Weekday Boardings per Hour and Route Equity Explorer
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              September 2026 Weekday (`BdHr details` and `frequency`) joined with October 2026 Route Equity Scorecard
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Back to Scorecard Hub
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        {/* KPI Strip */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Matched Weekday Routes</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-slate-900">{data.metadata.total_routes}</div>
            <div className="mt-1 text-xs text-slate-500">
              {data.metadata.total_weekday_boardings.toLocaleString()} weekday riders
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Below Standard Floor</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-amber-700">{belowStdRoutes.length} routes</div>
            <div className="mt-1 text-xs text-slate-500">
              {belowStdBoardings.toLocaleString()} riders (1 protected by variance)
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">High Equity (Grade A and B)</div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-emerald-700">
              {data.metadata.high_equity_grade_count} routes
            </div>
            <div className="mt-1 text-xs text-slate-500">67.6% of matched weekday ridership</div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Always High Equity (Bedrock Essential)
            </div>
            <div className="mt-1 text-2xl font-bold tabular-nums text-blue-700">{bedrockRoutes.length} routes</div>
            <div className="mt-1 text-xs text-slate-500">
              {bedrockBoardings.toLocaleString()} riders (48.0%) | 0 underperforming
            </div>
          </div>
        </section>

        {/* Controls Bar */}
        <section className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex flex-wrap items-center gap-4">
            {/* Equity Lens Toggle */}
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Equity Lens:</span>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-medium">
                <button
                  onClick={() => setLens('grade')}
                  className={`rounded-md px-3 py-1.5 transition ${
                    lens === 'grade' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Grade A and B
                </button>
                <button
                  onClick={() => setLens('stability')}
                  className={`rounded-md px-3 py-1.5 transition ${
                    lens === 'stability' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Stability (Bedrock Essential)
                </button>
              </div>
            </div>

            {/* Period Toggle */}
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Y-Axis:</span>
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs font-medium">
                {(['all_day', 'peak', 'off_peak'] as PeriodView[]).map((p) => (
                  <button
                    key={p}
                    onClick={() => setPeriodView(p)}
                    className={`rounded-md px-2.5 py-1.5 transition ${
                      periodView === p ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {p === 'all_day' ? 'All-Day' : p === 'peak' ? 'Peak' : 'Off-Peak'}
                  </button>
                ))}
              </div>
            </div>

            {/* Color By Toggle */}
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">Colour:</span>
              <select
                value={colorBy}
                onChange={(e) => setColorBy(e.target.value as 'status' | 'grade')}
                className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
              >
                <option value="status">Policy Status</option>
                <option value="grade">Equity Grade</option>
              </select>
            </div>

            {/* Status Filter */}
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">All Policy Statuses</option>
              <option value="Protected by Equity Variance">Protected by Equity Variance</option>
              <option value="Underperforming (Lower Equity)">Underperforming (Lower Equity)</option>
              <option value="Meeting Standard">Meeting Standard</option>
              <option value="Crowding-Governed (<=15 min)">Crowding-Governed (&lt;=15 min)</option>
              <option value="Unclassified">Unclassified</option>
            </select>

            {/* Grade Filter */}
            <select
              value={gradeFilter}
              onChange={(e) => setGradeFilter(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700"
            >
              <option value="ALL">All Grades</option>
              <option value="A">Grade A</option>
              <option value="B">Grade B</option>
              <option value="C">Grade C</option>
              <option value="D">Grade D</option>
              <option value="E">Grade E</option>
            </select>

            {/* Bedrock Toggle */}
            <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={onlyAlwaysHighEquity}
                onChange={(e) => setOnlyAlwaysHighEquity(e.target.checked)}
                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500"
              />
              Always High Equity Only
            </label>

            {/* Search */}
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search route # or name..."
              className="ml-auto w-48 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400"
            />
          </div>
        </section>

        {/* Active Route Inspector Strip */}
        <section className="rounded-xl border border-slate-200 bg-white px-5 py-3.5">
          {activeInspection ? (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-900 px-2 py-0.5 text-xs font-bold tabular-nums text-white">
                    Route {activeInspection.route_id}
                  </span>
                  <span className="text-sm font-semibold text-slate-900">{activeInspection.name}</span>
                  <span
                    className="rounded-full px-2.5 py-0.5 text-xs font-semibold text-white"
                    style={{ backgroundColor: STATUS_COLORS[getStatus(activeInspection)] || '#64748b' }}
                  >
                    {getStatus(activeInspection)}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-600">
                  Grade <strong>{activeInspection.grade}</strong> (Score {activeInspection.composite_score}) | Stability:{' '}
                  <strong>{activeInspection.stability_class}</strong> | Headways: Peak{' '}
                  <strong>{activeInspection.peak_headway_tier} min</strong>, Off-Peak{' '}
                  <strong>{activeInspection.off_peak_headway_tier} min</strong>
                </div>
              </div>
              <div className="flex items-center gap-5 text-right tabular-nums">
                <div>
                  <div className="text-[11px] uppercase text-slate-500">All-Day Bd/Hr</div>
                  <div className="text-base font-bold text-slate-900">{activeInspection.weekday_bd_per_hr}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-slate-500">Peak Bd/Hr</div>
                  <div className="text-base font-bold text-slate-900">{activeInspection.peak_bd_per_hr ?? 'N/A'}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-slate-500">Off-Peak Bd/Hr</div>
                  <div className="text-base font-bold text-slate-900">
                    {activeInspection.off_peak_bd_per_hr ?? 'N/A'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] uppercase text-slate-500">Weekday Riders</div>
                  <div className="text-base font-bold text-slate-900">
                    {activeInspection.weekday_boardings.toLocaleString()}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500">
              Hover or click any bubble on either scatter plot (or click a row below) to inspect route details,
              headways, and policy thresholds. Showing <strong>{filteredRoutes.length}</strong> of{' '}
              <strong>{data.routes.length}</strong> routes.
            </div>
          )}
        </section>

        {/* Two Interactive Scatter Plots */}
        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Scatter 1: Equity Score vs Bd/Hr */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-baseline justify-between">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Route Equity Score vs.{' '}
                  {periodView === 'all_day' ? 'All-Day' : periodView === 'peak' ? 'Peak' : 'Off-Peak'} Bd/Hr
                </h2>
                <p className="text-xs text-slate-500">
                  Bubble size reflects weekday boardings. Dashed lines mark 25 Bd/Hr standard peak floor and 15 Bd/Hr
                  equity floor.
                </p>
              </div>
            </div>

            <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible">
              {/* Grid lines */}
              {[0, 20, 40, 60, 80].map((v) => (
                <g key={`y-${v}`}>
                  <line x1={PAD.left} x2={W - PAD.right} y1={yBd(v)} y2={yBd(v)} stroke="#e2e8f0" strokeWidth={1} />
                  <text x={PAD.left - 8} y={yBd(v) + 4} textAnchor="end" className="fill-slate-500 text-[10px] tabular-nums">
                    {v}
                  </text>
                </g>
              ))}
              {[0, 25, 50, 75, 100].map((v) => (
                <g key={`x-${v}`}>
                  <line x1={xEq(v)} x2={xEq(v)} y1={PAD.top} y2={H - PAD.bottom} stroke="#e2e8f0" strokeWidth={1} />
                  <text x={xEq(v)} y={H - PAD.bottom + 16} textAnchor="middle" className="fill-slate-500 text-[10px] tabular-nums">
                    {v}
                  </text>
                </g>
              ))}

              {/* Reference threshold lines */}
              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={yBd(25)}
                y2={yBd(25)}
                stroke="#d97706"
                strokeWidth={1.25}
                strokeDasharray="4 4"
              />
              <text x={W - PAD.right - 2} y={yBd(25) - 4} textAnchor="end" className="fill-amber-700 text-[9px] font-semibold">
                25 Bd/Hr (20m Standard Peak Floor)
              </text>

              <line
                x1={PAD.left}
                x2={W - PAD.right}
                y1={yBd(15)}
                y2={yBd(15)}
                stroke="#059669"
                strokeWidth={1.25}
                strokeDasharray="4 4"
              />
              <text x={W - PAD.right - 2} y={yBd(15) - 4} textAnchor="end" className="fill-emerald-700 text-[9px] font-semibold">
                15 Bd/Hr (20m High-Equity Floor)
              </text>

              {/* Axis labels */}
              <text x={PAD.left + plotW / 2} y={H - 6} textAnchor="middle" className="fill-slate-700 text-[11px] font-semibold">
                Route Equity Composite Score (Higher = Greater Social Need)
              </text>
              <text
                x={14}
                y={PAD.top + plotH / 2}
                textAnchor="middle"
                transform={`rotate(-90, 14, ${PAD.top + plotH / 2})`}
                className="fill-slate-700 text-[11px] font-semibold"
              >
                Boardings per Service Hour (Bd/Hr)
              </text>

              {/* Data Points */}
              {filteredRoutes.map((r) => {
                const cx = xEq(r.composite_score);
                const cy = yBd(getBdHr(r));
                const rad = bubbleRadius(r.weekday_boardings);
                const isSelected = selectedRoute?.route_id === r.route_id;
                const isHovered = hoveredRoute?.route_id === r.route_id;
                return (
                  <g
                    key={r.route_id}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredRoute(r)}
                    onMouseLeave={() => setHoveredRoute(null)}
                    onClick={() => setSelectedRoute(isSelected ? null : r)}
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={rad}
                      fill={getPointColor(r)}
                      fillOpacity={isSelected || isHovered ? 0.95 : 0.72}
                      stroke={isSelected || isHovered ? '#0f172a' : '#ffffff'}
                      strokeWidth={isSelected || isHovered ? 2 : 1}
                    />
                    {(r.below_standard_any || r.weekday_boardings > 8000 || isSelected || isHovered) && (
                      <text
                        x={cx}
                        y={cy - rad - 3}
                        textAnchor="middle"
                        className="pointer-events-none fill-slate-800 text-[9px] font-bold"
                      >
                        {r.route_id}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Scatter 2: Peak vs Off-Peak Bd/Hr */}
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-3">
              <h2 className="text-base font-bold text-slate-900">Peak Bd/Hr vs. Off-Peak Bd/Hr (All-Day Retention)</h2>
              <p className="text-xs text-slate-500">
                Routes near the 1:1 diagonal sustain strong all-day demand; routes well below it are peak-commuter
                heavy.
              </p>
            </div>

            <svg viewBox={`0 0 ${W} ${H}`} className="w-full overflow-visible">
              {[0, 20, 40, 60, 80].map((v) => (
                <g key={`p2-y-${v}`}>
                  <line x1={PAD.left} x2={W - PAD.right} y1={yOp(v)} y2={yOp(v)} stroke="#e2e8f0" strokeWidth={1} />
                  <text x={PAD.left - 8} y={yOp(v) + 4} textAnchor="end" className="fill-slate-500 text-[10px] tabular-nums">
                    {v}
                  </text>
                  <line x1={xPk(v)} x2={xPk(v)} y1={PAD.top} y2={H - PAD.bottom} stroke="#e2e8f0" strokeWidth={1} />
                  <text x={xPk(v)} y={H - PAD.bottom + 16} textAnchor="middle" className="fill-slate-500 text-[10px] tabular-nums">
                    {v}
                  </text>
                </g>
              ))}

              {/* Diagonal 1:1 line */}
              <line
                x1={xPk(0)}
                y1={yOp(0)}
                x2={xPk(90)}
                y2={yOp(90)}
                stroke="#94a3b8"
                strokeWidth={1.25}
                strokeDasharray="4 4"
              />
              <text x={xPk(82)} y={yOp(85)} textAnchor="end" className="fill-slate-500 text-[9px] font-semibold">
                1:1 All-Day Parity
              </text>

              {/* Axis labels */}
              <text x={PAD.left + plotW / 2} y={H - 6} textAnchor="middle" className="fill-slate-700 text-[11px] font-semibold">
                Peak Bd/Hr (AM Peak + PM Peak)
              </text>
              <text
                x={14}
                y={PAD.top + plotH / 2}
                textAnchor="middle"
                transform={`rotate(-90, 14, ${PAD.top + plotH / 2})`}
                className="fill-slate-700 text-[11px] font-semibold"
              >
                Off-Peak Bd/Hr (Midday + Eve)
              </text>

              {filteredRoutes
                .filter((r) => r.peak_bd_per_hr !== null && r.off_peak_bd_per_hr !== null)
                .map((r) => {
                  const cx = xPk(r.peak_bd_per_hr!);
                  const cy = yOp(r.off_peak_bd_per_hr!);
                  const rad = bubbleRadius(r.weekday_boardings);
                  const isSelected = selectedRoute?.route_id === r.route_id;
                  const isHovered = hoveredRoute?.route_id === r.route_id;
                  return (
                    <g
                      key={`p2-${r.route_id}`}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredRoute(r)}
                      onMouseLeave={() => setHoveredRoute(null)}
                      onClick={() => setSelectedRoute(isSelected ? null : r)}
                    >
                      <circle
                        cx={cx}
                        cy={cy}
                        r={rad}
                        fill={getPointColor(r)}
                        fillOpacity={isSelected || isHovered ? 0.95 : 0.72}
                        stroke={isSelected || isHovered ? '#0f172a' : '#ffffff'}
                        strokeWidth={isSelected || isHovered ? 2 : 1}
                      />
                      {(r.below_standard_any || isSelected || isHovered) && (
                        <text
                          x={cx}
                          y={cy - rad - 3}
                          textAnchor="middle"
                          className="pointer-events-none fill-slate-800 text-[9px] font-bold"
                        >
                          {r.route_id}
                        </text>
                      )}
                    </g>
                  );
                })}
            </svg>
          </div>
        </section>

        {/* Legend Strip */}
        <section className="flex flex-wrap items-center gap-4 rounded-xl border border-slate-200 bg-white px-5 py-3 text-xs">
          <span className="font-semibold text-slate-600">Legend:</span>
          {Object.entries(colorBy === 'status' ? STATUS_COLORS : GRADE_COLORS).map(([label, hex]) => (
            <div key={label} className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full" style={{ backgroundColor: hex }} />
              <span className="text-slate-700">{label}</span>
            </div>
          ))}
        </section>

        {/* Sortable Table */}
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-200 px-5 py-3.5">
            <h2 className="text-sm font-bold text-slate-900">
              Route Performance Directory ({sortedRoutes.length} routes shown)
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-600">
                <tr>
                  <th className="cursor-pointer px-4 py-3 hover:text-slate-900" onClick={() => toggleSort('route_id')}>
                    Route
                  </th>
                  <th className="px-4 py-3">Corridor Name</th>
                  <th className="cursor-pointer px-4 py-3 hover:text-slate-900" onClick={() => toggleSort('grade')}>
                    Grade
                  </th>
                  <th className="px-4 py-3">Stability Class</th>
                  <th className="px-4 py-3">Headway (Pk / Op)</th>
                  <th
                    className="cursor-pointer px-4 py-3 text-right hover:text-slate-900"
                    onClick={() => toggleSort('weekday_bd_per_hr')}
                  >
                    All-Day Bd/Hr
                  </th>
                  <th
                    className="cursor-pointer px-4 py-3 text-right hover:text-slate-900"
                    onClick={() => toggleSort('peak_bd_per_hr')}
                  >
                    Peak Bd/Hr
                  </th>
                  <th
                    className="cursor-pointer px-4 py-3 text-right hover:text-slate-900"
                    onClick={() => toggleSort('off_peak_bd_per_hr')}
                  >
                    Off-Peak Bd/Hr
                  </th>
                  <th
                    className="cursor-pointer px-4 py-3 text-right hover:text-slate-900"
                    onClick={() => toggleSort('weekday_boardings')}
                  >
                    Weekday Riders
                  </th>
                  <th className="px-4 py-3">Policy Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedRoutes.map((r) => {
                  const st = getStatus(r);
                  const isSel = selectedRoute?.route_id === r.route_id;
                  return (
                    <tr
                      key={r.route_id}
                      onClick={() => setSelectedRoute(isSel ? null : r)}
                      className={`cursor-pointer transition hover:bg-slate-50 ${isSel ? 'bg-emerald-50/60' : ''}`}
                    >
                      <td className="px-4 py-2.5 font-bold tabular-nums text-slate-900">{r.route_id}</td>
                      <td className="px-4 py-2.5 text-slate-700">{r.name}</td>
                      <td className="px-4 py-2.5 font-semibold text-slate-900">{r.grade}</td>
                      <td className="px-4 py-2.5 text-slate-600">{r.stability_class}</td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-600">
                        {r.peak_headway_tier}m / {r.off_peak_headway_tier}m
                      </td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                        {r.weekday_bd_per_hr.toFixed(1)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">
                        {r.peak_bd_per_hr !== null ? r.peak_bd_per_hr.toFixed(1) : 'N/A'}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">
                        {r.off_peak_bd_per_hr !== null ? r.off_peak_bd_per_hr.toFixed(1) : 'N/A'}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-700">
                        {r.weekday_boardings.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className="inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold text-white"
                          style={{ backgroundColor: STATUS_COLORS[st] || '#64748b' }}
                        >
                          {st}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
