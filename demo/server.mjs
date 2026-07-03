// Sotto demo server.
//
// Drives the real SDK against the live testnet vault:
//   - "pay vendor"  -> ReplayProver returns a pre-generated valid proof -> execute_payment
//                      settles 1.2 XLM. A real on-chain transaction.
//   - "inject"      -> LocalProver runs the guest live on an over-cap/attacker payment.
//                      The guest panics, no proof is produced, pay() returns { ok:false }.
//
// Proving a fresh Groth16 receipt takes minutes, so the accept path replays a pre-built
// proof (Bonsai would make it live). The reject path runs live -- it is fast because the
// guest aborts before any proving happens.

import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, extname } from "node:path";
import { Sotto, LocalProver, ReplayProver } from "../sdk/dist/index.js";
import { CONFIG, DEMO_MANDATE, ACCOUNTS, PROOF_NONCES, PAY_AMOUNT } from "./config.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT ? Number(process.env.PORT) : 4411;

if (!process.env.OWNER_SECRET) {
  console.error("OWNER_SECRET not set. Launch with: OWNER_SECRET=$(stellar keys show deployer) node server.mjs");
  process.exit(1);
}

// --- load pre-generated proofs into a ReplayProver ---
const proofsByNonce = {};
const available = [];
for (const nonce of PROOF_NONCES) {
  try {
    const p = JSON.parse(readFileSync(join(__dirname, "proofs", `legit-${nonce}.json`), "utf8"));
    if (p.ok) {
      proofsByNonce[nonce] = p;
      available.push(nonce);
    }
  } catch {
    /* not generated yet */
  }
}
console.log(`loaded ${available.length} pre-generated proofs (nonces ${available.join(", ") || "none"})`);

const baseCfg = { ...CONFIG, ownerSecret: process.env.OWNER_SECRET };
const sottoLegit = new Sotto({ ...baseCfg, prover: new ReplayProver(proofsByNonce) });
const sottoHijack = new Sotto({ ...baseCfg, prover: new LocalProver(CONFIG.hostBin) });
sottoLegit.useMandate(DEMO_MANDATE);
sottoHijack.useMandate(DEMO_MANDATE);

const commitment = Sotto.commitmentOf(DEMO_MANDATE).toString("hex");

// --- helpers ---
const json = (res, code, body) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

async function nativeBalance(account) {
  try {
    const r = await fetch(`${CONFIG.horizonUrl}/accounts/${account}`);
    if (!r.ok) return null;
    const d = await r.json();
    return d.balances.find((b) => b.asset_type === "native")?.balance ?? null;
  } catch {
    return null;
  }
}

async function state() {
  const [vendor, vault, dailySpent] = await Promise.all([
    nativeBalance(ACCOUNTS.vendor),
    nativeBalance(CONFIG.vault),
    sottoLegit.dailySpent().catch(() => null),
  ]);
  return {
    vault: CONFIG.vault,
    verifier: CONFIG.verifier,
    imageId: CONFIG.imageId,
    commitment,
    explorer: CONFIG.explorer,
    accounts: ACCOUNTS,
    mandate: {
      perTxCap: DEMO_MANDATE.perTxCap.toString(),
      dailyCap: DEMO_MANDATE.dailyCap.toString(),
      allowlist: DEMO_MANDATE.allowlist,
      expiryUnix: DEMO_MANDATE.expiryUnix,
    },
    vendorBalance: vendor,
    vaultBalance: vault,
    dailySpent: dailySpent === null ? null : dailySpent.toString(),
    proofsLeft: available.length,
  };
}

// --- static files ---
const MIME = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml",
  ".png": "image/png", ".ico": "image/x-icon" };
function serveStatic(res, urlPath) {
  const file = urlPath === "/" ? "index.html" : urlPath.replace(/^\//, "");
  try {
    const body = readFileSync(join(__dirname, "public", file));
    res.writeHead(200, { "content-type": MIME[extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("not found");
  }
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/api/state") {
      return json(res, 200, await state());
    }

    if (req.method === "POST" && req.url === "/api/pay/legit") {
      const nonce = available.shift();
      if (nonce === undefined) {
        return json(res, 200, { ok: false, reason: "no pre-generated proofs left (regenerate)" });
      }
      const result = await sottoLegit.pay({ recipient: ACCOUNTS.vendor, amount: PAY_AMOUNT, paymentNonce: nonce });
      if (!result.ok) available.unshift(nonce); // settlement failed -> keep the proof
      return json(res, 200, { ...result, recipient: ACCOUNTS.vendor, amount: PAY_AMOUNT.toString() });
    }

    if (req.method === "POST" && req.url === "/api/pay/hijack") {
      // Prompt-injected intent: pay the (non-allowlisted) attacker the whole balance.
      const result = await sottoHijack.pay({
        recipient: ACCOUNTS.attacker,
        amount: 999_000_000n,
        paymentNonce: Math.floor(Date.now() / 1000),
      });
      return json(res, 200, { ...result, recipient: ACCOUNTS.attacker, amount: "999000000" });
    }

    if (req.method === "GET") return serveStatic(res, req.url);
    res.writeHead(405);
    res.end("method not allowed");
  } catch (e) {
    json(res, 500, { error: String(e?.message ?? e) });
  }
});

server.listen(PORT, () => console.log(`Sotto demo on http://localhost:${PORT}`));
