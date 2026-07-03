#!/usr/bin/env node
// Sotto onboarding CLI (testnet).
//
// Turns "hand-write Soroban invokes" into a couple of commands:
//
//   sotto create-vault --per-tx 5 --daily 20 --allow G...,G... --fund 100
//   sotto set-mandate  --vault C... --per-tx 5 --daily 20 --allow G...
//   sotto status       --vault C...
//
// Identity comes from a stellar-cli key alias (--key, default "deployer"). The secret is
// read via `stellar keys show` and NEVER printed. Verifier / token / image_id default to
// the live testnet deployment (override via SOTTO_VERIFIER / SOTTO_TOKEN / SOTTO_IMAGE_ID).
// This is the onboarding gap-filler: an owner spins up a mandate-gated vault without
// writing any Soroban. A hosted factory contract + dashboard are the next step (see README).

import { execFileSync } from "node:child_process";
import { Sotto, addrId, type Mandate } from "./index.js";

const NET = {
  verifier: process.env.SOTTO_VERIFIER ?? "CCRASUHKHFUT5MVUAQBHVVEXZLTW2HVV5UJRXMJJVGGSQOBOJZKAO37F",
  token: process.env.SOTTO_TOKEN ?? "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  imageId: process.env.SOTTO_IMAGE_ID ?? "60cce52d9bb80aba4a3b20b5769a9d1497819dfcf3f7e01e78882a9bf4ba9593",
  rpcUrl: process.env.SOTTO_RPC ?? "https://soroban-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  explorer: "https://stellar.expert/explorer/testnet",
  wasm: process.env.SOTTO_VAULT_WASM ?? "target/wasm32v1-none/release/sotto_vault.wasm",
  network: "testnet",
};

type Flags = Record<string, string | boolean>;

function parseArgs(argv: string[]): { _: string[]; flags: Flags } {
  const _: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) flags[key] = true;
      else {
        flags[key] = next;
        i++;
      }
    } else _.push(a);
  }
  return { _, flags };
}

const str = (v: string | boolean | undefined): string | undefined => (typeof v === "string" ? v : undefined);
const stellar = (args: string[]): string => execFileSync("stellar", args, { encoding: "utf8" }).trim();
const keySecret = (alias: string): string => stellar(["keys", "show", alias]); // captured, never printed
const keyAddress = (alias: string): string => stellar(["keys", "address", alias]);
const xlmToStroops = (x: string | number): number => Math.round(parseFloat(String(x)) * 1e7);

// Stellar contract ids are base32 (C + 55 chars). Pull the id out of the deploy output.
function extractContractId(out: string): string {
  const id = out
    .split("\n")
    .map((s) => s.trim())
    .reverse()
    .find((s) => /^C[A-Z2-7]{55}$/.test(s));
  if (!id) throw new Error(`could not parse a contract id from deploy output:\n${out}`);
  return id;
}

function buildMandate(flags: Flags, ownerAddr: string): Mandate {
  const allow = str(flags.allow)
    ? String(flags.allow).split(",").map((s) => s.trim()).filter(Boolean)
    : [];
  return {
    perTxCap: BigInt(xlmToStroops(str(flags["per-tx"]) ?? "5")),
    dailyCap: BigInt(xlmToStroops(str(flags.daily) ?? "20")),
    allowlist: allow,
    expiryUnix: Number(str(flags.expiry) ?? 4102444800),
    owner: addrId(ownerAddr).toString("hex"),
    nonce: Number(str(flags.nonce) ?? 1),
  };
}

function sottoFor(vault: string, ownerSecret: string): Sotto {
  return new Sotto({
    vault,
    verifier: NET.verifier,
    token: NET.token,
    imageId: NET.imageId,
    rpcUrl: NET.rpcUrl,
    networkPassphrase: NET.networkPassphrase,
    ownerSecret,
  });
}

