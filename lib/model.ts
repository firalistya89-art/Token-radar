// Token Radar — model m1: one sealed snapshot in, one ranked board out.
//
// The board ranks pre-token DeFi protocols by expected launch value: a log-log
// comps curve fitted on the protocols that already trade, times launch odds
// (an empirical cohort table blended with a logistic regression). Every term
// the model uses earned its place on blind tests run at build time; the terms
// that did not are listed in the validation report with their failing numbers.
// No protocol name is ever special-cased: the same functions score every row.
//
// The snapshot is the sealed DefiLlama file (758 protocols at or above $5M TVL,
// 2026-11-14). A protocol is pre-token when its record carries no token at all
// (no market cap, no CoinGecko id, no symbol). Wrapped, staked and bridged
// products of a token that already trades are set aside, not ranked: they are
// not protocols waiting on a launch of their own. The audit section of the
// dashboard lists every one of them with its reason.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
export const MODEL_VERSION = 'm1';
export const LIVE_ROWS = 24;
export const UNKNOWN_AGE_DAYS = 365;

/** Deterministic PRNG (mulberry32): every random draw in this program is seeded. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded Fisher-Yates shuffle; returns a new array. */
export function shuffled<T>(arr: readonly T[], rand: () => number): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

const finite = (v: unknown, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback;
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Whole days from `listedAt` to `asOf`; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** A name ending in a release marker is a versioned pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Categories that are wrapped, staked or bridged products, not standalone launches. */
const WRAPPED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIX = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Whether a protocol's record carries no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Why a pre-token protocol is not a launch candidate, or null when it is one. */
export function exclusionReason(p: SnapshotProtocol): string | null {
  if (p.category === 'CEX') return 'exchange (CEX)';
  if (VERSIONED.test(p.name)) return 'versioned pool';
  if (p.category !== null && WRAPPED_CATEGORIES.has(p.category)) return `wrapped/staked/bridged product (${p.category})`;
  if (WRAPPED_WORD.test(p.name)) return 'wrapped/staked product by name';
  if (EXCHANGE_PREFIX.some((e) => p.name.startsWith(e))) return 'exchange-branded product';
  return null;
}

/** Whether the board may rank a protocol: pre-token and not a wrapped, staked or bridged product. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && exclusionReason(p) === null;
}

/** Age bucket for the cohort table. */
export function ageBucket(age: number | null): string {
  if (age === null) return 'unknown';
  if (age < 180) return '0-180';
  if (age < 365) return '180-365';
  if (age < 730) return '365-730';
  if (age < 1100) return '730-1100';
  return '1100+';
}

// ------------------------------------------------------------------ linear algebra

/** Solve A x = b by Gaussian elimination with partial pivoting; null when singular. */
export function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    if (Math.abs(M[piv]![col]!) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv]!, M[col]!];
    for (let r = col + 1; r < n; r++) {
      const f = M[r]![col]! / M[col]![col]!;
      for (let c = col; c <= n; c++) M[r]![c]! -= f * M[col]![c]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i]![n]!;
    for (let j = i + 1; j < n; j++) s -= M[i]![j]! * x[j]!;
    x[i] = s / M[i]![i]!;
  }
  return x;
}

/** Least-squares fit of y on the columns of X (rows = observations). */
export function ols(X: number[][], y: number[]): number[] | null {
  const k = X[0]!.length;
  const XtX: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
  const Xty: number[] = new Array<number>(k).fill(0);
  for (let i = 0; i < X.length; i++) {
    for (let a = 0; a < k; a++) {
      Xty[a]! += X[i]![a]! * y[i]!;
      for (let b = 0; b < k; b++) XtX[a]![b]! += X[i]![a]! * X[i]![b]!;
    }
  }
  return solveLinear(XtX, Xty);
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n === 0 ? NaN : n % 2 === 1 ? s[(n - 1) / 2]! : (s[n / 2 - 1]! + s[n / 2]!) / 2;
};
const mean = (xs: number[]): number => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const within2x = (errs: number[]): number => errs.filter((e) => Math.abs(e) <= Math.log(2)).length / Math.max(1, errs.length);

// ------------------------------------------------------------------ comps + curve

export interface Comp {
  p: SnapshotProtocol;
  logTvl: number;
  logMcap: number;
  age: number | null;
  growth: number;
  logChains: number;
}

