// Live dashboard — genuinely polls Kalshi and Polymarket on every load and
// on every manual/auto refresh, unlike the project's Claude Artifact
// dashboard (which can only embed a snapshot, because an Artifact's CSP
// blocks fetch() to any outside host — confirmed via a real-viewer check).
// This page has no such restriction, so:
//   - Polymarket (gamma-api.polymarket.com) is fetched DIRECTLY from the
//     browser. Verified via .github/workflows/cors-check.yml that it sends
//     access-control-allow-origin: * on both GET and the OPTIONS preflight.
//   - Kalshi (api.elections.kalshi.com) is fetched through this site's own
//     Netlify Function (netlify/functions/kalshi.mjs), because the same
//     check got HTTP 403 with no CORS headers when a browser-style Origin
//     header was present — Kalshi blocks direct browser calls outright.
//     The function makes the call server-to-server instead.
//
// Scope, stated honestly: this page shows live feed health, live category
// coverage, and live discovered events for both venues. It does NOT
// reimplement the repo's opportunity-detection strategies (cross-venue
// arbitrage, single-venue overround, calendar-term structure) client-side
// — that logic lives in src/lib/strategies/*.ts and runs on a schedule via
// GitHub Actions, publishing scan-report.json to the repo's `data` branch.
// Porting all of that to
// browser JS would mean keeping two independent copies of real detection
// logic in sync by hand, with no way to verify from here that they'd ever
// actually agree — the risk of silently drifting out of sync and showing
// a wrong "opportunity" was judged worse than leaving it out of this page.
// For opportunities, see the repo's scan-report.json or the project's
// Claude Artifact dashboard, both fed by the same GitHub Actions scanner.
(function () {
 "use strict";
 var classify = window.EdgeforceClassifier.classifyMarketCategory;
 var MAJOR_CATEGORIES = ["SPORTS", "CRYPTO", "FINANCE"];
 var AUTO_REFRESH_MS = 60000;

 var state = {
  feeds: [], // [{venue,label,ok,count,error}]
  quotes: [], // joined ContractQuote-shaped rows
  events: [], // DiscoveredEvent-shaped rows
  reclassifiedCount: 0,
  generatedAt: null,
  activeCat: "SPORTS",
  filter: "",
  autoTimer: null
 };

 function $(id) { return document.getElementById(id); }
 function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
   return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
 }
 function fmtTime(iso) {
  if (!iso) return "unknown time";
  var d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
 }
 function fmtAgo(iso) {
  if (!iso) return "";
  var ms = Date.now() - new Date(iso).getTime();
  if (!isFinite(ms)) return "";
  var m = Math.round(ms / 60000);
  if (m < 1) return "just now";
  if (m < 60) return m + "m ago";
  var h = Math.round(m / 60);
  if (h < 24) return h + "h ago";
  return Math.round(h / 24) + "d ago";
 }

 // ---- Polymarket: direct, live, client-side ----

 function numberValue(v) { var n = Number(v); return isFinite(n) ? n : undefined; }

 function normalizePolymarketMarkets(rows) {
  return (Array.isArray(rows) ? rows : []).map(function (row, index) {
   var title = String(row.question || row.title || ("Polymarket " + (index + 1)));
   var yesBid = numberValue(row.bestBid), yesAsk = numberValue(row.bestAsk);
   var quote = {
    id: "polymarket:" + (row.id || index), venue: "Polymarket",
    category: classify(title, row.category), title,
    analyticsOnly: true, executionEnabled: false
   };
   if (yesBid !== undefined && yesBid > 0 && yesBid < 1) quote.yesBid = yesBid;
   if (yesAsk !== undefined && yesAsk > 0 && yesAsk < 1) quote.yesAsk = yesAsk;
   var eventId = row.eventId || (row.events && row.events[0] && row.events[0].id);
   if (eventId) quote.eventId = eventId;
   return quote;
  }).filter(function (q) { return q.title && (q.yesBid !== undefined || q.yesAsk !== undefined); });
 }

 function tagLabel(tags) {
  if (!Array.isArray(tags)) return "";
  return tags.map(function (t) { return typeof t === "string" ? t : (t && t.label) || ""; }).filter(Boolean).join(" ");
 }

 function normalizePolymarketEvents(rows) {
  return (Array.isArray(rows) ? rows : []).map(function (row, index) {
   var title = String(row.title || row.slug || ("Polymarket event " + (index + 1)));
   var hint = [row.category, tagLabel(row.tags)].filter(Boolean).join(" ");
   return {
    venue: "Polymarket",
    eventId: row.id || row.slug || ("polymarket-event-" + index),
    title, category: classify(title, hint || undefined)
   };
  }).filter(function (e) { return e.title; });
 }

 // A handful of pages is enough for live browser display (this is a
 // dashboard, not an exhaustive export) — capped lower than the repo's own
 // server-side scanner, which has no such latency pressure.
 async function fetchPolymarket(path, pageSize, maxPages) {
  var rows = [];
  for (var page = 0; page < maxPages; page++) {
   var url = new URL("https://gamma-api.polymarket.com" + path);
   url.searchParams.set("closed", "false");
   url.searchParams.set("limit", String(pageSize));
   url.searchParams.set("offset", String(page * pageSize));
   var res = await fetch(url, { headers: { Accept: "application/json" } });
   if (!res.ok) { if (page === 0) throw new Error("HTTP " + res.status); break; }
   var body = await res.json();
   var pageRows = Array.isArray(body) ? body : [];
   rows.push.apply(rows, pageRows);
   if (pageRows.length < pageSize) break;
  }
  return rows;
 }

 // ---- Kalshi: via this site's own serverless function ----
 //
 // The same web/ directory is deployed unmodified to two hosts (Netlify
 // and, as of 2026-12-24, Azure Static Web Apps as a backup after
 // Netlify's free deploy credits ran out) — each host serves its own
 // version of the Kalshi proxy function at a different path
 // (/.netlify/functions/kalshi vs. /api/kalshi), so this tries one and
 // falls back to the other rather than hardcoding a single host.

 var KALSHI_PATHS = ["/.netlify/functions/kalshi", "/api/kalshi"];
 var kalshiPathIndex = 0; // sticky once one path is confirmed working, to avoid a doubled request every call

 async function fetchKalshi(resource) {
  var tried = [];
  for (var i = 0; i < KALSHI_PATHS.length; i++) {
   var path = KALSHI_PATHS[(kalshiPathIndex + i) % KALSHI_PATHS.length];
   try {
    var res = await fetch(path + "?resource=" + resource, { cache: "no-store" });
    if (res.status === 404) { tried.push(path + ": HTTP 404"); continue; }
    var body = await res.json();
    if (!res.ok || !body.ok) throw new Error(body.error || ("HTTP " + res.status));
    kalshiPathIndex = (kalshiPathIndex + i) % KALSHI_PATHS.length;
    return body;
   } catch (e) {
    tried.push(path + ": " + (e.message || String(e)));
   }
  }
  throw new Error("Kalshi function unreachable on any known path (" + tried.join("; ") + ")");
 }

 // ---- event-category join (mirrors src/lib/eventCategoryJoin.ts) ----

 function buildEventCategoryIndex(events) {
  var idx = {};
  (events || []).forEach(function (e) {
   if (e.category === "OTHER") return;
   idx[e.venue + ":" + e.eventId] = e.category;
  });
  return idx;
 }

 function applyEventCategoryJoin(quotes, idx) {
  var reclassified = 0;
  var joined = quotes.map(function (q) {
   if (q.category !== "OTHER" || !q.eventId) return q;
   var hit = idx[q.venue + ":" + q.eventId];
   if (!hit) return q;
   reclassified++;
   return Object.assign({}, q, { category: hit });
  });
  return { quotes: joined, reclassifiedCount: reclassified };
 }

 // ---- Paper trading ledger: fetched from the repo's own committed file,
 // never computed here — it's just a display of numbers the GitHub Actions
 // scanner already produced (src/lib/paperTrading.ts), same reasoning as
 // why "Opportunities" below links out instead of recomputing: this page
 // shows real committed results, it doesn't keep a second copy of the
 // simulation logic. ----

 // Served from a dedicated `data` branch, not `main` — see scan.yml's
 // header for why (committing this hourly straight to main grew the repo
 // forever and burned through this team's free Netlify deploy credits by
 // triggering a rebuild on every commit). `data` is force-pushed as one
 // fresh commit every run; no history to go stale here.
 var PAPER_TRADES_URL = "https://raw.githubusercontent.com/tmbskl26-spec/EdgeForce_Claude/data/paper-trades.json";

 function renderPaperTrading(ledger) {
  var stateEl = $("paperTradeState"), grid = $("paperTradeGrid"), list = $("paperTradeList");
  var positions = (ledger && Array.isArray(ledger.positions)) ? ledger.positions : [];
  if (!positions.length) {
   stateEl.hidden = false; stateEl.textContent = "No paper bets yet — one opens the next time a tracked player-prop price swings hard.";
   grid.hidden = true; list.innerHTML = "";
   return;
  }
  stateEl.hidden = true; grid.hidden = false;

  var open = 0, won = 0, lost = 0, unknown = 0, realized = 0, unrealized = 0, staked = 0;
  positions.forEach(function (p) {
   staked += p.stake || 0;
   if (p.status === "open") { open++; unrealized += p.pnl || 0; }
   else {
    realized += p.pnl || 0;
    if (p.status === "closed_won") won++;
    else if (p.status === "closed_lost") lost++;
    else unknown++;
   }
  });

  function card(label, value, cls) {
   return '<div class="status-card"><div class="venue">' + esc(label) + '</div>'
    + '<div class="count mono' + (cls ? " " + cls : "") + '">' + value + '</div></div>';
  }
  grid.innerHTML = card("Open bets", open)
   + card("Won", won) + card("Lost", lost) + card("Unresolved", unknown)
   + card("Realized PnL", (realized >= 0 ? "+$" : "-$") + Math.abs(realized).toFixed(2), realized >= 0 ? "ok" : "bad")
   + card("Unrealized PnL", (unrealized >= 0 ? "+$" : "-$") + Math.abs(unrealized).toFixed(2), unrealized >= 0 ? "ok" : "bad")
   + card("Total staked", "$" + staked.toFixed(2));

  var recent = positions.slice().sort(function (a, b) {
   return new Date(b.closedAt || b.openedAt) - new Date(a.closedAt || a.openedAt);
  }).slice(0, 25);
  list.innerHTML = recent.map(function (p) {
   var statusLabel = { open: "Open", closed_won: "Won", closed_lost: "Lost", closed_unknown: "Unresolved" }[p.status] || p.status;
   var statusCls = p.status === "closed_won" ? "ok" : (p.status === "closed_lost" ? "bad" : "");
   return '<div class="evt-row">'
    + '<div class="id-line"><span class="venue-tag">' + esc(p.venue) + '</span>'
    + '<span class="pill ' + statusCls + '">' + statusLabel + '</span>'
    + '<span class="id">entry ' + (p.entryPrice * 100).toFixed(0) + '¢ → last ' + (p.lastPrice * 100).toFixed(0) + '¢'
    + ' · PnL ' + (p.pnl >= 0 ? "+$" : "-$") + Math.abs(p.pnl).toFixed(2) + '</span></div>'
    + '<div class="title">' + esc(p.title) + '</div>'
    + '</div>';
  }).join("");
 }

 async function loadPaperTrading() {
  try {
   var res = await fetch(PAPER_TRADES_URL, { cache: "no-store" });
   if (!res.ok) throw new Error("HTTP " + res.status);
   renderPaperTrading(await res.json());
  } catch (e) {
   var stateEl = $("paperTradeState");
   stateEl.hidden = false; stateEl.textContent = "Could not load the paper-trading ledger yet (no bets have been recorded, or " + esc(e.message || String(e)) + ").";
   $("paperTradeGrid").hidden = true;
  }
 }

 // ---- load ----

 async function loadAll() {
  var loadState = $("loadState"), content = $("content");
  loadState.hidden = false; loadState.className = "state"; loadState.innerHTML = '<div class="spinner"></div>Connecting to Kalshi and Polymarket…';
  content.hidden = true;

  var results = await Promise.allSettled([
   fetchPolymarket("/markets", 100, 8),
   fetchPolymarket("/events", 100, 8),
   fetchKalshi("markets"),
   fetchKalshi("events")
  ]);

  var feeds = [];
  var rawQuotes = [];
  var events = [];

  var pm = results[0], pe = results[1], km = results[2], ke = results[3];

  if (pm.status === "fulfilled") {
   var pmQuotes = normalizePolymarketMarkets(pm.value);
   rawQuotes.push.apply(rawQuotes, pmQuotes);
   feeds.push({ venue: "Polymarket", label: "Polymarket markets", ok: true, count: pmQuotes.length });
  } else {
   feeds.push({ venue: "Polymarket", label: "Polymarket markets", ok: false, error: pm.reason && pm.reason.message });
  }
  if (pe.status === "fulfilled") {
   var pmEvents = normalizePolymarketEvents(pe.value);
   events.push.apply(events, pmEvents);
   feeds.push({ venue: "Polymarket", label: "Polymarket events", ok: true, count: pmEvents.length });
  } else {
   feeds.push({ venue: "Polymarket", label: "Polymarket events", ok: false, error: pe.reason && pe.reason.message });
  }
  if (km.status === "fulfilled") {
   rawQuotes.push.apply(rawQuotes, km.value.quotes || []);
   feeds.push({ venue: "Kalshi", label: "Kalshi markets", ok: true, count: (km.value.quotes || []).length });
  } else {
   feeds.push({ venue: "Kalshi", label: "Kalshi markets", ok: false, error: km.reason && km.reason.message });
  }
  if (ke.status === "fulfilled") {
   events.push.apply(events, ke.value.events || []);
   feeds.push({ venue: "Kalshi", label: "Kalshi events", ok: true, count: (ke.value.events || []).length });
  } else {
   feeds.push({ venue: "Kalshi", label: "Kalshi events", ok: false, error: ke.reason && ke.reason.message });
  }

  if (!feeds.some(function (f) { return f.ok; })) {
   loadState.className = "state error";
   loadState.innerHTML = "Could not reach either venue right now (" + esc(feeds.map(function (f) { return f.error; }).filter(Boolean).join("; ")) + "). Kalshi and Polymarket are both public APIs with no key, so this is most likely transient — try refreshing.";
   return;
  }

  var joined = applyEventCategoryJoin(rawQuotes, buildEventCategoryIndex(events));

  state.feeds = feeds;
  state.quotes = joined.quotes;
  state.reclassifiedCount = joined.reclassifiedCount;
  state.events = events;
  state.generatedAt = new Date().toISOString();

  loadState.hidden = true;
  content.hidden = false;
  render();
 }

 function render() {
  renderUpdated();
  renderStatusGrid();
  renderCategoryBars();
  renderEventTabs();
  renderEvents();
 }

 function renderUpdated() {
  $("updated").textContent = state.generatedAt ? ("Updated " + fmtAgo(state.generatedAt) + " · " + fmtTime(state.generatedAt)) : "—";
 }

 function renderStatusGrid() {
  var grid = $("statusGrid");
  grid.innerHTML = state.feeds.map(function (f) {
   var ok = !!f.ok;
   return '<div class="status-card">'
    + '<div class="venue">' + esc(f.label) + '</div>'
    + '<span class="pill ' + (ok ? "ok" : "bad") + '"><span class="dot"></span>' + (ok ? "Live" : "Failed") + '</span>'
    + '<div class="count mono">' + (ok ? f.count.toLocaleString() : "—") + '</div>'
    + (!ok && f.error ? '<div class="err">' + esc(f.error) + '</div>' : '')
    + '</div>';
  }).join("");
 }

 function renderCategoryBars() {
  var box = $("categoryBars"), note = $("joinNote");
  var counts = {};
  state.quotes.forEach(function (q) { counts[q.category] = (counts[q.category] || 0) + 1; });
  var entries = Object.entries(counts).sort(function (a, b) { return b[1] - a[1]; });
  if (!entries.length) { box.innerHTML = '<p class="evt-empty">No live quotes yet.</p>'; note.innerHTML = ""; return; }
  var max = entries[0][1];
  box.innerHTML = entries.map(function (e) {
   var pct = Math.max(2, Math.round(e[1] / max * 100));
   return '<div class="bar-row"><div class="label">' + esc(e[0]) + '</div>'
    + '<div class="bar-track"><div class="bar-fill" style="width:' + pct + '%"></div></div>'
    + '<div class="n">' + e[1].toLocaleString() + '</div></div>';
  }).join("");
  note.innerHTML = 'Event-category join: <b>' + state.reclassifiedCount.toLocaleString() + '</b> quotes reclassified out of OTHER, from ' + state.events.length.toLocaleString() + ' discovered events';
 }

 function renderEventTabs() {
  var tabs = $("evtTabs");
  var counts = {};
  state.events.forEach(function (e) { counts[e.category] = (counts[e.category] || 0) + 1; });
  tabs.innerHTML = MAJOR_CATEGORIES.map(function (cat) {
   var n = counts[cat] || 0;
   return '<button data-cat="' + cat + '" class="' + (state.activeCat === cat ? "active" : "") + '">' + cat + ' (' + n + ')</button>';
  }).join("");
  Array.prototype.forEach.call(tabs.querySelectorAll("button"), function (btn) {
   btn.addEventListener("click", function () {
    state.activeCat = btn.getAttribute("data-cat");
    renderEventTabs();
    renderEvents();
   });
  });
 }

 function renderEvents() {
  var list = $("evtList"), countEl = $("evtCount");
  var events = state.events.filter(function (e) { return e.category === state.activeCat; });
  var q = state.filter.trim().toLowerCase();
  var filtered = q ? events.filter(function (e) {
   return (e.title || "").toLowerCase().indexOf(q) > -1 || (e.eventId || "").toLowerCase().indexOf(q) > -1;
  }) : events;
  countEl.textContent = filtered.length.toLocaleString() + " of " + events.length.toLocaleString() + " events";
  if (!filtered.length) {
   list.innerHTML = '<div class="evt-empty">' + (events.length ? "No events match that filter." : ("No " + state.activeCat + " events found just now.")) + '</div>';
   return;
  }
  var shown = filtered.slice(0, 300);
  list.innerHTML = shown.map(function (e) {
   return '<div class="evt-row">'
    + '<div class="id-line"><span class="venue-tag">' + esc(e.venue) + '</span><span class="id">' + esc(e.eventId) + '</span></div>'
    + '<div class="title">' + esc(e.title) + '</div>'
    + '</div>';
  }).join("") + (filtered.length > 300 ? '<div class="evt-empty">…and ' + (filtered.length - 300).toLocaleString() + ' more (narrow the filter to see them)</div>' : "");
 }

 function setAutoRefresh(on) {
  if (state.autoTimer) { clearInterval(state.autoTimer); state.autoTimer = null; }
  if (on) state.autoTimer = setInterval(function () { loadAll().catch(function () {}); loadPaperTrading(); }, AUTO_REFRESH_MS);
 }

 $("evtSearch").addEventListener("input", function (e) { state.filter = e.target.value; renderEvents(); });
 $("refreshBtn").addEventListener("click", function () { loadAll().catch(function () {}); loadPaperTrading(); });
 $("autoToggle").addEventListener("change", function (e) { setAutoRefresh(e.target.checked); });

 loadAll().catch(function (e) {
  var loadState = $("loadState");
  loadState.hidden = false; loadState.className = "state error";
  loadState.innerHTML = "Could not load live data (" + esc(e.message || String(e)) + ").";
 });
 loadPaperTrading();
})();