const HELP = `sotto - onboarding CLI (testnet)

  create-vault   deploy a fresh mandate-gated vault, commit the mandate, optionally fund it
      --key <alias>     stellar-cli key alias (default "deployer")
      --per-tx <xlm>    per-transaction cap        (default 5)
      --daily <xlm>     daily cap                  (default 20)
      --allow <G,..>    comma-separated allowlist of payee strkeys
      --expiry <unix>   mandate expiry             (default year 2100)
      --fund <xlm>      transfer this much XLM into the new vault

  set-mandate    rotate the mandate on an existing vault
      --vault <C...>    vault contract id (or SOTTO_VAULT)   [required]
      (same mandate flags as create-vault)

  status         show a vault's daily_spent + wiring
      --vault <C...>    vault contract id (or SOTTO_VAULT)   [required]

Identity: --key is a stellar-cli key alias; its secret is read via 'stellar keys show' and
never printed. verifier/token/image_id default to the live testnet deployment. Run
create-vault from the repo root (or set SOTTO_VAULT_WASM) so it can find the vault wasm.`;

async function main(): Promise<void> {
  const { _, flags } = parseArgs(process.argv.slice(2));
  const cmd = _[0];
  const alias = str(flags.key) ?? process.env.SOTTO_KEY ?? "deployer";

  if (!cmd || cmd === "help" || flags.help) {
    console.log(HELP);
    return;
  }

  if (cmd === "create-vault") {
    const ownerAddr = keyAddress(alias);
    const ownerSecret = keySecret(alias);
    console.log(`deploying vault (owner ${ownerAddr}, key "${alias}")...`);
    const vault = extractContractId(
      stellar(["contract", "deploy", "--wasm", NET.wasm, "--source", alias, "--network", NET.network]),
    );
    console.log(`vault deployed: ${vault}`);

    const mandate = buildMandate(flags, ownerAddr);
    const tx = await sottoFor(vault, ownerSecret).setMandate(mandate);
    const commitment = Sotto.commitmentOf(mandate).toString("hex");
    console.log(`mandate committed (${commitment.slice(0, 16)}..) tx ${tx}`);

    if (str(flags.fund)) {
      const stroops = xlmToStroops(str(flags.fund)!);
      stellar([
        "contract", "invoke", "--id", NET.token, "--source", alias, "--network", NET.network,
        "--", "transfer", "--from", ownerAddr, "--to", vault, "--amount", String(stroops),
      ]);
      console.log(`funded vault with ${str(flags.fund)} XLM`);
    }

    console.log(`\ndone. vault ${vault}`);
    console.log(`  per-tx ${Number(mandate.perTxCap) / 1e7} XLM  daily ${Number(mandate.dailyCap) / 1e7} XLM  allowlist ${mandate.allowlist.length}`);
    console.log(`  explorer ${NET.explorer}/contract/${vault}`);
    console.log(`  next: point your agent at this vault and call sotto.pay() -- BonsaiProver (prod, ~sec) or LocalProver (dev).`);
    return;
  }

  if (cmd === "set-mandate") {
    const vault = str(flags.vault) ?? process.env.SOTTO_VAULT;
    if (!vault) throw new Error("set-mandate needs --vault C... (or SOTTO_VAULT)");
    const ownerAddr = keyAddress(alias);
    const mandate = buildMandate(flags, ownerAddr);
    const tx = await sottoFor(vault, keySecret(alias)).setMandate(mandate);
    console.log(`mandate updated on ${vault}`);
    console.log(`  commitment ${Sotto.commitmentOf(mandate).toString("hex")}`);
    console.log(`  tx ${NET.explorer}/tx/${tx}`);
    return;
  }

  if (cmd === "status") {
    const vault = str(flags.vault) ?? process.env.SOTTO_VAULT;
    if (!vault) throw new Error("status needs --vault C... (or SOTTO_VAULT)");
    const daily = await sottoFor(vault, keySecret(alias)).dailySpent();
    console.log(`vault       ${vault}`);
    console.log(`verifier    ${NET.verifier}`);
    console.log(`token       ${NET.token}`);
    console.log(`image_id    ${NET.imageId}`);
    console.log(`daily_spent ${Number(daily) / 1e7} XLM`);
    return;
  }

  console.error(`unknown command: ${cmd}\n`);
  console.log(HELP);
  process.exit(1);
}

main().catch((e) => {
  console.error("error:", e?.message ?? e);
  process.exit(1);
});
