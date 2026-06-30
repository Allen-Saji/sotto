// Sotto prover harness + proving CLI.
//
// Two faces:
//
//   prove                      read a JSON ProveRequest on stdin, emit a JSON ProveResult.
//                              This is what the SDK shells out to (sotto.pay()).
//   legit [payment_nonce]      build the demo "allowlisted, under cap" payment and prove it.
//   hijack                     build the demo "pay the attacker / over cap" payment; the
//                              guest asserts fail, so NO proof is produced. The attack is
//                              neutralized before any transaction can be built.
//
// The legit/hijack modes print human-readable output (seal, image_id, journal, recipient)
// for manual `stellar contract invoke ... execute_payment` runs and for the demo.

use risc0_ethereum_contracts::encode_seal;
use risc0_zkvm::{default_prover, ExecutorEnv, ProverOpts};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sotto_methods::{POLICY_GUEST_ELF, POLICY_GUEST_ID};

// --- proving types (must match guest/src/main.rs byte-for-byte) ---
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

// --- JSON wire types for the `prove` subcommand (hex strings for 32-byte ids) ---
#[derive(Deserialize)]
struct MandateIn {
    per_tx_cap: u64,
    daily_cap: u64,
    allowlist: Vec<String>, // hex32 each (addr_id = sha256(strkey))
    expiry_unix: u64,
    owner: String, // hex32
    nonce: u64,
}
#[derive(Deserialize)]
struct PaymentIn {
    recipient: String, // hex32 (addr_id)
    amount: u64,
    timestamp: u64,
    payment_nonce: u64,
}
#[derive(Deserialize)]
struct ProveRequest {
    mandate: MandateIn,
    payment: PaymentIn,
    daily_spent_so_far: u64,
}
#[derive(Serialize)]
struct ProveResult {
    ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    seal: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    journal: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    image_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<String>,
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

fn hex32(s: &str) -> [u8; 32] {
    let v = hex::decode(s.trim_start_matches("0x")).expect("hex");
    v.try_into().expect("32 bytes")
}

fn main() {
    let mode = std::env::args().nth(1).unwrap_or_else(|| "legit".into());

    match mode.as_str() {
        // SDK entrypoint: JSON in, JSON out. Never panics on a mandate violation; it
        // reports { ok: false, reason } so the caller can surface "no valid proof".
        "prove" => {
            let req: ProveRequest =
                serde_json::from_reader(std::io::stdin()).expect("invalid ProveRequest json");
            let input = Input {
                mandate: Mandate {
                    per_tx_cap: req.mandate.per_tx_cap,
                    daily_cap: req.mandate.daily_cap,
                    allowlist: req.mandate.allowlist.iter().map(|s| hex32(s)).collect(),
                    expiry_unix: req.mandate.expiry_unix,
                    owner: hex32(&req.mandate.owner),
                    nonce: req.mandate.nonce,
                },
                payment: Payment {
                    recipient: hex32(&req.payment.recipient),
                    amount: req.payment.amount,
                    timestamp: req.payment.timestamp,
                    payment_nonce: req.payment.payment_nonce,
                },
                daily_spent_so_far: req.daily_spent_so_far,
            };
            let result = match prove(&input) {
                Ok((seal, journal, image_id)) => ProveResult {
                    ok: true,
                    seal: Some(hex::encode(seal)),
                    journal: Some(hex::encode(journal)),
                    image_id: Some(hex::encode(image_id)),
                    reason: None,
                },
                Err(reason) => ProveResult {
                    ok: false,
                    seal: None,
                    journal: None,
                    image_id: None,
                    reason: Some(reason),
                },
            };
            println!("{}", serde_json::to_string(&result).unwrap());
        }

        // Demo convenience modes (human-readable output).
        "hijack" => {
            let input = demo_input("hijack", 7);
            run_demo(&input, ATTACKER_STRKEY);
        }
        _ => {
            // `legit` (optionally `legit <payment_nonce>` for a fresh, non-replayed proof).
            let nonce = std::env::args()
                .nth(2)
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or(7);
            let input = demo_input("legit", nonce);
            run_demo(&input, VENDOR_STRKEY);
        }
    }
}

// The shared demo mandate + the two scripted payments.
fn demo_input(mode: &str, payment_nonce: u64) -> Input {
    let vendor = addr_id(VENDOR_STRKEY); // allowlisted (funded)
    let attacker = addr_id(ATTACKER_STRKEY); // not allowlisted

    let mandate = Mandate {
        per_tx_cap: 50_000_000, // 5 XLM (7dp)
        daily_cap: 200_000_000, // 20 XLM
        allowlist: vec![vendor],
        expiry_unix: 4_102_444_800, // year 2100
        owner: [0x01; 32],
        nonce: 1,
    };

    let payment = if mode == "hijack" {
        Payment {
            recipient: attacker, // not allowlisted -> guest assert fails -> no receipt
            amount: 999_000_000, // also over cap
            timestamp: 1_750_000_000,
            payment_nonce,
        }
    } else {
        Payment {
            recipient: vendor,
            amount: 12_000_000, // 1.2 XLM, under cap
            timestamp: 1_750_000_000,
            payment_nonce,
        }
    };

    Input { mandate, payment, daily_spent_so_far: 0 }
}

// Run a demo input and print the values an `execute_payment` invoke needs.
fn run_demo(input: &Input, recipient_strkey: &str) {
    println!("proving ...");
    match prove(input) {
        Ok((seal, journal, image_id)) => {
            println!("PROOF OK ({} byte seal)", seal.len());
            println!("image_id      0x{}", hex::encode(image_id));
            println!("journal        0x{}", hex::encode(&journal));
            println!("journal_digest 0x{}", hex::encode(Sha256::digest(&journal)));
            println!("seal_selector 0x{}", hex::encode(&seal[..4]));
            println!("seal          0x{}", hex::encode(&seal));
            println!("recipient     {recipient_strkey}");
        }
        Err(reason) => {
            println!("NO VALID PROOF: {reason}");
            println!("payment cannot be submitted. attack neutralized.");
        }
    }
}

// Core: prove one payment. Ok((seal, journal, image_id)) or Err(reason) when the guest
// rejected the payment (a mandate violation makes the asserts panic -> no receipt).
fn prove(input: &Input) -> Result<(Vec<u8>, Vec<u8>, [u8; 32]), String> {
    let env = ExecutorEnv::builder()
        .write(input)
        .map_err(|e| e.to_string())?
        .build()
        .map_err(|e| e.to_string())?;

    let prover = default_prover();
    let receipt = prover
        .prove_with_opts(env, POLICY_GUEST_ELF, &ProverOpts::groth16())
        .map_err(|e| format!("guest rejected the payment: {e}"))?
        .receipt;

    let seal = encode_seal(&receipt).map_err(|e| e.to_string())?;
    let journal = receipt.journal.bytes.clone();
    let image_id = bytemuck_id(POLICY_GUEST_ID);
    Ok((seal, journal, image_id))
}

// POLICY_GUEST_ID is [u32;8]; flatten to 32 bytes (little-endian, matches risc0 hexing).
fn bytemuck_id(id: [u32; 8]) -> [u8; 32] {
    let mut out = [0u8; 32];
    for (i, w) in id.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&w.to_le_bytes());
    }
    out
}
