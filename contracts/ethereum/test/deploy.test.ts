import { expect } from "chai";
import { ethers } from "hardhat";
import { deployBridge, parseTokenList } from "../scripts/deployBridge";

describe("deployBridge script", () => {
  it("deploys with the deployer as owner by default", async () => {
    const [deployer] = await ethers.getSigners();
    const factory = await ethers.getContractFactory("StellarBridge");

    const result = await deployBridge(factory);
    const bridge = await ethers.getContractAt("StellarBridge", result.bridge);

    expect(result.owner).to.equal(deployer.address);
    expect(await bridge.owner()).to.equal(deployer.address);
    expect(result.tokens).to.deep.equal([]);
  });

  it("whitelists the requested tokens", async () => {
    const mock = await (await ethers.getContractFactory("MockERC20")).deploy("Mock", "MCK", 18);
    const factory = await ethers.getContractFactory("StellarBridge");

    const result = await deployBridge(factory, { tokens: [(await mock.getAddress()).toLowerCase()] });
    const bridge = await ethers.getContractAt("StellarBridge", result.bridge);

    expect(await bridge.supportedTokens(await mock.getAddress())).to.be.true;
  });

  it("can deploy with a different owner", async () => {
    const [, other] = await ethers.getSigners();
    const factory = await ethers.getContractFactory("StellarBridge");

    const result = await deployBridge(factory, { owner: other.address });
    const bridge = await ethers.getContractAt("StellarBridge", result.bridge);
    expect(await bridge.owner()).to.equal(other.address);
  });

  it("refuses to whitelist tokens when the deployer is not the owner", async () => {
    const [, other] = await ethers.getSigners();
    const mock = await (await ethers.getContractFactory("MockERC20")).deploy("Mock", "MCK", 18);
    const factory = await ethers.getContractFactory("StellarBridge");

    let err: unknown;
    try {
      await deployBridge(factory, { owner: other.address, tokens: [await mock.getAddress()] });
    } catch (e) {
      err = e;
    }
    expect(String(err)).to.contain("deployer is not the owner");
  });

  it("rejects malformed token addresses", async () => {
    const factory = await ethers.getContractFactory("StellarBridge");
    let err: unknown;
    try {
      await deployBridge(factory, { tokens: ["not-an-address"] });
    } catch (e) {
      err = e;
    }
    expect(err).to.not.equal(undefined);
  });

  it("parses a comma-separated token list", () => {
    expect(parseTokenList(" 0xa, 0xb ,,")).to.deep.equal(["0xa", "0xb"]);
    expect(parseTokenList(undefined)).to.deep.equal([]);
  });
});
