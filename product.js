/* Product page demo (CRA Charity & Tax or Restaurant Inspections).
   Calls the page's live MCP server from the browser with POST JSON-RPC
   (initialize, notifications/initialized, tools/list, tools/call) and can
   save the current results as a CSV file for Excel. */
(function () {
  "use strict";

  var SERVERS = {
    cra: { label: "CRA Charity & Tax", url: "https://cra-tax-mcp-kvenk.azurewebsites.net/api/mcp" },
    restaurant: { label: "Restaurant Inspections", url: "https://restaurant-inspections-mcp-kvenk.azurewebsites.net/mcp" }
  };

  var product = document.body.dataset.product;
  var server = SERVERS[product];
  var s = { initialized: false, sessionId: null, protocolVersion: null };
  var nextId = 1;
  var last = {}; // last data per result area, used for CSV export

  function $(id) { return document.getElementById(id); }
  function esc(v) {
    return String(v === null || v === undefined ? "" : v)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  var cad = new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 });
  var num = new Intl.NumberFormat("en-CA");
  function money(v) { return (v === null || v === undefined || v === "") ? "–" : cad.format(v); }
  function int(v) { return (v === null || v === undefined || v === "") ? "–" : num.format(v); }
  function friendly(e) { return e && e.message ? e.message : String(e); }

  function setStatus(kind, text) {
    var el = $("status");
    el.dataset.state = kind;
    el.textContent = text;
  }
  function msg(id, text, isError) {
    var el = $(id);
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (isError ? " error" : "");
  }

  /* ---------------- MCP client ---------------- */
  function showConsole(request, responseText, meta) {
    $("console-request").textContent = "POST " + server.url + "\n\n" + JSON.stringify(request, null, 2);
    var pretty = responseText;
    try { pretty = JSON.stringify(JSON.parse(responseText), null, 2); } catch (e) { /* keep raw */ }
    $("console-response").textContent = pretty;
    $("console-meta").textContent = meta || "";
  }

  function parseSse(text) {
    var messages = [], dataLines = [];
    function flush() {
      if (!dataLines.length) return;
      var data = dataLines.join("\n");
      dataLines = [];
      try { messages.push(JSON.parse(data)); } catch (e) { /* ignore */ }
    }
    text.split(/\r?\n/).forEach(function (line) {
      if (line === "") { flush(); return; }
      if (line.indexOf("data:") === 0) dataLines.push(line.slice(5).replace(/^ /, ""));
    });
    flush();
    return messages;
  }

  async function readRpcResponse(res, id) {
    var text = await res.text();
    var ct = (res.headers.get("content-type") || "").toLowerCase();
    function fromSse() {
      var msgs = parseSse(text);
      var match = msgs.filter(function (m) { return m && m.id === id; })[0] || msgs[0];
      return match ? { json: match, text: JSON.stringify(match), sse: true } : null;
    }
    if (ct.indexOf("text/event-stream") !== -1) return fromSse() || { json: null, text: text, sse: true };
    if (!text) return { json: null, text: "", sse: false };
    try { return { json: JSON.parse(text), text: text, sse: false }; }
    catch (e) {
      if (/^(event:|data:)/m.test(text)) { var r = fromSse(); if (r) return r; }
      return { json: null, text: text, sse: false, parseError: true };
    }
  }

  async function rpc(method, params, isNotification) {
    var body = { jsonrpc: "2.0", method: method };
    if (!isNotification) body.id = nextId++;
    if (params !== undefined) body.params = params;
    var headers = { "Content-Type": "application/json", "Accept": "application/json, text/event-stream" };
    if (s.sessionId) headers["Mcp-Session-Id"] = s.sessionId;
    if (s.protocolVersion) headers["MCP-Protocol-Version"] = s.protocolVersion;
    var started = performance.now();
    var res;
    try {
      res = await fetch(server.url, { method: "POST", headers: headers, body: JSON.stringify(body) });
    } catch (e) {
      showConsole(body, "Network error: " + e.message, "request failed");
      throw new Error("Could not reach the " + server.label + " MCP service (" + e.message + ").");
    }
    var sid = res.headers.get("mcp-session-id");
    if (sid) s.sessionId = sid;
    var ms = Math.round(performance.now() - started);
    if (isNotification) {
      showConsole(body, "(no body: notifications are acknowledged with HTTP " + res.status + ")", "HTTP " + res.status + " · " + ms + " ms");
      return null;
    }
    var parsed = await readRpcResponse(res, body.id);
    showConsole(body, parsed.text || "(empty response)", "HTTP " + res.status + " · " + ms + " ms" + (parsed.sse ? " · SSE stream" : ""));
    if (parsed.parseError || (!parsed.json && res.status !== 202)) {
      throw new Error("The server returned HTTP " + res.status + " with a response that is not JSON: " + parsed.text.slice(0, 200));
    }
    if (!res.ok) {
      var detail = parsed.json && (parsed.json.error && parsed.json.error.message || parsed.json.error);
      throw new Error("The server returned HTTP " + res.status + (detail ? ": " + detail : "") + ".");
    }
    if (parsed.json && parsed.json.error) throw new Error("JSON-RPC error " + parsed.json.error.code + ": " + parsed.json.error.message);
    return parsed.json ? parsed.json.result : null;
  }

  async function ensureInit() {
    if (s.initialized) return;
    setStatus("busy", "Connecting…");
    var result = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "copilot-connection-gallery-pages", version: "1.1.0" } });
    s.protocolVersion = (result && result.protocolVersion) || "2025-06-18";
    try { await rpc("notifications/initialized", undefined, true); } catch (e) { /* optional */ }
    s.initialized = true;
  }

  async function listTools() {
    await ensureInit();
    var result = await rpc("tools/list", {});
    var tools = (result && result.tools) || [];
    $("tools-count").textContent = tools.length;
    $("tools").innerHTML = tools.map(function (t) {
      var props = (t.inputSchema && t.inputSchema.properties) || {};
      var req = (t.inputSchema && t.inputSchema.required) || [];
      var args = Object.keys(props).map(function (k) { return k + (req.indexOf(k) !== -1 ? "*" : ""); }).join(", ");
      var ro = t.annotations && t.annotations.readOnlyHint ? " · read-only" : "";
      return '<div class="tool"><span class="name">' + esc(t.name) + "</span>" + (t.title ? " · " + esc(t.title) : "") + esc(ro) +
        "<div>" + esc(t.description || "") + "</div>" +
        '<div class="small">Arguments: ' + (args ? esc(args) : "none") + (req.length ? " (* required)" : "") + "</div></div>";
    }).join("") || "<p>No tools returned.</p>";
    return tools;
  }

  async function callTool(name, args) {
    await ensureInit();
    var result = await rpc("tools/call", { name: name, arguments: args || {} });
    var text = result && result.content && result.content[0] && result.content[0].text;
    var data = null;
    if (result && result.structuredContent) data = result.structuredContent;
    else if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
    if (result && result.isError) throw new Error(server.label + " returned an error: " + (text || "unknown error"));
    return data || {};
  }

  /* ---------------- rendering ---------------- */
  function table(headers, rows) {
    var h = headers.map(function (x) { return "<th" + (x.num ? ' class="num"' : "") + ">" + esc(x.label !== undefined ? x.label : x) + "</th>"; }).join("");
    var b = rows.map(function (r) {
      return "<tr>" + r.map(function (c, i) {
        var isNum = headers[i] && headers[i].num;
        return "<td" + (isNum ? ' class="num"' : "") + ">" + (c && c.html !== undefined ? c.html : esc(c)) + "</td>";
      }).join("") + "</tr>";
    }).join("");
    return "<table><thead><tr>" + h + "</tr></thead><tbody>" + b + "</tbody></table>";
  }
  function statusBadge(status) {
    var cls = status === "Pass" ? "" : status === "Closed" ? " bad" : " warn";
    return { html: '<span class="badge' + cls + '">' + esc(status || "–") + "</span>" };
  }
  function linkButton(label, attr, value) {
    return { html: '<button type="button" class="link" ' + attr + '="' + esc(value) + '">' + esc(label) + "</button>" };
  }

  /* ---------------- CSV for Excel ---------------- */
  function csvCell(v) {
    if (v === null || v === undefined) return "";
    if (typeof v === "object") v = JSON.stringify(v);
    var t = String(v);
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }
  function toCsv(headers, rows) {
    var lines = [headers.map(csvCell).join(",")];
    rows.forEach(function (r) { lines.push(r.map(csvCell).join(",")); });
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }
  function downloadCsv(filename, headers, rows) {
    var blob = new Blob([toCsv(headers, rows)], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
  }
  function slug(t) { return String(t || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "results"; }
  function enable(id, on) { var b = $(id); if (b) b.disabled = !on; }

  /* ======================= CRA ======================= */
  function craSearchArgs(limit) {
    var args = { limit: limit };
    var q = $("query").value.trim();
    var p = $("province").value;
    if (q) args.query = q;
    if (p) args.province = p;
    return args;
  }

  async function craSearch(ev) {
    if (ev) ev.preventDefault();
    var limit = parseInt($("limit").value, 10) || 10;
    msg("search-msg", "Searching…");
    $("results").innerHTML = "";
    enable("csv-search", false);
    try {
      var d = await callTool("search_charities", craSearchArgs(limit));
      var rows = d.results || [];
      last.search = { args: craSearchArgs(limit), rows: rows };
      msg("search-msg", rows.length ? int(d.total) + " matching charities; showing " + rows.length + ". Select a charity to open its record." : "No charities matched.");
      $("results").innerHTML = rows.length ? table(
        ["Charity", "Business number", "Location", "Category", { label: "Total revenue", num: true }, ""],
        rows.map(function (c) {
          return [c.name, c.bn, [c.city, c.province].filter(Boolean).join(", "), c.category, money(c.totalRevenue), linkButton("Open", "data-cra-open", c.bn)];
        })) : "";
      enable("csv-search", rows.length > 0);
      setStatus("ok", "Connected · live results");
      return rows;
    } catch (e) {
      msg("search-msg", friendly(e), true);
      setStatus("error", "Error");
      return [];
    }
  }

  async function craCsvSearch() {
    var btn = $("csv-search");
    btn.disabled = true;
    $("csv-search-msg").textContent = "Preparing CSV from the live service…";
    try {
      var args = craSearchArgs(50);
      var d = await callTool("search_charities", args);
      var rows = d.results || [];
      downloadCsv("cra-charities-" + slug(args.query || args.province || "all") + ".csv",
        ["Business number", "Charity name", "City", "Province", "Designation", "Category", "Fiscal period end", "Total revenue (CAD)", "Total expenditures (CAD)", "Total assets (CAD)", "CRA listing URL"],
        rows.map(function (c) { return [c.bn, c.name, c.city, c.province, c.designation, c.category, c.fiscalPeriodEnd, c.totalRevenue, c.totalExpenditures, c.totalAssets, c.craListingUrl]; }));
      $("csv-search-msg").textContent = "Downloaded " + rows.length + " of " + int(d.total) + " matching charities as CSV.";
    } catch (e) {
      $("csv-search-msg").textContent = "CSV download failed: " + friendly(e);
    }
    btn.disabled = false;
  }

  async function craOpen(bn) {
    var box = $("detail");
    box.hidden = false;
    $("detail-title").textContent = "Loading charity " + bn + "…";
    $("detail-body").innerHTML = "";
    enable("csv-detail", false);
    try {
      var d = await callTool("get_charity", { bn: bn });
      last.detail = d;
      $("detail-title").textContent = d.name || bn;
      var f = d.financials || {};
      var fin = Object.keys(f).map(function (k) { return f[k]; }).filter(function (x) { return x && x.amount !== null && x.amount !== undefined; });
      var a = d.address || {};
      var html = '<dl class="kv">' +
        "<dt>Business number</dt><dd>" + esc(d.bn) + "</dd>" +
        "<dt>Address</dt><dd>" + esc(d.address ? [a.line, a.city, a.province, a.postalCode].filter(Boolean).join(", ") : [d.city, d.province].join(", ")) + "</dd>" +
        "<dt>Designation</dt><dd>" + esc(d.designation) + "</dd>" +
        "<dt>Category</dt><dd>" + esc(d.category) + "</dd>" +
        "<dt>Fiscal period end</dt><dd>" + esc(d.fiscalPeriodEnd) + "</dd>" +
        "<dt>Total revenue</dt><dd>" + esc(money(d.totalRevenue)) + "</dd>" +
        "<dt>Total expenditures</dt><dd>" + esc(money(d.totalExpenditures)) + "</dd>" +
        "<dt>Total assets</dt><dd>" + esc(money(d.totalAssets)) + "</dd>" +
        "</dl>";
      if (d.craListingUrl) html += '<p class="small"><a href="' + esc(d.craListingUrl) + '" target="_blank" rel="noopener">View on the CRA charity listing</a></p>';
      if (fin.length) html += "<h4>Latest T3010 financial lines</h4>" + table(["Line", "Description", { label: "Amount", num: true }], fin.map(function (x) { return [x.line, x.label, money(x.amount)]; }));
      if (Array.isArray(d.programs) && d.programs.length) {
        html += "<h4>Programs</h4><ul>" + d.programs.map(function (p) { return "<li><strong>" + esc(p.type || "Program") + ":</strong> " + esc(p.description || "") + "</li>"; }).join("") + "</ul>";
      }
      $("detail-body").innerHTML = html;
      enable("csv-detail", true);
      box.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return d;
    } catch (e) {
      $("detail-title").textContent = "Could not open charity";
      $("detail-body").innerHTML = '<p class="msg error">' + esc(friendly(e)) + "</p>";
      return null;
    }
  }

  function craCsvDetail() {
    var d = last.detail;
    if (!d) return;
    var a = d.address || {};
    var rows = [
      ["Identification", "", "Business number", d.bn],
      ["Identification", "", "Charity name", d.name],
      ["Identification", "", "Address", [a.line, a.city, a.province, a.postalCode].filter(Boolean).join(", ")],
      ["Identification", "", "Designation", d.designation],
      ["Identification", "", "Category", d.category],
      ["Identification", "", "Fiscal period end", d.fiscalPeriodEnd]
    ];
    var f = d.financials || {};
    Object.keys(f).forEach(function (k) {
      var x = f[k];
      if (x && x.amount !== null && x.amount !== undefined) rows.push(["T3010 financial line", x.line, x.label, x.amount]);
    });
    (d.programs || []).forEach(function (p) { rows.push(["Program", "", p.type || "Program", p.description || ""]); });
    downloadCsv("cra-charity-" + slug(d.bn) + ".csv", ["Section", "Line", "Field", "Value"], rows);
  }

  async function craTotals(ev) {
    if (ev) ev.preventDefault();
    var g = $("groupby").value;
    msg("totals-msg", "Loading totals…");
    $("totals").innerHTML = "";
    enable("csv-totals", false);
    try {
      var d = await callTool("charity_totals", { groupBy: g });
      var groups = d.groups || [];
      last.totals = { groupBy: g, groups: groups };
      msg("totals-msg", groups.length + " groups.");
      $("totals").innerHTML = table(
        [g.charAt(0).toUpperCase() + g.slice(1), { label: "Charities", num: true }, { label: "Total revenue", num: true }, { label: "Total expenditures", num: true }, { label: "Total assets", num: true }],
        groups.map(function (x) { return [x.group, int(x.charities), money(x.totalRevenue), money(x.totalExpenditures), money(x.totalAssets)]; }));
      enable("csv-totals", groups.length > 0);
      return groups;
    } catch (e) {
      msg("totals-msg", friendly(e), true);
      return [];
    }
  }

  function craCsvTotals() {
    var t = last.totals;
    if (!t) return;
    downloadCsv("cra-charity-totals-by-" + slug(t.groupBy) + ".csv",
      [t.groupBy.charAt(0).toUpperCase() + t.groupBy.slice(1), "Charities", "Charities with financials", "Total revenue (CAD)", "Receipted gifts (CAD)", "Total expenditures (CAD)", "Total assets (CAD)"],
      t.groups.map(function (x) { return [x.group, x.charities, x.withFinancials, x.totalRevenue, x.receiptedGifts, x.totalExpenditures, x.totalAssets]; }));
  }

  async function craGst(ev) {
    if (ev) ev.preventDefault();
    var b = $("gst-breakdown").value;
    msg("gst-msg", "Loading GST/HST table…");
    $("gst").innerHTML = "";
    enable("csv-gst", false);
    try {
      var d = await callTool("gst_hst_stats", { breakdown: b, measure: "summary_2024" });
      var cols = d.columns || [], rows = d.rows || [];
      last.gst = { breakdown: b, data: d };
      msg("gst-msg", d.title || "");
      var first = b === "sector" ? "Sector" : b === "legal_entity" ? "Legal entity" : "Jurisdiction";
      $("gst").innerHTML = table(
        [first].concat(cols.map(function (c) { return { label: c, num: true }; })),
        rows.map(function (row) { return [row.label].concat(cols.map(function (c) { return int(row.values ? row.values[c] : null); })); }));
      enable("csv-gst", rows.length > 0);
      return rows;
    } catch (e) {
      msg("gst-msg", friendly(e), true);
      return [];
    }
  }

  function craCsvGst() {
    var g = last.gst;
    if (!g) return;
    var cols = g.data.columns || [];
    var first = g.breakdown === "sector" ? "Sector" : g.breakdown === "legal_entity" ? "Legal entity" : "Jurisdiction";
    downloadCsv("cra-gst-hst-2024-by-" + slug(g.breakdown) + ".csv", [first].concat(cols),
      (g.data.rows || []).map(function (row) { return [row.label].concat(cols.map(function (c) { return row.values ? row.values[c] : ""; })); }));
  }

  /* ======================= Restaurant ======================= */
  function restSearchArgs(limit) {
    var args = { limit: limit };
    var q = $("query").value.trim();
    var st = $("status-filter").value;
    if (q) args.query = q;
    if (st) args.status = st;
    return args;
  }

  async function restSearch(ev) {
    if (ev) ev.preventDefault();
    var limit = parseInt($("limit").value, 10) || 10;
    msg("search-msg", "Searching…");
    $("results").innerHTML = "";
    enable("csv-search", false);
    try {
      var d = await callTool("search_establishments", restSearchArgs(limit));
      var rows = d.results || [];
      last.search = { rows: rows };
      msg("search-msg", rows.length ? int(d.total_matches) + " matching establishments; showing " + rows.length + ". Select one to see its inspection history." : "No establishments matched.");
      $("results").innerHTML = rows.length ? table(
        ["Establishment", "Address", "Latest status", "Latest inspection", { label: "Infractions", num: true }, ""],
        rows.map(function (x) { return [x.name, x.address, statusBadge(x.latest_status), x.latest_inspection_date || "–", int(x.latest_infraction_count), linkButton("History", "data-rest-open", x.establishment_id)]; })) : "";
      enable("csv-search", rows.length > 0);
      setStatus("ok", "Connected · live results");
      return rows;
    } catch (e) {
      msg("search-msg", friendly(e), true);
      setStatus("error", "Error");
      return [];
    }
  }

  var SEARCH_HEADERS = ["Establishment ID", "Establishment", "Address", "Postal code", "Latest status", "Latest inspection date", "Infractions at latest inspection", "Inspections on record", "Latitude", "Longitude"];
  function searchRow(x) { return [x.establishment_id, x.name, x.address, x.postal_code, x.latest_status, x.latest_inspection_date, x.latest_infraction_count, x.inspections_on_record, x.latitude, x.longitude]; }

  async function restCsvSearch() {
    var btn = $("csv-search");
    btn.disabled = true;
    $("csv-search-msg").textContent = "Preparing CSV from the live service…";
    try {
      var args = restSearchArgs(50);
      var d = await callTool("search_establishments", args);
      var rows = d.results || [];
      downloadCsv("restaurant-inspections-" + slug(args.query || args.status || "all") + ".csv", SEARCH_HEADERS, rows.map(searchRow));
      $("csv-search-msg").textContent = "Downloaded " + rows.length + " of " + int(d.total_matches) + " matching establishments as CSV.";
    } catch (e) {
      $("csv-search-msg").textContent = "CSV download failed: " + friendly(e);
    }
    btn.disabled = false;
  }

  async function restOpen(id) {
    var box = $("detail");
    box.hidden = false;
    $("detail-title").textContent = "Loading inspection history…";
    $("detail-body").innerHTML = "";
    enable("csv-detail", false);
    try {
      var d = await callTool("get_inspection_history", { establishment_id: id, limit: 50 });
      if (d.found === false) throw new Error("No establishment found with id " + id + ".");
      last.detail = d;
      var e = d.establishment || {};
      $("detail-title").textContent = e.name || id;
      var counts = d.status_counts || {};
      var html = '<dl class="kv">' +
        "<dt>Address</dt><dd>" + esc(e.address) + "</dd>" +
        "<dt>Latest status</dt><dd>" + statusBadge(e.latest_status).html + " on " + esc(e.latest_inspection_date) + "</dd>" +
        "<dt>Inspections on record</dt><dd>" + esc(int(e.inspections_on_record)) + " (" +
          Object.keys(counts).map(function (k) { return esc(k) + ": " + esc(counts[k]); }).join(", ") + ")</dd>" +
        "</dl><h4>Inspection history (newest first)</h4>";
      var insps = d.inspections || [];
      html += insps.map(function (i) {
        var inf = (i.infractions || []).map(function (x) {
          return "<li>" + esc(x.detail) + ' <span class="small">(' + esc(x.severity || "n/a") + (x.amount_fined ? ", fined " + esc(money(x.amount_fined)) : "") + ")</span></li>";
        }).join("");
        return '<div class="insp"><strong>' + esc(i.date) + "</strong> " + statusBadge(i.status).html +
          " · " + esc(i.infraction_count) + " infraction(s)" + (i.observation ? '<div class="small">' + esc(i.observation) + "</div>" : "") +
          (inf ? "<ul>" + inf + "</ul>" : "") + "</div>";
      }).join("") || "<p>No inspections on record.</p>";
      if (insps.length < (e.inspections_on_record || 0)) html += '<p class="small">Showing the ' + insps.length + " most recent inspections.</p>";
      if (d.attribution) html += '<p class="small">' + esc(d.attribution) + "</p>";
      $("detail-body").innerHTML = html;
      enable("csv-detail", insps.length > 0);
      box.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return d;
    } catch (err) {
      $("detail-title").textContent = "Could not load inspection history";
      $("detail-body").innerHTML = '<p class="msg error">' + esc(friendly(err)) + "</p>";
      return null;
    }
  }

  function restCsvDetail() {
    var d = last.detail;
    if (!d) return;
    var e = d.establishment || {};
    var rows = [];
    (d.inspections || []).forEach(function (i) {
      var inf = i.infractions || [];
      if (!inf.length) rows.push([e.establishment_id, e.name, e.address, i.date, i.status, i.infraction_count, "", "", "", "", "", ""]);
      inf.forEach(function (x) {
        rows.push([e.establishment_id, e.name, e.address, i.date, i.status, i.infraction_count, x.detail, x.category, x.severity, x.outcome, x.outcome_date, x.amount_fined]);
      });
    });
    downloadCsv("restaurant-inspection-history-" + slug(e.name) + ".csv",
      ["Establishment ID", "Establishment", "Address", "Inspection date", "Inspection status", "Infractions at inspection", "Infraction", "Infraction category", "Severity", "Court outcome", "Outcome date", "Amount fined (CAD)"], rows);
  }

  function enfArgs(limit) {
    return { status: $("enf-status").value, days: parseInt($("enf-days").value, 10) || 30, limit: limit };
  }

  async function restEnf(ev) {
    if (ev) ev.preventDefault();
    msg("enf-msg", "Loading…");
    $("enf").innerHTML = "";
    enable("csv-enf", false);
    try {
      var d = await callTool("list_recent_enforcement", enfArgs(15));
      var rows = d.results || [];
      last.enf = { rows: rows };
      msg("enf-msg", int(d.total_matches) + " inspections with " + (d.statuses || []).join(" or ") + " from " + d.from + " to " + d.to + "; showing " + rows.length + ".");
      $("enf").innerHTML = rows.length ? table(
        ["Date", "Establishment", "Address", "Status", { label: "Infractions", num: true }, ""],
        rows.map(function (x) { return [x.inspection_date, x.name, x.address, statusBadge(x.status), int(x.infraction_count), linkButton("History", "data-rest-open", x.establishment_id)]; })) : "";
      enable("csv-enf", rows.length > 0);
      return rows;
    } catch (e) {
      msg("enf-msg", friendly(e), true);
      return [];
    }
  }

  async function restCsvEnf() {
    var btn = $("csv-enf");
    btn.disabled = true;
    try {
      var d = await callTool("list_recent_enforcement", enfArgs(200));
      var rows = d.results || [];
      downloadCsv("restaurant-recent-enforcement-" + slug($("enf-status").value) + "-" + $("enf-days").value + "d.csv",
        ["Inspection date", "Establishment ID", "Establishment", "Address", "Status", "Infraction count", "Crucial", "Significant", "Minor", "Top infractions"],
        rows.map(function (x) {
          var sc = x.severity_counts || {};
          return [x.inspection_date, x.establishment_id, x.name, x.address, x.status, x.infraction_count, sc["C - Crucial"] || 0, sc["S - Significant"] || 0, sc["M - Minor"] || 0,
            (x.top_infractions || []).map(function (t) { return t.detail + " (" + t.severity + ")"; }).join("; ")];
        }));
      msg("enf-msg", "Downloaded " + rows.length + " of " + int(d.total_matches) + " enforcement inspections as CSV.");
    } catch (e) {
      msg("enf-msg", "CSV download failed: " + friendly(e), true);
    }
    btn.disabled = false;
  }

  async function restInfo() {
    try {
      var d = await callTool("get_dataset_info", {});
      $("info").textContent = "Dataset: " + int(d.establishments) + " establishments, " + int(d.inspections) + " inspections from " + d.earliest_inspection_date + " to " + d.latest_inspection_date + ". Source: DineSafe, Toronto Public Health.";
    } catch (e) { $("info").textContent = ""; }
  }


  /* ============ Pro preview (free during preview) ============ */
  function pct(v) { return v === null || v === undefined ? "–" : v + "%"; }

  async function craDd(ev) {
    if (ev) ev.preventDefault();
    var bn = $("dd-bn").value.trim();
    msg("dd-msg", "Building the report…");
    $("dd-out").innerHTML = "";
    enable("csv-dd", false);
    try {
      var d = await callTool("charity_due_diligence", { bn: bn });
      last.dd = d;
      var lp = d.listPresence || {};
      var html = "<p><strong>" + esc(d.name) + "</strong> · " + esc(d.bn) + " · In the CRA lists: " +
        Object.keys(lp).map(function (y) { return y + " " + (lp[y] ? "yes" : "no"); }).join(", ") +
        ' · <a href="' + esc(d.craListingUrl) + '">CRA charity listing</a></p>';
      html += '<div class="tablewrap">' + table(["List", "Fiscal period end", { label: "Total revenue", num: true }, { label: "Total expenditures", num: true }, { label: "Programs share", num: true }, { label: "Management share", num: true }, { label: "Fundraising share", num: true }],
        (d.trend || []).map(function (t) { return [t.listYear, t.fiscalPeriodEnd || (t.inList ? "no return" : "not in list"), money(t.totalRevenue), money(t.totalExpenditures), pct(t.programsShareOfExpendituresPct), pct(t.managementShareOfExpendituresPct), pct(t.fundraisingShareOfExpendituresPct)]; })) + "</div>";
      html += "<h4>Observations</h4>" + ((d.observations || []).length ? "<ul>" + d.observations.map(function (o) { return "<li>" + esc(o.text) + "</li>"; }).join("") + "</ul>" : "<p>No observations met the thresholds.</p>");
      if ((d.listChanges || []).length) html += "<h4>Changes between lists</h4><ul>" + d.listChanges.map(function (c) { return "<li>" + esc(c.text) + "</li>"; }).join("") + "</ul>";
      html += '<p class="small">' + esc(d.method) + "</p>";
      $("dd-out").innerHTML = html;
      msg("dd-msg", "Report built from the CRA 2023, 2024 and 2025 Lists of charities.");
      enable("csv-dd", true);
    } catch (e) { msg("dd-msg", friendly(e), true); }
  }
  function craCsvDd() {
    var d = last.dd; if (!d) return;
    var cols = ["listYear", "inList", "fiscalPeriodEnd", "totalRevenue", "receiptedGifts", "governmentRevenue", "totalExpenditures", "charitableProgramsExpenditures", "managementAndAdministration", "fundraisingExpenditures", "compensation", "totalAssets", "totalLiabilities", "programsShareOfExpendituresPct", "managementShareOfExpendituresPct", "fundraisingShareOfExpendituresPct"];
    downloadCsv("due-diligence-" + d.bn + ".csv", ["bn", "name"].concat(cols), (d.trend || []).map(function (t) { return [d.bn, d.name].concat(cols.map(function (c) { return t[c]; })); }));
  }

  async function craExport(ev) {
    if (ev) ev.preventDefault();
    var args = { sort: "revenue", limit: parseInt($("ex-limit").value, 10) || 250, format: "csv" };
    if ($("ex-query").value.trim()) args.query = $("ex-query").value.trim();
    if ($("ex-province").value) args.province = $("ex-province").value;
    msg("ex-msg", "Exporting…");
    try {
      var d = await callTool("export_charities", args);
      var blob = new Blob(["\uFEFF" + d.csv], { type: "text/csv;charset=utf-8" });
      var url = URL.createObjectURL(blob);
      var a = document.createElement("a"); a.href = url; a.download = "cra-charities-" + slug((args.query || "") + " " + (args.province || "")) + ".csv";
      document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 1000);
      msg("ex-msg", "Saved " + int(d.exported) + " of " + int(d.totalMatches) + " matching charities as CSV" + (d.truncated ? " (more rows are available with a higher limit or offset)." : "."));
      var q = new URLSearchParams(); Object.keys(args).forEach(function (k) { if (k !== "format") q.set(k === "query" ? "q" : k, args[k]); });
      $("ex-url").textContent = "https://cra-tax-mcp-kvenk.azurewebsites.net/api/v1/export.csv?" + q.toString();
    } catch (e) { msg("ex-msg", friendly(e), true); }
  }

  async function craWatch(ev) {
    if (ev) ev.preventDefault();
    var bns = $("wl-bns").value.split(/[\s,;]+/).filter(Boolean);
    var args = { bns: bns };
    if ($("wl-since").value) args.since = $("wl-since").value;
    msg("wl-msg", "Checking…");
    $("wl-out").innerHTML = "";
    try {
      var d = await callTool("charity_watchlist_changes", args);
      last.wl = d;
      $("wl-out").innerHTML = table(["Charity", "In 2023 / 2024 / 2025 lists", "What changed"], (d.charities || []).map(function (c) {
        if (!c.found) return [c.input, "not found", c.message];
        var lp = c.listPresence;
        return [c.name + " (" + c.bn + ")", [lp[2023], lp[2024], lp[2025]].map(function (x) { return x ? "yes" : "no"; }).join(" / "), { html: (c.alerts.length ? "<ul>" + c.alerts.map(function (a) { return "<li>" + esc(a) + "</li>"; }).join("") + "</ul>" : "No changes found.") }];
      }));
      msg("wl-msg", d.limits);
    } catch (e) { msg("wl-msg", friendly(e), true); }
  }

  async function restOp(ev) {
    if (ev) ev.preventDefault();
    msg("op-msg", "Summarizing…");
    $("op-out").innerHTML = "";
    enable("csv-op", false);
    try {
      var d = await callTool("operator_summary", { query: $("op-query").value.trim(), limit: 50 });
      last.op = d;
      if (!d.found) { msg("op-msg", d.message, true); return; }
      var lc = d.latest_status_counts || {}, wt = d.window_totals || {};
      msg("op-msg", int(d.locations) + " locations match. Latest results: " + int(lc.Pass || 0) + " Pass, " + int(lc["Conditional Pass"] || 0) + " Conditional Pass, " + int(lc.Closed || 0) + " Closed. From " + d.window.from + " to " + d.window.to + ": " + int(wt.inspections) + " inspections, " + int(wt.conditional_pass) + " Conditional Pass, " + int(wt.closed) + " Closed, " + int(wt.crucial) + " crucial infractions." + (d.montreal_convictions ? " Montréal convictions list: " + int(d.montreal_convictions.convictions) + " convictions at " + int(d.montreal_convictions.matching_establishments) + " places with matching names." : ""));
      $("op-out").innerHTML = table(["Rank", "Address", "Latest", "Date", { label: "Conditional Pass", num: true }, { label: "Closed", num: true }, { label: "Crucial", num: true }, { label: "Risk score", num: true }],
        d.ranked_locations.slice(0, 10).map(function (l) { return [l.rank, l.address, statusBadge(l.latest_status), l.latest_inspection_date, l.window.conditional_pass, l.window.closed, l.window.crucial, l.risk_score]; })) +
        '<p class="small">' + esc(d.risk_score_method) + " " + esc(d.note) + "</p>";
      enable("csv-op", true);
    } catch (e) { msg("op-msg", friendly(e), true); }
  }
  function restCsvOp() {
    var d = last.op; if (!d || !d.found) return;
    downloadCsv("operator-" + slug(d.query) + ".csv", ["rank", "establishment_id", "name", "address", "postal_code", "latest_status", "latest_inspection_date", "inspections_in_window", "conditional_pass", "closed", "crucial", "significant", "minor", "risk_score"],
      d.ranked_locations.map(function (l) { var w = l.window; return [l.rank, l.establishment_id, l.name, l.address, l.postal_code, l.latest_status, l.latest_inspection_date, w.inspections, w.conditional_pass, w.closed, w.crucial, w.significant, w.minor, l.risk_score]; }));
  }

  async function restAlerts(ev) {
    if (ev) ev.preventDefault();
    var args = { since: $("al-since").value, limit: 100 };
    if ($("al-prefix").value.trim()) args.postal_prefix = $("al-prefix").value.trim();
    if ($("al-query").value.trim()) args.query = $("al-query").value.trim();
    msg("al-msg", "Checking…");
    $("al-out").innerHTML = "";
    enable("csv-al", false);
    try {
      var d = await callTool("inspection_alerts", args);
      last.al = d;
      msg("al-msg", int(d.total_alerts) + " Conditional Pass or Closed results since " + d.since + " for " + d.scope + ". Data runs to " + d.data_latest_inspection_date + ".");
      $("al-out").innerHTML = d.alerts.length ? table(["Date", "Establishment", "Address", "Result", { label: "Infractions", num: true }, { label: "Crucial", num: true }],
        d.alerts.slice(0, 25).map(function (a) { return [a.inspection_date, a.name, a.address, statusBadge(a.status), a.infraction_count, a.crucial]; })) : "";
      enable("csv-al", d.alerts.length > 0);
    } catch (e) { msg("al-msg", friendly(e), true); }
  }
  function restCsvAl() {
    var d = last.al; if (!d) return;
    downloadCsv("alerts-since-" + d.since + ".csv", ["inspection_date", "establishment_id", "name", "address", "status", "infraction_count", "crucial", "top_infractions"],
      d.alerts.map(function (a) { return [a.inspection_date, a.establishment_id, a.name, a.address, a.status, a.infraction_count, a.crucial, a.top_infractions.map(function (t) { return t.detail + " (" + t.severity + ")"; }).join("; ")]; }));
  }

  async function restMtl(ev) {
    if (ev) ev.preventDefault();
    var args = { limit: 50 };
    if ($("mtl-query").value.trim()) args.query = $("mtl-query").value.trim();
    if ($("mtl-since").value) args.since = $("mtl-since").value;
    msg("mtl-msg", "Searching…");
    $("mtl-out").innerHTML = "";
    enable("csv-mtl", false);
    try {
      var d = await callTool("montreal_food_convictions", args);
      last.mtl = d;
      msg("mtl-msg", int(d.total_convictions) + " convictions at " + int(d.establishments_matched) + " establishments. Latest judgment in the data: " + d.data_latest_judgment_date + ".");
      $("mtl-out").innerHTML = d.establishments.length ? table(["Establishment", "Address", "Category", { label: "Convictions", num: true }, { label: "Fines", num: true }, "Latest judgment"],
        d.establishments.slice(0, 20).map(function (e) { return [e.establishment, e.address, e.category, e.convictions, money(e.total_fines), e.latest_judgment_date]; })) : "";
      enable("csv-mtl", d.establishments.length > 0);
    } catch (e) { msg("mtl-msg", friendly(e), true); }
  }
  function restCsvMtl() {
    var d = last.mtl; if (!d) return;
    var rows = [];
    d.establishments.forEach(function (e) { e.cases.forEach(function (c) { rows.push([e.establishment, e.address, e.city, e.category, c.case_id, c.offence_date, c.judgment_date, c.fine, c.description_fr]); }); });
    downloadCsv("montreal-convictions.csv", ["establishment", "address", "city", "category", "case_id", "offence_date", "judgment_date", "fine", "description_fr"], rows);
  }

  /* ---------------- wiring ---------------- */
  document.addEventListener("DOMContentLoaded", function () {
    if (!server) return;
    if (product === "cra") {
      $("search-form").addEventListener("submit", craSearch);
      $("totals-form").addEventListener("submit", craTotals);
      $("gst-form").addEventListener("submit", craGst);
      $("csv-search").addEventListener("click", craCsvSearch);
      $("csv-detail").addEventListener("click", craCsvDetail);
      $("csv-totals").addEventListener("click", craCsvTotals);
      $("csv-gst").addEventListener("click", craCsvGst);
      $("dd-form").addEventListener("submit", craDd);
      $("csv-dd").addEventListener("click", craCsvDd);
      $("ex-form").addEventListener("submit", craExport);
      $("wl-form").addEventListener("submit", craWatch);
    } else {
      $("search-form").addEventListener("submit", restSearch);
      $("enf-form").addEventListener("submit", restEnf);
      $("csv-search").addEventListener("click", restCsvSearch);
      $("csv-detail").addEventListener("click", restCsvDetail);
      $("csv-enf").addEventListener("click", restCsvEnf);
      $("op-form").addEventListener("submit", restOp);
      $("csv-op").addEventListener("click", restCsvOp);
      $("al-form").addEventListener("submit", restAlerts);
      $("csv-al").addEventListener("click", restCsvAl);
      $("mtl-form").addEventListener("submit", restMtl);
      $("csv-mtl").addEventListener("click", restCsvMtl);
    }
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest ? ev.target.closest("[data-cra-open],[data-rest-open]") : null;
      if (!t) return;
      if (t.hasAttribute("data-cra-open")) craOpen(t.getAttribute("data-cra-open"));
      else restOpen(t.getAttribute("data-rest-open"));
    });

    (async function () {
      try { await listTools(); } catch (e) { setStatus("error", "Could not connect: " + friendly(e)); $("tools-count").textContent = "unavailable"; }
      if (product === "cra") {
        await craSearch();
        await craTotals();
        await craGst();
        await craDd();
        await craWatch();
      } else {
        await restSearch();
        await restEnf();
        await restInfo();
        await restOp();
        await restAlerts();
        await restMtl();
      }
      document.body.dataset.demoReady = "true";
    })();
  });

  window.ProductDemo = { rpc: rpc, callTool: callTool, toCsv: toCsv, last: last, parseSse: parseSse };
})();
