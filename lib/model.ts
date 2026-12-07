// Token radar, model radar-2: the ranked board is scored from the snapshot alone.
//
// Every number below is computed at runtime from the sealed snapshot. No protocol
// name is special-cased and no per-name value is written in here: the same
// functions score every row, so a different snapshot would give a different board.
//
// How one protocol's implied value is built (all inputs are the snapshot's own):
//
//   1. Category multiple — for the protocol's category, take the live-token
//      protocols in that same category and use the MEDIAN of their
//      mcap_usd / tvl_usd. The median is used because a few huge ratios would
//      drag a mean far off the typical protocol. Categories with fewer than
//      MIN_LIVE_COMPARABLES live protocols fall back to the global median
//      across all live protocols. Every multiple is clamped to
//      [MULTIPLE_FLOOR, MULTIPLE_CAP] so one odd category cannot explode the
//      board. The full table is exposed in RadarData.calibration.
//   2. Growth — the 7-day TVL change, clamped to [GROWTH_FLOOR, GROWTH_CAP].
//      A rise lifts the value, a fall cuts it, and the cut is steeper than
//      the lift: declines are penalised with an extra term, because a
//      protocol bleeding TVL is worth less than a flat one growing the same
//      amount in reverse. Young protocols (listed < 1 year) get an extra
//      momentum term when they are actually growing, so a fast young grower
//      scores above a flat old one with the same TVL; unknown age gets no
//      momentum term at all.
//   3. Maturity — age in days from listed_at to the snapshot's as_of. Older
//      pre-token protocols have survived longer without a token, which is
//      evidence of staying power, so the multiplier rises with age from
//      MATURITY_FLOOR for a brand-new listing to FLOOR + RANGE for a listing
//      MATURITY_DAYS or older. Unknown age is exactly neutral: it scores the
//      midpoint of the range (UNKNOWN_AGE_DAYS is set to the age that gives
//      that midpoint), never a bonus.
//   4. Chain breadth — a small bonus per extra chain the protocol is live on,
//      capped, because a multi-chain protocol reaches more users and more
//      liquidity than a single-chain one with the same TVL.
//
//   implied = max(1, round(tvl_usd x category_multiple x growth_mult
//                            x maturity_mult x chain_mult))
//
// Pre-token means the snapshot records no token at all (no market cap, no
// CoinGecko id, no symbol). Live-token protocols are never ranked; they are
// shown separately at their market's own value. The board ranks every
// rankable pre-token protocol (pre-token, not a CEX, not a versioned pool
// name), watchlist first in coverage but not in rank — rank is by implied
// value alone, ties broken by slug so two runs are byte-identical.

/** One protocol entry from the snapshot: exactly the ten fields the input carries. */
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

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's tunable constants. `base_multiple` is the last-resort fallback
 *  multiple, used only if the snapshot contains no live protocol at all to
 *  calibrate from; in practice the global median replaces it. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  growth_decline_weight: number;
  young_growth_weight: number;
  young_growth_days: number;
  growth_mult_floor: number;
  growth_mult_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  multiple_floor: number;
  multiple_cap: number;
  min_live_comparables: number;
  chain_bonus_per_chain: number;
  chain_bonus_cap: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.6,
  growth_floor: -60,
  growth_cap: 120,
  growth_decline_weight: 0.4,
  young_growth_weight: 0.35,
  young_growth_days: 365,
  growth_mult_floor: 0.3,
  growth_mult_cap: 2.2,
  maturity_floor: 0.75,
  maturity_range: 0.5,
  maturity_days: 1460,
  unknown_age_days: 730,
  multiple_floor: 0.05,
  multiple_cap: 1.5,
  min_live_comparables: 3,
  chain_bonus_per_chain: 0.02,
  chain_bonus_cap: 0.1,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-2';

/** Retained for compatibility with radar-1 callers. Radar-2 no longer caps the
 *  board: it ranks every rankable pre-token protocol, so this number is not used. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** One row of the per-category calibration table the dashboard shows. */