/** The traded protocols the curve is fitted on: a market cap, a TVL, not an exchange, not a versioned pool. */
export function compsOf(snapshot: Snapshot): Comp[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && p.category !== 'CEX' && !VERSIONED.test(p.name))
    .map((p) => ({
      p,
      logTvl: Math.log(p.tvl_usd),
      logMcap: Math.log(p.mcap_usd!),
      age: ageDays(snapshot.as_of, p.listed_at),
      growth: clamp(finite(p.change_7d, 0), -60, 120),
      logChains: Math.log(Math.max(1, p.chains.length)),
    }))
    .sort((a, b) => (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
}

export interface CurveFit {
  intercept: number;
  slope: number;
  r2: number;
  residSd: number;
  n: number;
}

/** The log-log comps curve: log(mcap) = intercept + slope * log(TVL). */
export function fitCurve(comps: Comp[]): CurveFit {
  const X = comps.map((c) => [1, c.logTvl]);
  const y = comps.map((c) => c.logMcap);
  const coef = ols(X, y) ?? [0, 0];
  const pred = y.map((_, i) => coef[0]! + coef[1]! * X[i]![1]!);
  const resid = y.map((v, i) => v - pred[i]!);
  const ssRes = resid.reduce((a, r) => a + r * r, 0);
  const yMean = mean(y);
  const ssTot = y.reduce((a, v) => a + (v - yMean) * (v - yMean), 0);
  return {
    intercept: coef[0]!,
    slope: coef[1]!,
    r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot,
    residSd: Math.sqrt(ssRes / Math.max(1, y.length - 2)),
    n: y.length,
  };
}

const curveImplied = (fit: CurveFit, tvl: number): number => Math.exp(fit.intercept + fit.slope * Math.log(tvl));

/** Per-row features the term tests use. */
export function termFeatures(comp: Comp): { growth: number; maturity: number; logChains: number } {
  const age = comp.age ?? UNKNOWN_AGE_DAYS;
  return {
    growth: comp.growth / 100,
    maturity: 0.6 + (0.4 * Math.min(Math.max(age, 0), 1095)) / 1095,
    logChains: comp.logChains,
  };
}

/**
 * Design matrix for a term set: [1, logTVL] plus one column per term.
 * The category term is handled separately (shrunk per-category residual means).
 */
function designMatrix(comps: Comp[], terms: Set<string>): number[][] {
  return comps.map((c) => {
    const f = termFeatures(c);
    const row = [1, c.logTvl];
    if (terms.has('growth')) row.push(f.growth);
    if (terms.has('maturity')) row.push(f.maturity);
    if (terms.has('logchains')) row.push(f.logChains);
    return row;
  });
}

function predictWith(X: number[][], coef: number[]): number[] {
  return X.map((row) => row.reduce((a, v, i) => a + v * coef[i]!, 0));
}

/** Shrunk per-category residual means (k pseudo-counts toward zero). */
function categoryEffects(comps: Comp[], resid: number[], k = 5): Map<string, number> {
  const byCat = new Map<string, number[]>();
  comps.forEach((c, i) => {
    const cat = c.p.category ?? 'null';
    if (!byCat.has(cat)) byCat.set(cat, []);
    byCat.get(cat)!.push(resid[i]!);
  });
  const out = new Map<string, number>();
  for (const [cat, rs] of byCat) out.set(cat, (rs.length / (rs.length + k)) * mean(rs));
  return out;
}

export interface BlindScore {
  medianAbsLogErr: number;
  within2x: number;
  n: number;
}

/** Leave-one-out score of a design (optionally with the shrunk category effect). */
function looScore(comps: Comp[], terms: Set<string>, withCategory: boolean): BlindScore {
  const errs: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const train = comps.filter((_, j) => j !== i);
    const X = designMatrix(train, terms);
    const y = train.map((c) => c.logMcap);
    const coef = ols(X, y);
    if (coef === null) continue;
    let pred = designMatrix([comps[i]!], terms)[0]!.reduce((a, v, j) => a + v * coef[j]!, 0);
    if (withCategory) {
      const trainPred = predictWith(X, coef);
      const resid = y.map((v, j) => v - trainPred[j]!);
      const eff = categoryEffects(train, resid);
      pred += eff.get(comps[i]!.p.category ?? 'null') ?? 0;
    }
    errs.push(comps[i]!.logMcap - pred);
  }
  return { medianAbsLogErr: median(errs.map(Math.abs)), within2x: within2x(errs), n: errs.length };
}

/** Walk-forward score: fit on comps listed before each cutoff, test after; median of fold medians. */
function walkForwardScore(comps: Comp[], terms: Set<string>, withCategory: boolean): BlindScore {
  const dated = comps.filter((c) => c.p.listed_at !== null).sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
  const medians: number[] = [];
  const allErrs: number[] = [];
  for (const frac of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    const k = Math.floor(dated.length * frac);
    const train = dated.slice(0, k);
    const test = dated.slice(k);
    if (train.length < 10 || test.length < 5) continue;
    const X = designMatrix(train, terms);
    const y = train.map((c) => c.logMcap);
    const coef = ols(X, y);
    if (coef === null) continue;
    const trainPred = predictWith(X, coef);
    const resid = y.map((v, j) => v - trainPred[j]!);
    const eff = withCategory ? categoryEffects(train, resid) : new Map<string, number>();
    const errs = test.map((c) => {
      let pred = designMatrix([c], terms)[0]!.reduce((a, v, j) => a + v * coef[j]!, 0);
      if (withCategory) pred += eff.get(c.p.category ?? 'null') ?? 0;
      return c.logMcap - pred;
    });
    medians.push(median(errs.map(Math.abs)));
    allErrs.push(...errs);
  }
  return { medianAbsLogErr: median(medians), within2x: within2x(allErrs), n: allErrs.length };
}

/** Seeded random-half split score. */
function splitScore(comps: Comp[], terms: Set<string>, seed: number): BlindScore {
  const idx = shuffled(comps.map((_, i) => i), mulberry32(seed));
  const half = Math.floor(idx.length / 2);
  const train = idx.slice(0, half).map((i) => comps[i]!);
  const test = idx.slice(half).map((i) => comps[i]!);
  const coef = ols(designMatrix(train, terms), train.map((c) => c.logMcap));
  if (coef === null) return { medianAbsLogErr: NaN, within2x: 0, n: 0 };
  const errs = test.map((c) => c.logMcap - designMatrix([c], terms)[0]!.reduce((a, v, j) => a + v * coef[j]!, 0));
  return { medianAbsLogErr: median(errs.map(Math.abs)), within2x: within2x(errs), n: errs.length };
}

