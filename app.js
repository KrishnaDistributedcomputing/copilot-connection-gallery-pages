/* Copilot Connection Gallery live demo.
   Calls the two live MCP servers directly from the browser using MCP over
   Streamable HTTP: POST JSON-RPC (initialize, notifications/initialized,
   tools/list, tools/call). No data is bundled with this page. */
(function () {
  "use strict";

  var SERVERS = {
    cra: {
      label: "CRA Charity & Tax",
      url: "https://cra-tax-mcp-kvenk.azurewebsites.net/api/mcp"
    },
    restaurant: {
      label: "Restaurant Inspections",
      url: "https://restaurant-inspections-mcp-kvenk.azurewebsites.net/mcp"
    }
  };

  var nextId = 1;
  var state = {}; // per server: { initialized, sessionId, protocolVersion, tools }
  Object.keys(SERVERS).forEach(function (k) { state[k] = { initialized: false, sessionId: null, protocolVersion: null, tools: null }; });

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
  function compact(v) {
    if (v === null || v === undefined) return "–";
    var a = Math.abs(v);
    if (a >= 1e9) return "$" + (v / 1e9).toFixed(2) + " B";
    if (a >= 1e6) return "$" + (v / 1e6).toFixed(1) + " M";
    return money(v);
  }

  function setStatus(server, kind, text) {
    var el = $("status-" + server);
    if (!el) return;
    el.dataset.state = kind;
    el.textContent = text;
  }

  function msg(id, text, isError) {
    var el = $(id);
    if (!el) return;
    el.textContent = text || "";
    el.className = "msg" + (isError ? " error" : "");
  }

  function showConsole(server, request, responseText, meta) {
    $("console-request").textContent = "POST " + SERVERS[server].url + "\n\n" + JSON.stringify(request, null, 2);
    var pretty = responseText;
    try { pretty = JSON.stringify(JSON.parse(responseText), null, 2); } catch (e) { /* keep raw text */ }
    $("console-response").textContent = pretty;
    $("console-meta").textContent = meta || "";
  }

  /* Parse a Server-Sent Events body and return the JSON-RPC messages in it. */
  function parseSse(text) {
    var messages = [];
    var dataLines = [];
    function flush() {
      if (!dataLines.length) return;
      var data = dataLines.join("\n");
      dataLines = [];
      try { messages.push(JSON.parse(data)); } catch (e) { /* ignore non-JSON events */ }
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
    if (ct.indexOf("text/event-stream") !== -1) {
      var msgs = parseSse(text);
      var match = msgs.filter(function (m) { return m && m.id === id; })[0] || msgs[0];
      return { json: match || null, text: match ? JSON.stringify(match) : text, sse: true };
    }
    if (!text) return { json: null, text: "", sse: false };
    try { return { json: JSON.parse(text), text: text, sse: false }; }
    catch (e) {
      // Some servers may send SSE without the right content type.
      if (/^(event:|data:)/m.test(text)) {
        var m2 = parseSse(text);
        var pick = m2.filter(function (m) { return m && m.id === id; })[0] || m2[0];
        if (pick) return { json: pick, text: JSON.stringify(pick), sse: true };
      }
      return { json: null, text: text, sse: false, parseError: true };
    }
  }

  async function rpc(server, method, params, isNotification) {
    var s = state[server];
    var body = { jsonrpc: "2.0", method: method };
    if (!isNotification) body.id = nextId++;
    if (params !== undefined) body.params = params;
    var headers = { "Content-Type": "application/json", "Accept": "application/json, text/event-stream" };
    if (s.sessionId) headers["Mcp-Session-Id"] = s.sessionId;
    if (s.protocolVersion) headers["MCP-Protocol-Version"] = s.protocolVersion;

    var started = performance.now();
    var res;
    try {
      res = await fetch(SERVERS[server].url, { method: "POST", headers: headers, body: JSON.stringify(body) });
    } catch (e) {
      showConsole(server, body, "Network error: " + e.message, "request failed");
      throw new Error("Could not reach the " + SERVERS[server].label + " MCP service (" + e.message + ").");
    }
    var sid = res.headers.get("mcp-session-id");
    if (sid) s.sessionId = sid;
    var ms = Math.round(performance.now() - started);

    if (isNotification) {
      showConsole(server, body, "(no body: notifications are acknowledged with HTTP " + res.status + ")", "HTTP " + res.status + " · " + ms + " ms");
      return null;
    }

    var parsed = await readRpcResponse(res, body.id);
    showConsole(server, body, parsed.text || "(empty response)", "HTTP " + res.status + " · " + ms + " ms" + (parsed.sse ? " · SSE stream" : ""));

    if (parsed.parseError || (!parsed.json && res.status !== 202)) {
      throw new Error("The server returned HTTP " + res.status + " with a response that is not JSON: " + parsed.text.slice(0, 200));
    }
    if (!res.ok) {
      var detail = parsed.json && (parsed.json.error && parsed.json.error.message || parsed.json.error);
      throw new Error("The server returned HTTP " + res.status + (detail ? ": " + detail : "") + ".");
    }
    if (parsed.json && parsed.json.error) {
      throw new Error("JSON-RPC error " + parsed.json.error.code + ": " + parsed.json.error.message);
    }
    return parsed.json ? parsed.json.result : null;
  }

  async function ensureInit(server) {
    var s = state[server];
    if (s.initialized) return;
    setStatus(server, "busy", "Connecting…");
    var result = await rpc(server, "initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "copilot-connection-gallery-pages", version: "1.0.0" }
    });
    s.protocolVersion = (result && result.protocolVersion) || "2025-06-18";
    try { await rpc(server, "notifications/initialized", undefined, true); } catch (e) { /* optional */ }
    s.initialized = true;
    s.info = result && result.serverInfo;
  }

  async function listTools(server) {
    await ensureInit(server);
    var result = await rpc(server, "tools/list", {});
    var tools = (result && result.tools) || [];
    state[server].tools = tools;
    renderTools(server, tools);
    return tools;
  }

  /* Call a tool; returns { data, text, isError }. */
  async function callTool(server, name, args) {
    await ensureInit(server);
    var result = await rpc(server, "tools/call", { name: name, arguments: args || {} });
    var text = result && result.content && result.content[0] && result.content[0].text;
    var data = null;
    if (result && result.structuredContent) data = result.structuredContent;
    else if (text) { try { data = JSON.parse(text); } catch (e) { data = null; } }
    if (result && result.isError) {
      throw new Error(SERVERS[server].label + " returned an error: " + (text || "unknown error"));
    }
    return { data: data, text: text, raw: result };
  }

  function friendly(e) {
    return e && e.message ? e.message : String(e);
  }

  /* ---------------- rendering helpers ---------------- */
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

  function linkButton(label, attrs) {
    var a = Object.keys(attrs).map(function (k) { return k + '="' + esc(attrs[k]) + '"'; }).join(" ");
    return { html: '<button type="button" class="link" ' + a + ">" + esc(label) + "</button>" };
  }

  function renderTools(server, tools) {
    var box = $(server + "-tools");
    $(server + "-tools-count").textContent = tools.length;
    box.innerHTML = tools.map(function (t) {
      var props = (t.inputSchema && t.inputSchema.properties) || {};
      var req = (t.inputSchema && t.inputSchema.required) || [];
      var args = Object.keys(props).map(function (k) { return k + (req.indexOf(k) !== -1 ? "*" : ""); }).join(", ");
      var ro = t.annotations && t.annotations.readOnlyHint ? " · read-only" : "";
      return '<div class="tool"><span class="name">' + esc(t.name) + "</span>" + (t.title ? " · " + esc(t.title) : "") + esc(ro) +
        '<div>' + esc(t.description || "") + "</div>" +
        '<div class="small">Arguments: ' + (args ? esc(args) : "none") + (req.length ? " (* required)" : "") + "</div></div>";
    }).join("") || "<p>No tools returned.</p>";
  }

  /* ---------------- CRA ---------------- */
  async function craSearch(ev) {
    if (ev) ev.preventDefault();
    var q = $("cra-query").value.trim();
    var prov = $("cra-province").value;
    var args = { limit: 10 };
    if (q) args.query = q;
    if (prov) args.province = prov;
    msg("cra-search-msg", "Searching…");
    $("cra-results").innerHTML = "";
    try {
      var r = await callTool("cra", "search_charities", args);
      var d = r.data || {};
      var rows = d.results || [];
      msg("cra-search-msg", rows.length
        ? int(d.total) + " matching charities; showing " + rows.length + ". Select a charity to open its record."
        : "No charities matched.");
      $("cra-results").innerHTML = rows.length ? table(
        ["Charity", "Location", "Category", { label: "Total revenue", num: true }, ""],
        rows.map(function (c) {
          return [
            c.name,
            [c.city, c.province].filter(Boolean).join(", "),
            c.category,
            money(c.totalRevenue),
            linkButton("Open", { "data-cra-open": c.bn })
          ];
        })
      ) : "";
      setStatus("cra", "ok", "Connected · live results");
      return rows;
    } catch (e) {
      msg("cra-search-msg", friendly(e), true);
      setStatus("cra", "error", "Error");
      return [];
    }
  }

  async function craOpen(bn) {
    var box = $("cra-detail");
    box.hidden = false;
    $("cra-detail-title").textContent = "Loading charity " + bn + "…";
    $("cra-detail-body").innerHTML = "";
    try {
      var r = await callTool("cra", "get_charity", { bn: bn });
      var d = r.data || {};
      $("cra-detail-title").textContent = d.name || bn;
      var f = d.financials || {};
      var fin = Object.keys(f).map(function (k) { return f[k]; }).filter(function (x) { return x && x.amount !== null && x.amount !== undefined; });
      var html = '<dl class="kv">' +
        "<dt>Business number</dt><dd>" + esc(d.bn) + "</dd>" +
        "<dt>Address</dt><dd>" + esc(d.address ? [d.address.line, d.address.city, d.address.province, d.address.postalCode].filter(Boolean).join(", ") : [d.city, d.province].join(", ")) + "</dd>" +
        "<dt>Designation</dt><dd>" + esc(d.designation) + "</dd>" +
        "<dt>Category</dt><dd>" + esc(d.category) + "</dd>" +
        "<dt>Fiscal period end</dt><dd>" + esc(d.fiscalPeriodEnd) + "</dd>" +
        "<dt>Total revenue</dt><dd>" + esc(money(d.totalRevenue)) + "</dd>" +
        "<dt>Total expenditures</dt><dd>" + esc(money(d.totalExpenditures)) + "</dd>" +
        "<dt>Total assets</dt><dd>" + esc(money(d.totalAssets)) + "</dd>" +
        "</dl>";
      if (d.craListingUrl) html += '<p class="small"><a href="' + esc(d.craListingUrl) + '" target="_blank" rel="noopener">View on the CRA charity listing</a></p>';
      if (fin.length) {
        html += "<h4>Latest T3010 financial lines</h4>" + table(["Line", "Description", { label: "Amount", num: true }],
          fin.map(function (x) { return [x.line, x.label, money(x.amount)]; }));
      }
      if (Array.isArray(d.programs) && d.programs.length) {
        html += "<h4>Programs</h4><ul>" + d.programs.map(function (p) {
          return "<li><strong>" + esc(p.type || "Program") + ":</strong> " + esc(p.description || "") + "</li>";
        }).join("") + "</ul>";
      }
      if (d.source) html += '<p class="small">Source: ' + esc(d.source.publisher) + ", " + esc(d.source.dataset) + ".</p>";
      $("cra-detail-body").innerHTML = html;
      box.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return d;
    } catch (e) {
      $("cra-detail-title").textContent = "Could not open charity";
      $("cra-detail-body").innerHTML = '<p class="msg error">' + esc(friendly(e)) + "</p>";
      return null;
    }
  }

  async function craTotals(ev) {
    if (ev) ev.preventDefault();
    var g = $("cra-groupby").value;
    msg("cra-totals-msg", "Loading totals…");
    $("cra-totals").innerHTML = "";
    try {
      var r = await callTool("cra", "charity_totals", { groupBy: g });
      var groups = (r.data && r.data.groups) || [];
      msg("cra-totals-msg", groups.length + " groups.");
      $("cra-totals").innerHTML = table(
        [g.charAt(0).toUpperCase() + g.slice(1), { label: "Charities", num: true }, { label: "Total revenue", num: true }, { label: "Total assets", num: true }],
        groups.map(function (x) { return [x.group, int(x.charities), { html: '<span title="' + esc(money(x.totalRevenue)) + '">' + esc(compact(x.totalRevenue)) + "</span>" }, { html: '<span title="' + esc(money(x.totalAssets)) + '">' + esc(compact(x.totalAssets)) + "</span>" }]; })
      );
      return groups;
    } catch (e) {
      msg("cra-totals-msg", friendly(e), true);
      return [];
    }
  }

  async function craGst(ev) {
    if (ev) ev.preventDefault();
    var b = $("cra-gst-breakdown").value;
    msg("cra-gst-msg", "Loading GST/HST table…");
    $("cra-gst").innerHTML = "";
    try {
      var r = await callTool("cra", "gst_hst_stats", { breakdown: b, measure: "summary_2024" });
      var d = r.data || {};
      var cols = d.columns || [];
      var rows = d.rows || [];
      msg("cra-gst-msg", d.title || "");
      $("cra-gst").innerHTML = table(
        [b === "sector" ? "Sector" : b === "legal_entity" ? "Legal entity" : "Jurisdiction"].concat(cols.map(function (c) { return { label: c.replace(/ \(Thousands of Dollars\)/i, " ($000)"), num: true }; })),
        rows.map(function (row) {
          return [row.label].concat(cols.map(function (c) { return int(row.values ? row.values[c] : null); }));
        })
      );
      return rows;
    } catch (e) {
      msg("cra-gst-msg", friendly(e), true);
      return [];
    }
  }

  /* ---------------- Restaurant ---------------- */
  async function restSearch(ev) {
    if (ev) ev.preventDefault();
    var q = $("rest-query").value.trim();
    var st = $("rest-status").value;
    var args = { limit: 10 };
    if (q) args.query = q;
    if (st) args.status = st;
    msg("rest-search-msg", "Searching…");
    $("rest-results").innerHTML = "";
    try {
      var r = await callTool("restaurant", "search_establishments", args);
      var d = r.data || {};
      var rows = d.results || [];
      msg("rest-search-msg", rows.length
        ? int(d.total_matches) + " matching establishments; showing " + rows.length + ". Select one to see its inspection history."
        : "No establishments matched.");
      $("rest-results").innerHTML = rows.length ? table(
        ["Establishment", "Address", "Latest status", "Latest inspection", ""],
        rows.map(function (x) {
          return [x.name, x.address, statusBadge(x.latest_status), x.latest_inspection_date || "–",
            linkButton("History", { "data-rest-open": x.establishment_id })];
        })
      ) : "";
      setStatus("restaurant", "ok", "Connected · live results");
      return rows;
    } catch (e) {
      msg("rest-search-msg", friendly(e), true);
      setStatus("restaurant", "error", "Error");
      return [];
    }
  }

  async function restOpen(id) {
    var box = $("rest-detail");
    box.hidden = false;
    $("rest-detail-title").textContent = "Loading inspection history…";
    $("rest-detail-body").innerHTML = "";
    try {
      var r = await callTool("restaurant", "get_inspection_history", { establishment_id: id, limit: 10 });
      var d = r.data || {};
      if (d.found === false) throw new Error("No establishment found with id " + id + ".");
      var e = d.establishment || {};
      $("rest-detail-title").textContent = e.name || id;
      var counts = d.status_counts || {};
      var html = '<dl class="kv">' +
        "<dt>Address</dt><dd>" + esc(e.address) + "</dd>" +
        "<dt>Latest status</dt><dd>" + statusBadge(e.latest_status).html + " on " + esc(e.latest_inspection_date) + "</dd>" +
        "<dt>Inspections on record</dt><dd>" + esc(int(e.inspections_on_record)) + " (" +
          Object.keys(counts).map(function (k) { return esc(k) + ": " + esc(counts[k]); }).join(", ") + ")</dd>" +
        "</dl><h4>Inspection history (newest first)</h4>";
      html += (d.inspections || []).map(function (i) {
        var inf = (i.infractions || []).map(function (x) {
          return "<li>" + esc(x.detail) + ' <span class="small">(' + esc(x.severity || "n/a") + (x.amount_fined ? ", fined " + esc(money(x.amount_fined)) : "") + ")</span></li>";
        }).join("");
        return '<div class="insp"><strong>' + esc(i.date) + "</strong> " + statusBadge(i.status).html +
          " · " + esc(i.infraction_count) + " infraction(s)" + (i.observation ? '<div class="small">' + esc(i.observation) + "</div>" : "") +
          (inf ? "<ul>" + inf + "</ul>" : "") + "</div>";
      }).join("") || "<p>No inspections on record.</p>";
      if (d.attribution) html += '<p class="small">' + esc(d.attribution) + "</p>";
      $("rest-detail-body").innerHTML = html;
      box.scrollIntoView({ behavior: "smooth", block: "nearest" });
      return d;
    } catch (err) {
      $("rest-detail-title").textContent = "Could not load inspection history";
      $("rest-detail-body").innerHTML = '<p class="msg error">' + esc(friendly(err)) + "</p>";
      return null;
    }
  }

  async function restEnf(ev) {
    if (ev) ev.preventDefault();
    var st = $("rest-enf-status").value;
    var days = parseInt($("rest-enf-days").value, 10) || 30;
    msg("rest-enf-msg", "Loading…");
    $("rest-enf").innerHTML = "";
    try {
      var r = await callTool("restaurant", "list_recent_enforcement", { status: st, days: days, limit: 15 });
      var d = r.data || {};
      var rows = d.results || [];
      msg("rest-enf-msg", int(d.total_matches) + " inspections with " + (d.statuses || []).join(" or ") + " from " + d.from + " to " + d.to + "; showing " + rows.length + ".");
      $("rest-enf").innerHTML = rows.length ? table(
        ["Date", "Establishment", "Address", "Status", { label: "Infractions", num: true }, ""],
        rows.map(function (x) {
          return [x.inspection_date, x.name, x.address, statusBadge(x.status), int(x.infraction_count),
            linkButton("History", { "data-rest-open": x.establishment_id })];
        })
      ) : "";
      return rows;
    } catch (e) {
      msg("rest-enf-msg", friendly(e), true);
      return [];
    }
  }

  async function restInfo() {
    try {
      var r = await callTool("restaurant", "get_dataset_info", {});
      var d = r.data || {};
      $("rest-info").textContent = "Dataset: " + int(d.establishments) + " establishments, " + int(d.inspections) +
        " inspections from " + d.earliest_inspection_date + " to " + d.latest_inspection_date + ". Source: DineSafe, Toronto Public Health.";
      return d;
    } catch (e) {
      $("rest-info").textContent = "";
      return null;
    }
  }

  /* ---------------- console ---------------- */
  async function consoleSend() {
    var server = $("console-server").value;
    var method = $("console-method").value;
    var params;
    try { params = JSON.parse($("console-params").value || "{}"); }
    catch (e) { $("console-response").textContent = "Parameters are not valid JSON: " + e.message; return; }
    try {
      if (method !== "initialize") await ensureInit(server);
      await rpc(server, method, params);
    } catch (e) {
      $("console-meta").textContent = "Error: " + friendly(e);
    }
  }

  /* ---------------- wiring ---------------- */
  document.addEventListener("DOMContentLoaded", function () {
    $("cra-search-form").addEventListener("submit", craSearch);
    $("cra-totals-form").addEventListener("submit", craTotals);
    $("cra-gst-form").addEventListener("submit", craGst);
    $("rest-search-form").addEventListener("submit", restSearch);
    $("rest-enf-form").addEventListener("submit", restEnf);
    $("console-send").addEventListener("click", consoleSend);
    document.addEventListener("click", function (ev) {
      var t = ev.target.closest ? ev.target.closest("[data-cra-open],[data-rest-open]") : null;
      if (!t) return;
      if (t.hasAttribute("data-cra-open")) craOpen(t.getAttribute("data-cra-open"));
      else restOpen(t.getAttribute("data-rest-open"));
    });

    // Load both servers on page load so the demo shows live data straight away.
    (async function () {
      try { await listTools("cra"); } catch (e) { setStatus("cra", "error", "Could not connect: " + friendly(e)); $( "cra-tools-count").textContent = "unavailable"; }
      try { await listTools("restaurant"); } catch (e) { setStatus("restaurant", "error", "Could not connect: " + friendly(e)); $("restaurant-tools-count").textContent = "unavailable"; }
      await craSearch();
      await craTotals();
      await craGst();
      var rows = await restSearch();
      await restEnf();
      await restInfo();
      document.body.dataset.demoReady = "true";
    })();
  });

  // Exposed for automated checks.
  window.CopilotDemo = { rpc: rpc, listTools: listTools, callTool: callTool, craSearch: craSearch, craOpen: craOpen, craTotals: craTotals, craGst: craGst, restSearch: restSearch, restOpen: restOpen, restEnf: restEnf, parseSse: parseSse, state: state };
})();
