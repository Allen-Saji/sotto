# Sotto — testnet evidence (2026-07-01)

Live, end-to-end on Stellar **testnet**. The ZK proof is load-bearing: remove it and the
vault rejects every payment.

## Contracts (testnet)

| Component | Contract id |
|---|---|
| Sotto vault | `CBHT2NF7KXYN2H4KE3Q5X3GGIRG7JNRANYNFMEOMAMSOD5AALUOPV5LW` |
| RISC Zero verifier (router, self-deployed) | `CCRASUHKHFUT5MVUAQBHVVEXZLTW2HVV5UJRXMJJVGGSQOBOJZKAO37F` |
| Groth16 verifier (registered) | `CAXQRKCL3WCBNRFM3YDE52OMCIPDIDK2QTSLI4LCDILZNQHHL3HIWX3V` |
| Native XLM SAC | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |

Policy guest image id: `60cce52d9bb80aba4a3b20b5769a9d1497819dfcf3f7e01e78882a9bf4ba9593`
Mandate commitment (on-chain): `36d5e03db885af896080cbfce376e011ba151ecbc3399ba009744fac8fcf0b14`
Seal selector: `73c457ba` (circuit v3.0.0, risc0 3.0.5)

## The four beats, on-chain

### 1. Legit payment settles (the agent pays an allowlisted vendor, under cap)
A valid Groth16 proof of mandate compliance is verified on-chain, then 1.2 XLM settles.
- tx: https://stellar.expert/explorer/testnet/tx/2112b0d44af48aec3f7452023b0b21c977d16c2dfde50dae851a48d2f75ee95a
- vendor balance: 10000.0 -> **10001.2 XLM**
- vault `daily_spent`: 12000000 (1.2 XLM)

### 2. Replay blocked (the same proof cannot be spent twice)
Re-submitting the identical proof is rejected by the nullifier set.
- result: `Error(Contract, #2)` = `Error::Replay`

### 3. Hijack blocked at the prover (off-chain, no tx is ever built)
The agent is prompt-injected to pay the attacker the full balance. The guest asserts fail,
so **no receipt is produced**. The payment cannot even be submitted.
- host `hijack` mode: `NO VALID PROOF: Guest panicked: over per-tx cap` -> "attack neutralized"

### 4. Forged proof blocked on-chain (an attacker submits a fabricated seal directly)
Tampering one byte of the seal and calling `execute_payment` directly traps in the
on-chain bn254 pairing check inside the verifier router.
- result: `Error(Crypto, InvalidInput)` (verify trapped)

## Supporting txs
- vault deploy (upload): https://stellar.expert/explorer/testnet/tx/bf898f7b08d7778b9451ca79cb46ae6aca99abccfc453e1cd8f51b36cd68f871
- vault deploy (create): https://stellar.expert/explorer/testnet/tx/5a9d8cd7d5f4d49069ac1ddfeabfede6ee81e40395700a4241a39eabea6e0488
- commit_mandate: https://stellar.expert/explorer/testnet/tx/d4d0df94c2a549a61fdceffb70f2cf6eb3cfb0bcd4a0ccb6e195a7bb5c56a242
- fund vault (100 XLM): https://stellar.expert/explorer/testnet/tx/1d4f92d7493fabef6b063fd4ac23d5ae72970aec5b09b99f6c6c40b9b7fe7191

## Demo accounts
- vendor (allowlisted, funded): `GB6H4GMA7P56VIGB72VOTDFB7LCMYFLBWOQZSVCDO3GVF5VOJENBKC2O`
- attacker (not allowlisted): `GB4I4K7KALL32PJSYYBIQNOAE2G42HMKJYWIBQILJ2GKJINY7NOYCRS7`