export interface CategoryCalibration {
  category: string;
  /** The multiple actually applied to this category (median or fallback, clamped). */
  multiple: number;
  /** Median mcap/tvl of the category's live protocols, before clamping; null when too few. */
  raw_median: number | null;
  /** How many live protocols the median (or the fallback decision) rests on. */
  live_count: number;
  /** True when the category fell back to the global median. */
  fallback: boolean;
}

/** The calibration for a whole snapshot: global median plus one row per category. */
export interface Calibration {
  global_multiple: number;
  global_live_count: number;
  by_category: Map<string, number>;
  table: CategoryCalibration[];
}

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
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
  model: {
    base_multiple: number;
    category_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    chain_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  /** The calibrated multiple applied to this row's category. */
  category_multiple: number;
  /** The chain-breadth multiplier applied to this row. */
  chain_multiplier: number;
  /** How many chains the protocol is live on. */
  chain_count: number;
  /** The clamped 7-day TVL change (percent) the growth multiplier used. */
  growth_pct: number;
  /** TVL x category multiple, before the growth / maturity / chain terms. */
  base_value_usd: number;
  /** True when the protocol is on the snapshot's watchlist (the house rule), not just above the floor. */
  is_watchlist: boolean;
  /** The board's own farm plan for this row, verbatim — the page renders these, never a re-derived copy. */
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  /** Per-category calibration table (proof the multiples follow the snapshot). */
  calibration: CategoryCalibration[];
  /** Global median mcap/tvl across live protocols, before clamping. */
  global_multiple: number;
  /** How many live protocols the global median rests on. */
  global_live_count: number;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Clamp `n` into [lo, hi]. */
function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** Round to four decimals (keeps the multipliers readable in the output). */
function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

/** The median of a non-empty sorted-by-value list; NaN when empty. */
function medianOf(values: number[]): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Categories that are a wrapped, staked or bridged product of a token that already trades — never a protocol still waiting on a launch of its own. Mirrors the house watchlist rule. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);

/** A name carrying a whole word wrapped, staked or staking is a product of another protocol's token. */
const WRAPPED_OR_STAKED = /\b(wrapped|staked|staking)\b/i;

/** A name beginning with an exchange's name is that exchange's product, not a standalone launch. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and not a wrapped, staked or bridged
 * product of a token that already trades. This applies the house watchlist's own exclusion rule to
 * every row, not just the watchlist: WBTC is Bitcoin on Ethereum and a bridge is a token that already
 * trades moved across chains, so neither belongs on a radar for tokens that do not exist yet.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_OR_STAKED.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return false;
  return true;
}

/**
 * Calibrate the base multiple per category from the snapshot's own live-token
 * protocols. A live protocol is a comparable only when it has a market cap and
 * a positive TVL, is not a CEX, and is not a versioned pool name. For each
 * category with at least `model.min_live_comparables` comparables, the
 * multiple is the median mcap/tvl in that category; otherwise the category
 * falls back to the global median across all comparables. Both are clamped
 * to [multiple_floor, multiple_cap]. The table covers every category present
 * in the snapshot, sorted by category name, so the output is deterministic.
 */
export function calibrateMultiples(snapshot: Snapshot, model: ModelConstants = MODEL): Calibration {
  const liveRatios = new Map<string, number[]>();
  const allRatios: number[] = [];
  for (const p of snapshot.protocols) {
    if (isPreToken(p) || (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) || VERSIONED.test(p.name)) continue;
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = p.mcap_usd / p.tvl_usd;
    if (!Number.isFinite(ratio)) continue;
    allRatios.push(ratio);
    const bucket = liveRatios.get(p.category ?? 'Unknown') ?? [];
    bucket.push(ratio);
    liveRatios.set(p.category ?? 'Unknown', bucket);
  }
  const globalRaw = medianOf(allRatios);
  const globalMultiple = clamp(
    Number.isFinite(globalRaw) ? globalRaw : model.base_multiple,
    model.multiple_floor,
    model.multiple_cap,
  );
  const categories = [...new Set(snapshot.protocols.map((p) => p.category ?? 'Unknown'))].sort();
  const byCategory = new Map<string, number>();
  const table: CategoryCalibration[] = categories.map((category) => {
    const ratios = liveRatios.get(category) ?? [];
    const raw = ratios.length >= model.min_live_comparables ? medianOf(ratios) : null;
    const fallback = raw === null;
    const multiple = fallback ? globalMultiple : clamp(raw, model.multiple_floor, model.multiple_cap);
    byCategory.set(category, multiple);
    return {
      category,
      multiple: round4(multiple),
      raw_median: raw === null ? null : round4(raw),
      live_count: ratios.length,
      fallback,
    };
  });
  return { global_multiple: round4(globalMultiple), global_live_count: allRatios.length, by_category: byCategory, table };
}

