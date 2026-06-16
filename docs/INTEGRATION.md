# RISC Zero verifier integration (confirmed 2026-06-15)

Source: `NethermindEth/stellar-risc0-verifier`. Reference impl: `github.com/jamesbachini/typezero` (TypeZERO) is a working end-to-end example. Follow it.

## 1. There is NO public testnet deployment

The repo `deployment.toml` has empty addresses. You self-deploy the verifier stack.

## 2. Deploy your own verifier stack (Day 1-2)

```bash
git clone https://github.com/NethermindEth/stellar-risc0-verifier
cd stellar-risc0-verifier
stellar keys generate deployer --network testnet
stellar keys fund     deployer --network testnet
./scripts/manage.sh deploy-router   -n testnet -a deployer --min-delay 0
./scripts/manage.sh deploy-verifier -n testnet -a deployer            # prints a 4-byte SELECTOR
./scripts/manage.sh schedule-add-verifier -n testnet -a deployer --selector <selector>
./scripts/manage.sh execute-add-verifier  -n testnet -a deployer --selector <selector>
./scripts/manage.sh status -n testnet
```
Record the router id + selector in `deployment.toml`.

## 3. The interface your vault calls (cross-contract)

```rust
// add to vault Cargo.toml:
// risc0-interface = { git = "https://github.com/NethermindEth/stellar-risc0-verifier", package = "risc0-interface" }
use risc0_interface::RiscZeroVerifierRouterClient;

RiscZeroVerifierRouterClient::new(&env, &router)
    .verify(&seal, &image_id, &journal_digest); // panics (reverts) on failure, () on success
```
- `seal: Bytes`  -> exactly 260 bytes: `[selector 4][A G1 64][B G2 128][C G1 64]`
- `image_id: BytesN<32>` -> hex of `methods::POLICY_GUEST_ID`
- `journal: BytesN<32>` -> **SHA-256 digest of the journal bytes** (NOT raw, NOT Poseidon)

## 4. Host prover side (generate the receipt)

```rust
use risc0_zkvm::{default_prover, ExecutorEnv, ProverOpts};
use risc0_ethereum_contracts::encode_seal;
use sha2::{Digest, Sha256};

let receipt = default_prover()
    .prove_with_opts(env, POLICY_GUEST_ELF, &ProverOpts::groth16())?  // groth16() is required
    .receipt;
let seal = encode_seal(&receipt)?;                        // 260 bytes
let journal_digest = Sha256::digest(&receipt.journal.bytes); // what you pass as `journal`
```
Groth16 (stark-to-snark) proving needs x86_64 + Docker OR Bonsai. You are on x86_64 + RTX 4050, so local proving works; Bonsai is the fallback.

## 5. THE failure mode to kill first: selector mismatch

The deployed verifier embeds risc0 circuit `v3.0.0` parameters. If your host's `risc0-zkvm` emits a different circuit version, every proof fails with `InvalidSelector`. Before writing any contract logic:
1. Call `selector()` on the deployed verifier; record the 4-byte hex.
2. Generate one Groth16 proof; check `seal[..4]` equals that selector.
3. Only then wire up the cross-contract call.

Pin the host `risc0-zkvm` to whatever release produces circuit `v3.0.0`. (Repo did not pin the host crate; confirm by the selector check.)

## 6. Confirmed versions (from the repo Cargo.toml)

soroban-sdk `25.1.0` | ark-bn254/ec/ff/serialize `0.5.0` | sha2 `0.10.9` | serde `1.0.228` | OZ stellar-contracts git `63167bb` | circuit `3.0.0` | last commit 2026-04-11 | NOT audited.

## 7. Open binding detail to resolve

The guest hashes a 32-byte recipient id; the vault has a Soroban `Address`. Define ONE canonical `Address -> [u8;32]` mapping (e.g. sha256 of the strkey/xdr) used identically in `guest/src/main.rs` and `contracts/vault/src/lib.rs`, then assert it equals `recipient_hash`. Do this on the day you wire recipients.
