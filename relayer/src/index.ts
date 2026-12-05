import { config } from "./config";
import { listenEthDeposits } from "./ethListener";
import { listenStellarDeposits } from "./stellarListener";
import { createRelay } from "./relay";

const REQUIRED: Record<string, string | undefined> = {
  ETH_RPC_URL: config.ethereum.rpcUrl,
  ETH_BRIDGE_ADDRESS: config.ethereum.bridgeAddress,
  ETH_RELAYER_PRIVATE_KEY: config.ethereum.relayerPrivateKey,
  ETH_TOKEN_ADDRESS: config.token.erc20,
  STELLAR_BRIDGE_CONTRACT_ID: config.stellar.bridgeContractId,
  STELLAR_RELAYER_SECRET_KEY: config.stellar.relayerSecretKey,
};

function assertConfig(): void {
  const missing = Object.entries(REQUIRED)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length) throw new Error(`missing required env vars: ${missing.join(", ")}`);
}

/**
 * ETH -> Stellar:  listenEthDeposits     -> releaseStellar
 * Stellar -> ETH:  listenStellarDeposits -> releaseEthereum
 *
 * One ERC-20 <-> SEP-41 pair is bridged per relayer (the Soroban bridge
 * manages a single token); see tokens.ts.
 */
async function main() {
  assertConfig();

  const relay = createRelay({ pair: config.token });
  const ctrl = new AbortController();
  for (const sig of ["SIGINT", "SIGTERM"] as const) {
    process.on(sig, () => {
      console.log(`${sig} received, shutting down`);
      ctrl.abort();
    });
  }

  console.log("relayer starting");
  await Promise.all([
    listenEthDeposits(relay.handleEthDeposit, { signal: ctrl.signal }),
    listenStellarDeposits(relay.handleStellarDeposit, 0, { signal: ctrl.signal }),
  ]);
}

main().catch((err) => {
  console.error("Fatal:", err);
  process.exit(1);
});
