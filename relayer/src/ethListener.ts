import { ethers } from "ethers";
import { config } from "./config";

const BRIDGE_ABI = [
  "event Deposit(address indexed from, address indexed token, uint256 amount, bytes stellarRecipient, uint64 nonce)",
];

const iface = new ethers.Interface(BRIDGE_ABI);
const DEPOSIT_TOPIC = iface.getEvent("Deposit")!.topicHash;
const STELLAR_G_ADDRESS = /^G[A-Z2-7]{55}$/;

export type DepositEvent = {
  from: string;
  token: string;
  amount: bigint;
  /** Stellar G-address decoded from the 56 raw bytes emitted on-chain. */
  stellarRecipient: string;
  nonce: bigint;
  txHash: string;
  logIndex: number;
  blockNumber: number;
  /**
   * 32-byte replay-protection key: keccak256(txHash, logIndex). Using the tx
   * hash alone would collide if one transaction emitted several deposits.
   */
  id: string;
};

/** The slice of an ethers provider the listener needs (easy to fake in tests). */
export interface EthChain {
  getBlockNumber(): Promise<number>;
  getLogs(filter: {
    address: string;
    topics: string[];
    fromBlock: number;
    toBlock: number;
  }): Promise<ethers.Log[]>;
}

export function depositId(txHash: string, logIndex: number): string {
  return ethers.solidityPackedKeccak256(["bytes32", "uint256"], [txHash, logIndex]);
}

/**
 * Scan for confirmed Deposit events in `[fromBlock, latest - confirmations]`.
 * Returns the events found and the next block to scan from.
 */
export async function scanDeposits(
  chain: EthChain,
  bridgeAddress: string,
  fromBlock: number,
  confirmations: number,
  maxRange = 2000
): Promise<{ events: DepositEvent[]; nextBlock: number }> {
  const latest = await chain.getBlockNumber();
  const safe = latest - confirmations;
  if (safe < fromBlock) return { events: [], nextBlock: fromBlock };

  const toBlock = Math.min(safe, fromBlock + maxRange - 1);
  const logs = await chain.getLogs({
    address: bridgeAddress,
    topics: [DEPOSIT_TOPIC],
    fromBlock,
    toBlock,
  });

  const events: DepositEvent[] = [];
  for (const log of logs) {
    const parsed = iface.parseLog({ topics: [...log.topics], data: log.data });
    if (!parsed) continue;

    const stellarRecipient = ethers.toUtf8String(parsed.args.stellarRecipient);
    if (!STELLAR_G_ADDRESS.test(stellarRecipient)) {
      // Funds are locked on Ethereum but cannot be routed; needs manual review.
      console.error(
        `[ethListener] skipping deposit ${log.transactionHash}#${log.index}: invalid Stellar recipient`
      );
      continue;
    }

    events.push({
      from: parsed.args.from,
      token: parsed.args.token,
      amount: parsed.args.amount,
      stellarRecipient,
      nonce: parsed.args.nonce,
      txHash: log.transactionHash,
      logIndex: log.index,
      blockNumber: log.blockNumber,
      id: depositId(log.transactionHash, log.index),
    });
  }

  return { events, nextBlock: toBlock + 1 };
}

export type EthListenerOptions = {
  chain?: EthChain;
  bridgeAddress?: string;
  confirmations?: number;
  fromBlock?: number;
  pollMs?: number;
  signal?: AbortSignal;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Poll Ethereum for Deposit events and hand each one to `onDeposit` after
 * `confirmations` blocks. Delivery is at-least-once: if `onDeposit` throws, the
 * cursor does not advance and the batch is retried on the next poll. The
 * destination contract's replay protection makes redelivery safe.
 */
export async function listenEthDeposits(
  onDeposit: (event: DepositEvent) => Promise<void>,
  opts: EthListenerOptions = {}
): Promise<void> {
  const chain =
    opts.chain ?? (new ethers.JsonRpcProvider(config.ethereum.rpcUrl) as unknown as EthChain);
  const bridgeAddress = opts.bridgeAddress ?? config.ethereum.bridgeAddress;
  const confirmations = opts.confirmations ?? config.ethereum.confirmations;
  const pollMs = opts.pollMs ?? 12_000;

  let cursor = opts.fromBlock ?? (await chain.getBlockNumber()) - confirmations;
  cursor = Math.max(cursor, 0);

  while (!opts.signal?.aborted) {
    try {
      const { events, nextBlock } = await scanDeposits(chain, bridgeAddress, cursor, confirmations);
      for (const event of events) await onDeposit(event);
      cursor = nextBlock;
    } catch (err) {
      console.error("[ethListener] poll failed, will retry:", err);
    }
    await sleep(pollMs);
  }
}
