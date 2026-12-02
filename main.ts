// Token Radar v6 — entrypoint (Node 22, standard library only).
//
// Reads the sealed snapshot, fits the log-log value model on the traded
// comparables, ranks every pre-token protocol that passes the launch screen,
// writes board.json + data.js, copies dashboard/ and screenshots/ into the
// output directory, and writes dossier.json with the kit's buildDossier.
// Deterministic: the only date is the snapshot's frozen as_of, and every
// ordering has an explicit tie-break, so two runs write identical bytes.
//
// Usage (local):  MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
// Usage (grader): node main.ts            (reads /input/snapshot.json,
//                                          writes /output)

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-board.ts";
import {
  fitModel,
  impliedValue,
  isComparable,
  isPreToken,
  isScreenedOut,
  multipleAt,
  rankProtocols,
  ageYears,
  growthFrac,
  type Snapshot,
  type SnapshotProtocol,
} from "./lib/model.ts";
import { buildFarmPlan, cheapestChain, gasUsd, money, whyRank } from "./lib/farm.ts";

const HERE = dirname(fileURLToPath(import.meta.url));

function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(name);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback;
}

const INPUT = resolve(arg("--input", "/input/snapshot.json"));
const OUTPUT = resolve(
  arg("--output", process.env.MAKEFUN_OUTPUT_DIR ?? "/output"),
);

function screenReason(p: SnapshotProtocol): string {
  if (p.category !== null && ["Bridge", "Canonical Bridge", "Liquid Staking", "Liquid Restaking", "Restaked BTC", "CEX"].includes(p.category))
    return `category ${p.category} — a bridged, staked or exchange product, not a launch`;
  if (/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name))
    return "versioned name — a copy of a protocol, not a launch of its own";
  if (/\b(wrapped|staked|staking)\b/i.test(p.name))
    return "wrapped or staked product of a token that already trades";
  for (const ex of ["Binance", "Coinbase", "Bybit", "Kraken", "Bitget", "OKX", "Bitfinex", "Gemini"])
    if (p.name.startsWith(ex)) return "an exchange's own product";
  return "screened out by the launch rule";
}

