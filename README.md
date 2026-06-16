# Sotto

The private wallet for autonomous AI agents, on Stellar.

An agent holds funds and pays, but every payment carries a zero-knowledge proof that it
obeyed the owner's private spending mandate (per-tx cap, daily cap, allowlist, expiry),
verified on-chain by a Soroban contract. A prompt-injected or jailbroken agent cannot
produce a valid proof for a non-compliant payment, so the funds cannot be drained. The
mandate itself is never revealed on-chain, only its commitment.

Built for Stellar Hacks: Real-World ZK (deadline 2026-06-29).

## Why this needs ZK (not a plain smart wallet)

1. Privacy: the mandate is enforced while staying confidential (only a hash is on-chain).
2. Off-chain context: the policy is proven over data the chain cannot see (the private allowlist).
3. Sanctioned execution: a payment is accepted only if the approved policy program (a fixed
   RISC Zero image id) produced it. A hijacked agent cannot forge that proof. This is the
   property a transparent wallet cannot provide.

## Scope

- v1 (this build): RISC Zero mandate gate + Soroban vault + agent SDK + the live hijack-rejection
  demo. Balances settle transparently; the ZK enforces the mandate.
- v2: shielded balances (hidden amounts + counterparties), Poseidon commitments, private
  Merkle allow/deny, view-key selective disclosure.

## Layout

```
guest/        RISC Zero policy program (the mandate, enforced)
methods/      risc0 build glue -> POLICY_GUEST_ELF + POLICY_GUEST_ID
host/         prover harness: makes a Groth16 receipt, prints seal/image_id/journal_digest
contracts/vault/  Soroban vault: verifies the proof on-chain, then settles
sdk/          TypeScript agent SDK (sotto.pay)
demo/         the 3-beat demo
docs/INTEGRATION.md   verifier wiring, versions, the selector-mismatch gotcha (READ THIS)
```

## Quickstart

```bash
make setup           # install rzup, stellar CLI, wasm target, sdk deps (Day 0)
# then verify: cargo risczero --version ; stellar --version

# self-deploy the verifier stack (no public testnet instance exists): docs/INTEGRATION.md
make guest           # build guest + emit IMAGE_ID
make prove           # cargo run -p sotto-host --release -- legit | hijack
make contract        # build the vault to wasm
make test
```

## The demo (north star)

1. `cargo run -p sotto-host -- legit` -> proof OK -> vault settles a payment on testnet.
2. `cargo run -p sotto-host -- hijack` -> guest asserts fail -> NO proof -> nothing can be submitted.
3. The mandate was never on-chain (only its hash) yet it was enforced. Trust the policy, not the agent.

## Status

Scaffold. Version pins and the policy/vault logic are in place; toolchains install via `make setup`.
First task (Day 0-1): get a trivial guest -> Groth16 -> on-chain verify round trip green, and confirm
the selector matches (docs/INTEGRATION.md section 5). Everything else is logic on that rail.

Not audited. Testnet only. License: Apache-2.0.
