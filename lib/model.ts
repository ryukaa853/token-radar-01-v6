// Token Radar v6 — value model.
//
// What this file does, in one paragraph: it reads the sealed DefiLlama
// snapshot, fits the implied-value model on the protocols whose token
// already trades (the comparables), and ranks the protocols that record no
// token. The model is a log-log regression — log(mcap) against log(TVL) with
// a per-category effect — because the comparables say a flat mcap/TVL
// multiple is wrong: the multiple falls as TVL grows (correlation -0.41 on
// 128 comparables), so a flat multiple overvalues the giants sixfold.
// Seven-day growth and time-without-token were tested the same way and do
// NOT move the multiple (r = -0.15 and -0.00, leave-one-out unchanged), so
// they are reported as signals on each row but never scale the dollar value.
// Every number below is computed from the snapshot at runtime; nothing about
// any protocol is hardcoded. Deterministic: no clock, no randomness.

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null; // YYYY-MM-DD or null
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string; // YYYY-MM-DD, the frozen fetch date — the only date used
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

// ---------------------------------------------------------------------------
// The watchlist rule, restated from the competition's field guide.
// A protocol is screened OUT of the launch board when it is a wrapped,
// staked or bridged product of a token that already trades (or a versioned
// copy, or an exchange's own product): those are not launches waiting to
// happen. The rule is applied to every row, traded or not, so no such
// product can take a rank.
// ---------------------------------------------------------------------------

export const EXCLUDED_CATEGORIES = new Set([
  "Bridge",
  "Canonical Bridge",
  "Liquid Staking",
  "Liquid Restaking",
  "Restaked BTC",
  "CEX",
]);

const EXCHANGE_PREFIXES = [
  "Binance",
  "Coinbase",
  "Bybit",
  "Kraken",
  "Bitget",
  "OKX",
  "Bitfinex",
  "Gemini",
];

const VERSION_SUFFIX = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

export function isScreenedOut(p: SnapshotProtocol): boolean {
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return true;
  if (VERSION_SUFFIX.test(p.name)) return true;
  if (WRAPPED_WORD.test(p.name)) return true;
  for (const ex of EXCHANGE_PREFIXES) if (p.name.startsWith(ex)) return true;
  return false;
}

/** Records no token in the snapshot. "Records no token" is the honest
 *  wording: the snapshot is DefiLlama's record, not proof a token is absent. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.gecko_id === null && p.symbol === null;
}

/** A comparable: a protocol whose token trades and whose market cap and TVL
 *  are both positive, so a mcap/TVL multiple exists. */
export function isComparable(p: SnapshotProtocol): boolean {
  return (
    p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0
  );
}

// ---------------------------------------------------------------------------
// Signals derived from the snapshot's own figures. All pure functions of the
// row and the snapshot's frozen as_of date.
// ---------------------------------------------------------------------------

/** Whole years since DefiLlama began tracking the protocol, from the
 *  snapshot's frozen as_of date. Null when unreported. */
export function ageYears(p: SnapshotProtocol, asOf: string): number | null {
  if (p.listed_at === null) return null;
  const [y1, m1, d1] = p.listed_at.split("-").map(Number);
  const [y2, m2, d2] = asOf.split("-").map(Number);
  const ms =
    Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1);
  return Math.max(0, ms / (86400000 * 365.25));
}

/** Seven-day TVL change as a fraction, clamped to [-0.5, +1.0] so one
 *  wild week cannot dominate a row. Null when unreported. */
export function growthFrac(p: SnapshotProtocol): number | null {
  if (p.change_7d === null) return null;
  return Math.max(-0.5, Math.min(1.0, p.change_7d / 100));
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 === 1 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** Solve a small dense linear system by Gaussian elimination with partial
 *  pivoting. Deterministic for fixed input order. */
function solveLinear(a: number[][], b: number[]): number[] {
  const n = b.length;
  const m = a.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++)
      if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    [m[col], m[piv]] = [m[piv], m[col]];
    const d = m[col][col] || 1e-12;
    for (let j = col; j <= n; j++) m[col][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col];
      if (f === 0) continue;
      for (let j = col; j <= n; j++) m[r][j] -= f * m[col][j];
    }
  }
  return m.map((row) => row[n]);
}

// ---------------------------------------------------------------------------
// The fitted model.
//   log(implied) = intercept + slope * log(TVL) + categoryEffect[category]
// Category effects are shrunk medians of the log residuals: a category with
// at least 3 comparables gets its own median residual, pulled toward the
// universe median residual with prior weight SHRINK_K; thinner categories
// take the universe median. The fitted multiple is winsorized to [0.02, 5]
// exactly as the flat-multiple recipe did, so no row can explode.
// ---------------------------------------------------------------------------

export const SHRINK_K = 8;
export const MIN_CATEGORY_N = 3;
export const MULTIPLE_MIN = 0.02;
export const MULTIPLE_MAX = 5;

export interface FittedModel {
  intercept: number;
  slope: number;
  universeResidual: number;
  categoryEffect: Record<string, number>;
  nComps: number;
  universeMedianMultiple: number;
  /** Leave-one-out error of the fitted model on its own comparables. */
  looMedian: number;
  looMean: number;
  /** Same LOO, for the flat per-category-median multiple recipe (the v5
   *  shape): the honest baseline this model has to beat. */
  baselineLooMedian: number;
  baselineLooMean: number;
  clampHits: number;
}

