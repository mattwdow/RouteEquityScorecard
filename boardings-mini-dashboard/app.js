(function () {
  const DATA = window.BOARDINGS_DATA;
  if (!DATA || !Array.isArray(DATA.routes)) {
    document.body.innerHTML = '<div style="padding:32px;font-family:sans-serif">Failed to load data.js</div>';
    return;
  }

  const STATUS_COLORS = {
    'Protected by Equity Variance': '#C88A16',
    'Underperforming (High Equity)': '#E04F33',
    'Underperforming (Lower Equity)': '#E04F33',
    'Crowding-Governed (<=15 min)': '#0047AB',
    'Meeting Standard': '#1E6F5C',
    'Unclassified': '#64605A',
  };

  const THRESHOLDS = {
    low: { peak: { 20: 25, 30: 20, 60: 15 }, off_peak: { 20: 20, 30: 15, 60: 12 } },
    moderate: { peak: { 20: 20, 30: 15, 60: 12 }, off_peak: { 20: 15, 30: 12, 60: 10 } },
    high: { peak: { 20: 15, 30: 12, 60: 10 }, off_peak: { 20: 12, 30: 10, 60: 8 } },
  };

  const PILLAR_KEYS = ['vuln', 'offpeak', 'monopoly', 'opp'];

  const state = {
    lens: 'grade', // 'grade' | 'stability'
    period: 'all_day', // 'all_day' | 'peak' | 'off_peak'
    statusFilter: 'ALL',
    search: '',
    selectedId: null,
    sortField: 'weekday_bd_per_hr',
    sortAsc: true,
    weights: { vuln: 25, offpeak: 25, monopoly: 25, opp: 25 },
    enabled: { vuln: true, offpeak: true, monopoly: true, opp: true },
    cimd: { econ: true, res: true, eth: true, sit: true },
  };

  // --- Reactive Scoring Engine (Z-score -> Sigmoid -> Quintiles + Policy Re-evaluation) ---
  function mean(arr) {
    return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
  }
  function stddev(arr, avg) {
    if (arr.length <= 1) return 1;
    const v = arr.reduce((a, b) => a + (b - avg) ** 2, 0) / (arr.length - 1);
    return Math.sqrt(v) || 1;
  }

  function evalPeriod(bdhr, tier, period, vulnTier) {
    if (tier === '<=15') return { gov: 'Crowding', belowStd: false, belowEq: false, prot: false };
    if (!['20', '30', '60'].includes(tier) || bdhr == null) {
      return { gov: 'Unknown', belowStd: false, belowEq: false, prot: false };
    }
    const t = parseInt(tier, 10);
    const stdMin = THRESHOLDS.low[period][t];
    const eqMin = THRESHOLDS[vulnTier][period][t];
    const belowStd = bdhr < stdMin;
    const belowEq = bdhr < eqMin;
    return { gov: 'Productivity', belowStd, belowEq, prot: belowStd && !belowEq };
  }

  function classifyPolicy(isHighEq, pkEv, opEv) {
    const govs = new Set([pkEv.gov, opEv.gov]);
    if (!govs.has('Productivity')) {
      return govs.has('Crowding') ? 'Crowding-Governed (<=15 min)' : 'Unclassified';
    }
    const belowEq = pkEv.belowEq || opEv.belowEq;
    const belowStd = pkEv.belowStd || opEv.belowStd;
    const prot = (pkEv.prot || opEv.prot) && !belowEq;
    if (belowEq) return isHighEq ? 'Underperforming (High Equity)' : 'Underperforming (Lower Equity)';
    if (prot) return 'Protected by Equity Variance';
    if (belowStd) return isHighEq ? 'Underperforming (High Equity)' : 'Underperforming (Lower Equity)';
    return 'Meeting Standard';
  }

  function isDefaultWeights() {
    return (
      state.weights.vuln === 25 &&
      state.weights.offpeak === 25 &&
      state.weights.monopoly === 25 &&
      state.weights.opp === 25 &&
      state.cimd.econ && state.cimd.res && state.cimd.eth && state.cimd.sit
    );
  }

  let computedRoutes = [];

  function recomputeScores() {
    if (isDefaultWeights()) {
      computedRoutes = DATA.routes.map((r) => ({ ...r }));
      return;
    }

    const activeDims = Object.entries(state.cimd).filter(([, on]) => on).map(([k]) => k);
    const p1Vals = DATA.routes.map((r) => {
      if (!activeDims.length) return 0;
      const d = r.cimd_dims || {};
      return mean(activeDims.map((k) => d[k] ?? r.pillar_1_vulnerability ?? 50));
    });
    const p2Vals = DATA.routes.map((r) => r.pillar_2_temporal ?? 50);
    const p3Vals = DATA.routes.map((r) => r.pillar_3_monopoly ?? 50);
    const p4Vals = DATA.routes.map((r) => r.pillar_4_opportunity ?? 50);

    const m1 = mean(p1Vals), s1 = stddev(p1Vals, m1);
    const m2 = mean(p2Vals), s2 = stddev(p2Vals, m2);
    const m3 = mean(p3Vals), s3 = stddev(p3Vals, m3);
    const m4 = mean(p4Vals), s4 = stddev(p4Vals, m4);

    const w1 = state.weights.vuln / 100;
    const w2 = state.weights.offpeak / 100;
    const w3 = state.weights.monopoly / 100;
    const w4 = state.weights.opp / 100;

    const raws = DATA.routes.map((_, i) => {
      const z1 = (p1Vals[i] - m1) / s1;
      const z2 = (p2Vals[i] - m2) / s2;
      const z3 = (p3Vals[i] - m3) / s3;
      const z4 = (p4Vals[i] - m4) / s4;
      return w1 * z1 + w2 * z2 + w3 * z3 + w4 * z4;
    });

    const mRaw = mean(raws);
    const sRaw = stddev(raws, mRaw);
    const scores = raws.map((x) => {
      const z = (x - mRaw) / sRaw;
      return Math.round((100 / (1 + Math.exp(-1.15 * z))) * 100) / 100;
    });

    const sortedScores = [...scores].sort((a, b) => a - b);
    const q = (p) => sortedScores[Math.min(sortedScores.length - 1, Math.floor(p * sortedScores.length))];
    const c1 = q(0.2), c2 = q(0.4), c3 = q(0.6), c4 = q(0.8);

    computedRoutes = DATA.routes.map((r, i) => {
      const sc = scores[i];
      const grade = r.is_regional ? 'Regional' : sc >= c4 ? 'A' : sc >= c3 ? 'B' : sc >= c2 ? 'C' : sc >= c1 ? 'D' : 'E';
      const isHighEq = grade === 'A' || grade === 'B';
      const vulnTierGrade = isHighEq ? 'high' : grade === 'C' ? 'moderate' : 'low';
      const pkEv = evalPeriod(r.peak_bd_per_hr, r.peak_headway_tier, 'peak', vulnTierGrade);
      const opEv = evalPeriod(r.off_peak_bd_per_hr, r.off_peak_headway_tier, 'off_peak', vulnTierGrade);
      const statusGrade = classifyPolicy(isHighEq, pkEv, opEv);

      return {
        ...r,
        composite_score: sc,
        grade,
        is_high_equity_grade: isHighEq,
        policy_status_grade: statusGrade,
      };
    });
  }

  // Zero-sum Hamilton (Largest Remainder) redistribution
  function rebalanceWeights(changedKey, newVal) {
    const val = Math.max(0, Math.min(100, Math.round(newVal)));
    const others = PILLAR_KEYS.filter((k) => k !== changedKey && state.enabled[k]);
    if (others.length === 0) {
      state.weights[changedKey] = 100;
      return;
    }
    state.weights[changedKey] = val;
    const remaining = 100 - val;
    const otherSum = others.reduce((s, k) => s + state.weights[k], 0);

    const exact = others.map((k) => ({
      k,
      raw: otherSum > 0 ? (state.weights[k] / otherSum) * remaining : remaining / others.length,
    }));
    const floored = exact.map((e) => ({ k: e.k, fl: Math.floor(e.raw), rem: e.raw - Math.floor(e.raw) }));
    let diff = remaining - floored.reduce((s, e) => s + e.fl, 0);
    floored.sort((a, b) => b.rem - a.rem);
    for (let i = 0; i < diff; i++) floored[i % floored.length].fl += 1;
    floored.forEach((e) => {
      state.weights[e.k] = e.fl;
    });
  }

  function syncWeightUI() {
    PILLAR_KEYS.forEach((k) => {
      document.getElementById(`chk-${k}`).checked = state.enabled[k];
      const rng = document.getElementById(`rng-${k}`);
      rng.value = state.weights[k];
      rng.disabled = !state.enabled[k];
      document.getElementById(`pct-${k}`).textContent = `${state.weights[k]}%`;
    });
    const activeDims = Object.values(state.cimd).filter(Boolean).length;
    document.getElementById('cimdCountLabel').textContent = `CIMD Criteria (${activeDims}/4)`;
    document.getElementById('cimdShareLabel').textContent =
      activeDims > 0 ? `${Math.round(100 / activeDims)}% each` : '0%';
    const sum = PILLAR_KEYS.reduce((s, k) => s + state.weights[k], 0);
    document.getElementById('weightsTotal').textContent = `Total: ${sum}%`;
  }

  const getStatus = (r) => (state.lens === 'grade' ? r.policy_status_grade : r.policy_status_stability);
  const shortStatus = (st) => {
    if (st === 'Protected by Equity Variance') return 'Variance Protected';
    if (st.startsWith('Crowding-Governed')) return 'Crowding (<=15m)';
    if (st.startsWith('Underperforming')) return 'Underperforming';
    return st;
  };
  const getBdHr = (r) => {
    if (state.period === 'peak') return r.peak_bd_per_hr ?? 0;
    if (state.period === 'off_peak') return r.off_peak_bd_per_hr ?? 0;
    return r.weekday_bd_per_hr ?? 0;
  };
  const isFocalRoute = (r) => (state.lens === 'grade' ? r.is_high_equity_grade : r.is_always_high_equity);

  function renderTelemetry() {
    // Masthead fluff removed per /antiai audit
  }

  function getFiltered() {
    const q = state.search.trim().toLowerCase();
    return computedRoutes.filter((r) => {
      if (state.statusFilter !== 'ALL' && getStatus(r) !== state.statusFilter) return false;
      if (q && !r.route_id.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderPinnedTicket() {
    const el = document.getElementById('ticketStrip');
    if (!state.selectedId) {
      el.hidden = true;
      return;
    }
    const r = computedRoutes.find((x) => x.route_id === state.selectedId);
    if (!r) {
      el.hidden = true;
      return;
    }
    el.hidden = false;
    const st = getStatus(r);
    const col = STATUS_COLORS[st] || '#64605A';
    el.innerHTML = `
      <div class="ticket-active">
        <div>
          <div>
            <span class="ticket-route-id">Route ${r.route_id}</span>
            <span class="ticket-name">${r.name}</span>
            <span class="ticket-status-tag" style="background:${col}">${st}</span>
          </div>
          <div class="ticket-meta">
            Grade <strong>${r.grade}</strong> (Score ${r.composite_score}) | Stability: <strong>${r.stability_class}</strong> | Headways: Peak <strong>${r.peak_headway_tier}m</strong>, Off-Peak <strong>${r.off_peak_headway_tier}m</strong>
          </div>
        </div>
        <div class="ticket-metrics">
          <div><div class="tm-label">All-Day</div><div class="tm-val">${r.weekday_bd_per_hr.toFixed(1)}</div></div>
          <div><div class="tm-label">Peak</div><div class="tm-val">${r.peak_bd_per_hr != null ? r.peak_bd_per_hr.toFixed(1) : 'N/A'}</div></div>
          <div><div class="tm-label">Off-Peak</div><div class="tm-val">${r.off_peak_bd_per_hr != null ? r.off_peak_bd_per_hr.toFixed(1) : 'N/A'}</div></div>
          <div><div class="tm-label">Riders</div><div class="tm-val">${r.weekday_boardings.toLocaleString()}</div></div>
          <button type="button" class="clear-btn" id="clearPinBtn">Clear</button>
        </div>
      </div>
    `;
    document.getElementById('clearPinBtn').addEventListener('click', () => {
      state.selectedId = null;
      renderAll();
    });
  }

  function markSvg(cx, cy, rad, r, isSelected) {
    const st = getStatus(r);
    const focal = isFocalRoute(r);
    const isDimmed = state.lens === 'stability' && !focal && !r.below_standard_any && !isSelected;
    const fill = state.lens === 'stability' && focal ? '#0047AB' : STATUS_COLORS[st] || '#64605A';
    const stroke = isSelected ? '#1A1A1A' : isDimmed ? '#9A9285' : '#FFFDF9';
    const sw = isSelected ? 2.2 : 1;
    const op = isSelected ? 1 : isDimmed ? 0.16 : focal || r.below_standard_any ? 0.88 : 0.45;

    if (st.startsWith('Underperforming')) {
      const s = rad * 0.9;
      return `<g class="pt" data-id="${r.route_id}" style="cursor:pointer" opacity="${isDimmed ? 0.35 : 1}">
        <circle cx="${cx}" cy="${cy}" r="${rad + 1}" fill="${fill}" fill-opacity="0.18" />
        <path d="M ${cx - s} ${cy - s} L ${cx + s} ${cy + s} M ${cx + s} ${cy - s} L ${cx - s} ${cy + s}" stroke="${fill}" stroke-width="2.5" stroke-linecap="round" />
      </g>`;
    }
    if (st === 'Protected by Equity Variance') {
      const h = rad * 1.25;
      const pts = `${cx},${cy - h} ${cx - h},${cy + h * 0.8} ${cx + h},${cy + h * 0.8}`;
      return `<polygon class="pt" data-id="${r.route_id}" points="${pts}" fill="${fill}" fill-opacity="${op}" stroke="${stroke}" stroke-width="${sw}" style="cursor:pointer" />`;
    }
    if (st.startsWith('Crowding-Governed')) {
      const h = rad * 1.1;
      const pts = `${cx},${cy - h} ${cx + h},${cy} ${cx},${cy + h} ${cx - h},${cy}`;
      return `<polygon class="pt" data-id="${r.route_id}" points="${pts}" fill="${fill}" fill-opacity="${op}" stroke="${stroke}" stroke-width="${sw}" style="cursor:pointer" />`;
    }
    return `<circle class="pt" data-id="${r.route_id}" cx="${cx}" cy="${cy}" r="${rad}" fill="${fill}" fill-opacity="${op}" stroke="${stroke}" stroke-width="${sw}" style="cursor:pointer" />`;
  }

  function renderCharts(filtered) {
    const W = 520, H = 330;
    const P = { top: 20, right: 16, bottom: 40, left: 46 };
    const pw = W - P.left - P.right;
    const ph = H - P.top - P.bottom;
    const rad = (b) => Math.max(4.2, Math.min(14, Math.sqrt(Math.max(100, b)) * 0.1));

    const x1 = (v) => P.left + (Math.max(0, Math.min(100, v)) / 100) * pw;
    const y1 = (v) => P.top + ph - (Math.max(0, Math.min(90, v)) / 90) * ph;

    const periodLabel = state.period === 'peak' ? 'Peak' : state.period === 'off_peak' ? 'Off-Peak' : 'All-Day';
    document.getElementById('scatter1Title').textContent = `Equity Score vs. ${periodLabel} Bd/Hr`;
    document.getElementById('scatter1Sub').textContent =
      state.lens === 'stability'
        ? 'Spotlight on 24 Bedrock Essential routes (solid cobalt). Other routes dimmed.'
        : 'Size = weekday riders. Hatched band = 15 to 25 Bd/Hr variance zone.';
    document.getElementById('shownCount').textContent = `${filtered.length} routes`;

    const ordered = [...filtered].sort((a, b) => Number(isFocalRoute(a)) - Number(isFocalRoute(b)));

    let s1 = `<svg viewBox="0 0 ${W} ${H}">
      <defs>
        <pattern id="risoHatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="6" stroke="#C88A16" stroke-width="1" stroke-opacity="0.35" />
        </pattern>
      </defs>
      <rect x="${P.left}" y="${y1(25)}" width="${pw}" height="${y1(15) - y1(25)}" fill="url(#risoHatch)" />`;

    [0, 20, 40, 60, 80].forEach((v) => {
      s1 += `<line x1="${P.left}" x2="${W - P.right}" y1="${y1(v)}" y2="${y1(v)}" stroke="#E6DEC8" stroke-width="1" />
             <text x="${P.left - 8}" y="${y1(v) + 4}" text-anchor="end" fill="#5C5852" font-size="10">${v}</text>`;
    });
    [0, 25, 50, 75, 100].forEach((v) => {
      s1 += `<line x1="${x1(v)}" x2="${x1(v)}" y1="${P.top}" y2="${H - P.bottom}" stroke="#E6DEC8" stroke-width="1" />
             <text x="${x1(v)}" y="${H - P.bottom + 15}" text-anchor="middle" fill="#5C5852" font-size="10">${v}</text>`;
    });

    if (state.lens === 'grade') {
      const abScores = computedRoutes.filter((r) => r.is_high_equity_grade).map((r) => r.composite_score);
      const cutX = abScores.length ? Math.min(...abScores) : 58;
      s1 += `<line x1="${x1(cutX)}" x2="${x1(cutX)}" y1="${P.top}" y2="${H - P.bottom}" stroke="#1E6F5C" stroke-width="1" stroke-dasharray="3 3" stroke-opacity="0.65" />
             <text x="${x1(cutX) + 4}" y="${P.top + 11}" fill="#1E6F5C" font-size="9.5" font-weight="700">Grade A/B →</text>`;
    }

    s1 += `<line x1="${P.left}" x2="${W - P.right}" y1="${y1(25)}" y2="${y1(25)}" stroke="#C88A16" stroke-width="1.2" stroke-dasharray="4 3" />
           <text x="${W - P.right - 2}" y="${y1(25) - 4}" text-anchor="end" fill="#9A6700" font-size="9.5" font-weight="700">25 Bd/Hr Standard Floor</text>
           <line x1="${P.left}" x2="${W - P.right}" y1="${y1(15)}" y2="${y1(15)}" stroke="#1E6F5C" stroke-width="1.2" stroke-dasharray="4 3" />
           <text x="${W - P.right - 2}" y="${y1(15) + 11}" text-anchor="end" fill="#1E6F5C" font-size="9.5" font-weight="700">15 Bd/Hr Equity Floor</text>
           <text x="${P.left + pw / 2}" y="${H - 5}" text-anchor="middle" fill="#1A1A1A" font-size="10.5" font-weight="600">Route Equity Composite Score</text>
           <text x="13" y="${P.top + ph / 2}" text-anchor="middle" transform="rotate(-90 13 ${P.top + ph / 2})" fill="#1A1A1A" font-size="10.5" font-weight="600">Boardings per Hour (Bd/Hr)</text>`;

    ordered.forEach((r) => {
      const cx = x1(r.composite_score);
      const cy = y1(getBdHr(r));
      const rd = rad(r.weekday_boardings);
      const sel = r.route_id === state.selectedId;
      s1 += markSvg(cx, cy, rd, r, sel);
      const showLabel =
        sel ||
        r.below_standard_any ||
        (state.lens === 'stability' && r.is_always_high_equity && (r.weekday_bd_per_hr < 36 || r.weekday_boardings > 8000)) ||
        (state.lens === 'grade' && r.weekday_boardings > 9000);
      if (showLabel) {
        s1 += `<text x="${cx}" y="${cy - rd - 3}" text-anchor="middle" fill="#1A1A1A" font-size="9.5" font-weight="700" pointer-events="none">${r.route_id}</text>`;
      }
    });
    s1 += `</svg>`;
    document.getElementById('scatter1Container').innerHTML = s1;

    // Scatter 2: Peak vs Off-Peak
    const x2 = (v) => P.left + (Math.max(0, Math.min(90, v)) / 90) * pw;
    const y2 = (v) => P.top + ph - (Math.max(0, Math.min(90, v)) / 90) * ph;
    let s2 = `<svg viewBox="0 0 ${W} ${H}">`;
    [0, 20, 40, 60, 80].forEach((v) => {
      s2 += `<line x1="${P.left}" x2="${W - P.right}" y1="${y2(v)}" y2="${y2(v)}" stroke="#E6DEC8" stroke-width="1" />
             <text x="${P.left - 8}" y="${y2(v) + 4}" text-anchor="end" fill="#5C5852" font-size="10">${v}</text>
             <line x1="${x2(v)}" x2="${x2(v)}" y1="${P.top}" y2="${H - P.bottom}" stroke="#E6DEC8" stroke-width="1" />
             <text x="${x2(v)}" y="${H - P.bottom + 15}" text-anchor="middle" fill="#5C5852" font-size="10">${v}</text>`;
    });
    s2 += `<line x1="${x2(0)}" y1="${y2(0)}" x2="${x2(90)}" y2="${y2(90)}" stroke="#5C5852" stroke-width="1.2" stroke-dasharray="4 3" />
           <text x="${x2(85)}" y="${y2(87)}" text-anchor="end" fill="#5C5852" font-size="9.5" font-weight="600">1:1 Parity</text>
           <text x="${P.left + pw / 2}" y="${H - 5}" text-anchor="middle" fill="#1A1A1A" font-size="10.5" font-weight="600">Peak Bd/Hr</text>
           <text x="13" y="${P.top + ph / 2}" text-anchor="middle" transform="rotate(-90 13 ${P.top + ph / 2})" fill="#1A1A1A" font-size="10.5" font-weight="600">Off-Peak Bd/Hr</text>`;

    ordered
      .filter((r) => r.peak_bd_per_hr != null && r.off_peak_bd_per_hr != null)
      .forEach((r) => {
        const cx = x2(r.peak_bd_per_hr);
        const cy = y2(r.off_peak_bd_per_hr);
        const rd = rad(r.weekday_boardings);
        const sel = r.route_id === state.selectedId;
        s2 += markSvg(cx, cy, rd, r, sel);
        if (r.below_standard_any || sel) {
          s2 += `<text x="${cx}" y="${cy - rd - 3}" text-anchor="middle" fill="#1A1A1A" font-size="9.5" font-weight="700" pointer-events="none">${r.route_id}</text>`;
        }
      });
    s2 += `</svg>`;
    document.getElementById('scatter2Container').innerHTML = s2;

    const tt = document.getElementById('hoverTooltip');
    document.querySelectorAll('.pt').forEach((node) => {
      const id = node.getAttribute('data-id');
      const r = computedRoutes.find((x) => x.route_id === id);
      node.addEventListener('mouseenter', (ev) => {
        if (!r) return;
        tt.innerHTML = `
          <div class="tt-head">Route ${r.route_id}: ${r.name}</div>
          <div>Grade ${r.grade} (Score ${r.composite_score}) | ${r.stability_class}</div>
          <div class="tt-sub">All-Day ${r.weekday_bd_per_hr.toFixed(1)} | Peak ${r.peak_bd_per_hr != null ? r.peak_bd_per_hr.toFixed(1) : 'N/A'} | Off-Peak ${r.off_peak_bd_per_hr != null ? r.off_peak_bd_per_hr.toFixed(1) : 'N/A'} Bd/Hr</div>
          <div class="tt-sub">${r.weekday_boardings.toLocaleString()} riders | ${getStatus(r)}</div>
        `;
        tt.hidden = false;
        positionTooltip(ev, tt);
      });
      node.addEventListener('mousemove', (ev) => positionTooltip(ev, tt));
      node.addEventListener('mouseleave', () => {
        tt.hidden = true;
      });
      node.addEventListener('click', () => {
        tt.hidden = true;
        state.selectedId = state.selectedId === id ? null : id;
        renderAll();
      });
    });
  }

  function positionTooltip(ev, tt) {
    const x = Math.min(window.innerWidth - 285, ev.clientX + 14);
    const y = Math.max(12, ev.clientY - 12);
    tt.style.left = x + 'px';
    tt.style.top = y + 'px';
  }

  function renderLegend() {
    const el = document.getElementById('legendStrip');
    if (state.lens === 'stability') {
      el.innerHTML = `
        <strong>Stability Spotlight:</strong>
        <span class="legend-item"><span style="color:#0047AB">● / ◆</span> Always High Equity (24 Bedrock Essential routes)</span>
        <span class="legend-item"><span style="color:#E04F33;font-weight:900">✕</span> Below Standard Floor (Lower Equity)</span>
        <span class="legend-item"><span style="color:#9A9285">○</span> Non-Bedrock Routes (dimmed)</span>
      `;
    } else {
      el.innerHTML = `
        <strong>Key:</strong>
        <span class="legend-item"><span style="color:#E04F33;font-weight:900">✕</span> Underperforming</span>
        <span class="legend-item"><span style="color:#C88A16">▲</span> Protected by Equity Variance</span>
        <span class="legend-item"><span style="color:#0047AB">◆</span> Crowding-Governed (&lt;=15 min)</span>
        <span class="legend-item"><span style="color:#1E6F5C">●</span> Meeting Standard</span>
      `;
    }
  }

  function getSortValue(r, field) {
    if (field === 'route_id') {
      const n = parseInt(r.norm_route_id, 10);
      return isNaN(n) ? r.route_id : n;
    }
    if (field === 'policy_status') return getStatus(r);
    if (field === 'peak_headway_min') return r.peak_headway_min ?? 9999;
    const v = r[field];
    return v == null ? -1 : v;
  }

  function updateSortHeaders() {
    document.querySelectorAll('th[data-sort]').forEach((th) => {
      const f = th.getAttribute('data-sort');
      const base = th.getAttribute('data-label') || th.textContent.replace(/ [▲▼]$/, '');
      th.setAttribute('data-label', base);
      th.textContent = f === state.sortField ? `${base} ${state.sortAsc ? '▲' : '▼'}` : base;
    });
  }

  function renderTable(filtered) {
    updateSortHeaders();
    const sorted = [...filtered].sort((a, b) => {
      const va = getSortValue(a, state.sortField);
      const vb = getSortValue(b, state.sortField);
      if (typeof va === 'string' && typeof vb === 'string') {
        const cmp = va.localeCompare(vb, undefined, { numeric: true, sensitivity: 'base' });
        return state.sortAsc ? cmp : -cmp;
      }
      if (va < vb) return state.sortAsc ? -1 : 1;
      if (va > vb) return state.sortAsc ? 1 : -1;
      return 0;
    });

    const tbody = document.getElementById('ledgerBody');
    tbody.innerHTML = sorted
      .map((r) => {
        const st = getStatus(r);
        const col = STATUS_COLORS[st] || '#64605A';
        const pct = Math.min(100, (r.weekday_bd_per_hr / 80) * 100);
        const floorPct = (25 / 80) * 100;
        const cls = [
          r.route_id === state.selectedId ? 'selected-row' : '',
          state.lens === 'stability' && !r.is_always_high_equity ? 'dim-row' : '',
        ].join(' ');
        return `<tr class="${cls}" data-id="${r.route_id}">
          <td class="route-badge">${r.route_id}</td>
          <td>${r.name}</td>
          <td><strong>${r.grade}</strong></td>
          <td>${r.stability_class}</td>
          <td style="font-variant-numeric:tabular-nums">${r.peak_headway_tier}m / ${r.off_peak_headway_tier}m</td>
          <td class="num">
            <span class="bullet-wrap">
              <span class="bullet-bar">
                <span class="bullet-fill" style="width:${pct}%;background:${col}"></span>
                <span class="bullet-mark" style="left:${floorPct}%"></span>
              </span>
              <strong>${r.weekday_bd_per_hr.toFixed(1)}</strong>
            </span>
          </td>
          <td class="num">${r.peak_bd_per_hr != null ? r.peak_bd_per_hr.toFixed(1) : 'N/A'}</td>
          <td class="num">${r.off_peak_bd_per_hr != null ? r.off_peak_bd_per_hr.toFixed(1) : 'N/A'}</td>
          <td class="num">${r.weekday_boardings.toLocaleString()}</td>
          <td><span class="status-chip" style="background:${col}">${shortStatus(st)}</span></td>
        </tr>`;
      })
      .join('');

    tbody.querySelectorAll('tr').forEach((tr) => {
      tr.addEventListener('click', () => {
        const id = tr.getAttribute('data-id');
        state.selectedId = state.selectedId === id ? null : id;
        renderAll();
      });
    });
  }

  function renderAll() {
    recomputeScores();
    syncWeightUI();
    const filtered = getFiltered();
    renderTelemetry();
    renderPinnedTicket();
    renderCharts(filtered);
    renderLegend();
    renderTable(filtered);
  }

  // Bind Pillar sliders & checkboxes
  PILLAR_KEYS.forEach((k) => {
    document.getElementById(`rng-${k}`).addEventListener('input', (e) => {
      rebalanceWeights(k, Number(e.target.value));
      renderAll();
    });
    document.getElementById(`chk-${k}`).addEventListener('change', (e) => {
      const checked = e.target.checked;
      const activeCount = PILLAR_KEYS.filter((x) => state.enabled[x]).length;
      if (!checked && activeCount <= 1) {
        e.target.checked = true;
        return;
      }
      state.enabled[k] = checked;
      if (!checked) {
        rebalanceWeights(k, 0);
      } else {
        rebalanceWeights(k, 25);
      }
      renderAll();
    });
  });

  // Bind CIMD checkboxes
  document.querySelectorAll('[data-cimd]').forEach((chk) => {
    chk.addEventListener('change', (e) => {
      const dim = e.target.getAttribute('data-cimd');
      const activeCount = Object.values(state.cimd).filter(Boolean).length;
      if (!e.target.checked && activeCount <= 1) {
        e.target.checked = true;
        return;
      }
      state.cimd[dim] = e.target.checked;
      renderAll();
    });
  });

  // Reset weights
  document.getElementById('resetWeightsBtn').addEventListener('click', () => {
    state.weights = { vuln: 25, offpeak: 25, monopoly: 25, opp: 25 };
    state.enabled = { vuln: true, offpeak: true, monopoly: true, opp: true };
    state.cimd = { econ: true, res: true, eth: true, sit: true };
    document.querySelectorAll('[data-cimd]').forEach((c) => (c.checked = true));
    renderAll();
  });

  document.querySelectorAll('[data-lens]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-lens]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.lens = btn.getAttribute('data-lens');
      renderAll();
    });
  });

  document.querySelectorAll('[data-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-period]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.period = btn.getAttribute('data-period');
      renderAll();
    });
  });

  document.getElementById('statusFilter').addEventListener('change', (e) => {
    state.statusFilter = e.target.value;
    renderAll();
  });

  document.getElementById('routeSearch').addEventListener('input', (e) => {
    state.search = e.target.value;
    renderAll();
  });

  document.querySelectorAll('th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const f = th.getAttribute('data-sort');
      if (state.sortField === f) {
        state.sortAsc = !state.sortAsc;
      } else {
        state.sortField = f;
        state.sortAsc = f === 'weekday_bd_per_hr' || f === 'route_id';
      }
      const label = th.getAttribute('data-label') || th.textContent;
      const metaEl = document.getElementById('ledgerMeta');
      if (metaEl) metaEl.textContent = `Sorted by ${label} (${state.sortAsc ? 'ascending' : 'descending'})`;
      renderAll();
    });
  });

  renderAll();
})();