function main(): void {
  const snap = JSON.parse(readFileSync(INPUT, "utf8")) as Snapshot;
  const watchlist = new Set(snap.watchlist);
  const comps = snap.protocols.filter(isComparable);
  const model = fitModel(comps);

  // Board: every pre-token protocol that passes the launch screen.
  const candidates = snap.protocols.filter(
    (p) => isPreToken(p) && !isScreenedOut(p),
  );
  const ranked = rankProtocols(candidates, model, watchlist, snap.as_of);

  let clampHits = 0;
  const rows = ranked.map((r, i) => {
    const p = r.protocol;
    if (r.implied.clamped) clampHits++;
    const plan = buildFarmPlan(p);
    const why = whyRank({
      name: p.name,
      tvlUsd: p.tvl_usd,
      multiple: r.implied.multiple,
      impliedUsd: r.implied.valueUsd,
      growth: r.growth,
      age: r.age,
      category: p.category,
      isWatchlist: r.isWatchlist,
    });
    return {
      slug: p.slug,
      name: p.name,
      rank: i + 1,
      implied_value_usd: r.implied.valueUsd,
      farm_steps: plan.steps.map((s) => s.text),
      // Extra keys (allowed by the gate): everything the dashboard shows.
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_years: r.age === null ? null : Math.round(r.age * 10) / 10,
      multiple: Math.round(r.implied.multiple * 10000) / 10000,
      is_watchlist: r.isWatchlist,
      why,
      farm_budget_usd: Math.round(plan.budgetUsd * 100) / 100,
      farm_weekly_usd: Math.round(plan.weeklyUsd * 100) / 100,
      farm_weeks: plan.weeks,
      farm_chain: plan.chain,
      farm_step_costs_usd: plan.steps.map((s) => Math.round(s.costUsd * 100) / 100),
      farm_step_minutes: plan.steps.map((s) => s.minutes),
    };
  });
  model.clampHits = clampHits;

  // Comparables table: fitted vs actual, for the dashboard's model page.
  const comparables = comps
    .map((p) => {
      const fit = impliedValue(model, p);
      return {
        slug: p.slug,
        name: p.name,
        category: p.category,
        tvl_usd: p.tvl_usd,
        mcap_usd: p.mcap_usd,
        fitted_usd: fit.valueUsd,
        log_error: Math.round(Math.abs(Math.log(fit.valueUsd / (p.mcap_usd as number))) * 1000) / 1000,
      };
    })
    .sort((a, b) => b.tvl_usd - a.tvl_usd);

  // Per-category fitted multiples at $100M TVL, for the model table.
  const categories = [...new Set(comps.map((p) => p.category))].sort((a, b) =>
    (a ?? "").localeCompare(b ?? ""),
  );
  const categoryTable = categories.map((c) => ({
    category: c,
    n_comps: comps.filter((p) => p.category === c).length,
    fitted_multiple_at_100m: Math.round(multipleAt(model, c, 100_000_000) * 1000) / 1000,
  }));

  // Pre-token protocols the screen leaves out, with the reason — shown on
  // the dashboard as "also tracked", never ranked.
  const screenedOut = snap.protocols
    .filter((p) => isPreToken(p) && isScreenedOut(p))
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      tvl_usd: p.tvl_usd,
      reason: screenReason(p),
    }))
    .sort((a, b) => b.tvl_usd - a.tvl_usd);

  const board = {
    title: "Token Radar v6 — every pre-token protocol ranked by implied value",
    as_of: snap.as_of,
    source: snap.source,
    model: {
      kind: "log-log OLS: log(implied) = intercept + slope*log(TVL) + category effect",
      intercept: Math.round(model.intercept * 10000) / 10000,
      slope: Math.round(model.slope * 10000) / 10000,
      universe_residual: Math.round(model.universeResidual * 10000) / 10000,
      n_comparables: model.nComps,
      universe_median_multiple: Math.round(model.universeMedianMultiple * 10000) / 10000,
      loo_median_abs_log_error: Math.round(model.looMedian * 1000) / 1000,
      loo_mean_abs_log_error: Math.round(model.looMean * 1000) / 1000,
      baseline_flat_multiple_loo_median: Math.round(model.baselineLooMedian * 1000) / 1000,
      baseline_flat_multiple_loo_mean: Math.round(model.baselineLooMean * 1000) / 1000,
      multiple_clamp: [0.02, 5],
      clamp_hits: clampHits,
      growth_and_age:
        "Tested on the same 128 comparables: 7-day growth (r=-0.15) and years tracked (r=-0.00) do not move the multiple, so they are shown as signals and never scale the dollar value.",
    },
    rows,
  };

  const data = {
    ...board,
    comparables,
    category_table: categoryTable,
    screened_out: screenedOut,
    gas_note:
      "Farm-step costs are gas estimates for one simple interaction at November 2026 levels (Ethereum about $2.50, most L2s $0.02-$0.12, other chains $0.20 by default); the capital you deploy is yours, never a cost. Re-check live gas before acting.",
    method_note:
      "Implied value = TVL x fitted multiple. The multiple is fitted, not flat: log(mcap) is regressed on log(TVL) across the 128 traded comparables (slope 0.52 — big protocols earn lower multiples), with a per-category effect shrunk toward the universe median (prior weight 8, categories with fewer than 3 comparables take the universe effect). Leave-one-out median error 1.33 in log points vs 1.64 for a flat per-category multiple. Growth and age are displayed, not priced: they did not move multiples on the comparables.",
  };

  mkdirSync(join(OUTPUT, "dashboard"), { recursive: true });
  mkdirSync(join(OUTPUT, "screenshots"), { recursive: true });
  writeFileSync(join(OUTPUT, "board.json"), JSON.stringify(board, null, 2) + "\n", "utf8");
  writeFileSync(
    join(OUTPUT, "data.js"),
    "window.TOKEN_RADAR = " + JSON.stringify(data) + ";\n",
    "utf8",
  );
  cpSync(join(HERE, "dashboard"), join(OUTPUT, "dashboard"), { recursive: true });
  if (existsSync(join(HERE, "screenshots"))) {
    cpSync(join(HERE, "screenshots"), join(OUTPUT, "screenshots"), { recursive: true });
  }
  const dossier = buildDossier(OUTPUT, { text_max_bytes: 65536 });
  writeFileSync(join(OUTPUT, "dossier.json"), dossier);

  const wlCovered = rows.filter((r) => r.is_watchlist).length;
  console.log(
    [
      `rows=${rows.length} watchlist=${wlCovered}/${snap.watchlist.length}`,
      `comps=${model.nComps} slope=${model.slope.toFixed(4)} intercept=${model.intercept.toFixed(4)}`,
      `loo_median=${model.looMedian.toFixed(4)} baseline_loo_median=${model.baselineLooMedian.toFixed(4)}`,
      `clamp_hits=${clampHits} top1=${rows[0].name} $${money(rows[0].implied_value_usd)}`,
      `dossier_bytes=${dossier.length}`,
    ].join("\n"),
  );
}

main();