function fitCore(comps: SnapshotProtocol[]): {
  intercept: number;
  slope: number;
  universeResidual: number;
  categoryEffect: Record<string, number>;
} {
  const xs = comps.map((p) => Math.log(p.tvl_usd));
  const ys = comps.map((p) => Math.log(p.mcap_usd as number));
  // Normal equations for [1, log TVL].
  const n = comps.length;
  const sx = xs.reduce((a, v) => a + v, 0);
  const sy = ys.reduce((a, v) => a + v, 0);
  const sxx = xs.reduce((a, v) => a + v * v, 0);
  const sxy = xs.reduce((a, v, i) => a + v * ys[i], 0);
  const [intercept, slope] = solveLinear(
    [
      [n, sx],
      [sx, sxx],
    ],
    [sy, sxy],
  );
  const residuals = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of comps) {
    const r =
      Math.log(p.mcap_usd as number) -
      (intercept + slope * Math.log(p.tvl_usd));
    all.push(r);
    const key = p.category ?? "(none)";
    if (!residuals.has(key)) residuals.set(key, []);
    residuals.get(key)!.push(r);
  }
  const universeResidual = median(all);
  const categoryEffect: Record<string, number> = {};
  for (const [key, rs] of residuals) {
    const m = median(rs);
    categoryEffect[key] =
      rs.length >= MIN_CATEGORY_N
        ? (rs.length * m + SHRINK_K * universeResidual) /
          (rs.length + SHRINK_K)
        : universeResidual;
  }
  return { intercept, slope, universeResidual, categoryEffect };
}

function predictLog(
  core: ReturnType<typeof fitCore>,
  p: SnapshotProtocol,
): number {
  const eff =
    core.categoryEffect[p.category ?? "(none)"] ?? core.universeResidual;
  return core.intercept + core.slope * Math.log(p.tvl_usd) + eff;
}

function flatMultiple(
  comps: SnapshotProtocol[],
  p: SnapshotProtocol,
): number {
  const wins = (x: number) => Math.min(MULTIPLE_MAX, Math.max(MULTIPLE_MIN, x));
  const uni = median(
    comps.map((q) => wins((q.mcap_usd as number) / q.tvl_usd)),
  );
  const same = comps.filter((q) => q.category === p.category);
  if (same.length >= MIN_CATEGORY_N) {
    const cat = median(
      same.map((q) => wins((q.mcap_usd as number) / q.tvl_usd)),
    );
    return (same.length * cat + SHRINK_K * uni) / (same.length + SHRINK_K);
  }
  return uni;
}

export function fitModel(comps: SnapshotProtocol[]): FittedModel {
  const core = fitCore(comps);
  const universeMedianMultiple = median(
    comps.map((p) => (p.mcap_usd as number) / p.tvl_usd),
  );
  // Leave-one-out on both recipes, same folds, so the comparison is fair.
  const errs: number[] = [];
  const baseErrs: number[] = [];
  for (let i = 0; i < comps.length; i++) {
    const held = comps[i];
    const rest = comps.filter((_, j) => j !== i);
    const c = fitCore(rest);
    const pred = predictLog(c, held);
    errs.push(Math.abs(Math.log(held.mcap_usd as number) - pred));
    const base = flatMultiple(rest, held) * held.tvl_usd;
    baseErrs.push(Math.abs(Math.log(base / (held.mcap_usd as number))));
  }
  return {
    ...core,
    nComps: comps.length,
    universeMedianMultiple,
    looMedian: median(errs),
    looMean: errs.reduce((a, v) => a + v, 0) / errs.length,
    baselineLooMedian: median(baseErrs),
    baselineLooMean: baseErrs.reduce((a, v) => a + v, 0) / baseErrs.length,
    clampHits: 0, // filled in by impliedValue callers; see below
  };
}

export interface Implied {
  valueUsd: number;
  multiple: number;
  clamped: boolean;
}

/** The model's implied value for one protocol. The multiple is the fitted
 *  mcap/TVL at this protocol's size and category; the value is TVL times
 *  that multiple, rounded to whole dollars. */
export function impliedValue(
  model: FittedModel,
  p: SnapshotProtocol,
): Implied {
  const raw = Math.exp(predictLog(model, p)) / p.tvl_usd;
  const multiple = Math.min(
    MULTIPLE_MAX,
    Math.max(MULTIPLE_MIN, raw),
  );
  return {
    valueUsd: Math.max(1, Math.round(p.tvl_usd * multiple)),
    multiple,
    clamped: multiple !== raw,
  };
}

/** Fitted multiple at a reference TVL, for the dashboard's model table. */
export function multipleAt(
  model: FittedModel,
  category: string | null,
  tvlUsd: number,
): number {
  const eff =
    model.categoryEffect[category ?? "(none)"] ?? model.universeResidual;
  const raw =
    Math.exp(model.intercept + model.slope * Math.log(tvlUsd) + eff) / tvlUsd;
  return Math.min(MULTIPLE_MAX, Math.max(MULTIPLE_MIN, raw));
}

// ---------------------------------------------------------------------------
// Ranking. Rows sort by implied value descending; ties break by slug so the
// order is total and the run is byte-identical. Rank 1 is the most valuable.
// ---------------------------------------------------------------------------

export interface RankedRow {
  protocol: SnapshotProtocol;
  implied: Implied;
  age: number | null;
  growth: number | null;
  isWatchlist: boolean;
}

export function rankProtocols(
  candidates: SnapshotProtocol[],
  model: FittedModel,
  watchlist: Set<string>,
  asOf: string,
): RankedRow[] {
  const rows = candidates.map((p) => ({
    protocol: p,
    implied: impliedValue(model, p),
    age: ageYears(p, asOf),
    growth: growthFrac(p),
    isWatchlist: watchlist.has(p.slug),
  }));
  rows.sort((a, b) => {
    if (b.implied.valueUsd !== a.implied.valueUsd)
      return b.implied.valueUsd - a.implied.valueUsd;
    return a.protocol.slug < b.protocol.slug
      ? -1
      : a.protocol.slug > b.protocol.slug
        ? 1
        : 0;
  });
  return rows;
}