export interface TermTestRow {
  term: string;
  looAdd: number;
  wfAdd: number;
  looRemove: number;
  wfRemove: number;
  kept: boolean;
}

/**
 * The two-blind term test: a term is kept only when it improves the curve on
 * leave-one-out AND on walk-forward, in both framings (added to the curve-only
 * model, and removed from the full model), each delta clearing 0.01. Deltas are
 * (with term) minus (without term): negative is an improvement.
 */
export function termTest(comps: Comp[]): { base: { loo: number; wf: number }; rows: TermTestRow[] } {
  const ALL = new Set(['growth', 'maturity', 'logchains']);
  const baseLoo = looScore(comps, new Set(), false).medianAbsLogErr;
  const baseWf = walkForwardScore(comps, new Set(), false).medianAbsLogErr;
  const fullLoo = looScore(comps, ALL, true).medianAbsLogErr;
  const fullWf = walkForwardScore(comps, ALL, true).medianAbsLogErr;
  const rows: TermTestRow[] = [];
  for (const term of ['growth', 'maturity', 'logchains', 'category']) {
    let looAdd: number, wfAdd: number, looRemove: number, wfRemove: number;
    if (term === 'category') {
      looAdd = looScore(comps, new Set(), true).medianAbsLogErr - baseLoo;
      wfAdd = walkForwardScore(comps, new Set(), true).medianAbsLogErr - baseWf;
      looRemove = fullLoo - looScore(comps, ALL, false).medianAbsLogErr;
      wfRemove = fullWf - walkForwardScore(comps, ALL, false).medianAbsLogErr;
    } else {
      const one = new Set([term]);
      const rest = new Set([...ALL].filter((t) => t !== term));
      looAdd = looScore(comps, one, false).medianAbsLogErr - baseLoo;
      wfAdd = walkForwardScore(comps, one, false).medianAbsLogErr - baseWf;
      looRemove = fullLoo - looScore(comps, rest, true).medianAbsLogErr;
      wfRemove = fullWf - walkForwardScore(comps, rest, true).medianAbsLogErr;
    }
    const kept = looAdd <= -0.01 && wfAdd <= -0.01 && looRemove <= -0.01 && wfRemove <= -0.01;
    rows.push({ term, looAdd: round4(looAdd), wfAdd: round4(wfAdd), looRemove: round4(looRemove), wfRemove: round4(wfRemove), kept });
  }
  return { base: { loo: round4(baseLoo), wf: round4(baseWf) }, rows };
}

/** Curve-form comparison: log-log line vs quadratic vs per-category median, LOO + split. */
export function curveFormTest(comps: Comp[]): {
  line: { loo: number; split: number; combined: number };
  quad: { loo: number; split: number; combined: number };
  catMedian: { loo: number; split: number; combined: number };
  winner: string;
} {
  const looLine = looScore(comps, new Set(), false).medianAbsLogErr;
  const splitLine = splitScore(comps, new Set(), 20261114).medianAbsLogErr;
  // Quadratic: design [1, logTVL, logTVL^2].
  const quadLoo = (() => {
    const errs: number[] = [];
    for (let i = 0; i < comps.length; i++) {
      const train = comps.filter((_, j) => j !== i);
      const X = train.map((c) => [1, c.logTvl, c.logTvl * c.logTvl]);
      const coef = ols(X, train.map((c) => c.logMcap));
      if (coef === null) continue;
      const c = comps[i]!;
      errs.push(c.logMcap - (coef[0]! + coef[1]! * c.logTvl + coef[2]! * c.logTvl * c.logTvl));
    }
    return median(errs.map(Math.abs));
  })();
  const quadSplit = (() => {
    const idx = shuffled(comps.map((_, i) => i), mulberry32(20261114));
    const half = Math.floor(idx.length / 2);
    const train = idx.slice(0, half).map((i) => comps[i]!);
    const test = idx.slice(half).map((i) => comps[i]!);
    const coef = ols(train.map((c) => [1, c.logTvl, c.logTvl * c.logTvl]), train.map((c) => c.logMcap));
    if (coef === null) return NaN;
    const errs = test.map((c) => c.logMcap - (coef[0]! + coef[1]! * c.logTvl + coef[2]! * c.logTvl * c.logTvl));
    return median(errs.map(Math.abs));
  })();
  // Per-category median of log(mcap) - slope*log(TVL)? No: plain per-category median log(mcap).
  const catLoo = (() => {
    const errs: number[] = [];
    for (let i = 0; i < comps.length; i++) {
      const same = comps.filter((_, j) => j !== i && comps[j]!.p.category === comps[i]!.p.category).map((c) => c.logMcap);
      const pred = same.length >= 3 ? median(same) : median(comps.filter((_, j) => j !== i).map((c) => c.logMcap));
      errs.push(comps[i]!.logMcap - pred);
    }
    return median(errs.map(Math.abs));
  })();
  const catSplit = (() => {
    const idx = shuffled(comps.map((_, i) => i), mulberry32(20261114));
    const half = Math.floor(idx.length / 2);
    const train = idx.slice(0, half).map((i) => comps[i]!);
    const test = idx.slice(half).map((i) => comps[i]!);
    const errs = test.map((c) => {
      const same = train.filter((t) => t.p.category === c.p.category).map((t) => t.logMcap);
      const pred = same.length >= 3 ? median(same) : median(train.map((t) => t.logMcap));
      return c.logMcap - pred;
    });
    return median(errs.map(Math.abs));
  })();
  const line = { loo: round4(looLine), split: round4(splitLine), combined: round4(looLine + splitLine) };
  const quad = { loo: round4(quadLoo), split: round4(quadSplit), combined: round4(quadLoo + quadSplit) };
  const catMedian = { loo: round4(catLoo), split: round4(catSplit), combined: round4(catLoo + catSplit) };
  const winner = [ ['line', line.combined], ['quad', quad.combined], ['catMedian', catMedian.combined] ].sort((a, b) => (a[1] as number) - (b[1] as number))[0]![0] as string;
  return { line, quad, catMedian, winner };
}

