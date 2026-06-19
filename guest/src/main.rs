// Sotto policy guest (RISC Zero zkVM).
//
// This program IS the mandate. The deployed image id binds it: the vault accepts a
// payment only if a valid proof from THIS program exists. A prompt-injected agent
// cannot forge such a proof, because a non-compliant payment makes the asserts fail
// and no receipt is produced. That is the hijack defense.
//
// v1 uses sha256 for commitments (guest computes, contract compares the same bytes).
// v2 swaps to Poseidon (cheaper on-chain + ZK-friendly once balances are shielded).
//
// TODO(refactor): move the shared input/output types into a small `core` crate
// imported by both guest and host, instead of duplicating them.

use risc0_zkvm::guest::env;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

#[derive(Serialize, Deserialize)]
struct Mandate {
    per_tx_cap: u64,
    daily_cap: u64,
    allowlist: Vec<[u8; 32]>, // allowed recipient ids = sha256(strkey bytes); v1 plaintext-in-witness
    expiry_unix: u64,
    owner: [u8; 32],
    nonce: u64,
}

#[derive(Serialize, Deserialize)]
struct Payment {
    recipient: [u8; 32], // recipient id = sha256(strkey bytes); see addr_id() in host + vault

    amount: u64,
    timestamp: u64,
    payment_nonce: u64,
}

#[derive(Serialize, Deserialize)]
struct Input {
    mandate: Mandate,
    payment: Payment,
    daily_spent_so_far: u64, // the vault provides the trusted current value
}

// Journal is committed as a FIXED 112-byte layout (via commit_slice) so the Soroban
// contract can parse it by offset without a serde decoder:
//   [0..32) mandate_commitment | [32..64) nullifier | [64..96) recipient_hash
//   [96..104) amount (LE u64)  | [104..112) new_daily_spent (LE u64)

fn sha(parts: &[&[u8]]) -> [u8; 32] {
    let mut h = Sha256::new();
    for p in parts {
        h.update(p);
    }
    h.finalize().into()
}

fn main() {
    let input: Input = env::read();
    let m = &input.mandate;
    let p = &input.payment;

    // --- the mandate, enforced ---
    assert!(p.amount <= m.per_tx_cap, "over per-tx cap");
    let new_daily = input
        .daily_spent_so_far
        .checked_add(p.amount)
        .expect("daily overflow");
    assert!(new_daily <= m.daily_cap, "over daily cap");
    assert!(p.timestamp < m.expiry_unix, "mandate expired");
    assert!(m.allowlist.contains(&p.recipient), "recipient not allowlisted");

    // --- commitments the contract will check (v1: sha256) ---
    let mandate_commitment = sha(&[
        &m.per_tx_cap.to_le_bytes(),
        &m.daily_cap.to_le_bytes(),
        &m.expiry_unix.to_le_bytes(),
        &m.owner,
        &m.nonce.to_le_bytes(),
        // allowlist folded in so the commitment binds the approved set without revealing it
        &allowlist_root(&m.allowlist),
    ]);
    let nullifier = sha(&[&mandate_commitment, &p.payment_nonce.to_le_bytes()]);
    // recipient_hash IS the canonical recipient id (sha256 of the strkey), computed off-chain
    // and asserted here to be allowlisted. The vault recomputes addr_id() from the on-chain
    // `Address` argument and requires it equals this value, so funds cannot be redirected.
    let recipient_hash = p.recipient;

    // Pack the fixed 112-byte journal and commit raw bytes (parseable on-chain).
    let mut j = [0u8; 112];
    j[0..32].copy_from_slice(&mandate_commitment);
    j[32..64].copy_from_slice(&nullifier);
    j[64..96].copy_from_slice(&recipient_hash);
    j[96..104].copy_from_slice(&p.amount.to_le_bytes());
    j[104..112].copy_from_slice(&new_daily.to_le_bytes());
    env::commit_slice(&j);
}

// Simple ordered fold of the allowlist into one 32-byte root (v1).
// v2: replace with a Poseidon sparse-Merkle root + non-membership for denylists.
fn allowlist_root(list: &[[u8; 32]]) -> [u8; 32] {
    let mut acc = [0u8; 32];
    for a in list {
        acc = sha(&[&acc, a]);
    }
    acc
}