/** The calibrated multiple for one protocol's category (global fallback when unknown). */
export function categoryMultiple(p: SnapshotProtocol, calibration: Calibration): number {
  return calibration.by_category.get(p.category ?? 'Unknown') ?? calibration.global_multiple;
}

/**
 * Growth multiplier, documented in full:
 *
 *   g        = clamp(change_7d, growth_floor, growth_cap), missing change = 0
 *   base     = 1 + (g / 100) x growth_weight
 *   momentum = if g > 0 and age < young_growth_days:
 *                (g / 100) x young_growth_weight x (1 - age / young_growth_days)
 *              else 0 — unknown age gets no momentum term
 *   decline  = if g < 0: (|g| / 100) x growth_decline_weight, else 0
 *   growth_mult = clamp(base + momentum - decline, growth_mult_floor, growth_mult_cap)
 *
 * So a +100% week on a 30-day-old protocol scores far above the same rise on
 * a 3-year-old one, while a -60% week lands near 0.4x, not the ~0.64x the
 * symmetric starter formula gave it.
 */
export function growthMultiplier(change7d: number | null, age: number | null, model: ModelConstants = MODEL): { growthPct: number; growthMult: number } {
  const growthPct = clamp(finite(change7d, 0), model.growth_floor, model.growth_cap);
  const scaled = growthPct / 100;
  let mult = 1 + scaled * model.growth_weight;
  if (growthPct > 0 && age !== null && age < model.young_growth_days) {
    mult += scaled * model.young_growth_weight * (1 - age / model.young_growth_days);
  }
  if (growthPct < 0) mult -= Math.abs(scaled) * model.growth_decline_weight;
  return { growthPct, growthMult: clamp(mult, model.growth_mult_floor, model.growth_mult_cap) };
}

/**
 * Maturity multiplier: 0.75 for a listing from today, rising linearly to
 * 1.25 at maturity_days (4 years) and flat after that. Unknown age uses
 * unknown_age_days, which is exactly the age that yields the neutral 1.0.
 */
export function maturityMultiplier(age: number | null, model: ModelConstants = MODEL): number {
  const ageForModel = age ?? model.unknown_age_days;
  return model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
}

/** Chain-breadth multiplier: +2% per extra chain, capped at +10% (6+ chains). */
export function chainMultiplier(chains: string[], model: ModelConstants = MODEL): number {
  const extra = Math.max(0, chains.length - 1);
  return 1 + Math.min(extra * model.chain_bonus_per_chain, model.chain_bonus_cap);
}

/** The multipliers and the implied value one protocol gets under `model`.
 *  `calibration` is optional: without it the fallback `base_multiple` is used
 *  as the category multiple, so the function stays callable on one protocol. */
