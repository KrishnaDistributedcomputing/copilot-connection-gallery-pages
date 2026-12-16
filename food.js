/* Canadian Food & Safety page demo. Calls the live MCP server from the browser with POST JSON-RPC
   (initialize, notifications/initialized, tools/list, tools/call). CSV buttons link to the service's
   GET /api/v1/export.csv endpoint, which returns the same rows as UTF-8 CSV for Excel. */
(function () {
  "use strict";
  var BASE = "https://food-mcp-kvenk.azurewebsites.net";
  var MCP = BASE + "/mcp";
  var nextId = 1, inited = false;
  function $(id) { return document.getElementById(id); }
  function esc(v) { return String(v === null || v === undefined ? "" : v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;"); }
  var cad = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" });
  function money(v) { return v === null || v === undefined ? "–" : cad.format(v); }
  function chg(v) { return v === null || v === undefined ? "–" : (v > 0 ? "+" : "") + v + "%"; }
  function msg(id, t, err) { var e = $(id); if (e) { e.textContent = t || ""; e.className = "msg" + (err ? " error" : ""); } }
  function setStatus(k, t) { var e = $("status"); e.dataset.state = k; e.textContent = t; }
  function clean(o) { var r = {}; Object.keys(o).forEach(function (k) { if (o[k] !== "" && o[k] !== null && o[k] !== undefined) r[k] = o[k]; }); return r; }
  function qs(o) { return new URLSearchParams(clean(o)).toString(); }
  function csvLink(id, params) { var a = $(id); if (a) a.href = BASE + "/api/v1/export.csv?" + qs(params); }
  function table(head, rows) {
    return "<table><thead><tr>" + head.map(function (h) { return "<th" + (h.num ? ' class="num"' : "") + ">" + esc(h.label || h) + "</th>"; }).join("") + "</tr></thead><tbody>" +
      rows.map(function (r) { return "<tr>" + r.map(function (c, i) { return "<td" + (head[i] && head[i].num ? ' class="num"' : "") + ">" + c + "</td>"; }).join("") + "</tr>"; }).join("") + "</tbody></table>";
  }

  async function post(body) {
    var started = performance.now();
    var res = await fetch(MCP, { method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json, text/event-stream" }, body: JSON.stringify(body) });
    var text = await res.text();
    $("console-request").textContent = "POST " + MCP + "\n\n" + JSON.stringify(body, null, 2);
    var pretty = text; try { pretty = JSON.stringify(JSON.parse(text), null, 2); } catch (e) { /* keep */ }
    $("console-response").textContent = pretty.length > 8000 ? pretty.slice(0, 8000) + "\n…" : pretty;
    $("console-meta").textContent = "HTTP " + res.status + " · " + Math.round(performance.now() - started) + " ms";
    if (res.status === 202) return null;
    if (!res.ok) throw new Error("HTTP " + res.status);
    return JSON.parse(text);
  }
  async function ensureInit() {
    if (inited) return;
    setStatus("busy", "Connecting…");
    var r = await post({ jsonrpc: "2.0", id: nextId++, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "food-page-demo", version: "1.0.0" } } });
    await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    inited = true;
    setStatus("ok", "Connected to " + r.result.serverInfo.title + " " + r.result.serverInfo.version);
  }
  async function callTool(name, args) {
    await ensureInit();
    var r = await post({ jsonrpc: "2.0", id: nextId++, method: "tools/call", params: { name: name, arguments: args } });
    if (r.error) throw new Error(r.error.message);
    if (r.result.isError) throw new Error(r.result.content[0].text);
    return r.result.structuredContent;
  }
  async function listTools() {
    await ensureInit();
    var r = await post({ jsonrpc: "2.0", id: nextId++, method: "tools/list" });
    var tools = r.result.tools;
    $("tools-count").textContent = tools.length;
    $("tools").innerHTML = table(["Tool", "Title", "Read-only", "What it does"], tools.map(function (t) {
      return ["<code>" + esc(t.name) + "</code>", esc(t.title), t.annotations && t.annotations.readOnlyHint ? "Yes" : "No", esc(t.description)];
    }));
  }

  function classPill(c) { var n = String(c || "").replace(/\D/g, "").charAt(0); return n ? '<span class="cls c' + n + '">' + esc(c) + "</span>" : "–"; }
  function recallRows(list) {
    return list.map(function (r) {
      return [esc(r.last_updated), '<a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title) + "</a>" + (r.archived ? ' <span class="small">(archived)</span>' : ""),
        esc(r.issue || "–") + (r.allergens && r.allergens.length ? "<br>" + r.allergens.map(function (a) { return '<span class="badge">' + esc(a) + "</span>"; }).join(" ") : ""), esc(r.hazard_type), classPill(r.recall_class)];
    });
  }
  var RH = ["Last updated", "Recall notice", "Issue", "Hazard", "Class"];

  async function recalls(ev) {
    if (ev) ev.preventDefault();
    var a = clean({ query: $("r-q").value.trim(), hazard_type: $("r-hz").value, recall_class: $("r-cl").value, limit: Number($("r-lim").value) });
    csvLink("csv-recalls", Object.assign({ dataset: "recalls" }, a, { limit: 1000 }));
    msg("recalls-msg", "Searching…"); $("recalls").innerHTML = "";
    try {
      var d = await callTool("search_food_recalls", a);
      msg("recalls-msg", d.total_matches + " matching food recalls. Latest update in the data: " + d.latest_update_in_data + ".");
      $("recalls").innerHTML = d.results.length ? table(RH, recallRows(d.results)) : "";
      document.body.dataset.recallRows = d.results.length;
    } catch (e) { msg("recalls-msg", e.message, true); }
  }
  async function allergy(ev) {
    if (ev) ev.preventDefault();
    var a = clean({ allergen: $("a-al").value, days: Number($("a-days").value), limit: 50 });
    csvLink("csv-allergy", Object.assign({ dataset: "allergy_alerts" }, a, { limit: 1000 }));
    msg("allergy-msg", "Loading…"); $("allergy").innerHTML = "";
    try {
      var d = await callTool("recent_allergy_alerts", a);
      var by = Object.keys(d.by_allergen).map(function (k) { return k + " " + d.by_allergen[k]; }).join(", ");
      msg("allergy-msg", d.total_alerts + " allergy alerts updated " + d.window.since + " to " + d.window.until + (by ? " (" + by + ")" : "") + ".");
      $("allergy").innerHTML = d.results.length ? table(RH, recallRows(d.results)) : "";
    } catch (e) { msg("allergy-msg", e.message, true); }
  }
  async function nutrition(ev) {
    if (ev) ev.preventDefault();
    msg("nut-msg", "Searching…"); $("nut").innerHTML = ""; $("nut-detail").hidden = true;
    try {
      var d = await callTool("search_nutrition", { query: $("n-q").value.trim() || "lentils", limit: 10 });
      msg("nut-msg", d.total + " foods in the Canadian Nutrient File. Choose Nutrients to fetch values live from Health Canada.");
      $("nut").innerHTML = d.results.length ? table(["CNF code", "Food", ""], d.results.map(function (f) { return [String(f.food_code), esc(f.food_description), '<button type="button" class="link" data-food="' + f.food_code + '">Nutrients</button>']; })) : "";
    } catch (e) { msg("nut-msg", e.message, true); }
  }
  async function nutrients(code) {
    var box = $("nut-detail"); box.hidden = false; $("nut-body").innerHTML = "Loading…";
    try {
      var d = await callTool("get_food_nutrients", { food_code: Number(code) });
      $("nut-title").textContent = d.food_description + " (per 100 g)";
      $("nut-body").innerHTML = table(["Nutrient", { label: "Per 100 g", num: true }, "Unit"], d.nutrients.map(function (n) { return [esc(n.nutrient), String(n.per_100g), esc(n.unit)]; })) +
        '<p class="small"><a href="' + esc(d.source_url) + '" target="_blank" rel="noopener">Health Canada CNF page for this food</a> · <a href="' + BASE + "/api/v1/export.csv?dataset=nutrients&amp;nutrients=all&amp;food_code=" + d.food_code + '">Download all nutrients for Excel (CSV)</a></p>';
    } catch (e) { $("nut-body").innerHTML = '<p class="msg error">' + esc(e.message) + "</p>"; }
  }
  async function product(ev) {
    if (ev) ev.preventDefault();
    var v = $("p-q").value.trim() || "0068100084245";
    var a = /^\d{8,14}$/.test(v) ? { barcode: v } : { query: v, canada_only: $("p-ca").checked, limit: 3 };
    msg("prod-msg", "Looking up Open Food Facts…"); $("prod").innerHTML = "";
    try {
      var d = await callTool("lookup_product_ingredients", a);
      msg("prod-msg", d.returned ? d.returned + " product(s) shown of " + d.total_matches + "." : d.note);
      $("prod").innerHTML = d.products.map(function (p) {
        var n = p.nutrition_per_100g; var facts = Object.keys(n).filter(function (k) { return n[k] !== null; }).map(function (k) { return esc(k.replace(/_/g, " ")) + " " + esc(n[k]); }).join(" · ");
        return '<div class="detail"><h4>' + esc(p.product_name || "(no name)") + " <span class=\"small\">" + esc(p.brands || "") + " " + esc(p.quantity || "") + "</span></h4>" +
          '<p class="small">Barcode ' + esc(p.barcode) + ' · <a href="' + esc(p.url) + '" target="_blank" rel="noopener">Open Food Facts page</a></p>' +
          "<p><strong>Ingredients:</strong> " + esc(p.ingredients || "not listed") + "</p>" +
          "<p><strong>Allergens:</strong> " + (p.allergens.length ? p.allergens.map(function (x) { return '<span class="badge">' + esc(x) + "</span>"; }).join(" ") : "none listed") + " · <strong>May contain:</strong> " + (esc(p.traces.join(", ")) || "none listed") + "</p>" +
          "<p><strong>Per 100 g:</strong> " + (facts || "not listed") + "</p>" +
          (p.recalls_mentioning_brand.length ? "<p><strong>Canadian recalls that mention this brand</strong> (by brand name only; check each notice):</p><ul>" + p.recalls_mentioning_brand.map(function (r) { return "<li>" + esc(r.last_updated) + ' · <a href="' + esc(r.url) + '" target="_blank" rel="noopener">' + esc(r.title) + "</a></li>"; }).join("") + "</ul>" : "") + "</div>";
      }).join("");
    } catch (e) { msg("prod-msg", e.message, true); }
  }
  var geosLoaded = false;
  async function prices(ev) {
    if (ev) ev.preventDefault();
    var a = clean({ query: $("pr-q").value.trim(), geography: $("pr-geo").value, limit: 120 });
    csvLink("csv-prices", Object.assign({ dataset: "prices" }, a, { limit: 1000 }));
    msg("prices-msg", "Loading…"); $("prices").innerHTML = "";
    try {
      var d = await callTool("search_food_prices", a);
      if (!geosLoaded) { $("pr-geo").innerHTML = d.geographies.map(function (g) { return "<option" + (g === (a.geography || "Canada") ? " selected" : "") + ">" + esc(g) + "</option>"; }).join(""); geosLoaded = true; }
      msg("prices-msg", d.total_matches + " products. Latest month in the data: " + d.latest_month_in_data + ". Average retail prices in Canadian dollars.");
      $("prices").innerHTML = d.results.length ? table(["Product", "Place", "Month", { label: "Price", num: true }, { label: "vs last month", num: true }, { label: "vs 12 months", num: true }, ""], d.results.map(function (p) {
        return [esc(p.product), esc(p.geography), esc(p.month), money(p.price_cad), chg(p.change_vs_previous_month_pct), chg(p.change_vs_12_months_pct), '<button type="button" class="link" data-trend="' + esc(p.product) + '">Trend</button>'];
      })) : "";
    } catch (e) { msg("prices-msg", e.message, true); }
  }
  function sparkline(series) {
    var pts = series.filter(function (p) { return p.price_cad !== null; });
    if (pts.length < 2) return "";
    var w = 640, h = 160, pad = 28;
    var ys = pts.map(function (p) { return p.price_cad; }); var lo = Math.min.apply(null, ys), hi = Math.max.apply(null, ys); if (hi === lo) hi = lo + 1;
    var xy = pts.map(function (p, i) { return [pad + i * (w - 2 * pad) / (pts.length - 1), h - pad - (p.price_cad - lo) * (h - 2 * pad) / (hi - lo)]; });
    return '<svg class="trend" viewBox="0 0 ' + w + " " + h + '" role="img" aria-label="Price trend from ' + esc(pts[0].month) + " to " + esc(pts[pts.length - 1].month) + '">' +
      '<polyline fill="none" stroke="#01675a" stroke-width="3" points="' + xy.map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ") + '"/>' +
      '<circle cx="' + xy[xy.length - 1][0].toFixed(1) + '" cy="' + xy[xy.length - 1][1].toFixed(1) + '" r="5" fill="#c39f65"/>' +
      '<text x="' + pad + '" y="16" font-size="13" fill="#12324a">' + esc(money(hi)) + " high</text>" +
      '<text x="' + pad + '" y="' + (h - 6) + '" font-size="13" fill="#12324a">' + esc(pts[0].month) + "</text>" +
      '<text x="' + (w - pad) + '" y="' + (h - 6) + '" font-size="13" fill="#12324a" text-anchor="end">' + esc(pts[pts.length - 1].month) + "</text></svg>";
  }
  async function trend(product) {
    var box = $("trend-box"); box.hidden = false; $("trend-body").innerHTML = "Loading…";
    var geo = $("pr-geo").value || "Canada";
    try {
      var d = await callTool("food_price_trends", { product: product, geography: geo, months: 36 });
      $("trend-title").textContent = d.product + ", " + d.geography;
      $("trend-body").innerHTML = "<p>Latest " + esc(d.latest_month) + ": <strong>" + money(d.latest_price_cad) + "</strong> · 12-month change " + chg(d.change_vs_12_months_pct) + " · low " + money(d.lowest.price_cad) + " (" + esc(d.lowest.month) + ") · high " + money(d.highest.price_cad) + " (" + esc(d.highest.month) + ")</p>" + sparkline(d.series) +
        '<p class="small"><a href="' + BASE + "/api/v1/export.csv?" + qs({ dataset: "price_history", product: d.product, geography: d.geography }) + '">Download the full monthly history for Excel (CSV)</a></p>';
    } catch (e) { $("trend-body").innerHTML = '<p class="msg error">' + esc(e.message) + "</p>"; }
  }

  document.addEventListener("click", function (e) {
    var t = e.target;
    if (t.dataset && t.dataset.food) nutrients(t.dataset.food);
    if (t.dataset && t.dataset.trend) trend(t.dataset.trend);
  });
  $("recalls-form").addEventListener("submit", recalls);
  $("allergy-form").addEventListener("submit", allergy);
  $("nut-form").addEventListener("submit", nutrition);
  $("prod-form").addEventListener("submit", product);
  $("prices-form").addEventListener("submit", prices);

  (async function start() {
    try {
      await listTools();
      await Promise.all([recalls(), allergy(), prices()]);
      var info = await callTool("get_dataset_info", {});
      $("info").textContent = "Data: " + info.recalls.food_recall_records.toLocaleString("en-CA") + " food recall records (latest update " + info.recalls.latest_update + "), " + info.prices.products + " food prices from " + info.prices.first_month + " to " + info.prices.latest_month + ", " + info.nutrition.cnf_foods.toLocaleString("en-CA") + " Canadian Nutrient File foods. Snapshot taken " + info.data_fetched_at.slice(0, 10) + ".";
    } catch (e) { setStatus("error", "Could not reach the service: " + e.message); }
    document.body.dataset.demoReady = "true";
  })();
})();
