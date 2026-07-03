// Sotto agent SDK.
//
// The agent's whole surface is pay() + read helpers. It NEVER sets the mandate; that is
// owner-only. A mandate-violating pay() fails at proving time, before any transaction is
// built, so prompt injection cannot move funds.
//
//   const sotto = new Sotto(cfg)
//   await sotto.setMandate({ perTxCap, dailyCap, allowlist, expiryUnix, owner, nonce })  // owner only
//   const res = await sotto.pay({ recipient, amount })   // { ok, txHash } | { ok:false, reason }

import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  nativeToScVal,
  rpc,
  scValToNative,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { mandateCommitment, addrId, type FullMandate } from "./crypto.js";
import { LocalProver, type Prover, type ProveResult } from "./prover.js";

export interface Mandate {
  perTxCap: bigint;
  dailyCap: bigint;
  allowlist: string[]; // recipient strkeys (G.../C...)
  expiryUnix: number;
  owner: string; // 32-byte hex (owner id committed into the mandate)
  nonce: number;
}

export interface PayResult {
  ok: boolean;
  txHash?: string;
  reason?: string; // e.g. "no valid proof" when the mandate is violated
}

export interface SottoConfig {
  vault: string; // vault contract id
  verifier: string; // VerifierRouter id
  token: string; // SAC used for settlement
  imageId: string; // pinned policy-guest image id (hex32)
  rpcUrl: string;
  networkPassphrase: string;
  ownerSecret: string; // S... secret; signs setMandate and submits payments
  hostBin?: string; // path to the sotto-host binary (default: env SOTTO_HOST_BIN)
  prover?: Prover; // override the prover (e.g. ReplayProver for a fast demo)
}

const hexToBuf = (h: string): Buffer => Buffer.from(h.replace(/^0x/, ""), "hex");
const bytesScVal = (b: Buffer): xdr.ScVal => nativeToScVal(b, { type: "bytes" });
const addrScVal = (a: string): xdr.ScVal => new Address(a).toScVal();

export class Sotto {
  private server: rpc.Server;
  private keypair: Keypair;
  private prover: Prover;
  private mandate?: Mandate;

  constructor(private cfg: SottoConfig) {
    this.server = new rpc.Server(cfg.rpcUrl, { allowHttp: cfg.rpcUrl.startsWith("http://") });
    this.keypair = Keypair.fromSecret(cfg.ownerSecret);
    this.prover =
      cfg.prover ?? new LocalProver(cfg.hostBin ?? process.env.SOTTO_HOST_BIN ?? "sotto-host");
  }

  /** The mandate hash that would be committed for `m` (matches the guest exactly). */
  static commitmentOf(m: Mandate): Buffer {
    return mandateCommitment(toFull(m));
  }

  /** Owner-only: commit the mandate hash on-chain. The plaintext mandate stays local. */
  async setMandate(m: Mandate): Promise<string> {
    this.mandate = m;
    const commitment = mandateCommitment(toFull(m));
    return this.invoke("commit_mandate", [
      addrScVal(this.keypair.publicKey()),
      bytesScVal(commitment),
      bytesScVal(hexToBuf(this.cfg.imageId)),
      addrScVal(this.cfg.verifier),
      addrScVal(this.cfg.token),
    ]);
  }

  /** Load the mandate the SDK proves against (owner already committed it on-chain). */
  useMandate(m: Mandate): void {
    this.mandate = m;
  }

