// Sotto agent SDK.
//
// The agent's whole surface is pay() + read helpers. It NEVER sets the mandate;
// that is owner-only. A mandate-violating pay() fails at proving time, before any
// transaction is built, so prompt injection cannot move funds.

export interface Mandate {
  perTxCap: bigint;
  dailyCap: bigint;
  allowlist: string[]; // recipient ids
  expiryUnix: number;
}

export interface PayResult {
  ok: boolean;
  txHash?: string;
  reason?: string; // e.g. "no valid proof" when the mandate is violated
}

export interface SottoConfig {
  vault: string; // vault contract id
  verifier: string; // VerifierRouter id
  rpcUrl: string;
  networkPassphrase: string;
  ownerSecret?: string; // owner only, for setMandate
}

export class Sotto {
  constructor(private cfg: SottoConfig) {}

  /** Owner-only: commit the mandate hash on-chain. Plaintext stays local. */
  async setMandate(_m: Mandate): Promise<void> {
    // TODO(day9):
    // 1. compute mandate_commitment = sha256(packed mandate) EXACTLY as guest/src/main.rs
    // 2. invoke vault.commit_mandate(owner, commitment, imageId, verifier, token)
    throw new Error("setMandate: not implemented (day 9)");
  }

  /**
   * Agent payment. Gathers inputs, runs the prover (local Groth16 or Bonsai),
   * then submits vault.execute_payment(seal, journal, recipient).
   * Returns { ok:false, reason } when the mandate is violated (no proof produced).
   */
  async pay(_args: { recipient: string; amount: bigint }): Promise<PayResult> {
    // TODO(day9):
    // 1. build the guest Input (mandate, payment, current daily_spent read from vault)
    // 2. run the prover -> { seal, journalBytes }. On prover error -> return {ok:false, reason:"no valid proof"}
    // 3. invoke vault.execute_payment(seal, journalBytes, recipient); return tx hash
    throw new Error("pay: not implemented (day 9)");
  }

  async dailySpent(): Promise<bigint> {
    // TODO(day9): read-only invoke vault.daily_spent()
    throw new Error("dailySpent: not implemented (day 9)");
  }
}
