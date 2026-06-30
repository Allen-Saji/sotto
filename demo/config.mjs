// Shared demo configuration. Values come from deployment.toml (testnet).
// The owner secret is read from the OWNER_SECRET env var at launch, never hardcoded.

export const CONFIG = {
  vault: "CBHT2NF7KXYN2H4KE3Q5X3GGIRG7JNRANYNFMEOMAMSOD5AALUOPV5LW",
  verifier: "CCRASUHKHFUT5MVUAQBHVVEXZLTW2HVV5UJRXMJJVGGSQOBOJZKAO37F",
  token: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
  imageId: "60cce52d9bb80aba4a3b20b5769a9d1497819dfcf3f7e01e78882a9bf4ba9593",
  rpcUrl: "https://soroban-testnet.stellar.org",
  horizonUrl: "https://horizon-testnet.stellar.org",
  networkPassphrase: "Test SDF Network ; September 2015",
  hostBin: "/home/allen/projects/sotto/target/release/sotto-host",
  explorer: "https://stellar.expert/explorer/testnet/tx/",
};

// The mandate the owner committed (matches the guest demo values exactly, so the
// pre-generated proofs bind to the on-chain commitment 36d5e03d..).
export const DEMO_MANDATE = {
  perTxCap: 50_000_000n, // 5 XLM
  dailyCap: 200_000_000n, // 20 XLM
  allowlist: ["GB6H4GMA7P56VIGB72VOTDFB7LCMYFLBWOQZSVCDO3GVF5VOJENBKC2O"],
  expiryUnix: 4_102_444_800,
  owner: "01".repeat(32),
  nonce: 1,
};

export const ACCOUNTS = {
  vendor: "GB6H4GMA7P56VIGB72VOTDFB7LCMYFLBWOQZSVCDO3GVF5VOJENBKC2O",
  attacker: "GB4I4K7KALL32PJSYYBIQNOAE2G42HMKJYWIBQILJ2GKJINY7NOYCRS7",
};

// Pre-generated legit proofs live in demo/proofs/legit-<nonce>.json. Each is an
// unspent proof; the demo settles one per "pay vendor" action.
export const PROOF_NONCES = [3001, 3002, 3003];

export const PAY_AMOUNT = 12_000_000n; // 1.2 XLM, under the per-tx cap
