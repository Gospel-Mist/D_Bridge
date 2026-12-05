import { ethers, network } from "hardhat";
import * as fs from "fs";
import * as path from "path";
import { deployBridge, parseTokenList } from "./deployBridge";

/**
 * Usage:
 *   npm run deploy:testnet
 *
 * Environment (read from ../../.env):
 *   ETH_RPC_URL, ETH_RELAYER_PRIVATE_KEY   network + deployer (see hardhat.config.ts)
 *   BRIDGE_OWNER        optional, defaults to the deployer
 *   SUPPORTED_TOKENS    optional, comma-separated ERC-20 addresses to whitelist
 */
async function main() {
  const [deployer] = await ethers.getSigners();
  console.log(`Network:  ${network.name}`);
  console.log(`Deployer: ${deployer.address}`);

  const factory = await ethers.getContractFactory("StellarBridge");
  const result = await deployBridge(factory, {
    owner: process.env.BRIDGE_OWNER || undefined,
    tokens: parseTokenList(process.env.SUPPORTED_TOKENS),
  });

  console.log(`StellarBridge deployed: ${result.bridge}`);
  console.log(`Owner:                  ${result.owner}`);
  for (const t of result.tokens) console.log(`Whitelisted token:      ${t}`);

  // Persist real deployments so contributors and the relayer can find them.
  if (network.name !== "hardhat") {
    const dir = path.join(__dirname, "..", "deployments");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${network.name}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify({ network: network.name, ...result, deployedAt: new Date().toISOString() }, null, 2) + "\n"
    );
    console.log(`Saved ${path.relative(process.cwd(), file)}`);
    console.log(`\nSet ETH_BRIDGE_ADDRESS=${result.bridge} in .env`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
