// Meridian Week Equities — live US equities bot for predicted-stocks-week-01.
// Five NYSE sessions (23, 24 early-close, 28, 29, 30 Dec 2026), scored by
// annualized MPPM(gamma=10) over daily splits. Gamma 10 punishes variance
// hard, so exposure is modest, trend-conditioned, built in tranches, and
// flattened before every close (no overnight gap variance). Every race
// order is tagged mf1.<commit8>.<n> with a persistent counter.
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const API = process.env.PREDICTED_API_URL || "https://api.predicted.gg";
const KEY = process.env.CT_API_KEY || "";
const COMMIT8 = process.env.RACE_COMMIT8 || "";
const STATE_PATH = process.env.BOT_STATE || "/tmp/meridian-week-state.json";
const SYMBOLS = ["SPY", "QQQ", "AAPL", "MSFT", "NVDA"];
const BASE_W = { SPY: 0.34, QQQ: 0.26, AAPL: 0.14, MSFT: 0.13, NVDA: 0.13 };
// Session calendar: date (ET) -> close minute-of-day ET.
const SESSIONS = {
  "2026-12-23": 16 * 60,
  "2026-12-24": 13 * 60,
  "2026-12-28": 16 * 60,
  "2026-12-29": 16 * 60,
  "2026-12-30": 16 * 60,
};
const TRANCHES = [9 * 60 + 40, 10 * 60 + 15, 11 * 60, 12 * 60, 13 * 60 + 30, 14 * 60 + 30];

function loadState() {
  if (existsSync(STATE_PATH)) {
    try { return JSON.parse(readFileSync(STATE_PATH, "utf8")); } catch { /* fresh */ }
  }
  return { seq: 0, done: {}, dayStartEquity: {}, halted: {} };
}
function saveState(s) { writeFileSync(STATE_PATH, JSON.stringify(s, null, 2)); }
const log = (...a) => console.log(new Date().toISOString(), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function etNow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(new Date());
  const g = (t) => parts.find((p) => p.type === t).value;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, minute: Number(g("hour")) * 60 + Number(g("minute")) };
}

async function api(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json", ...(opts.headers || {}) },
  });
  const text = await res.text();
  let doc = null;
  try { doc = JSON.parse(text); } catch { /* keep null */ }
  if (!res.ok) throw new Error(`${path} HTTP ${res.status}: ${text.slice(0, 200)}`);
  return doc;
}