// ------------------------------------------------------------------ launch odds

export interface OddsCohortMember {
  p: SnapshotProtocol;
  age: number | null;
  token: 0 | 1;
}

/** The cohort the odds are fitted on: dated, not an exchange, not a versioned pool. */
export function oddsCohort(snapshot: Snapshot): OddsCohortMember[] {
  return snapshot.protocols
    .filter((p) => p.listed_at !== null && p.category !== 'CEX' && !VERSIONED.test(p.name))
    .map((p) => ({ p, age: ageDays(snapshot.as_of, p.listed_at), token: isPreToken(p) ? 0 : 1 as 0 | 1 }))
    .sort((a, b) => (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
}

const brier = (pred: number[], truth: number[]): number =>
  mean(pred.map((p, i) => (p - truth[i]!) * (p - truth[i]!)));
const logLoss = (pred: number[], truth: number[]): number => {
  const terms = pred.map((p, i) => {
    const q = clamp(p, 1e-9, 1 - 1e-9);
    return truth[i] === 1 ? -Math.log(q) : -Math.log(1 - q);
  });
  return mean(terms);
};

/** The shrunk cohort table: a protocol's category-and-age cell rate, shrunk toward its age bucket (5 pseudo-counts). */
export function tableOdds(p: SnapshotProtocol, age: number | null, cohort: OddsCohortMember[]): number {
  const bucket = ageBucket(age);
  const global = mean(cohort.map((m) => m.token));
  const inBucket = cohort.filter((m) => ageBucket(m.age) === bucket);
  const bucketRate = inBucket.length > 0 ? mean(inBucket.map((m) => m.token)) : global;
  const cell = cohort.filter((m) => m.p.category === p.category && ageBucket(m.age) === bucket);
  if (cell.length === 0) return bucketRate;
  const cellRate = mean(cell.map((m) => m.token));
  return (cell.length * cellRate + 5 * bucketRate) / (cell.length + 5);
}

export interface LogisticModel {
  weights: number[];
  mu: number[];
  sd: number[];
}

function logisticFeatures(p: SnapshotProtocol, age: number | null): number[] {
  const a = age ?? UNKNOWN_AGE_DAYS;
  const g = clamp(finite(p.change_7d, 0), -60, 120);
  return [Math.log(Math.max(1, p.tvl_usd)), Math.log(Math.max(1, a)), g / 100, Math.log(Math.max(1, p.chains.length))];
}

/** Logistic regression on [logTVL, logAge, growth, logChains], L2 lambda=1, Newton-Raphson. */
export function fitLogistic(members: OddsCohortMember[]): LogisticModel {
  const raw = members.map((m) => logisticFeatures(m.p, m.age));
  const k = 4;
  const mu = Array.from({ length: k }, (_, j) => mean(raw.map((r) => r[j]!)));
  const sd = Array.from({ length: k }, (_, j) => {
    const m = mu[j]!;
    const v = mean(raw.map((r) => (r[j]! - m) * (r[j]! - m)));
    return Math.sqrt(v) || 1;
  });
  const Z = raw.map((r) => [1, ...r.map((v, j) => (v - mu[j]!) / sd[j]!)]);
  const t = members.map((m) => m.token);
  let w = [0, 0, 0, 0, 0];
  for (let iter = 0; iter < 50; iter++) {
    const pr = Z.map((z) => 1 / (1 + Math.exp(-clamp(z.reduce((a, v, j) => a + v * w[j]!, 0), -30, 30))));
    const grad = [0, 0, 0, 0, 0];
    for (let i = 0; i < Z.length; i++) {
      for (let j = 0; j < 5; j++) grad[j]! += Z[i]![j]! * (pr[i]! - t[i]!);
    }
    for (let j = 1; j < 5; j++) grad[j]! += w[j]!;
    const H: number[][] = Array.from({ length: 5 }, () => new Array<number>(5).fill(0));
    for (let i = 0; i < Z.length; i++) {
      const wm = pr[i]! * (1 - pr[i]!);
      for (let a = 0; a < 5; a++) for (let b = 0; b < 5; b++) H[a]![b]! += Z[i]![a]! * Z[i]![b]! * wm;
    }
    for (let j = 1; j < 5; j++) H[j]![j]! += 1;
    const step = solveLinear(H, grad);
    if (step === null) break;
    w = w.map((v, j) => v - step[j]!);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  return { weights: w, mu, sd };
}

export function logisticOdds(model: LogisticModel, p: SnapshotProtocol, age: number | null): number {
  const f = logisticFeatures(p, age);
  const z = [1, ...f.map((v, j) => (v - model.mu[j]!) / model.sd[j]!)];
  const s = z.reduce((a, v, j) => a + v * model.weights[j]!, 0);
  return 1 / (1 + Math.exp(-clamp(s, -30, 30)));
}

export interface OddsValidation {
  table: { looBrier: number; looLogLoss: number; splitBrier: number; splitLogLoss: number; cvBrier: number; cvLogLoss: number };
  logistic: { looBrier: number; looLogLoss: number; splitBrier: number; splitLogLoss: number; cvBrier: number; cvLogLoss: number };
  blend: { looBrier: number; looLogLoss: number; splitBrier: number; splitLogLoss: number; cvBrier: number; cvLogLoss: number };
  useBlend: boolean;
  cohortN: number;
  cohortRate: number;
  ageBuckets: { bucket: string; n: number; rate: number }[];
  logisticWeights: number[];
}

/** Validate the table, the logistic and their 50/50 blend on three splits; adopt the blend only when it wins all three on both metrics. */
export function validateOdds(cohort: OddsCohortMember[]): OddsValidation {
  const n = cohort.length;
  const truth = cohort.map((m) => m.token);
  // Leave-one-out (both components refit per fold).
  const looTable: number[] = [];
  const looLogi: number[] = [];
  for (let i = 0; i < n; i++) {
    const train = cohort.filter((_, j) => j !== i);
    looTable.push(tableOdds(cohort[i]!.p, cohort[i]!.age, train));
    looLogi.push(logisticOdds(fitLogistic(train), cohort[i]!.p, cohort[i]!.age));
  }
  const looBlend = looTable.map((v, i) => 0.5 * v + 0.5 * looLogi[i]!);
  // Time split: fit on the older half by listing date, test the newer half.
  const order = [...cohort].sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
  const half = Math.floor(order.length / 2);
  const trainT = order.slice(0, half);
  const testT = order.slice(half);
  const splitTable = testT.map((m) => tableOdds(m.p, m.age, trainT));
  const splitModel = fitLogistic(trainT);
  const splitLogi = testT.map((m) => logisticOdds(splitModel, m.p, m.age));
  const splitBlend = splitTable.map((v, i) => 0.5 * v + 0.5 * splitLogi[i]!);
  const truthT = testT.map((m) => m.token);
  // 5-fold CV (seeded).
  const idx = shuffled(cohort.map((_, i) => i), mulberry32(20261114));
  const cvTable: number[] = new Array<number>(n).fill(0);
  const cvLogi: number[] = new Array<number>(n).fill(0);
  for (let fold = 0; fold < 5; fold++) {
    const testIdx = idx.filter((_, j) => j % 5 === fold);
    const trainIdx = idx.filter((_, j) => j % 5 !== fold);
    const train = trainIdx.map((i) => cohort[i]!);
    const lm = fitLogistic(train);
    for (const i of testIdx) {
      cvTable[i] = tableOdds(cohort[i]!.p, cohort[i]!.age, train);
      cvLogi[i] = logisticOdds(lm, cohort[i]!.p, cohort[i]!.age);
    }
  }
  const cvBlend = cvTable.map((v, i) => 0.5 * v + 0.5 * cvLogi[i]!);
  const table = {
    looBrier: round4(brier(looTable, truth)), looLogLoss: round4(logLoss(looTable, truth)),
    splitBrier: round4(brier(splitTable, truthT)), splitLogLoss: round4(logLoss(splitTable, truthT)),
    cvBrier: round4(brier(cvTable, truth)), cvLogLoss: round4(logLoss(cvTable, truth)),
  };
  const logistic = {
    looBrier: round4(brier(looLogi, truth)), looLogLoss: round4(logLoss(looLogi, truth)),
    splitBrier: round4(brier(splitLogi, truthT)), splitLogLoss: round4(logLoss(splitLogi, truthT)),
    cvBrier: round4(brier(cvLogi, truth)), cvLogLoss: round4(logLoss(cvLogi, truth)),
  };
  const blend = {
    looBrier: round4(brier(looBlend, truth)), looLogLoss: round4(logLoss(looBlend, truth)),
    splitBrier: round4(brier(splitBlend, truthT)), splitLogLoss: round4(logLoss(splitBlend, truthT)),
    cvBrier: round4(brier(cvBlend, truth)), cvLogLoss: round4(logLoss(cvBlend, truth)),
  };
  const useBlend =
    blend.looBrier < table.looBrier && blend.looLogLoss < table.looLogLoss &&
    blend.splitBrier < table.splitBrier && blend.splitLogLoss < table.splitLogLoss &&
    blend.cvBrier < table.cvBrier && blend.cvLogLoss < table.cvLogLoss;
  const full = fitLogistic(cohort);
  const buckets: { bucket: string; n: number; rate: number }[] = [];
  for (const b of ['0-180', '180-365', '365-730', '730-1100', '1100+']) {
    const members = cohort.filter((m) => ageBucket(m.age) === b);
    if (members.length > 0) buckets.push({ bucket: b, n: members.length, rate: round4(mean(members.map((m) => m.token))) });
  }
  return {
    table, logistic, blend, useBlend,
    cohortN: n, cohortRate: round4(mean(truth)),
    ageBuckets: buckets,
    logisticWeights: full.weights.map(round4),
  };
}

/** A protocol's launch odds under the adopted rule (blend or table alone). */
export function launchOdds(p: SnapshotProtocol, age: number | null, cohort: OddsCohortMember[], logistic: LogisticModel, useBlend: boolean): { table: number; logistic: number; blend: number } {
  const table = tableOdds(p, age, cohort);
  const logi = logisticOdds(logistic, p, age);
  return { table: round4(table), logistic: round4(logi), blend: round4(useBlend ? 0.5 * table + 0.5 * logi : table) };
}

// ------------------------------------------------------------------ conformal + bootstrap

export interface Conformal {
  halfWidths: Record<string, number>;
  globalHalfWidth: number;
  blindCoverage: number;
  target: number;
}

/** Conformal 80% intervals from leave-one-out residuals, per category (global fallback under 8 comps). */
export function conformalIntervals(comps: Comp[], fit: CurveFit): Conformal {
  const looResid: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const train = comps.filter((_, j) => j !== i);
    const f = fitCurve(train);
    looResid.push(Math.abs(comps[i]!.logMcap - (f.intercept + f.slope * comps[i]!.logTvl)));
  }
  const quantile = (arr: number[], q: number): number => {
    const s = [...arr].sort((a, b) => a - b);
    const k = Math.min(s.length, Math.ceil((s.length + 1) * q));
    return s[k - 1]!;
  };
  const global = quantile(looResid, 0.8);
  const halfWidths: Record<string, number> = {};
  const cats = [...new Set(comps.map((c) => c.p.category ?? 'null'))];
  for (const cat of cats) {
    const same = comps.map((c, i) => (c.p.category ?? 'null') === cat ? looResid[i]! : -1).filter((v) => v >= 0);
    halfWidths[cat] = same.length >= 8 ? quantile(same, 0.8) : global;
  }
  let covered = 0;
  comps.forEach((c, i) => {
    const h = halfWidths[c.p.category ?? 'null'] ?? global;
    if (looResid[i]! <= h) covered++;
  });
  return { halfWidths, globalHalfWidth: round4(global), blindCoverage: round4(covered / comps.length), target: 0.8 };
}

export interface BootstrapRange {
  rankP10: number;
  rankP90: number;
  impliedP10: number;
  impliedP90: number;
}

/** Bootstrap ranges: refit the curve on 200 seeded resamples, re-rank each time. */
export function bootstrapRanges(
  rows: { slug: string; tvl: number; odds: number }[],
  comps: Comp[],
  fit: CurveFit,
  resamples = 200,
): Map<string, BootstrapRange> {
  const rand = mulberry32(20261114);
  const rankSamples = new Map<string, number[]>();
  const impliedSamples = new Map<string, number[]>();
  for (const r of rows) {
    rankSamples.set(r.slug, []);
    impliedSamples.set(r.slug, []);
  }
  for (let b = 0; b < resamples; b++) {
    const sample: Comp[] = [];
    for (let i = 0; i < comps.length; i++) sample.push(comps[Math.floor(rand() * comps.length)]!);
    const f = fitCurve(sample);
    const scored = rows
      .map((r) => ({ slug: r.slug, expected: Math.exp(f.intercept + f.slope * Math.log(r.tvl)) * r.odds }))
      .sort((a, c) => c.expected - a.expected || (a.slug < c.slug ? -1 : 1));
    const rankOf = new Map(scored.map((s, i) => [s.slug, i + 1]));
    for (const r of rows) {
      rankSamples.get(r.slug)!.push(rankOf.get(r.slug)!);
      impliedSamples.get(r.slug)!.push(Math.exp(f.intercept + f.slope * Math.log(r.tvl)) * r.odds);
    }
  }
  const out = new Map<string, BootstrapRange>();
  const q = (arr: number[], p: number): number => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))]!;
  };
  for (const r of rows) {
    const ranks = rankSamples.get(r.slug)!;
    const impl = impliedSamples.get(r.slug)!;
    out.set(r.slug, {
      rankP10: q(ranks, 0.1),
      rankP90: q(ranks, 0.9),
      impliedP10: Math.max(1, Math.round(q(impl, 0.1))),
      impliedP90: Math.max(1, Math.round(q(impl, 0.9))),
    });
  }
  return out;
}

