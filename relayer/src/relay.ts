import { DepositEvent } from "./ethListener";
import { StellarDepositEvent } from "./stellarListener";
import { withRetry, RetryOptions } from "./retry";
import {
  AlreadyProcessedError,
  releaseEthereum as defaultReleaseEthereum,
  releaseStellar as defaultReleaseStellar,
} from "./submitter";
import {
  DustError,
  ethToStellarAmount,
  isPairedErc20,
  stellarToEthAmount,
  TokenPair,
} from "./tokens";

export type RelayDeps = {
  pair: TokenPair;
  releaseStellar?: typeof defaultReleaseStellar;
  releaseEthereum?: typeof defaultReleaseEthereum;
  retry?: RetryOptions;
  log?: (msg: string) => void;
};

const notAlreadyProcessed = (err: unknown) => !(err instanceof AlreadyProcessedError);

/**
 * Turn listener events into destination-chain releases.
 *
 * Handlers throw when a release cannot be completed after retries, which makes
 * the listener redeliver the batch. Events that can never be relayed (wrong
 * token, dust) are logged and dropped so they do not block the queue.
 */
export function createRelay(deps: RelayDeps) {
  const releaseStellar = deps.releaseStellar ?? defaultReleaseStellar;
  const releaseEthereum = deps.releaseEthereum ?? defaultReleaseEthereum;
  const log = deps.log ?? ((m: string) => console.log(`[relay] ${m}`));
  const retry = (opts?: RetryOptions): RetryOptions => ({
    shouldRetry: notAlreadyProcessed,
    onRetry: (err, attempt, delay) =>
      log(`retry ${attempt} in ${delay}ms: ${(err as Error)?.message ?? err}`),
    ...deps.retry,
    ...opts,
  });

  /** ETH -> Stellar */
  async function handleEthDeposit(ev: DepositEvent): Promise<void> {
    if (!isPairedErc20(ev.token, deps.pair)) {
      log(`skip ${ev.id}: token ${ev.token} is not the bridged token`);
      return;
    }

    let amount: bigint;
    try {
      amount = ethToStellarAmount(ev.amount, deps.pair);
    } catch (err) {
      if (err instanceof DustError) {
        log(`skip ${ev.id}: ${err.message}`);
        return;
      }
      throw err;
    }

    try {
      const hash = await withRetry(
        () => releaseStellar(ev.stellarRecipient, amount, ev.id),
        retry()
      );
      log(`eth ${ev.txHash} -> stellar ${hash}`);
    } catch (err) {
      if (err instanceof AlreadyProcessedError) {
        log(`eth ${ev.txHash}#${ev.logIndex} already released on stellar`);
        return;
      }
      throw err;
    }
  }

  /** Stellar -> ETH */
  async function handleStellarDeposit(ev: StellarDepositEvent): Promise<void> {
    let amount: bigint;
    try {
      amount = stellarToEthAmount(ev.amount, deps.pair);
    } catch (err) {
      if (err instanceof DustError) {
        log(`skip ${ev.id}: ${err.message}`);
        return;
      }
      throw err;
    }

    try {
      const hash = await withRetry(
        () => releaseEthereum(ev.ethRecipient, deps.pair.erc20, amount, ev.id),
        retry()
      );
      log(`stellar ${ev.txHash} -> eth ${hash}`);
    } catch (err) {
      if (err instanceof AlreadyProcessedError) {
        log(`stellar ${ev.txHash} already released on ethereum`);
        return;
      }
      throw err;
    }
  }

  return { handleEthDeposit, handleStellarDeposit };
}
