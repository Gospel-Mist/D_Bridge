# Contributing to Stellar Bridge

Thanks for your interest! This is an open-source ERC-20 ↔ SEP-41 bridge between Ethereum and Stellar. We plan to apply to the Stellar Wave program on [Drips](https://drips.network/wave); until then contributions are voluntary and unpaid.

## Quick Start

```bash
# Soroban contract
cd contracts/stellar/bridge
cargo test

# Ethereum contract
cd contracts/ethereum
npm ci --legacy-peer-deps && npm test

# Relayer
cd relayer
npm ci && npm test
```

## How to Contribute

1. Browse open issues — each has a complexity label and clear acceptance criteria.
2. Comment on the issue to say you're working on it.
3. Wait to be assigned before opening a PR (one contributor per issue).
4. Open a PR against `develop`, referencing the issue (`Closes #N`).
5. Address review feedback; maintainer merges and marks the issue resolved.
6. Your contribution is credited in the commit history and release notes.

## Code Standards

**Soroban (Rust):**
- `cargo fmt` before committing
- `cargo clippy -- -D warnings` must pass
- Every new function needs at least one unit test

**Solidity:**
- `npm run compile` must pass with no warnings
- Every function needs Hardhat test coverage

**Relayer (TypeScript):**
- `npm run build` must pass
- No `any` types without justification

## Commit Style

```
<type>(<scope>): <short description>

Types: feat, fix, docs, test, refactor, chore
Scope: stellar, ethereum, relayer, ci
```

## Questions?

Open a GitHub Discussion or ping us in the issue thread.
