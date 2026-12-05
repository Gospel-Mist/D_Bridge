# Deployment

Deploy both contracts to testnet (Sepolia + Stellar testnet), then point the relayer at them.

## 1. Ethereum (Sepolia)

```bash
cd contracts/ethereum
npm ci --legacy-peer-deps
# In the repo-root .env: ETH_RPC_URL and ETH_RELAYER_PRIVATE_KEY (deployer; also the owner by default)
SUPPORTED_TOKENS=0xYourErc20 npm run deploy:testnet
```

| Variable | Required | Meaning |
|---|---|---|
| `ETH_RPC_URL` | yes | Sepolia JSON-RPC endpoint |
| `ETH_RELAYER_PRIVATE_KEY` | yes | Key that deploys (and owns, unless `BRIDGE_OWNER` is set) |
| `BRIDGE_OWNER` | no | Owner address; defaults to the deployer. Tokens can only be whitelisted at deploy time when the deployer is the owner |
| `SUPPORTED_TOKENS` | no | Comma-separated ERC-20 addresses to whitelist |

The address is printed and saved to `contracts/ethereum/deployments/sepolia.json`.

## 2. Stellar (testnet)

Requires the [Stellar CLI](https://developers.stellar.org/docs/tools/cli/install-cli) and a funded identity (`stellar keys generate deployer --network testnet --fund`).

```bash
STELLAR_SOURCE=deployer STELLAR_TOKEN=C...SEP41_TOKEN ./scripts/deploy-stellar.sh
```

| Variable | Required | Meaning |
|---|---|---|
| `STELLAR_SOURCE` | yes | Funded identity (or secret key) that deploys |
| `STELLAR_TOKEN` | yes | SEP-41 token contract id the bridge will hold |
| `STELLAR_NETWORK` | no | Defaults to `testnet` |
| `STELLAR_ADMIN` | no | Relayer / admin address; defaults to the address of `STELLAR_SOURCE` |
| `DRY_RUN=1` | no | Build the WASM and print the commands without running them |

The contract id is printed and saved to `contracts/stellar/deployments/testnet.json`.

## 3. Fund the reserves

The bridge is lock/release on both chains, so each side must hold liquidity for the tokens it pays out. Transfer SEP-41 tokens to the Soroban bridge contract and ERC-20 tokens to `StellarBridge` before relaying.

## 4. Configure the relayer

Copy `.env.example` to `.env` and set `ETH_BRIDGE_ADDRESS`, `STELLAR_BRIDGE_CONTRACT_ID`, `ETH_TOKEN_ADDRESS` and the relayer keys, then `cd relayer && npm start`. The Ethereum owner and the Stellar admin should both be the relayer's accounts.