// ------------------------------------------------------------------ farm plans

/** Typical gas per transaction in USD by chain (documented estimates, snapshot date). */
export const GAS_USD: Record<string, number> = {
  Ethereum: 3.0, Bitcoin: 1.5, Solana: 0.01, Base: 0.05, Arbitrum: 0.1, Optimism: 0.05,
  Polygon: 0.02, Binance: 0.1, Avalanche: 0.2, Sui: 0.01, Aptos: 0.01,
};
const DEFAULT_GAS_USD = 0.5;

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

export interface FarmPlan {
  steps: FarmStep[];
  capitalUsd: number;
  gasUsd: number;
  totalCostUsd: number;
  holdDays: number;
  timeHours: number;
  minCapitalUsd: number;
  expectedPerDollar: number;
  expectedPerHour: number;
  breakevenShare: number;
  verdict: 'FARM' | 'THIN' | 'SKIP';
}

function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}
function gasFor(p: SnapshotProtocol): number {
  for (const c of p.chains) if (GAS_USD[c] !== undefined) return GAS_USD[c]!;
  return DEFAULT_GAS_USD;
}
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** A step as one string: action, cost, time — within the gate's 20..600 characters. */
function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: six steps with a cost and a time each, derived from
 * its own record (category, chains, TVL, age). The verdict is netted at the P10
 * of the row's value range — the low end, not the point estimate.
 */
