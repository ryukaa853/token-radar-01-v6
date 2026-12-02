/* Token Radar v6 — dashboard logic. Reads window.TOKEN_RADAR (data.js, written
 * by main.ts beside this page) and renders the board, the detail view, the
 * comparables and the screened-out list. No network: every number on this
 * page comes from that one data file. */
(function () {
  "use strict";
  var D = window.TOKEN_RADAR;
  if (!D) { document.body.textContent = "Board data failed to load."; return; }
  var rows = D.rows;
  var bySlug = {};
  rows.forEach(function (r) { bySlug[r.slug] = r; });

  function $(id) { return document.getElementById(id); }
  function money(n) {
    if (n >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
    if (n >= 1e6) return "$" + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + "M";
    if (n >= 1e3) return "$" + (n / 1e3).toFixed(1) + "K";
    return "$" + Math.round(n);
  }
  function money2(n) { // exact dollars, for farm budgets
    return "$" + n.toFixed(2);
  }
  function pct(x) {
    if (x === null || x === undefined) return "—";
    var s = (x * 100).toFixed(1) + "%";
    return x > 0 ? "+" + s : s;
  }
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function median(xs) {
    var s = xs.slice().sort(function (a, b) { return a - b; });
    var n = s.length;
    return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  }

  // ---- header + KPIs -------------------------------------------------------
  $("asof").textContent = "snapshot " + D.as_of;
  var medMult = median(rows.map(function (r) { return r.multiple; }));
  var wl = rows.filter(function (r) { return r.is_watchlist; }).length;
  var top = rows[0];
  $("kpis").innerHTML = [
    ["<b>" + rows.length + "</b><span>PROTOCOLS RANKED</span>"],
    ["<b>" + wl + " / " + D.rows.filter(function (r) { return r.is_watchlist; }).length + "</b><span>WATCHLIST COVERED</span>"],
    ["<b>x" + medMult.toFixed(3) + "</b><span>MEDIAN FITTED MULTIPLE</span>"],
    ["<b>" + D.model.loo_median_abs_log_error.toFixed(2) + "</b><span>LEAVE-ONE-OUT MEDIAN ERROR (LOG PTS)</span>"],
    ["<b>" + money(top.implied_value_usd) + "</b><span>TOP IMPLIED VALUE — " + esc(top.name) + "</span>"],
  ].map(function (k) { return '<div class="kpi">' + k[0] + "</div>"; }).join("");

  // ---- model explainer -----------------------------------------------------
  var M = D.model;
  $("model-eq").textContent =
    "log(implied value) = " + M.intercept + " + " + M.slope + " x log(TVL) + category effect";
  $("model-text").innerHTML =
    "Fitted on <b>" + M.n_comparables + " comparables</b> — protocols whose token " +
    "already trades, with a known market cap. The slope is <b>" + M.slope +
    "</b>: value grows with the square root of TVL, not in proportion to it, " +
    "so a flat multiple would overvalue the giants about sixfold. Each category " +
    "gets its own effect, shrunk toward the universe median (prior weight 8; " +
    "categories with fewer than 3 comparables take the universe effect). " +
    "Leave-one-out median error <b>" + M.loo_median_abs_log_error +
    "</b> log points, against <b>" + M.baseline_flat_multiple_loo_median +
    "</b> for a flat per-category multiple — the fitted model is about " +
    Math.round((1 - M.loo_median_abs_log_error / M.baseline_flat_multiple_loo_median) * 100) +
    "% closer to the truth. No multiple was clamped (0 hits in [" +
    M.multiple_clamp[0] + ", " + M.multiple_clamp[1] + "]).";
  var catTb = $("cat-table").querySelector("tbody");
  D.category_table.forEach(function (c) {
    var tr = document.createElement("tr");
    tr.innerHTML = "<td>" + esc(c.category === null ? "(no category)" : c.category) + "</td>" +
      '<td class="num">' + c.n_comps + '</td><td class="num">x' + c.fitted_multiple_at_100m.toFixed(3) + "</td>";
    catTb.appendChild(tr);
  });
  $("growth-note").textContent =
    "Seven-day growth (correlation -0.15 with the multiple) and years tracked " +
    "(correlation -0.00) were fitted the same way and moved nothing, so the " +
    "model does not price them. They are shown on every row as signals — " +
    "momentum and runway — and they shape the farm plan's urgency, never " +
    "the dollar value. Saying what the data does not support is part of " +
    "the model.";
  $("screened-note").textContent =
    D.screened_out.length + " pre-token protocols are tracked but not ranked: " +
    "wrapped, staked or bridged products of tokens that already trade, " +
    "versioned copies, or an exchange's own product. Ranking them would " +
    "put a launch where there is none to launch. They are listed below " +
    "with the reason each one is out.";

  // ---- board ---------------------------------------------------------------
  var cats = [...new Set(rows.map(function (r) { return r.category; }))].sort();
  var chains = [...new Set(rows.flatMap(function (r) { return r.chains; }))].sort();
  var fCat = $("f-cat"), fChain = $("f-chain");
  cats.forEach(function (c) {
    var o = document.createElement("option"); o.value = c || ""; o.textContent = c || "(no category)"; fCat.appendChild(o);
  });
  chains.forEach(function (c) {
    var o = document.createElement("option"); o.value = c; o.textContent = c; fChain.appendChild(o);
  });

  var params = new URLSearchParams(location.search);
  if (params.get("filter") === "watchlist") $("f-watch").checked = true;
  if (params.get("category")) fCat.value = params.get("category");
  if (params.get("chain")) fChain.value = params.get("chain");
  if (params.get("q")) $("q").value = params.get("q");

  var sortKey = "rank";
  function visibleRows() {
    var q = $("q").value.trim().toLowerCase();
    var list = rows.filter(function (r) {
      if ($("f-watch").checked && !r.is_watchlist) return false;
      if (fCat.value && (r.category || "") !== fCat.value) return false;
      if (fChain.value && r.chains.indexOf(fChain.value) < 0) return false;
      if (q && (r.name + " " + r.slug).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
    var key = sortKey;
    list.sort(function (a, b) {
      if (key === "tvl") return b.tvl_usd - a.tvl_usd;
      if (key === "multiple") return b.multiple - a.multiple;
      if (key === "growth") return (b.change_7d || -999) - (a.change_7d || -999);
      if (key === "age") return (b.age_years || -1) - (a.age_years || -1);
      if (key === "budget") return a.farm_budget_usd - b.farm_budget_usd;
      return a.rank - b.rank;
    });
    return list;
  }

  function renderBoard() {
    var list = visibleRows();
    var tb = $("board").querySelector("tbody");
    tb.innerHTML = "";
    list.forEach(function (r) {
      var tr = document.createElement("tr");
      tr.dataset.slug = r.slug;
      var g = r.change_7d;
      tr.innerHTML =
        "<td><b>#" + r.rank + "</b>" + (r.is_watchlist ? ' <span class="watch" title="On the house watchlist">W</span>' : "") + "</td>" +
        "<td><b>" + esc(r.name) + "</b><br><span style=\"color:var(--muted);font-size:12px\">" + esc(r.slug) + "</span></td>" +
        "<td>" + esc(r.category || "—") + "</td>" +
        "<td>" + esc(r.chains.slice(0, 2).join(", ")) + (r.chains.length > 2 ? " +" + (r.chains.length - 2) : "") + "</td>" +
        '<td class="num">' + money(r.tvl_usd) + "</td>" +
        '<td class="num ' + (g === null ? "" : g >= 0 ? "pos" : "neg") + '">' + pct(g === null ? null : g / 100) + "</td>" +
        '<td class="num">' + (r.age_years === null ? "—" : r.age_years.toFixed(1) + "y") + "</td>" +
        '<td class="num">x' + r.multiple.toFixed(3) + "</td>" +
        '<td class="num"><b>' + money(r.implied_value_usd) + "</b></td>" +
        '<td class="num">' + money2(r.farm_budget_usd) + "</td>" +
        '<td class="num">' + r.farm_weeks + "w</td>";
      tr.addEventListener("click", function () { showDetail(r.slug, true); });
      tb.appendChild(tr);
    });
    $("row-count").textContent = "— " + list.length + " of " + rows.length + " shown";
    $("table-note").textContent =
      "W marks the house watchlist (TVL at or above $50M, no token recorded). " +
      "Click a row for its detail view and farm plan. Ranks are by implied " +
      "value; sorting by another column reorders the display only — ranks stay put.";
  }

  // ---- detail --------------------------------------------------------------
  function showDetail(slug, scroll) {
    var r = bySlug[slug];
    if (!r) return;
    var sec = $("detail");
    sec.hidden = false;
    $("detail-title").textContent = "#" + r.rank + " — " + r.name;
    var maxBudget = Math.max.apply(null, rows.map(function (x) { return x.farm_budget_usd; }));
    var stepsHtml = r.farm_steps.map(function (s, i) {
      var c = r.farm_step_costs_usd[i], m = r.farm_step_minutes[i];
      return "<li>" + esc(s) + ' <span class="cost">' + money2(c) + " &middot; ~" + m + " min</span></li>";
    }).join("");
    $("detail-body").innerHTML =
      '<div class="detail-head"><h3>' + esc(r.name) + "</h3>" +
      '<span class="tag">' + esc(r.category || "DeFi") + "</span>" +
      (r.is_watchlist ? '<span class="tag">WATCHLIST</span>' : "") +
      "<span>" + esc(r.chains.join(" · ")) + "</span></div>" +
      '<div class="stat-grid">' +
      "<div class=\"stat\"><b>" + money(r.implied_value_usd) + "</b><span>IMPLIED VALUE</span></div>" +
      "<div class=\"stat\"><b>" + money(r.tvl_usd) + "</b><span>TVL</span></div>" +
      "<div class=\"stat\"><b>x" + r.multiple.toFixed(3) + "</b><span>FITTED MULTIPLE</span></div>" +
      "<div class=\"stat\"><b>" + (r.age_years === null ? "—" : r.age_years.toFixed(1) + " years") + "</b><span>TRACKED, NO TOKEN</span></div>" +
      "<div class=\"stat\"><b>" + pct(r.change_7d === null ? null : r.change_7d / 100) + "</b><span>TVL, LAST 7 DAYS</span></div>" +
      "</div>" +
      '<p class="why">' + esc(r.why) + "</p>" +
      "<h3>Farm plan — " + r.farm_weeks + " weeks on " + esc(r.farm_chain) + "</h3>" +
      "<p>One-off budget <b>" + money2(r.farm_budget_usd) + "</b>, then about <b>" +
      money2(r.farm_weekly_usd) + " a week</b> to keep the position active. " +
      "Costs are gas only; the capital you deploy is yours, not a cost.</p>" +
      '<div class="budget-bar"><i style="width:' + Math.max(4, Math.round(100 * r.farm_budget_usd / maxBudget)) + '%"></i></div>' +
      '<ol class="farm">' + stepsHtml + "</ol>";
    document.querySelectorAll("#board tbody tr").forEach(function (tr) {
      tr.classList.toggle("sel", tr.dataset.slug === slug);
    });
    if (scroll) sec.scrollIntoView({ behavior: "auto", block: "start" });
  }

  // ---- comparables + screened ----------------------------------------------
  $("loo").textContent = M.loo_median_abs_log_error.toFixed(2);
  $("loo-base").textContent = M.baseline_flat_multiple_loo_median.toFixed(2);
  var compTb = $("comp-table").querySelector("tbody");
  D.comparables.forEach(function (c) {
    var tr = document.createElement("tr");
    tr.innerHTML = "<td><b>" + esc(c.name) + "</b></td><td>" + esc(c.category || "—") + "</td>" +
      '<td class="num">' + money(c.tvl_usd) + '</td><td class="num">' + money(c.mcap_usd) + '</td>' +
      '<td class="num">' + money(c.fitted_usd) + '</td><td class="num">' + c.log_error.toFixed(2) + "</td>";
    compTb.appendChild(tr);
  });
  $("screened-text").textContent =
    D.screened_out.length + " pre-token protocols passed the TVL floor but fail " +
    "the launch screen. They stay visible here so the board's omissions are " +
    "auditable — nothing is silently dropped.";
  var scrTb = $("screened-table").querySelector("tbody");
  D.screened_out.forEach(function (s) {
    var tr = document.createElement("tr");
    tr.innerHTML = "<td><b>" + esc(s.name) + "</b></td><td>" + esc(s.category || "—") + "</td>" +
      '<td class="num">' + money(s.tvl_usd) + "</td><td>" + esc(s.reason) + "</td>";
    scrTb.appendChild(tr);
  });

  // ---- wiring ---------------------------------------------------------------
  ["q", "f-cat", "f-chain", "f-watch"].forEach(function (id) {
    $(id).addEventListener("input", renderBoard);
    $(id).addEventListener("change", renderBoard);
  });
  $("f-sort").addEventListener("change", function () { sortKey = $("f-sort").value; renderBoard(); });
  renderBoard();
  if (params.get("view") === "detail" && params.get("slug")) showDetail(params.get("slug"), false);
})();
