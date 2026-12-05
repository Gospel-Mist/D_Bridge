import * as dotenv from "dotenv";
import * as path from "path";

// Load a local relayer/.env first (if any), then the repo-root .env that the
// README and deploy docs describe. dotenv never overrides an existing value,
// so real environment variables win over both files.
dotenv.config();
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

export const config = {
  ethereum: {
    rpcUrl: process.env.ETH_RPC_URL!,
    bridgeAddress: process.env.ETH_BRIDGE_ADDRESS!,
    relayerPrivateKey: process.env.ETH_RELAYER_PRIVATE_KEY!,
    confirmations: Number(process.env.ETH_CONFIRMATIONS ?? "12"),
  },
  token: {
    erc20: process.env.ETH_TOKEN_ADDRESS!,
    ethDecimals: Number(process.env.ETH_TOKEN_DECIMALS ?? "18"),
    stellarDecimals: Number(process.env.STELLAR_TOKEN_DECIMALS ?? "7"),
  },
  stellar: {
    rpcUrl: process.env.STELLAR_RPC_URL ?? "https://soroban-testnet.stellar.org",
    networkPassphrase:
      process.env.STELLAR_NETWORK_PASSPHRASE ??
      "Test SDF Network ; September 2015",
    bridgeContractId: process.env.STELLAR_BRIDGE_CONTRACT_ID!,
    relayerSecretKey: process.env.STELLAR_RELAYER_SECRET_KEY!,
  },
};