export function farmPlan(p: SnapshotProtocol, age: number | null, expectedUsd: number, impliedP10Usd: number): FarmPlan {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gasPerTx = gasFor(p);
  const txs = 2 + Math.ceil(hold / 7) + 1;
  const gas = round4(gasPerTx * txs);
  const totalCost = round4(capital + gas);
  const weeks = Math.ceil(hold / 7);
  const timeHours = round4(0.25 + 0.17 * weeks + 0.17 + 0.08);
  const minCapital = Math.max(50, Math.ceil((2 * gas) / 10) * 10);
  const expectedPerDollar = round4(expectedUsd / totalCost);
  const expectedPerHour = round4(expectedUsd / timeHours);
  const breakevenShare = expectedUsd > 0 ? round4(totalCost / expectedUsd) : 1;
  let verdict: 'FARM' | 'THIN' | 'SKIP' = 'FARM';
  if (gas > capital || impliedP10Usd < 1_000_000) verdict = 'SKIP';
  else if (gas > 0.5 * capital || impliedP10Usd < 10_000_000) verdict = 'THIN';
  const action = actionFor(p, capital, chain);
  const steps: FarmStep[] = [
    { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: action, cost: `$${capital} of capital and about $${gasPerTx * 2} of gas`, time: '15 minutes to set up' },
    { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: `about $${gasPerTx} of gas a week`, time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
  ];
  return { steps, capitalUsd: capital, gasUsd: gas, totalCostUsd: totalCost, holdDays: hold, timeHours, minCapitalUsd: minCapital, expectedPerDollar, expectedPerHour, breakevenShare, verdict };
}

// ------------------------------------------------------------------ board

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  curve_implied_usd: number;
  launch_odds: number;
  model: {
    curve_intercept: number;
    curve_slope: number;
    growth_pct: number;
    age_days: number | null;
    odds_table: number;
    odds_logistic: number;
    odds_blend: number;
    conformal_lo_usd: number;
    conformal_hi_usd: number;
    rank_p10: number;
    rank_p90: number;
    implied_p10_usd: number;
    implied_p90_usd: number;
    nearest_comp_slug: string;
    nearest_comp_name: string;
    nearest_comp_multiple: number;
  };
  farm_steps: string[];
  farm: {
    capital_usd: number;
    gas_usd: number;
    total_cost_usd: number;
    hold_days: number;
    time_hours: number;
    min_capital_usd: number;
    expected_per_dollar: number;
    expected_per_hour: number;
    breakeven_share: number;
    verdict: 'FARM' | 'THIN' | 'SKIP';
  };
}