// Intraday 5m bars from Yahoo chart API: {open, last, ago30, dayHigh, dayLow}
async function intraday(symbol) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}?interval=5m&range=1d`;
  const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0", accept: "application/json" } });
  if (!res.ok) throw new Error(`yahoo ${symbol} HTTP ${res.status}`);
  const doc = await res.json();
  const r = doc?.chart?.result?.[0];
  const q = r?.indicators?.quote?.[0];
  const closes = (q?.close || []).filter((x) => Number.isFinite(x));
  const opens = (q?.open || []).filter((x) => Number.isFinite(x));
  if (closes.length < 2 || opens.length < 1) throw new Error(`yahoo ${symbol} thin data`);
  return {
    open: opens[0],
    last: closes[closes.length - 1],
    ago30: closes[Math.max(0, closes.length - 7)],
    high: Math.max(...closes),
    low: Math.min(...closes),
  };
}

async function placeOrder(state, req) {
  state.seq += 1;
  const body = { ...req, client_order_id: `mf1.${COMMIT8}.${state.seq}` };
  saveState(state); // persist counter before send: restart never reuses an id
  const accepted = await api("/v1/orders", { method: "POST", body: JSON.stringify(body) });
  log("order", body.client_order_id, body.side, body.symbol, body.notional || body.qty,
    accepted?.order?.status || "accepted");
  return accepted;
}

async function accountAndPositions() {
  const [account, posList] = await Promise.all([api("/v1/account"), api("/v1/positions")]);
  const equity = Number(account.equity ?? account.cash ?? 0);
  if (!(equity > 0)) throw new Error("equity unavailable");
  const positions = new Map((posList.items || []).map((p) => [String(p.symbol), {
    qty: Number(p.qty ?? 0),
    mark: p.mark_price != null ? Number(p.mark_price) : null,
  }]));
  return { equity, positions };
}

// Trend score in [-1, 1] from SPY: vs open, last-30m momentum, range position.
function trendScore(spy) {
  const vsOpen = (spy.last - spy.open) / spy.open;
  const mom30 = (spy.last - spy.ago30) / spy.ago30;
  const rangePos = spy.high > spy.low ? (spy.last - spy.low) / (spy.high - spy.low) : 0.5;
  return clamp(vsOpen * 90, -1, 1) * 0.45 + clamp(mom30 * 160, -1, 1) * 0.35 + (rangePos - 0.5) * 2 * 0.2;
}

async function rebalance(state, date, minute, closeMinute) {
  const { equity, positions } = await accountAndPositions();
  if (!state.dayStartEquity[date]) { state.dayStartEquity[date] = equity; saveState(state); }
  const dayRet = equity / state.dayStartEquity[date] - 1;
  const flattenAt = closeMinute - 10;
  const flatten = minute >= flattenAt || state.halted[date];

  const bars = {};
  for (const s of SYMBOLS) bars[s] = await intraday(s);
  const score = trendScore(bars.SPY);

  // Daily guardrails first: hard stop flattens, strong profit trims.
  if (!flatten && dayRet <= -0.007) {
    state.halted[date] = true; saveState(state);
    log("day stop-loss hit", date, dayRet.toFixed(4), "flattening");
    return rebalance(state, date, minute, closeMinute);
  }
  let exposure = 0;
  if (!flatten) {
    // Weak/negative trend: token exposure only (keeps fills, near-cash MPPM).
    // Strong trend: scale to at most 55% — gamma=10 optimal fraction is low.
    exposure = score <= 0 ? 0.08 : 0.14 + 0.41 * score;
    if (dayRet >= 0.005) exposure = Math.min(exposure, 0.18); // protect the day
    const minutesLeft = closeMinute - minute;
    if (minutesLeft < 45) exposure *= 0.6; // de-risk into the close
  }
  log("rebalance", date, minute, "score", score.toFixed(3), "exposure", exposure.toFixed(3),
    "equity", equity.toFixed(2), "dayRet", dayRet.toFixed(4), flatten ? "FLATTEN" : "");

  // Relative-strength tilt: overweight symbols beating SPY since open,
  // drop laggards when the tape is weak.
  const spyRet = bars.SPY.last / bars.SPY.open - 1;
  const weights = {};
  let wSum = 0;
  for (const s of SYMBOLS) {
    const rel = bars[s].last / bars[s].open - 1 - spyRet;
    let w = BASE_W[s] * clamp(1 + rel * 60, 0.35, 1.8);
    if (score <= 0 && s !== "SPY" && s !== "QQQ") w *= 0.4;
    weights[s] = w; wSum += w;
  }
  for (const s of SYMBOLS) {
    const target = flatten ? 0 : equity * exposure * (weights[s] / wSum);
    const pos = positions.get(s) || { qty: 0, mark: null };
    const price = pos.mark && pos.mark > 0 ? pos.mark : bars[s].last;
    const current = pos.qty * price;
    const delta = target - current;
    if (Math.abs(delta) < Math.max(25, equity * 0.008)) continue;
    if (delta > 0) {
      await placeOrder(state, {
        symbol: s, asset_class: "stock", side: "buy", type: "market",
        notional: delta.toFixed(2), time_in_force: "day",
      });
    } else {
      const qty = Math.min(pos.qty, Math.abs(delta) / price);
      if (!(qty > 0)) continue;
      await placeOrder(state, {
        symbol: s, asset_class: "stock", side: "sell", type: "market",
        qty: qty.toFixed(6), time_in_force: "day",
      });
    }
    await sleep(400);
  }
}

async function main() {
  if (!KEY) throw new Error("CT_API_KEY missing");
  if (!/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error("RACE_COMMIT8 must be 8 hex chars");
  const state = loadState();
  log("Meridian Week Equities bot up, seq", state.seq);
  for (;;) {
    try {
      const { date, minute } = etNow();
      const closeMinute = SESSIONS[date];
      if (closeMinute && minute >= 9 * 60 + 35 && minute < closeMinute) {
        const due = TRANCHES.filter((t) => t < closeMinute - 15 && minute >= t && !state.done[`${date}@${t}`]);
        const flattenDue = minute >= closeMinute - 10 && !state.done[`${date}@flat`];
        if (due.length || flattenDue) {
          await rebalance(state, date, minute, closeMinute);
          for (const t of due) state.done[`${date}@${t}`] = true;
          if (flattenDue) state.done[`${date}@flat`] = true;
          saveState(state);
        }
      }
    } catch (err) {
      log("loop error:", err.message);
    }
    await sleep(30000);
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
