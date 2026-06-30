// Prover wrapper.
//
// Proving is a native RISC Zero operation, so the SDK shells out to the `sotto-host`
// binary's `prove` subcommand (JSON in -> JSON out). A mandate-violating payment makes
// the guest panic, so the prover returns { ok: false, reason } instead of a receipt --
// that is the hijack defense surfacing as a typed result, not an exception.

import { spawn } from "node:child_process";

export interface ProveRequest {
  mandate: {
    per_tx_cap: number;
    daily_cap: number;
    allowlist: string[]; // hex32 addr ids
    expiry_unix: number;
    owner: string; // hex32
    nonce: number;
  };
  payment: {
    recipient: string; // hex32 addr id
    amount: number;
    timestamp: number;
    payment_nonce: number;
  };
  daily_spent_so_far: number;
}

export interface ProveResult {
  ok: boolean;
  seal?: string; // hex
  journal?: string; // hex (112 bytes)
  image_id?: string; // hex (32 bytes)
  reason?: string;
}

export interface Prover {
  prove(req: ProveRequest): Promise<ProveResult>;
}

/** Runs the local `sotto-host prove` binary. Groth16 proving takes ~1-3 min on a GPU. */
export class LocalProver implements Prover {
  constructor(private binPath: string) {}

  prove(req: ProveRequest): Promise<ProveResult> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.binPath, ["prove"], {
        stdio: ["pipe", "pipe", "inherit"],
      });
      let out = "";
      child.stdout.on("data", (d) => (out += d.toString()));
      child.on("error", reject);
      child.on("close", (code) => {
        if (code !== 0) return reject(new Error(`prover exited ${code}`));
        const line = out.trim().split("\n").pop() ?? "";
        try {
          resolve(JSON.parse(line) as ProveResult);
        } catch {
          reject(new Error(`unparseable prover output: ${out}`));
        }
      });
      child.stdin.write(JSON.stringify(req));
      child.stdin.end();
    });
  }
}

/**
 * A prover that returns pre-generated receipts keyed by payment_nonce. Used for a smooth
 * demo (Groth16 is too slow to wait on live). Falls back to throwing if a nonce is unknown.
 */
export class ReplayProver implements Prover {
  constructor(private byNonce: Record<number, ProveResult>) {}

  async prove(req: ProveRequest): Promise<ProveResult> {
    const r = this.byNonce[req.payment.payment_nonce];
    if (!r) throw new Error(`no pre-generated proof for nonce ${req.payment.payment_nonce}`);
    return r;
  }
}