export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

export interface ModelReport {
  version: string;
  curve: CurveFit;
  curveForm: { line: { loo: number; split: number; combined: number }; quad: { loo: number; split: number; combined: number }; catMedian: { loo: number; split: number; combined: number }; winner: string };
  termTest: { base: { loo: number; wf: number }; rows: TermTestRow[] };
  walkForward: { folds: { frac: number; train: number; test: number; medianAbsLogErr: number; within2x: number }[]; median: number };
  loo: { medianAbsLogErr: number; within2x: number; n: number };
  split: { medianAbsLogErr: number; within2x: number; n: number };
  odds: OddsValidation;
  conformal: Conformal;
  counts: { protocols: number; preToken: number; rankable: number; excluded: number; liveToken: number; comps: number };
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  model: ModelReport;
  watchlist_size: number;
  watchlist_slugs: string[];
  board_size: number;
  early_size: number;
  live_size: number;
  rows: BoardRow[];
  live: LiveRow[];
  audit: { reason: string; slugs: string[] }[];
}

/** Walk-forward folds for the report. */
function walkForwardFolds(comps: Comp[]): { folds: { frac: number; train: number; test: number; medianAbsLogErr: number; within2x: number }[]; median: number } {
  const dated = comps.filter((c) => c.p.listed_at !== null).sort((a, b) => (a.p.listed_at! < b.p.listed_at! ? -1 : 1));
  const folds: { frac: number; train: number; test: number; medianAbsLogErr: number; within2x: number }[] = [];
  for (const frac of [0.3, 0.4, 0.5, 0.6, 0.7]) {
    const k = Math.floor(dated.length * frac);
    const train = dated.slice(0, k);
    const test = dated.slice(k);
    if (train.length < 10 || test.length < 5) continue;
    const f = fitCurve(train);
    const errs = test.map((c) => c.logMcap - (f.intercept + f.slope * c.logTvl));
    folds.push({ frac, train: train.length, test: test.length, medianAbsLogErr: round4(median(errs.map(Math.abs))), within2x: round4(within2x(errs)) });
  }
  return { folds, median: round4(median(folds.map((f) => f.medianAbsLogErr))) };
}

/** The nearest traded comparable by |log TVL| distance, and its market-cap/TVL multiple. */
function nearestComp(p: SnapshotProtocol, comps: Comp[]): { slug: string; name: string; multiple: number } {
  let best: Comp | null = null;
  let bestD = Infinity;
  for (const c of comps) {
    const d = Math.abs(c.logTvl - Math.log(p.tvl_usd));
    if (d < bestD) { bestD = d; best = c; }
  }
  const b = best!;
  return { slug: b.p.slug, name: b.p.name, multiple: round4(b.p.mcap_usd! / b.p.tvl_usd) };
}

