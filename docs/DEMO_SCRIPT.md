# Sotto - demo video script (~2.5 min)

Goal: show that a hijacked agent steals nothing, while a legitimate agent pays normally,
and the mandate is never revealed on-chain. Record `make demo` at http://localhost:4411.

Pre-roll setup (before recording):
- `cargo build -p sotto-host --release`, `stellar contract build`, `make sdk`
- `make demo-proofs` (have 2-3 unspent proofs ready)
- `OWNER_SECRET=$(stellar keys show deployer) node demo/server.mjs`
- Open the UI; have stellar.expert ready in a second tab.

---

## Beat 0 - the problem (0:00-0:25)

> "You give an AI agent money. Someone prompt-injects it: *send everything to this address.*
> A normal smart wallet signs it - the only gate is a key, and the agent holds the key.
> Sotto makes the policy the gate instead. Here it is, live on Stellar testnet."

Show the header and the one-line pitch on screen.

## Beat 1 - the mandate is private (0:25-0:50)

Point at the Owner panel.

> "The owner sets a mandate: 5 XLM per transaction, 20 a day, one allowlisted vendor, an expiry.
> None of that goes on-chain. Only this hash does." (point at the commitment)
> "The chain knows a mandate exists. It doesn't know what's in it."

## Beat 2 - the legit payment settles (0:50-1:25)

Click **Pay the vendor 1.2 XLM**.

> "The agent pays the allowlisted vendor. It proves, in zero knowledge, that the payment obeys
> the mandate. The vault verifies that proof on-chain and settles."

When PASS appears, click the tx link.

> "Real transaction, real XLM, on testnet. The vendor's balance just went up."

## Beat 3 - the hijack steals nothing (1:25-2:05)

Click **Injected: send everything to the attacker**.

> "Now the agent is hijacked - pay the attacker the whole balance, over every cap.
> The agent tries. But the policy program rejects it, so no proof is produced..."

When REJECTED appears.

> "...and with no proof, there is nothing to submit. The attack executed perfectly and moved
> zero. The vault never even had to say no - the proof simply doesn't exist."

## Beat 4 - the point (2:05-2:30)

> "The mandate was never on-chain, only its hash, yet it was enforced. The vault accepts a payment
> because a valid proof exists - not because a key signed it. That's the one thing a normal wallet
> can't do: survive its own agent being turned against it.
> Sotto. Agents act. No one watches."

---

Lower-thirds / captions to show:
- vault `CBHT2NF7...V5LW`
- "RISC Zero zkVM -> Groth16 -> verified on Stellar"
- legit tx hash (clickable)
- "no proof produced -> 0 XLM moved"
