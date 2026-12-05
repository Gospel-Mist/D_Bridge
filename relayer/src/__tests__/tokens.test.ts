import { DustError, ethToStellarAmount, isPairedErc20, stellarToEthAmount, TokenPair } from "../tokens";

const pair: TokenPair = { erc20: "0x" + "11".repeat(20), ethDecimals: 18, stellarDecimals: 7 };

describe("amount normalisation (18 <-> 7 decimals)", () => {
  it("converts 1 token ETH -> Stellar", () => {
    expect(ethToStellarAmount(10n ** 18n, pair)).toBe(10n ** 7n);
  });

  it("converts 1 token Stellar -> ETH", () => {
    expect(stellarToEthAmount(10n ** 7n, pair)).toBe(10n ** 18n);
  });

  it("rounds sub-unit remainders down", () => {
    expect(ethToStellarAmount(10n ** 11n + 99n, pair)).toBe(1n);
  });

  it("throws DustError when the amount rounds to zero", () => {
    expect(() => ethToStellarAmount(10n ** 11n - 1n, pair)).toThrow(DustError);
    expect(() => ethToStellarAmount(0n, pair)).toThrow(DustError);
  });

  it("round-trips whole Stellar units without loss", () => {
    const stellar = 123_4567890n;
    expect(ethToStellarAmount(stellarToEthAmount(stellar, pair), pair)).toBe(stellar);
  });

  it("handles equal decimals as identity", () => {
    const same = { ...pair, ethDecimals: 7 };
    expect(ethToStellarAmount(42n, same)).toBe(42n);
    expect(stellarToEthAmount(42n, same)).toBe(42n);
  });

  it("handles ERC-20s with fewer decimals than SEP-41 (e.g. 6 -> 7)", () => {
    const usdc = { ...pair, ethDecimals: 6 };
    expect(ethToStellarAmount(1_000_000n, usdc)).toBe(10_000_000n);
    expect(stellarToEthAmount(10_000_000n, usdc)).toBe(1_000_000n);
    expect(() => stellarToEthAmount(9n, usdc)).toThrow(DustError);
  });
});

describe("isPairedErc20", () => {
  it("matches case-insensitively", () => {
    expect(isPairedErc20(pair.erc20.toUpperCase().replace("0X", "0x"), pair)).toBe(true);
  });

  it("rejects other tokens", () => {
    expect(isPairedErc20("0x" + "22".repeat(20), pair)).toBe(false);
  });
});
