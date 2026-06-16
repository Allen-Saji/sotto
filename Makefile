# Sotto - one-command build/test/deploy.
# `just` is not installed; using make. Targets below.

NETWORK ?= testnet
ACCOUNT ?= deployer

.PHONY: setup
setup: ## Install toolchains (run once, Day 0)
	@echo ">> rustup wasm target"
	rustup target add wasm32v1-none
	@echo ">> RISC Zero toolchain (rzup)"
	curl -L https://risczero.com/install | bash || true
	@echo "   then: rzup install"
	@echo ">> Stellar CLI"
	cargo install --locked stellar-cli || true
	@echo ">> SDK deps"
	cd sdk && pnpm install || true
	@echo ">> Done. Verify: rustc --version; cargo risczero --version; stellar --version"

.PHONY: guest
guest: ## Build the RISC Zero guest + methods (emits IMAGE_ID)
	cargo build -p sotto-methods --release

.PHONY: prove
prove: ## Run the host prover harness (generates a Groth16 receipt)
	cargo run -p sotto-host --release

.PHONY: contract
contract: ## Build the Soroban vault to wasm
	stellar contract build

.PHONY: test
test: ## Run guest logic + contract unit tests
	cargo test -p sotto-host
	cargo test -p sotto-vault

# --- verifier deployment (self-deploy: no public testnet instance exists) ---
# Clone NethermindEth/stellar-risc0-verifier and run its scripts/manage.sh.
# See docs/INTEGRATION.md for the full sequence + the selector check.
.PHONY: deploy-verifier
deploy-verifier: ## Reminder: deploy your own verifier stack
	@echo "Self-deploy the Nethermind verifier stack. See docs/INTEGRATION.md section 2."

help:
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  %-16s %s\n", $$1, $$2}'
.DEFAULT_GOAL := help
