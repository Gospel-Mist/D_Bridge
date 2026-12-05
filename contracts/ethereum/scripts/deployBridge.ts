import { ethers } from "ethers";

export type DeployOptions = {
  /** Contract owner (the relayer). Defaults to the deployer. */
  owner?: string;
  /** ERC-20 addresses to whitelist right after deployment. */
  tokens?: string[];
};

export type DeployResult = {
  bridge: string;
  owner: string;
  tokens: string[];
  deployTx: string;
};

/**
 * Deploy StellarBridge and whitelist the given tokens. Takes the contract
 * factory and signer explicitly so it runs the same way under `hardhat run`
 * and inside tests.
 */
export async function deployBridge(
  factory: ethers.ContractFactory,
  opts: DeployOptions = {}
): Promise<DeployResult> {
  const signer = factory.runner as ethers.Signer;
  const owner = ethers.getAddress(opts.owner ?? (await signer.getAddress()));
  const tokens = (opts.tokens ?? []).map((t) => ethers.getAddress(t));

  const bridge = await factory.deploy(owner);
  const deployTx = bridge.deploymentTransaction()!;
  await bridge.waitForDeployment();

  // Whitelisting needs the owner key; skip loudly if we are not the owner.
  if (tokens.length > 0 && (await signer.getAddress()) !== owner) {
    throw new Error(
      `deployer is not the owner (${owner}); whitelist tokens from the owner account instead`
    );
  }
  for (const token of tokens) {
    await (await (bridge as any).addToken(token)).wait();
  }

  return {
    bridge: await bridge.getAddress(),
    owner,
    tokens,
    deployTx: deployTx.hash,
  };
}

/** Parse a comma-separated list of addresses, ignoring blanks. */
export function parseTokenList(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
