import { ethers } from "ethers";

/**
 * The Soroban bridge contract manages exactly one SEP-41 token, so the relayer
 * bridges one ERC-20 <-> SEP-41 pair per deployment.
 */
export type TokenPair = {
  erc20: string;
  ethDecimals: number;
  stellarDecimals: number;
};

export class DustError extends Error {
  constructor(public readonly amount: bigint) {
    super(`amount ${amount} is too small to represent on the destination chain`);
    this.name = "DustError";
  }
}

function scale(from: number, to: number): { mul: bigint; div: bigint } {
  return from >= to
    ? { mul: 1n, div: 10n ** BigInt(from - to) }
    : { mul: 10n ** BigInt(to - from), div: 1n };
}

/**
 * Convert an ERC-20 amount to SEP-41 units, rounding down. Throws DustError if
 * the result would be zero. Any sub-unit remainder is not bridged.
 */
export function ethToStellarAmount(amount: bigint, pair: TokenPair): bigint {
  const { mul, div } = scale(pair.ethDecimals, pair.stellarDecimals);
  const out = (amount * mul) / div;
  if (out <= 0n) throw new DustError(amount);
  return out;
}

/** Convert a SEP-41 amount to ERC-20 units. Exact when ethDecimals >= stellarDecimals. */
export function stellarToEthAmount(amount: bigint, pair: TokenPair): bigint {
  const { mul, div } = scale(pair.stellarDecimals, pair.ethDecimals);
  const out = (amount * mul) / div;
  if (out <= 0n) throw new DustError(amount);
  return out;
}

export function isPairedErc20(token: string, pair: TokenPair): boolean {
  return ethers.getAddress(token) === ethers.getAddress(pair.erc20);
}
