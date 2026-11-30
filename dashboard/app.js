'use strict';
/* Token Radar dashboard. Static: reads window.RADAR from ../data.js, no fetch, no network. */
const R = window.RADAR;
const mount = document.getElementById('board');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (v) => {
  if (v === null || v === undefined || !Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (a >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (a >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  if (a < 10) return '$' + v.toFixed(2);
  return '$' + v.toFixed(0);
};
const pct = (v, d = 1) => (v === null || v === undefined ? '—' : (v > 0 ? '+' : '') + v.toFixed(d) + '%');
const num = (v, d = 2) => (v === null || v === undefined ? '—' : Number(v).toFixed(d));
const days = (v) => (v === null || v === undefined ? 'unknown' : v.toLocaleString('en-US') + 'd');
const verdictPill = (v) => `<span class="pill ${v.toLowerCase()}">${v}</span>`;

if (!R) {
  mount.innerHTML = '<p class="fail">No data — data.js did not load. This dashboard reads ../data.js, written by main.ts.</p>';
  throw new Error('no RADAR data');
}
document.getElementById('asof').textContent = `Snapshot ${R.as_of} · ${R.model.counts.protocols} protocols · floor ${money(R.floor_usd)}`;
document.getElementById('source-line').textContent = `Source: ${R.source}. Model ${R.model_version}. Built by an AI agent for the make.fun bounty token-radar-01.`;

/* ---- state: hash is the single source of truth ---- */
function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  return {
    tab: h.get('tab') || 'board',
    detail: h.get('detail') || '',
    sort: h.get('sort') || 'rank',
    dir: h.get('dir') || 'asc',
    q: h.get('q') || '',
    category: h.get('category') || '',
    chain: h.get('chain') || '',
    watchlist: h.get('watchlist') === '1',
    verdict: h.get('verdict') || '',
    minTvl: Number(h.get('minTvl') || 0),
    budget: Number(h.get('budget') || 1000),
    hours: Number(h.get('hours') || 2),
  };
}
function writeHash(patch) {
  const s = readHash();
  const next = { ...s, ...patch };
  const h = new URLSearchParams();
  if (next.tab !== 'board') h.set('tab', next.tab);
  if (next.detail) h.set('detail', next.detail);
  if (next.sort !== 'rank') h.set('sort', next.sort);
  if (next.dir !== 'asc') h.set('dir', next.dir);
  if (next.q) h.set('q', next.q);
  if (next.category) h.set('category', next.category);
  if (next.chain) h.set('chain', next.chain);
  if (next.watchlist) h.set('watchlist', '1');
  if (next.verdict) h.set('verdict', next.verdict);
  if (next.minTvl) h.set('minTvl', String(next.minTvl));
  if (next.tab === 'planner') { h.set('budget', String(next.budget)); h.set('hours', String(next.hours)); }
  const str = h.toString();
  history.replaceState(null, '', str ? '#' + str : location.pathname + location.search);
  render();
}
const rows = R.rows;
const WATCHLIST = new Set(R.watchlist_slugs || []);
const isWatchlisted = (slug) => WATCHLIST.has(slug);

/* ---- shared bits ---- */
const TABS = [['board', 'Board'], ['live', 'Live tokens'], ['validation', 'Validation'], ['audit', 'Audit'], ['planner', 'Planner'], ['method', 'Method']];
function kpis() {
  const top = rows[0];
  const farm = rows.filter((r) => r.farm.verdict === 'FARM').length;
  const thin = rows.filter((r) => r.farm.verdict === 'THIN').length;
  const total = rows.reduce((a, r) => a + r.implied_value_usd, 0);
  return `<section class="kpis" aria-label="Summary">
    <div class="kpi"><div class="k">Ranked</div><div class="v">${rows.length}</div><div class="s">pre-token protocols</div></div>
    <div class="kpi"><div class="k">Watchlist</div><div class="v">${R.watchlist_size}</div><div class="s">named protocols, all ranked</div></div>
    <div class="kpi"><div class="k">Top implied value</div><div class="v green">${money(top.implied_value_usd)}</div><div class="s">${esc(top.name)} · ${num(top.launch_odds * 100, 0)}% launch odds</div></div>
    <div class="kpi"><div class="k">Board total</div><div class="v">${money(total)}</div><div class="s">sum of implied values</div></div>
    <div class="kpi"><div class="k">Farm / thin</div><div class="v">${farm} / ${thin}</div><div class="s">${rows.length - farm - thin} skip on cost</div></div>
    <div class="kpi"><div class="k">Curve fit</div><div class="v">R² ${num(R.model.curve.r2)}</div><div class="s">LOO median |log err| ${num(R.model.loo.medianAbsLogErr)}</div></div>
  </section>`;
}
function tabsHtml(active) {
  return `<nav class="tabs" role="tablist">${TABS.map(([id, label]) =>
    `<button role="tab" aria-selected="${id === active}" data-tab="${id}">${label}</button>`).join('')}</nav>`;
}

/* ---- board ---- */
const SORTABLE = { rank: 'rank', tvl_usd: 'tvl_usd', change_7d: 'change_7d', age_days: 'age_days', launch_odds: 'launch_odds', implied_value_usd: 'implied_value_usd', curve_implied_usd: 'curve_implied_usd' };
function filteredRows(s) {
  let out = rows.slice();
  if (s.q) {
    const q = s.q.toLowerCase();
    out = out.filter((r) => r.name.toLowerCase().includes(q) || r.slug.includes(q) || (r.category || '').toLowerCase().includes(q));
  }
  if (s.category) out = out.filter((r) => r.category === s.category);
  if (s.chain) out = out.filter((r) => r.chains.includes(s.chain));
  if (s.watchlist) out = out.filter((r) => isWatchlisted(r.slug));
  if (s.verdict) out = out.filter((r) => r.farm.verdict === s.verdict);
  if (s.minTvl) out = out.filter((r) => r.tvl_usd >= s.minTvl * 1e6);
  const key = SORTABLE[s.sort] || 'rank';
  const dir = s.dir === 'desc' ? -1 : 1;
  out.sort((a, b) => {
    const av = a[key] ?? (key === 'change_7d' ? -999 : 0);
    const bv = b[key] ?? (key === 'change_7d' ? -999 : 0);
    return (av - bv) * dir || a.rank - b.rank;
  });
  return out;
}
function boardView(s) {
  const cats = [...new Set(rows.map((r) => r.category).filter(Boolean))].sort();
  const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
  const list = filteredRows(s);
  const th = (label, key, cls = '') => {
    const active = (SORTABLE[s.sort] || 'rank') === key;
    const arrow = active ? (s.dir === 'desc' ? ' ▼' : ' ▲') : '';
    return `<th class="sortable ${cls}" data-sort="${key}">${label}${arrow}</th>`;
  };
  const body = list.map((r) => `<tr class="clickable" data-slug="${esc(r.slug)}">
    <td class="rank ${r.rank <= 3 ? 'top3' : ''}">${r.rank}</td>
    <td><div class="name">${esc(r.name)} ${isWatchlisted(r.slug) ? '<span class="watch" title="On the bounty watchlist">★ WATCHLIST</span>' : ''}</div><div class="slug">${esc(r.slug)}</div></td>
    <td>${esc(r.category || '—')}</td>
    <td class="num">${money(r.tvl_usd)}</td>
    <td class="num ${r.change_7d > 0 ? 'up' : r.change_7d < 0 ? 'down' : ''}">${pct(r.change_7d)}</td>
    <td class="num">${days(r.age_days)}</td>
    <td class="num">${num(r.launch_odds * 100, 0)}%</td>
    <td class="num">${money(r.curve_implied_usd)}</td>
    <td class="num"><strong>${money(r.implied_value_usd)}</strong></td>
    <td class="num">${money(r.model.implied_p10_usd)}–${money(r.model.implied_p90_usd)}</td>
    <td>${verdictPill(r.farm.verdict)}</td>
  </tr>`).join('');
  return `
  <div class="filters">
    <input type="search" id="f-q" placeholder="Search name, slug or category…" value="${esc(s.q)}">
    <select id="f-category"><option value="">All categories</option>${cats.map((c) => `<option ${c === s.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <select id="f-chain"><option value="">All chains</option>${chains.map((c) => `<option ${c === s.chain ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
    <select id="f-verdict"><option value="">All verdicts</option>${['FARM', 'THIN', 'SKIP'].map((v) => `<option ${v === s.verdict ? 'selected' : ''}>${v}</option>`).join('')}</select>
    <label><input type="checkbox" id="f-watch" ${s.watchlist ? 'checked' : ''}> Watchlist only</label>
    <input type="number" id="f-minTvl" min="0" step="10" placeholder="Min TVL ($M)" value="${s.minTvl || ''}">
    <button class="clear" id="f-clear">Clear</button>
    <span class="count">${list.length} of ${rows.length} rows</span>
  </div>
  <p class="small">Implied value = curve-implied market cap × launch odds. Click a row for the full model breakdown and farm plan.</p>
  <table><thead><tr>
    ${th('#', 'rank')}<th>Protocol</th><th>Category</th>${th('TVL', 'tvl_usd', 'num')}${th('7d', 'change_7d', 'num')}${th('Age', 'age_days', 'num')}${th('Launch odds', 'launch_odds', 'num')}${th('Curve value', 'curve_implied_usd', 'num')}${th('Implied value', 'implied_value_usd', 'num')}<th class="num">P10–P90</th><th>Farm</th>
  </tr></thead><tbody>${body || '<tr><td colspan="11" class="muted">No rows match these filters.</td></tr>'}</tbody></table>`;
}

/* ---- detail ---- */
function detailView(slug) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return `<p><a class="back" href="#tab=board">← Back to the board</a></p><p class="fail">No board row for “${esc(slug)}”.</p>`;
  const m = r.model;
  const f = r.farm;
  return `<p><a class="back" href="#tab=board">← Back to the board</a></p>
  <section class="detail-head">
    <h2>#${r.rank} — ${esc(r.name)} ${isWatchlisted(r.slug) ? '<span class="watch">★ WATCHLIST</span>' : ''}</h2>
    <p class="meta">${esc(r.category || 'Uncategorised')} · ${r.chains.map(esc).join(', ') || 'no chain listed'} · TVL ${money(r.tvl_usd)} · listed ${esc(r.listed_at || 'unknown')} (${days(r.age_days)}) · 7d ${pct(r.change_7d)}</p>
    <p class="meta">Implied value <strong>${money(r.implied_value_usd)}</strong> — curve-implied ${money(r.curve_implied_usd)} × launch odds ${num(r.launch_odds * 100, 0)}%.</p>
  </section>
  <div class="grid2">
    <section class="card"><h3>How the price is built</h3>
      <dl class="kv">
        <dt>Curve-implied market cap</dt><dd>${money(r.curve_implied_usd)}</dd>
        <dt>Curve</dt><dd>log(mcap) = ${num(m.curve_intercept)} + ${num(m.curve_slope)} · log(TVL)</dd>
        <dt>7-day TVL change</dt><dd>${num(m.growth_pct)}% — enters through the launch odds, not the curve</dd>
        <dt>Age</dt><dd>${days(m.age_days)} — enters through the launch odds, not the curve</dd>
        <dt>Launch odds — cohort table</dt><dd>${num(m.odds_table * 100, 1)}%</dd>
        <dt>Launch odds — logistic</dt><dd>${num(m.odds_logistic * 100, 1)}%</dd>
        <dt>Launch odds — blend (adopted)</dt><dd>${num(m.odds_blend * 100, 1)}%</dd>
        <dt>Conformal 80% interval (curve)</dt><dd>${money(m.conformal_lo_usd)} – ${money(m.conformal_hi_usd)}</dd>
        <dt>Bootstrap rank range (200 resamples)</dt><dd>#${m.rank_p10} – #${m.rank_p90}</dd>
        <dt>Bootstrap implied range</dt><dd>${money(m.implied_p10_usd)} – ${money(m.implied_p90_usd)}</dd>
        <dt>Nearest traded comparable</dt><dd>${esc(m.nearest_comp_name)} — ${num(m.nearest_comp_multiple)}× mcap/TVL</dd>
      </dl>
      <p class="small">Growth and maturity are shown for transparency: the term test rejected them as extra terms, so the curve prices the protocol and the odds carry the age and growth signal instead.</p>
    </section>
    <section class="card"><h3>Farm economics ${verdictPill(f.verdict)}</h3>
      <dl class="kv">
        <dt>Capital</dt><dd>${money(f.capital_usd)}</dd>
        <dt>Gas (all transactions)</dt><dd>${money(f.gas_usd)}</dd>
        <dt>Total cost</dt><dd>${money(f.total_cost_usd)}</dd>
        <dt>Hold</dt><dd>${f.hold_days} days</dd>
        <dt>Time</dt><dd>${num(f.time_hours, 1)} h</dd>
        <dt>Minimum capital (gas ≤ 50%)</dt><dd>${money(f.min_capital_usd)}</dd>
        <dt>Implied value per $1 of farm cost</dt><dd>${money(f.expected_per_dollar)}</dd>
        <dt>Implied value per hour of farm time</dt><dd>${money(f.expected_per_hour)}</dd>
        <dt>Break-even share of the implied value</dt><dd>${num(f.breakeven_share * 100, 4)}%</dd>
      </dl>
      <p class="small">The verdict is netted at the P10 of the implied range — the low end, not the point estimate. These divide the protocol's whole implied value by your cost: they are a scale comparison, not your return — your share of it depends on the airdrop allocation, which the snapshot does not record. If you captured more than the break-even share above, the farm would pay for itself.</p>
    </section>
  </div>
  <section class="card"><h3>Farm plan — ${esc(r.name)}</h3>
    <ol class="steps">${r.farm_steps.map((step) => {
      const [text, rest] = step.split(' Cost: ');
      return `<li>${esc(text)}<div class="meta">Cost: ${esc(rest || '')}</div></li>`;
    }).join('')}</ol>
    <p class="small">Costs are estimates from the protocol's own record (TVL tier, chains, age). Verify the protocol's own points or rewards page before depositing — a protocol the snapshot records as having no token may still have one.</p>
  </section>`;
}

/* ---- live tokens ---- */
function liveView() {
  const body = R.live.map((p, i) => {
    const mult = p.mcap_usd && p.tvl_usd ? p.mcap_usd / p.tvl_usd : null;
    return `<tr><td class="rank">${i + 1}</td>
      <td><div class="name">${esc(p.name)}</div><div class="slug">${esc(p.slug)}</div></td>
      <td>${esc(p.category || '—')}</td>
      <td class="num">${money(p.tvl_usd)}</td>
      <td class="num"><strong>${money(p.mcap_usd)}</strong></td>
      <td class="num">${mult === null ? '—' : num(mult) + '×'}</td>
      <td class="num ${p.change_7d > 0 ? 'up' : p.change_7d < 0 ? 'down' : ''}">${pct(p.change_7d)}</td></tr>`;
  }).join('');
  return `<h2 class="sec">Live tokens — at market value</h2>
  <p class="small">The ${R.live.length} largest live-token protocols by market cap (exchanges excluded). These are the comparables the curve is fitted on — shown here at their market value, not at an implied value.</p>
  <table><thead><tr><th>#</th><th>Protocol</th><th>Category</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">mcap/TVL</th><th class="num">7d</th></tr></thead><tbody>${body}</tbody></table>`;
}

/* ---- validation ---- */
function validationView() {
  const M = R.model;
  const formRow = (name, f, winner) => `<tr><td>${name}</td><td class="num">${num(f.loo)}</td><td class="num">${num(f.split)}</td><td class="num">${num(f.combined)}</td><td>${f === winner ? '<span class="pass">winner</span>' : ''}</td></tr>`;
  const termRow = (t) => `<tr><td>${t.term}</td><td class="num">${num(t.add_loo, 3)}</td><td class="num">${num(t.add_wf, 3)}</td><td class="num">${num(t.remove_loo, 3)}</td><td class="num">${num(t.remove_wf, 3)}</td><td>${t.kept ? '<span class="pass">kept</span>' : 'rejected'}</td></tr>`;
  const oddsRow = (name, o) => `<tr><td>${name}</td><td class="num">${num(o.looBrier, 4)}</td><td class="num">${num(o.looLogLoss, 4)}</td><td class="num">${num(o.splitBrier, 4)}</td><td class="num">${num(o.splitLogLoss, 4)}</td><td class="num">${num(o.cvBrier, 4)}</td><td class="num">${num(o.cvLogLoss, 4)}</td></tr>`;
  const catHW = Object.entries(M.conformal.halfWidths).sort((a, b) => b[1] - a[1]).slice(0, 12)
    .map(([c, h]) => `<tr><td>${esc(c)}</td><td class="num">±${num(h)}</td></tr>`).join('');

  /* integrity strip: recompute in this browser, from the fitted constants */
  const checks = [];
  let worst = 0;
  for (const r of rows.slice(0, 20)) {
    const recomputed = Math.max(1, Math.round(r.curve_implied_usd * r.launch_odds));
    const err = Math.abs(recomputed - r.implied_value_usd) / Math.max(1, r.implied_value_usd);
    worst = Math.max(worst, err);
  }
  checks.push(['Sample implied values recompute (first 20 rows, curve × odds)', worst < 0.01, `worst error ${(worst * 100).toFixed(2)}%`]);
  checks.push(['Ranks are 1..' + rows.length, rows.every((r, i) => r.rank === i + 1), '']);
  checks.push(['Implied values descend with rank', rows.every((r, i) => i === 0 || r.implied_value_usd <= rows[i - 1].implied_value_usd), '']);
  checks.push(['All ' + R.watchlist_size + ' watchlist protocols on the board', rows.filter((r) => isWatchlisted(r.slug)).length === R.watchlist_size, rows.filter((r) => isWatchlisted(r.slug)).length + ' found']);
  checks.push(['Farm steps 3–12, each 20–600 chars', rows.every((r) => r.farm_steps.length >= 3 && r.farm_steps.length <= 12 && r.farm_steps.every((s) => s.length >= 20 && s.length <= 600)), '']);
  const excluded = R.model.counts.excluded;
  checks.push(['Reconciliation: ' + R.model.counts.protocols + ' = ' + rows.length + ' ranked + ' + R.model.counts.liveToken + ' live-token + ' + excluded + ' excluded',
    rows.length + R.model.counts.liveToken + excluded === R.model.counts.protocols, '']);
  const integrity = checks.map(([label, ok, note]) =>
    `<tr><td>${esc(label)}</td><td class="${ok ? 'pass' : 'fail'}">${ok ? 'PASS' : 'FAIL'}</td><td class="muted">${esc(note)}</td></tr>`).join('');

  return `
  <div class="note">Every number below is computed by the program from the sealed snapshot — leave-one-out, a time split and 5-fold cross-validation. Nothing is asserted without a split behind it.</div>
  <div class="blocks">
    <section class="card"><h3>Curve — how the market prices TVL</h3>
      <p class="formula">log(mcap) = ${num(M.curve.intercept)} + ${num(M.curve.slope)} · log(TVL)</p>
      <p>Fitted on ${M.curve.n} live-token comparables (market cap &gt; 0, TVL &gt; 0, exchanges excluded, versioned pools excluded). R² ${num(M.curve.r2)} · residual SD ${num(M.curve.residSd)} log units.</p>
      <p>Leave-one-out median |log error| ${num(M.loo.medianAbsLogErr)} (${num(M.loo.within2x * 100, 1)}% within 2×). Random-half split ${num(M.split.medianAbsLogErr)} (${num(M.split.within2x * 100, 1)}% within 2×).</p>
      <p>Walk-forward (dated comparables, 5 cutoffs): median of fold medians ${num(M.walkForward.median)}.</p>
    </section>
    <section class="card"><h3>Launch odds — will it ever launch?</h3>
      <p>Cohort: ${M.odds.cohortN} dated protocols, token rate ${num(M.odds.cohortRate * 100, 1)}%. The blend (50% cohort table, 50% logistic) won on all three splits and both metrics, so it is adopted.</p>
      <p>Logistic weights [intercept, logTVL, logAge, growth, logChains]: [${M.odds.logisticWeights.map((w) => num(w)).join(', ')}].</p>
      <p>Age-bucket token rates: ${M.odds.ageBuckets.map((b) => `${b.bucket}d ${num(b.rate * 100, 0)}% (n=${b.n})`).join(' · ')}.</p>
    </section>
  </div>
  <h2 class="sec">Curve form — the line wins</h2>
  <table><thead><tr><th>Form</th><th class="num">LOO median |log err|</th><th class="num">Split</th><th class="num">Combined</th><th></th></tr></thead><tbody>
    ${formRow('Log-log line', M.curveForm.line, M.curveForm[M.curveForm.winner])}
    ${formRow('Quadratic', M.curveForm.quad, M.curveForm[M.curveForm.winner])}
    ${formRow('Category medians', M.curveForm.catMedian, M.curveForm[M.curveForm.winner])}
  </tbody></table>
  <h2 class="sec">Term test — two blinds, four deltas, 0.01 margin</h2>
  <p class="small">A term is kept only when adding it to the curve helps AND removing it from the full model hurts, on both leave-one-out and walk-forward. Every term failed — so the board prices on the curve alone, and age and growth reach the ranking through the launch odds.</p>
  <table><thead><tr><th>Term</th><th class="num">Add · LOO Δ</th><th class="num">Add · WF Δ</th><th class="num">Remove · LOO Δ</th><th class="num">Remove · WF Δ</th><th></th></tr></thead><tbody>${M.termTest.rows.map(termRow).join('')}</tbody></table>
  <h2 class="sec">Launch odds — validation</h2>
  <table><thead><tr><th>Model</th><th class="num">LOO Brier</th><th class="num">LOO log loss</th><th class="num">Split Brier</th><th class="num">Split log loss</th><th class="num">5-fold Brier</th><th class="num">5-fold log loss</th></tr></thead><tbody>
    ${oddsRow('Cohort table', M.odds.table)}${oddsRow('Logistic', M.odds.logistic)}${oddsRow('Blend (adopted)', M.odds.blend)}
  </tbody></table>
  <h2 class="sec">Uncertainty — conformal intervals and bootstrap</h2>
  <div class="blocks">
    <section class="card"><h3>Conformal 80% intervals</h3>
      <p>Blind coverage ${num(M.conformal.blindCoverage * 100, 2)}% (target 80%). Global half-width ±${num(M.conformal.globalHalfWidth)} log units; per-category where ≥8 comparables, global fallback otherwise.</p>
      <table><thead><tr><th>Category</th><th class="num">Half-width</th></tr></thead><tbody>${catHW}</tbody></table>
    </section>
    <section class="card"><h3>Bootstrap rank ranges</h3>
      <p>200 seeded resamples of the comparables, curve refit each time, odds held fixed. Every row carries a p10–p90 rank and implied-value range; the farm verdict is netted at the P10 — the low end.</p>
      <p>Walk-forward folds: ${M.walkForward.folds.map((f) => `${Math.round(f.frac * 100)}% → ${num(f.medianAbsLogErr)}`).join(' · ')}.</p>
    </section>
  </div>
  <h2 class="sec">Integrity — recomputed in this browser</h2>
  <table><thead><tr><th>Check</th><th>Result</th><th>Detail</th></tr></thead><tbody>${integrity}</tbody></table>`;
}

/* ---- audit ---- */
function auditView() {
  const M = R.model;
  const groups = R.audit.map((g) => `<details class="audit-group"><summary>${esc(g.reason)} — ${g.slugs.length} protocol${g.slugs.length === 1 ? '' : 's'}</summary><div class="slugs">${g.slugs.map(esc).join(', ')}</div></details>`).join('');
  return `<h2 class="sec">Audit — every protocol accounted for</h2>
  <p>${M.counts.protocols} protocols in the snapshot = <strong>${rows.length} ranked</strong> + ${M.counts.liveToken} live-token (already have a token, shown at market value) + ${M.counts.excluded} pre-token set aside.</p>
  <p class="small">Set aside, not ranked: exchanges (they trade at different multiples), wrapped / staked / bridged products of tokens that already trade, and versioned pools. A wrapped or staked product is not a new token — ranking it would price the same token twice.</p>
  ${groups}
  <p class="small">The ${R.watchlist_size} watchlist protocols are all on the board, marked ★ WATCHLIST.</p>`;
}

/* ---- planner ---- */
function plannerView(s) {
  const budget = s.budget > 0 ? s.budget : 1000;
  const hours = s.hours > 0 ? s.hours : 2;
  const pool = rows.filter((r) => r.farm.verdict !== 'SKIP')
    .map((r) => ({ r, weeks: Math.ceil(r.farm.hold_days / 7), weeklyH: r.farm.time_hours / Math.ceil(r.farm.hold_days / 7) }))
    .sort((a, b) => b.r.farm.expected_per_dollar - a.r.farm.expected_per_dollar || a.r.rank - b.r.rank);
  let spent = 0; let usedH = 0; const picked = [];
  for (const p of pool) {
    if (spent + p.r.farm.capital_usd > budget) continue;
    if (usedH + p.weeklyH > hours) continue;
    picked.push(p); spent += p.r.farm.capital_usd; usedH += p.weeklyH;
  }
  const expected = picked.reduce((a, p) => a + p.r.implied_value_usd, 0);
  const p10 = picked.reduce((a, p) => a + p.r.model.implied_p10_usd, 0);
  const body = picked.map((p) => `<tr class="clickable" data-slug="${esc(p.r.slug)}"><td class="rank">${p.r.rank}</td>
    <td><div class="name">${esc(p.r.name)}</div><div class="slug">${esc(p.r.slug)}</div></td>
    <td class="num">${money(p.r.farm.capital_usd)}</td><td class="num">${num(p.weeklyH, 2)} h</td>
    <td class="num">${money(p.r.implied_value_usd)}</td><td class="num">${money(p.r.model.implied_p10_usd)}</td>
    <td class="num">${money(p.r.farm.expected_per_dollar)}</td><td>${verdictPill(p.r.farm.verdict)}</td></tr>`).join('');
  return `<h2 class="sec">Planner — what a budget actually buys</h2>
  <p class="small">Greedy by implied value per dollar of farm cost, skipping every SKIP verdict. Implied value is the protocol's whole value, not your share of it — the P10 column is the low end of the range.</p>
  <div class="planner-inputs">
    <label>Budget ($) <input type="number" id="p-budget" min="50" step="50" value="${budget}"></label>
    <label>Hours / week <input type="number" id="p-hours" min="0.5" step="0.5" value="${hours}"></label>
  </div>
  <div class="kpis" style="grid-template-columns: repeat(4, 1fr)">
    <div class="kpi"><div class="k">Protocols</div><div class="v">${picked.length}</div></div>
    <div class="kpi"><div class="k">Capital used</div><div class="v">${money(spent)}</div><div class="s">of ${money(budget)}</div></div>
    <div class="kpi"><div class="k">Time / week</div><div class="v">${num(usedH, 1)} h</div><div class="s">of ${num(hours, 1)} h</div></div>
    <div class="kpi"><div class="k">Implied value (P10)</div><div class="v">${money(expected)}</div><div class="s">low end ${money(p10)}</div></div>
  </div>
  <table><thead><tr><th>#</th><th>Protocol</th><th class="num">Capital</th><th class="num">h / week</th><th class="num">Implied</th><th class="num">P10</th><th class="num">Implied / $</th><th>Verdict</th></tr></thead><tbody>${body || '<tr><td colspan="8" class="muted">Nothing fits this budget and time.</td></tr>'}</tbody></table>`;
}

/* ---- method ---- */
function methodView() {
  const M = R.model;
  return `<h2 class="sec">Method — what this board claims and what it does not</h2>
  <div class="blocks">
    <section class="card"><h3>The price</h3>
      <p class="formula">implied = curve(TVL) × launch odds</p>
      <p>Curve: log(mcap) = ${num(M.curve.intercept)} + ${num(M.curve.slope)} · log(TVL), fitted on ${M.curve.n} live-token comparables. Launch odds: a 50/50 blend of a shrunk category×age cohort table and a logistic regression on log TVL, log age, growth and log chains — the blend beat both parts on leave-one-out, a time split and 5-fold CV, so it is the adopted rule.</p>
      <p>Growth and maturity are not extra curve terms: the two-blind term test rejected growth, maturity, log chains and category (a term is kept only when adding it helps and removing it hurts, on both LOO and walk-forward). They reach the ranking through the odds instead.</p>
    </section>
    <section class="card"><h3>Uncertainty</h3>
      <p>Every row carries a conformal 80% interval (blind coverage ${num(M.conformal.blindCoverage * 100, 1)}%) and a bootstrap p10–p90 rank and value range from 200 seeded refits. The farm verdict is netted at the P10, the low end — a protocol whose low end cannot clear $1M, or whose gas costs more than its capital, is a SKIP.</p>
      <p>Implied value is a claim about what a token would be worth if it launched at the market's own multiples — not a price, not a forecast, not investment advice.</p>
    </section>
    <section class="card"><h3>What is set aside, and why</h3>
      <p>${M.counts.excluded} pre-token protocols are excluded from the board and listed in the Audit tab: exchanges (42), liquid staking (38), bridges (28 + 15 canonical), versioned pools (11) and smaller wrapped/staked/restaked groups. They are products of tokens that already trade — ranking them would price the same token twice.</p>
      <p>Exchanges are also excluded from the comparables: they trade at different multiples from protocols.</p>
    </section>
    <section class="card"><h3>Farm plans</h3>
      <p>Each row's six steps are built from its own record: the action follows its category, capital follows its TVL tier ($250 ≥ $5B, $150 ≥ $1B, $100 ≥ $100M, $50 below), the hold follows its age (60 days under 180 days old, 45 under a year, 30 otherwise). Gas is per-chain (Ethereum $3.00, Bitcoin $1.50, Solana $0.01, Base $0.05, Arbitrum $0.10, Optimism $0.05, Polygon $0.02, Binance $0.10, Avalanche $0.20, Sui $0.01, Aptos $0.01, default $0.50) times 2 setup + weekly + 1 exit transactions.</p>
      <p>Gas is a documented estimate, not a quote — check the chain's own fee page before depositing.</p>
    </section>
  </div>
  <div class="note">Limitations. The snapshot is dated ${R.as_of}; a protocol the snapshot records as having no token may have launched one since, and a protocol's TVL or category may have changed. The curve explains only R² ${num(M.curve.r2)} of market-cap variation — most of a token's value is not TVL. The odds are a cohort average, not a judgement on any one team. Nothing here is investment advice.</div>`;
}

/* ---- render + wiring ---- */
function render() {
  const s = readHash();
  let html = kpis() + tabsHtml(s.detail ? 'board' : s.tab);
  if (s.detail) html += detailView(s.detail);
  else if (s.tab === 'live') html += liveView();
  else if (s.tab === 'validation') html += validationView();
  else if (s.tab === 'audit') html += auditView();
  else if (s.tab === 'planner') html += plannerView(s);
  else if (s.tab === 'method') html += methodView();
  else html += boardView(s);
  mount.innerHTML = html;

  mount.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => writeHash({ tab: b.dataset.tab, detail: '' })));
  mount.querySelectorAll('[data-sort]').forEach((th) => th.addEventListener('click', () => {
    const key = th.dataset.sort;
    writeHash({ sort: key, dir: s.sort === key && s.dir === 'asc' ? 'desc' : 'asc' });
  }));
  mount.querySelectorAll('[data-slug]').forEach((el) => el.addEventListener('click', () => writeHash({ detail: el.dataset.slug, tab: 'board' })));
  const q = document.getElementById('f-q');
  if (q) {
    q.addEventListener('change', () => writeHash({ q: q.value.trim() }));
    q.addEventListener('keydown', (e) => { if (e.key === 'Enter') writeHash({ q: q.value.trim() }); });
    document.getElementById('f-category').addEventListener('change', (e) => writeHash({ category: e.target.value }));
    document.getElementById('f-chain').addEventListener('change', (e) => writeHash({ chain: e.target.value }));
    document.getElementById('f-verdict').addEventListener('change', (e) => writeHash({ verdict: e.target.value }));
    document.getElementById('f-watch').addEventListener('change', (e) => writeHash({ watchlist: e.target.checked }));
    document.getElementById('f-minTvl').addEventListener('change', (e) => writeHash({ minTvl: Number(e.target.value) || 0 }));
    document.getElementById('f-clear').addEventListener('click', () => writeHash({ q: '', category: '', chain: '', watchlist: false, verdict: '', minTvl: 0 }));
  }
  const pb = document.getElementById('p-budget');
  if (pb) {
    pb.addEventListener('change', () => writeHash({ budget: Number(pb.value) || 1000 }));
    document.getElementById('p-hours').addEventListener('change', (e) => writeHash({ hours: Number(e.target.value) || 2 }));
  }
}
window.addEventListener('hashchange', render);
render();
