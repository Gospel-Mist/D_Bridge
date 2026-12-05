.PHONY: all build test test-stellar test-ethereum test-relayer fmt lint check clean

all: build

build:
	cd contracts/stellar/bridge && cargo build --release --target wasm32-unknown-unknown
	cd contracts/ethereum && npm run compile
	cd relayer && npm run build

test: test-stellar test-ethereum test-relayer

test-stellar:
	cd contracts/stellar/bridge && cargo test

test-ethereum:
	cd contracts/ethereum && npm test

test-relayer:
	cd relayer && npm test

fmt:
	cd contracts/stellar/bridge && cargo fmt --all

lint:
	cd contracts/stellar/bridge && cargo clippy --all-targets -- -D warnings

check: fmt lint
	@echo "All checks passed."

clean:
	cd contracts/stellar/bridge && cargo clean
	rm -rf contracts/ethereum/artifacts contracts/ethereum/cache contracts/ethereum/typechain-types relayer/dist
