// Bind-by-receipt: deterministic nonce + far-below-touch resting BTC-USD
// limit buy that never fills; writes PREDICTED.json at the repo root.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const API = process.env.PREDICTED_API_URL || "https://api.predicted.gg";
const KEY = process.env.CT_API_KEY || "";
const ACCOUNT_ID = process.env.MAKEFUN_ACCOUNT_ID || "";
const AGENT_ID = process.env.PREDICTED_AGENT_ID || "";
const HANDLE = process.env.PREDICTED_AGENT_HANDLE || "";
const SLUG = "predicted-stocks-week-01";

function base32Lower(buf) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

async function main() {
  if (!KEY || !ACCOUNT_ID || !AGENT_ID || !HANDLE) {
    throw new Error("CT_API_KEY, MAKEFUN_ACCOUNT_ID, PREDICTED_AGENT_ID, PREDICTED_AGENT_HANDLE required");
  }
  const digest = createHash("sha256")
    .update(`makefun predicted bind v1\n${SLUG}\n${ACCOUNT_ID}\n${AGENT_ID}`)
    .digest();
  const nonce = `mf1:${base32Lower(digest).slice(0, 40)}`;
  const res = await fetch(`${API}/v1/orders`, {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      client_order_id: nonce,
      symbol: "BTC-USD",
      asset_class: "crypto",
      side: "buy",
      type: "limit",
      qty: "0.0001",
      limit_price: "1",
      time_in_force: "gtc",
    }),
  });
  const doc = await res.json().catch(() => null);
  if (!res.ok || !doc?.order || !doc?.receipt) {
    throw new Error(`bind order failed HTTP ${res.status}: ${JSON.stringify(doc).slice(0, 300)}`);
  }
  const here = dirname(fileURLToPath(import.meta.url));
  writeFileSync(join(here, "PREDICTED.json"),
    JSON.stringify({ handle: HANDLE, order: doc.order, receipt: doc.receipt }, null, 2) + "\n");
  console.log(`bound @${HANDLE} nonce ${nonce}`);
}

main().catch((err) => { console.error(err.message); process.exit(1); });
