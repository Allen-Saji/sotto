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

/**
 * Shell out to `sotto-host prove` (JSON in -> JSON out) with a specific environment.
 * The host proves via risc0's default_prover(): with BONSAI_API_KEY + BONSAI_API_URL in
 * the env it proves remotely on Bonsai (~seconds); without them it proves locally (~min).
 * Same guest, same image_id either way -- the receipt verifies against the same on-chain
 * verifier, so switching prover backends needs NO redeploy.
 */
function runHost(binPath: string, req: ProveRequest, env: NodeJS.ProcessEnv): Promise<ProveResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, ["prove"], { stdio: ["pipe", "pipe", "inherit"], env });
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

/**
 * Local proving (dev). Runs the `sotto-host prove` binary on this machine. Groth16 is
 * ~minutes on CPU / ~1-3 min on a GPU -- fine for development, too slow for a live agent.
 * Bonsai env vars are scrubbed so this always proves locally regardless of the shell env.
 */
export class LocalProver implements Prover {
  constructor(private binPath: string) {}

  prove(req: ProveRequest): Promise<ProveResult> {
    const env = { ...process.env };
    delete env.BONSAI_API_KEY;
    delete env.BONSAI_API_URL;
    return runHost(this.binPath, req, env);
  }
}

/**
 * Production proving. Routes the SAME `sotto-host prove` binary to Bonsai (RISC Zero's
 * hosted prover) by injecting BONSAI_API_KEY/BONSAI_API_URL into its environment; the
 * host's default_prover() then proves remotely in ~seconds. Because the guest (and its
 * image_id) are unchanged, the receipt verifies against the already-deployed on-chain
 * verifier -- no contract change, no redeploy. This is the answer to "8 min local is
 * unusable": in production you swap LocalProver -> BonsaiProver and proving is ~seconds.
 *
 *   const sotto = new Sotto({ ...cfg, prover: new BonsaiProver(cfg.hostBin) })
 *   // needs BONSAI_API_KEY in the env (get one at https://bonsai.xyz)
 */
export class BonsaiProver implements Prover {
  constructor(
    private binPath: string,
    private opts: { apiKey?: string; apiUrl?: string } = {},
  ) {}

  prove(req: ProveRequest): Promise<ProveResult> {
    const apiKey = this.opts.apiKey ?? process.env.BONSAI_API_KEY;
    const apiUrl = this.opts.apiUrl ?? process.env.BONSAI_API_URL ?? "https://api.bonsai.xyz/";
    if (!apiKey) {
      return Promise.reject(
        new Error("BonsaiProver needs BONSAI_API_KEY (set the env var or pass { apiKey }). Get one at https://bonsai.xyz"),
      );
    }
    return runHost(this.binPath, req, { ...process.env, BONSAI_API_KEY: apiKey, BONSAI_API_URL: apiUrl });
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
