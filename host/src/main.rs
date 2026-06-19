// Sotto prover harness.
//
// Generates a Groth16 receipt for one proposed payment and prints the three values
// the vault needs: seal (260 bytes), image_id (32), journal_digest (sha256 of journal).
//
// Demo usage:
//   cargo run -p sotto-host --release -- legit     # allowlisted, under cap -> proof OK
//   cargo run -p sotto-host --release -- hijack     # attacker recipient   -> guest asserts fail, NO proof
//
// The "hijack" run is the centerpiece: the prover errors, so no payment can be submitted.

use risc0_ethereum_contracts::encode_seal;
use risc0_zkvm::{default_prover, ExecutorEnv, ProverOpts};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sotto_methods::{POLICY_GUEST_ELF, POLICY_GUEST_ID};

// NOTE: keep these in sync with guest/src/main.rs (factor into a shared crate later).
#[derive(Serialize)]
struct Mandate {
    per_tx_cap: u64,
    daily_cap: u64,
    allowlist: Vec<[u8; 32]>,
    expiry_unix: u64,
    owner: [u8; 32],
    nonce: u64,
}
#[derive(Serialize)]
struct Payment {
    recipient: [u8; 32],
    amount: u64,
    timestamp: u64,
    payment_nonce: u64,
}
#[derive(Serialize)]
struct Input {
    mandate: Mandate,
    payment: Payment,
    daily_spent_so_far: u64,
}

// Demo recipients (real testnet accounts). The vault derives the same id from the
// on-chain Address via sha256(strkey), so these must be the canonical strkeys.
const VENDOR_STRKEY: &str = "GB6H4GMA7P56VIGB72VOTDFB7LCMYFLBWOQZSVCDO3GVF5VOJENBKC2O";
const ATTACKER_STRKEY: &str = "GB4I4K7KALL32PJSYYBIQNOAE2G42HMKJYWIBQILJ2GKJINY7NOYCRS7";

// Canonical Address -> 32-byte id: sha256 of the strkey bytes.
// MUST match the vault's addr_id() and the guest's recipient id exactly.
fn addr_id(strkey: &str) -> [u8; 32] {
    Sha256::digest(strkey.as_bytes()).into()
}

fn main() {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "legit".into());

    // Canonical recipient ids = sha256(strkey bytes). The vault recomputes the same id
    // from the on-chain `Address` (addr_id() there) and binds the transfer to it.
    // Real testnet accounts so the host id matches what the vault derives.
    let vendor = addr_id(VENDOR_STRKEY); // allowlisted (funded)
    let attacker = addr_id(ATTACKER_STRKEY); // not allowlisted

    let mandate = Mandate {
        per_tx_cap: 50_000_000, // 50 units (7dp)
        daily_cap: 200_000_000,
        allowlist: vec![vendor],
        expiry_unix: 4_102_444_800, // year 2100
        owner: [0x01; 32],
        nonce: 1,
    };

    let payment = match mode.as_str() {
        "hijack" => Payment {
            recipient: attacker, // not allowlisted -> guest assert fails -> no receipt
            amount: 999_000_000, // also over cap
            timestamp: 1_750_000_000,
            payment_nonce: 7,
        },
        _ => Payment {
            recipient: vendor,
            amount: 12_000_000,
            timestamp: 1_750_000_000,
            payment_nonce: 7,
        },
    };

    let input = Input { mandate, payment, daily_spent_so_far: 0 };

    let env = ExecutorEnv::builder()
        .write(&input)
        .unwrap()
        .build()
        .unwrap();

    println!("proving ({mode}) ...");
    let prover = default_prover();
    // prove_with_opts returns Err if the guest panics (e.g. the hijack asserts).
    let receipt = match prover.prove_with_opts(env, POLICY_GUEST_ELF, &ProverOpts::groth16()) {
        Ok(info) => info.receipt,
        Err(e) => {
            println!("NO VALID PROOF: {e}");
            println!("payment cannot be submitted. attack neutralized.");
            std::process::exit(0);
        }
    };

    let seal = encode_seal(&receipt).expect("encode_seal");
    let journal_digest: [u8; 32] = Sha256::digest(&receipt.journal.bytes).into();
    let image_id: [u8; 32] = bytemuck_id(POLICY_GUEST_ID);

    let recipient_strkey = match mode.as_str() {
        "hijack" => ATTACKER_STRKEY,
        _ => VENDOR_STRKEY,
    };

    println!("PROOF OK ({} byte seal)", seal.len());
    println!("image_id      0x{}", hex::encode(image_id));
    println!("journal        0x{}", hex::encode(&receipt.journal.bytes)); // raw 112 bytes; vault digests it
    println!("journal_digest 0x{}", hex::encode(journal_digest));
    println!("seal_selector 0x{}", hex::encode(&seal[..4]));
    println!("seal          0x{}", hex::encode(&seal));
    println!("recipient     {recipient_strkey}");
    // Feed these to:
    //   stellar contract invoke <vault> -- execute_payment --seal <seal> --journal <journal> --recipient <recipient>
}

// POLICY_GUEST_ID is [u32;8]; flatten to 32 bytes (little-endian, matches risc0 hexing).
fn bytemuck_id(id: [u32; 8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    for (i, w) in id.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&w.to_le_bytes());
    }
    out
}