  /**
   * Agent payment. Gathers inputs, runs the prover, then submits execute_payment.
   * Returns { ok:false, reason } when the mandate is violated (no proof is produced),
   * so a prompt-injected agent cannot move funds.
   */
  async pay(args: { recipient: string; amount: bigint; paymentNonce?: number }): Promise<PayResult> {
    if (!this.mandate) throw new Error("no mandate loaded (call setMandate or useMandate first)");
    const m = this.mandate;
    const dailySpent = await this.dailySpent();
    const paymentNonce = args.paymentNonce ?? Math.floor(Date.now() / 1000);

    let proof: ProveResult;
    try {
      proof = await this.prover.prove({
        mandate: {
          per_tx_cap: Number(m.perTxCap),
          daily_cap: Number(m.dailyCap),
          allowlist: m.allowlist.map((s) => addrId(s).toString("hex")),
          expiry_unix: m.expiryUnix,
          owner: m.owner.replace(/^0x/, ""),
          nonce: m.nonce,
        },
        payment: {
          recipient: addrId(args.recipient).toString("hex"),
          amount: Number(args.amount),
          timestamp: Math.floor(Date.now() / 1000),
          payment_nonce: paymentNonce,
        },
        daily_spent_so_far: Number(dailySpent),
      });
    } catch (e) {
      return { ok: false, reason: `prover error: ${(e as Error).message}` };
    }

    if (!proof.ok || !proof.seal || !proof.journal) {
      return { ok: false, reason: proof.reason ?? "no valid proof" };
    }

    const txHash = await this.invoke("execute_payment", [
      bytesScVal(hexToBuf(proof.seal)),
      bytesScVal(hexToBuf(proof.journal)),
      addrScVal(args.recipient),
    ]);
    return { ok: true, txHash };
  }

  /** Read-only: the vault's current daily_spent (stroops). */
  async dailySpent(): Promise<bigint> {
    const val = await this.simulate("daily_spent", []);
    return BigInt(scValToNative(val));
  }

  // --- internals ---

  private async buildTx(method: string, scArgs: xdr.ScVal[]) {
    const source = await this.server.getAccount(this.keypair.publicKey());
    const acct = new Account(source.accountId(), source.sequenceNumber());
    const contract = new Contract(this.cfg.vault);
    return new TransactionBuilder(acct, {
      fee: (Number(BASE_FEE) * 100).toString(),
      networkPassphrase: this.cfg.networkPassphrase,
    })
      .addOperation(contract.call(method, ...scArgs))
      .setTimeout(60)
      .build();
  }

  /** State-changing invoke: prepare (simulate + assemble), sign, send, poll. */
  private async invoke(method: string, scArgs: xdr.ScVal[]): Promise<string> {
    const tx = await this.buildTx(method, scArgs);
    const prepared = await this.server.prepareTransaction(tx);
    prepared.sign(this.keypair);
    const sent = await this.server.sendTransaction(prepared);
    if (sent.status === "ERROR") {
      throw new Error(`send failed: ${JSON.stringify(sent.errorResult)}`);
    }
    // Poll for inclusion.
    for (let i = 0; i < 30; i++) {
      const got = await this.server.getTransaction(sent.hash);
      if (got.status === rpc.Api.GetTransactionStatus.SUCCESS) return sent.hash;
      if (got.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`tx ${sent.hash} failed`);
      }
      await sleep(1000);
    }
    throw new Error(`tx ${sent.hash} not confirmed in time`);
  }

  /** Read-only simulate; returns the host function result ScVal. */
  private async simulate(method: string, scArgs: xdr.ScVal[]): Promise<xdr.ScVal> {
    const tx = await this.buildTx(method, scArgs);
    const sim = await this.server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
      throw new Error(`simulation failed for ${method}`);
    }
    return sim.result.retval;
  }
}

function toFull(m: Mandate): FullMandate {
  const owner = hexToBuf(m.owner);
  if (owner.length !== 32) throw new Error("mandate.owner must be 32 bytes (hex)");
  return {
    perTxCap: m.perTxCap,
    dailyCap: m.dailyCap,
    allowlist: m.allowlist,
    expiryUnix: m.expiryUnix,
    owner,
    nonce: m.nonce,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export { LocalProver, BonsaiProver, ReplayProver } from "./prover.js";
export type { Prover, ProveResult, ProveRequest } from "./prover.js";
export { mandateCommitment, addrId } from "./crypto.js";
