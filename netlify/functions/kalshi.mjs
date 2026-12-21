// Server-side proxy for Kalshi's public markets/events API.
//
// Why this exists: a dedicated CORS check (.github/workflows/cors-check.yml),
// run for real against api.elections.kalshi.com, got HTTP 403 with no CORS
// headers on both a plain GET and an OPTIONS preflight sent with a
// browser-style Origin header. Kalshi needs no API key to read this data,
// but it does actively refuse a browser calling it directly from another
// origin. A server-to-server call is unaffected (this is exactly what this
// repo's own GitHub Actions scanner already does hourly) — so this
// function makes that server-to-server call on Netlify's infrastructure,
// and web/app.js calls this function instead of Kalshi directly.
//
// Logic here is a hand-ported mirror of src/lib/providers/kalshi.ts and
// kalshiEvents.ts (same cursor-pagination shape, same field mapping).
// KEEP IN SYNC BY HAND if those change — see lib/classifier.mjs for why
// there's no shared import between this and the TypeScript source.

import { classifyMarketCategory } from './lib/classifier.mjs';

const BASE_URL = process.env.KALSHI_API_BASE_URL || 'https://api.elections.kalshi.com/trade-api/v2';

function numberValue(value) {
 const n = Number(value);
 return Number.isFinite(n) ? n : undefined;
}

function contractTitle(row, index) {
 const parts = [row.title, row.subtitle, row.yes_sub_title].map(x => String(x ?? '').trim()).filter(Boolean);
 return [...new Set(parts)].join(' — ') || `Kalshi ${index + 1}`;
}

function eventTitle(row, index) {
 const parts = [row.title, row.sub_title].map(x => String(x ?? '').trim()).filter(Boolean);
 return [...new Set(parts)].join(' — ') || `Kalshi event ${index + 1}`;
}

async function fetchJson(url) {
 const controller = new AbortController();
 const timer = setTimeout(() => controller.abort(), 8000);
 try {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
  return { ok: res.ok, status: res.status, body: res.ok ? await res.json() : null };
 } finally {
  clearTimeout(timer);
 }
}

async function fetchMarkets() {
 const rows = [];
 let cursor;
 for (let page = 0; page < 10; page++) {
  const url = new URL(BASE_URL.replace(/\/$/, '') + '/markets');
  url.searchParams.set('status', 'open');
  url.searchParams.set('limit', '1000');
  if (cursor) url.searchParams.set('cursor', cursor);
  const res = await fetchJson(url);
  if (!res.ok) {
   if (!cursor) throw new Error(`HTTP ${res.status}`);
   break; // a later page failing just means stop here, keep what we have
  }
  const pageRows = Array.isArray(res.body.markets) ? res.body.markets : [];
  rows.push(...pageRows);
  if (!res.body.cursor || pageRows.length === 0) break;
  cursor = res.body.cursor;
 }
 return rows.map((row, index) => {
  const title = contractTitle(row, index);
  const yesBid = numberValue(row.yes_bid_dollars);
  const yesAsk = numberValue(row.yes_ask_dollars);
  const quote = {
   id: 'kalshi:' + (row.ticker || index),
   venue: 'Kalshi',
   category: classifyMarketCategory(title, row.category),
   title,
   analyticsOnly: true,
   executionEnabled: false
  };
  if (yesBid !== undefined && yesBid > 0) quote.yesBid = yesBid;
  if (yesAsk !== undefined && yesAsk > 0) quote.yesAsk = yesAsk;
  const volume = numberValue(row.volume_fp);
  const liquidity = numberValue(row.open_interest_fp);
  if (volume !== undefined && volume > 0) quote.volume = volume;
  if (liquidity !== undefined && liquidity > 0) quote.liquidity = liquidity;
  const expiresAt = row.close_time || row.expected_expiration_time;
  if (expiresAt) quote.expiresAt = expiresAt;
  const eventId = row.event_ticker || row.series_ticker;
  if (eventId) quote.eventId = eventId;
  return quote;
 }).filter(q => q.title && (q.yesBid !== undefined || q.yesAsk !== undefined));
}

async function fetchEvents() {
 const rows = [];
 let cursor;
 for (let page = 0; page < 30; page++) {
  const url = new URL(BASE_URL.replace(/\/$/, '') + '/events');
  url.searchParams.set('status', 'open');
  url.searchParams.set('limit', '200');
  if (cursor) url.searchParams.set('cursor', cursor);
  const res = await fetchJson(url);
  if (!res.ok) {
   if (!cursor) throw new Error(`HTTP ${res.status}`);
   break;
  }
  const pageRows = Array.isArray(res.body.events) ? res.body.events : [];
  rows.push(...pageRows);
  if (!res.body.cursor || pageRows.length === 0) break;
  cursor = res.body.cursor;
 }
 return rows.map((row, index) => {
  const title = eventTitle(row, index);
  return {
   venue: 'Kalshi',
   eventId: row.event_ticker || row.series_ticker || `kalshi-event-${index}`,
   title,
   category: classifyMarketCategory(title, row.category)
  };
 }).filter(e => e.title);
}

export default async (request) => {
 const url = new URL(request.url);
 const resource = url.searchParams.get('resource') || 'markets';
 try {
  if (resource === 'events') {
   const events = await fetchEvents();
   return Response.json({ ok: true, events });
  }
  if (resource === 'markets') {
   const quotes = await fetchMarkets();
   return Response.json({ ok: true, quotes });
  }
  return Response.json({ ok: false, error: `unknown resource "${resource}"` }, { status: 400 });
 } catch (error) {
  return Response.json({ ok: false, error: error instanceof Error ? error.message : 'Kalshi request failed' }, { status: 502 });
 }
};

// No `export const config = { path: ... }` here on purpose: a Netlify
// Agent Runner deploy (2026-12-20) found that setting path to this
// function's own reserved default path ('/.netlify/functions/kalshi')
// makes Netlify refuse to route it at all — the endpoint 404'd and the
// dashboard's Kalshi feed never loaded. Every Netlify Function is already
// served at /.netlify/functions/<name> with no config needed; only set
// `config.path` to move a function to a custom route.