export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  calibration?: Calibration,
): {
  implied: number;
  categoryMultiple: number;
  baseValue: number;
  growthPct: number;
  growthMult: number;
  maturityMult: number;
  chainMult: number;
  age: number | null;
} {
  const age = ageDays(asOf, protocol.listed_at);
  const catMult = calibration === undefined ? model.base_multiple : categoryMultiple(protocol, calibration);
  const { growthPct, growthMult } = growthMultiplier(protocol.change_7d, age, model);
  const maturityMult = maturityMultiplier(age, model);
  const chainMult = chainMultiplier(protocol.chains, model);
  const baseValue = protocol.tvl_usd * catMult;
  const implied = Math.max(1, Math.round(baseValue * growthMult * maturityMult * chainMult));
  return { implied, categoryMultiple: catMult, baseValue, growthPct, growthMult, maturityMult, chainMult, age };
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n.
 *  Radar-2 ranks every rankable pre-token protocol in the snapshot — the
 *  watchlist is the coverage floor, never the board's ceiling. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const calibration = calibrateMultiples(snapshot, model);
  const chosen = snapshot.protocols.filter(isRankable);
  const scored = chosen.map((p) => {
    const v = impliedValue(p, snapshot.as_of, model, calibration);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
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
    implied_value_usd: s.implied,
    model: {
      base_multiple: s.categoryMultiple,
      category_multiple: s.categoryMultiple,
      growth_pct: round4(s.growthPct),
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      chain_multiplier: round4(s.chainMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Gas tier for a chain: Ethereum mainnet costs real money per transaction, most other chains cost cents. */
function gasFor(chain: string): { tx: string; weekly: string } {
  if (chain === 'Ethereum') return { tx: 'about $8 of gas', weekly: 'about $8 of gas a week' };
  return { tx: 'under $1 of gas', weekly: 'under $1 of gas a week' };
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols need a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 60;
  if (age < 180) return 90;
  if (age < 365) return 60;
  if (age < 730) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow, on the protocol's chain. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} as collateral, borrow a small amount against it, and keep both positions open.`;
  if (c.includes('dex') || c.includes('leveraged farm') || c.includes('liquidity manager')) return `Provide $${capital} of liquidity to ${name}'s largest pool on ${chain} and keep the position in range.`;
  if (c.includes('yield aggregator') || c.includes('yield')) return `Deposit $${capital} of USDC into ${name}'s highest-TVL vault on ${chain} and keep the vault shares.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC into ${chain} through ${name}, then use the bridged funds inside an app on ${chain}.`;
  if (c.includes('liquid restak') || c.includes('restak') || c.includes('liquid staking') || c.includes('staking')) return `Stake $${capital} of the chain's staking asset through ${name} on ${chain} and hold the liquid receipt token.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options') || c.includes('basis trading')) return `Deposit $${capital} of USDC as margin on ${name} on ${chain} and open one small hedged position.`;
  if (c.includes('prediction')) return `Fund $${capital} on ${name} on ${chain} and place one small position on a market that closes within two weeks.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('onchain capital')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares for the full hold period.`;
  if (c.includes('stable') || c.includes('algo-stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it in the protocol's own savings vault.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield-bearing asset on ${chain} and hold it in your wallet.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active for the full hold period.`;
  if (c.includes('launchpad')) return `Stake $${capital} of the required asset on ${name} on ${chain} and join one sale allocation.`;
  if (c.includes('index')) return `Buy $${capital} of the ${name} index token on ${chain} and hold it.`;
  if (c.includes('payment') || c.includes('card')) return `Load $${capital} onto ${name} on ${chain} and make one real payment with it.`;
  if (c.includes('privacy')) return `Deposit $${capital} through ${name} on ${chain} and use its private transfer once.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's weekly qualifying action: the repeatable step that keeps the wallet active. */
function weeklyFor(p: SnapshotProtocol, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Each week, repay a little of the borrow and re-supply the same amount on ${name}, so the wallet shows fresh activity.`;
  if (c.includes('dex') || c.includes('leveraged farm') || c.includes('liquidity manager')) return `Each week, make one small swap through ${name} on ${chain} and collect any fees the pool paid.`;
  if (c.includes('yield aggregator') || c.includes('yield')) return `Each week, check the ${name} vault on ${chain} and compound or top up the position by a small amount.`;
  if (c.includes('bridge')) return `Each week, bridge a small amount (about $10) through ${name} to a second chain it supports, and use it there.`;
  if (c.includes('liquid restak') || c.includes('restak') || c.includes('liquid staking') || c.includes('staking')) return `Each week, restake the staking rewards ${name} paid on ${chain} instead of leaving them idle.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('options') || c.includes('basis trading')) return `Each week, close and reopen one small hedged position on ${name} so the account stays active without raising the risk.`;
  if (c.includes('prediction')) return `Each week, place one small position on a new ${name} market that closes within two weeks.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('onchain capital')) return `Each week, check the ${name} vault allocation on ${chain} and vote on any proposal it opens.`;
  if (c.includes('stable') || c.includes('algo-stable')) return `Each week, top up the ${name} savings position on ${chain} by a small amount and check the rate it pays.`;
  if (c.includes('rwa')) return `Each week, check the yield ${name} paid on ${chain} and reinvest it in the same asset.`;
  if (c.includes('insurance')) return `Each week, check that the ${name} cover on ${chain} is still active and note its expiry date.`;
  if (c.includes('launchpad')) return `Each week, check ${name} on ${chain} for a new sale and stake the minimum if one opens.`;
  if (c.includes('index')) return `Each week, check the ${name} index on ${chain} and rebalance only if its holdings changed.`;
  if (c.includes('payment') || c.includes('card')) return `Each week, make one small real payment through ${name} on ${chain} instead of a test transaction.`;
  if (c.includes('privacy')) return `Each week, make one small private transfer through ${name} on ${chain}.`;
  return `Each week, make one small qualifying action on ${name} on ${chain}, such as a deposit, a swap or a vote.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time.
 * The plan is derived from the protocol's own record (category, chains, TVL,
 * age), never from a hand-written list of names. It says what to do and what
 * it costs; it never promises a token, an airdrop or any reward — a protocol
 * that never launches a token leaves the farmer with only the position itself.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = gasFor(chain);
  const extraChains = p.chains.length > 1 ? ` It is also live on ${p.chains.slice(1, 3).join(' and ')} if ${chain} gas is too high.` : '';
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm on ${chain}, and keep its seed phrase offline on paper.${extraChains}`,
      cost: `${gas.tx} for the first transaction`,
      time: '5 minutes',
    },
    {
      text: actionFor(p, capital, chain),
      cost: `$${capital} of capital and ${gas.tx}`,
      time: '15 minutes to set up',
    },
    {
      text: `${weeklyFor(p, chain)} Then open the protocol's own points or rewards page, if it publishes one, and confirm the action counted.`,
      cost: gas.weekly,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot, and do not withdraw early.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw or claim anything, open the link published on ${p.name}'s own website or docs and use only that link. Never claim from a DM, a search ad or a copied link, and never pay a fee to claim.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet address, the dates, every transaction hash, the amounts and the ${chain} gas paid in a farm log, so you can repeat the position or unwind it safely.`,
      cost: 'nothing but the log',
      time: '5 minutes after each action',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow, watchlist?: ReadonlySet<string>): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    category_multiple: row.model.category_multiple,
    chain_multiplier: row.model.chain_multiplier,
    chain_count: row.chains.length,
    growth_pct: row.model.growth_pct,
    base_value_usd: Math.round(row.tvl_usd * row.model.category_multiple),
    is_watchlist: watchlist !== undefined ? watchlist.has(row.slug) : false,
    farm_steps: row.farm_steps.slice(),
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const calibration = calibrateMultiples(snapshot, model);
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, new Set(snapshot.watchlist))),
    live,
    calibration: calibration.table,
    global_multiple: calibration.global_multiple,
    global_live_count: calibration.global_live_count,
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
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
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
    if (r.token_status !== 'pre-token') return `${r.slug} is not pre-token`;
    if (r.mcap_usd !== null || r.gecko_id !== null || r.symbol !== null) return `${r.slug} carries a token`;
  }
  // Board size must stay inside the gate's 100..4000 rows.
  if (board.length < 100 || board.length > 4000) return `the board has ${board.length} rows, outside 100..4000`;
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