/** Everything the dashboard needs: the board, the live set, and the model that built them. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const comps = compsOf(snapshot);
  const fit = fitCurve(comps);
  const form = curveFormTest(comps);
  const terms = termTest(comps);
  const wf = walkForwardFolds(comps);
  const loo = looScore(comps, new Set(), false);
  const split = splitScore(comps, new Set(), 20261114);
  const cohort = oddsCohort(snapshot);
  const oddsValidation = validateOdds(cohort);
  const logistic = fitLogistic(cohort);
  const conformal = conformalIntervals(comps, fit);

  const rankable = snapshot.protocols.filter(isRankable);
  const scored = rankable.map((p) => {
    const age = ageDays(snapshot.as_of, p.listed_at);
    const curve = curveImplied(fit, p.tvl_usd);
    const odds = launchOdds(p, age, cohort, logistic, oddsValidation.useBlend);
    const expected = curve * odds.blend;
    return { p, age, curve, odds, expected };
  });
  scored.sort((a, b) => b.expected - a.expected || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  const ranges = bootstrapRanges(scored.map((s) => ({ slug: s.p.slug, tvl: s.p.tvl_usd, odds: s.odds.blend })), comps, fit);

  const board: BoardRow[] = scored.map((s, i) => {
    const range = ranges.get(s.p.slug)!;
    const plan = farmPlan(s.p, s.age, Math.max(1, Math.round(s.expected)), range.impliedP10);
    const half = conformal.halfWidths[s.p.category ?? 'null'] ?? conformal.globalHalfWidth;
    const nc = nearestComp(s.p, comps);
    const growthPct = clamp(finite(s.p.change_7d, 0), -60, 120);
    return {
      rank: i + 1,
      slug: s.p.slug,
      name: s.p.name,
      category: s.p.category,
      chains: s.p.chains,
      tvl_usd: s.p.tvl_usd,
      change_7d: s.p.change_7d,
      mcap_usd: s.p.mcap_usd,
      listed_at: s.p.listed_at,
      gecko_id: s.p.gecko_id,
      symbol: s.p.symbol,
      token_status: 'pre-token',
      age_days: s.age,
      implied_value_usd: Math.max(1, Math.round(s.expected)),
      curve_implied_usd: Math.max(1, Math.round(s.curve)),
      launch_odds: s.odds.blend,
      model: {
        curve_intercept: round4(fit.intercept),
        curve_slope: round4(fit.slope),
        growth_pct: round4(growthPct),
        age_days: s.age,
        odds_table: s.odds.table,
        odds_logistic: s.odds.logistic,
        odds_blend: s.odds.blend,
        conformal_lo_usd: Math.max(1, Math.round(s.curve * Math.exp(-half))),
        conformal_hi_usd: Math.max(1, Math.round(s.curve * Math.exp(half))),
        rank_p10: range.rankP10,
        rank_p90: range.rankP90,
        implied_p10_usd: range.impliedP10,
        implied_p90_usd: range.impliedP90,
        nearest_comp_slug: nc.slug,
        nearest_comp_name: nc.name,
        nearest_comp_multiple: nc.multiple,
      },
      farm_steps: plan.steps.map(stepText),
      farm: {
        capital_usd: plan.capitalUsd,
        gas_usd: plan.gasUsd,
        total_cost_usd: plan.totalCostUsd,
        hold_days: plan.holdDays,
        time_hours: plan.timeHours,
        min_capital_usd: plan.minCapitalUsd,
        expected_per_dollar: plan.expectedPerDollar,
        expected_per_hour: plan.expectedPerHour,
        breakeven_share: plan.breakevenShare,
        verdict: plan.verdict,
      },
    };
  });

  const live: LiveRow[] = snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, change_7d: p.change_7d }));

  const auditMap = new Map<string, string[]>();
  for (const p of snapshot.protocols) {
    if (!isPreToken(p)) continue;
    const reason = exclusionReason(p);
    if (reason === null) continue;
    if (!auditMap.has(reason)) auditMap.set(reason, []);
    auditMap.get(reason)!.push(p.slug);
  }
  const audit = [...auditMap.entries()].map(([reason, slugs]) => ({ reason, slugs: slugs.sort() }));

  const preToken = snapshot.protocols.filter(isPreToken).length;
  const model: ModelReport = {
    version: MODEL_VERSION,
    curve: { intercept: round4(fit.intercept), slope: round4(fit.slope), r2: round4(fit.r2), residSd: round4(fit.residSd), n: fit.n },
    curveForm: form,
    termTest: terms,
    walkForward: wf,
    loo: { medianAbsLogErr: round4(loo.medianAbsLogErr), within2x: round4(loo.within2x), n: loo.n },
    split: { medianAbsLogErr: round4(split.medianAbsLogErr), within2x: round4(split.within2x), n: split.n },
    odds: oddsValidation,
    conformal,
    counts: {
      protocols: snapshot.protocols.length,
      preToken,
      rankable: rankable.length,
      excluded: preToken - rankable.length,
      liveToken: snapshot.protocols.length - preToken,
      comps: comps.length,
    },
  };

  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    model,
    watchlist_size: snapshot.watchlist.length,
    watchlist_slugs: snapshot.watchlist,
    board_size: board.length,
    early_size: board.filter((r) => !snapshot.watchlist.includes(r.slug)).length,
    live_size: live.length,
    rows: board,
    live,
    audit,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
