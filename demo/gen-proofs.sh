#!/usr/bin/env bash
# Pre-generate single-use legit proofs for the demo (Groth16 takes ~minutes each, so the
# demo replays these instead of proving live). Each is an unspent proof for the demo
# mandate; the server settles one per "pay vendor" action.
#
# Usage: ./demo/gen-proofs.sh [nonce ...]   (default nonces: 3001 3002 3003)
set -euo pipefail
cd "$(dirname "$0")/.."

HOST=./target/release/sotto-host
[ -x "$HOST" ] || { echo "build the prover first: cargo build -p sotto-host --release"; exit 1; }

# Demo mandate (must match demo/config.mjs and the on-chain commitment 36d5e03d..).
VENDOR_ID=73529b41b877a23487083f0162727f9b18f0f047968c9b3942e490572be2c4ec
OWNER=0101010101010101010101010101010101010101010101010101010101010101
NONCES=("${@:-3001 3002 3003}")

mkdir -p demo/proofs
for NONCE in ${NONCES[@]}; do
  echo "proving legit nonce=$NONCE (this takes a few minutes) ..."
  echo "{\"mandate\":{\"per_tx_cap\":50000000,\"daily_cap\":200000000,\"allowlist\":[\"$VENDOR_ID\"],\"expiry_unix\":4102444800,\"owner\":\"$OWNER\",\"nonce\":1},\"payment\":{\"recipient\":\"$VENDOR_ID\",\"amount\":12000000,\"timestamp\":1750000000,\"payment_nonce\":$NONCE},\"daily_spent_so_far\":0}" \
    | "$HOST" prove 2>/dev/null > "demo/proofs/legit-$NONCE.json"
  echo "  -> demo/proofs/legit-$NONCE.json"
done
echo "done."
