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
// GitHub Actions, writing data/scan-report.json. Porting all of that to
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

 // ---- Kalshi: via this site's own Netlify Function ----

 async function fetchKalshi(resource) {
  var res = await fetch("/.netlify/functions/kalshi?resource=" + resource, { cache: "no-store" });
  var body = await res.json();
  if (!res.ok || !body.ok) throw new Error(body.error || ("HTTP " + res.status));
  return body;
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
  if (on) state.autoTimer = setInterval(function () { loadAll().catch(function () {}); }, AUTO_REFRESH_MS);
 }

 $("evtSearch").addEventListener("input", function (e) { state.filter = e.target.value; renderEvents(); });
 $("refreshBtn").addEventListener("click", function () { loadAll().catch(function () {}); });
 $("autoToggle").addEventListener("change", function (e) { setAutoRefresh(e.target.checked); });

 loadAll().catch(function (e) {
  var loadState = $("loadState");
  loadState.hidden = false; loadState.className = "state error";
  loadState.innerHTML = "Could not load live data (" + esc(e.message || String(e)) + ").";
 });
})();
