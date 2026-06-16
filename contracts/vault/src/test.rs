#![cfg(test)]
// Day 7 target: full unit coverage of execute_payment.
//
// Because real proofs need the verifier deployed, unit-test the contract logic with a
// MOCK verifier contract that always returns Ok, plus crafted journals:
//   - happy path: matching mandate, fresh nullifier, within cap -> transfer happens
//   - wrong mandate commitment -> Error::WrongMandate
//   - replayed nullifier -> Error::Replay
//   - over daily cap -> Error::OverDailyCap
// Then prove the REAL path on testnet (integration), not here.

use super::*;
use soroban_sdk::{testutils::Address as _, Env};

#[test]
fn commit_mandate_sets_state() {
    let env = Env::default();
    let _ = &env;
    // TODO(day7): register Vault, a mock verifier, and a test SAC token; assert state.
    // Placeholder so the module compiles.
    assert_eq!(JOURNAL_LEN, 112);
}
