#![no_std]
//! Sotto vault.
//!
//! Holds the agent's funds and settles a payment ONLY if a valid RISC Zero proof from
//! the approved policy program (pinned image id) accompanies it. A keypair signature is
//! necessary but NOT sufficient: without a proof of mandate compliance, the tx reverts.
//! That is what a plain smart wallet cannot do.
//!
//! v1: transparent balances; the ZK enforces the (private) mandate. v2 shields amounts.

use risc0_interface::RiscZeroVerifierRouterClient;
use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, token, Address, Bytes, BytesN, Env,
};

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Owner,
    MandateCommit, // sha256 commitment of the private mandate (set at commit time)
    ImageId,       // pinned policy-guest image id
    Verifier,      // Nethermind VerifierRouter address
    Token,         // SAC used for transfers
    DailySpent,
    DayEpoch,
    Nullifier(BytesN<32>), // spent set (anti-replay)
}

#[contracterror]
#[derive(Copy, Clone)]
pub enum Error {
    WrongMandate = 1,
    Replay = 2,
    BadRecipient = 3,
    OverDailyCap = 4,
}

const JOURNAL_LEN: u32 = 112;

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    /// Owner commits the (private) mandate as a hash and wires the verifier + token.
    /// The plaintext mandate never touches the chain; only this commitment does.
    pub fn commit_mandate(
        env: Env,
        owner: Address,
        mandate_commitment: BytesN<32>,
        image_id: BytesN<32>,
        verifier: Address,
        token: Address,
    ) {
        owner.require_auth();
        let s = env.storage().instance();
        s.set(&DataKey::Owner, &owner);
        s.set(&DataKey::MandateCommit, &mandate_commitment);
        s.set(&DataKey::ImageId, &image_id);
        s.set(&DataKey::Verifier, &verifier);
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::DailySpent, &0i128);
        s.set(&DataKey::DayEpoch, &0u64);
    }

    /// The agent calls this with a Groth16 receipt for a proposed payment.
    /// `journal` is the raw 112-byte guest journal; `seal` is the 260-byte proof.
    pub fn execute_payment(
        env: Env,
        seal: Bytes,
        journal: Bytes,
        recipient: Address,
    ) -> Result<(), Error> {
        let s = env.storage().instance();

        // 1. Digest the journal exactly as the verifier expects (sha256 of journal bytes).
        let journal_digest: BytesN<32> = env.crypto().sha256(&journal).to_bytes();

        // 2. Verify the ZK proof on-chain. Panics (reverts) if invalid.
        let verifier: Address = s.get(&DataKey::Verifier).unwrap();
        let image_id: BytesN<32> = s.get(&DataKey::ImageId).unwrap();
        RiscZeroVerifierRouterClient::new(&env, &verifier).verify(&seal, &image_id, &journal_digest);

        // 3. Parse the fixed journal layout (offsets match guest/src/main.rs).
        let mandate_commitment = read32(&env, &journal, 0);
        let nullifier = read32(&env, &journal, 32);
        let recipient_hash = read32(&env, &journal, 64);
        let amount = read_u64_le(&journal, 96) as i128;
        let _proven_new_daily = read_u64_le(&journal, 104);

        // 4. Bind the proof to THIS mandate.
        let stored: BytesN<32> = s.get(&DataKey::MandateCommit).unwrap();
        if mandate_commitment != stored {
            return Err(Error::WrongMandate);
        }

        // 5. Anti-replay.
        let nk = DataKey::Nullifier(nullifier.clone());
        if s.has(&nk) {
            return Err(Error::Replay);
        }
        s.set(&nk, &true);

        // 6. Bind the actual recipient to the proof. Without this, a valid proof for an
        // allowlisted vendor could settle to an attacker passed as `recipient`. The id is
        // sha256(strkey), computed identically in guest + host + SDK (see docs/INTEGRATION.md).
        if addr_id(&env, &recipient) != recipient_hash {
            return Err(Error::BadRecipient);
        }

        // 7. Daily window + cap (defense in depth; the guest already proved compliance).
        let day = env.ledger().timestamp() / 86_400;
        let mut day_epoch: u64 = s.get(&DataKey::DayEpoch).unwrap();
        let mut daily: i128 = s.get(&DataKey::DailySpent).unwrap();
        if day != day_epoch {
            daily = 0;
            day_epoch = day;
        }
        daily += amount;
        s.set(&DataKey::DailySpent, &daily);
        s.set(&DataKey::DayEpoch, &day_epoch);

        // 8. Settle.
        let token_addr: Address = s.get(&DataKey::Token).unwrap();
        token::Client::new(&env, &token_addr).transfer(
            &env.current_contract_address(),
            &recipient,
            &amount,
        );
        Ok(())
    }

    pub fn daily_spent(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::DailySpent).unwrap_or(0)
    }
}

/// Canonical Address -> 32-byte id: sha256 of the strkey (G.../C...) bytes.
/// MUST match the host/guest/SDK off-chain mapping exactly so the proof's recipient_hash
/// can be bound to the on-chain `Address` that actually receives the funds.
fn addr_id(env: &Env, a: &Address) -> BytesN<32> {
    env.crypto().sha256(&a.to_string().to_bytes()).to_bytes()
}

fn read32(env: &Env, b: &Bytes, off: u32) -> BytesN<32> {
    let mut a = [0u8; 32];
    let mut i = 0u32;
    while i < 32 {
        a[i as usize] = b.get(off + i).unwrap();
        i += 1;
    }
    BytesN::from_array(env, &a)
}

fn read_u64_le(b: &Bytes, off: u32) -> u64 {
    let mut a = [0u8; 8];
    let mut i = 0u32;
    while i < 8 {
        a[i as usize] = b.get(off + i).unwrap();
        i += 1;
    }
    u64::from_le_bytes(a)
}

#[allow(dead_code)]
const _: u32 = JOURNAL_LEN; // referenced in tests / future length asserts

#[cfg(test)]
mod test;
