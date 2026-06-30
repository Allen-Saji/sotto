// Off-chain replication of the guest's commitment scheme.
//
// These functions MUST match guest/src/main.rs byte-for-byte. If they drift, the
// commitment the owner stores at setMandate() time will not equal the commitment the
// guest proves at pay() time, and every payment will be rejected with WrongMandate.
//
// Layout (v1, sha256):
//   addr_id(strkey)      = sha256(utf8 bytes of the G.../C... strkey)
//   allowlist_root(ids)  = fold acc=zeros32, a => sha256(acc || a)
//   mandate_commitment   = sha256( per_tx_cap_le8 || daily_cap_le8 || expiry_le8
//                                  || owner32 || nonce_le8 || allowlist_root )
//   nullifier            = sha256( mandate_commitment || payment_nonce_le8 )

import { createHash } from "node:crypto";

const sha256 = (...parts: Buffer[]): Buffer => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};

const u64le = (n: bigint): Buffer => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};

/** Canonical recipient/allowlist id: sha256 of the strkey's ASCII bytes. */
export const addrId = (strkey: string): Buffer => sha256(Buffer.from(strkey, "ascii"));

/** Ordered fold of the allowlist ids into one 32-byte root (v1). */
export const allowlistRoot = (ids: Buffer[]): Buffer => {
  let acc: Buffer = Buffer.alloc(32);
  for (const id of ids) acc = sha256(acc, id);
  return acc;
};

export interface FullMandate {
  perTxCap: bigint;
  dailyCap: bigint;
  allowlist: string[]; // recipient strkeys
  expiryUnix: number;
  owner: Buffer; // 32 bytes
  nonce: number;
}

/** The on-chain commitment of the (private) mandate. */
export const mandateCommitment = (m: FullMandate): Buffer =>
  sha256(
    u64le(m.perTxCap),
    u64le(m.dailyCap),
    u64le(BigInt(m.expiryUnix)),
    m.owner,
    u64le(BigInt(m.nonce)),
    allowlistRoot(m.allowlist.map(addrId)),
  );

/** Anti-replay tag for one payment under a mandate. */
export const nullifier = (commitment: Buffer, paymentNonce: number): Buffer =>
  sha256(commitment, u64le(BigInt(paymentNonce)));
