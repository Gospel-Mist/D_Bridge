import { createHash } from "crypto";
import { ethers } from "ethers";
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import { config } from "./config";

export type StellarDepositEvent = {
  from: string;
  amount: bigint;
  /** Checksummed 0x address decoded from the 20 raw bytes in the event. */
  ethRecipient: string;
  nonce: bigint;
  txHash: string;
  ledger: number;
  /** 32-byte replay-protection key: sha256 of the RPC event id. */
  id: string;
};

/** The slice of the Soroban RPC server the listener needs (easy to fake in tests). */
export interface StellarRpc {
  getLatestLedger(): Promise<{ sequence: number }>;
  getEvents(req: rpc.Server.GetEventsRequest): Promise<rpc.Api.GetEventsResponse>;
}

export function stellarEventId(rpcEventId: string): string {
  return "0x" + createHash("sha256").update(rpcEventId).digest("hex");
}

export type StellarCursor = { startLedger?: number; cursor?: string };

/**
 * Fetch `deposit` events for the bridge contract since `from`.
 * Returns parsed events and the cursor to resume from.
 */
export async function scanStellarDeposits(
  server: StellarRpc,
  contractId: string,
  from: StellarCursor,
  limit = 100
): Promise<{ events: StellarDepositEvent[]; next: StellarCursor }> {
  const filters = [
    {
      type: "contract" as const,
      contractIds: [contractId],
      topics: [[xdr.ScVal.scvSymbol("deposit").toXDR("base64"), "*"]],
    },
  ];

  // RPC rejects startLedger together with a cursor, so send only one.
  const res = await server.getEvents(
    from.cursor
      ? { filters, cursor: from.cursor, limit }
      : { filters, startLedger: from.startLedger, limit }
  );

  const events: StellarDepositEvent[] = [];
  for (const ev of res.events) {
    if (!ev.inSuccessfulContractCall) continue;

    const [amount, recipientBytes, nonce] = scValToNative(ev.value) as [bigint, Uint8Array, bigint];
    const fromAddr = scValToNative(ev.topic[1]) as string;

    if (recipientBytes.length !== 20) {
      // Funds are locked on Stellar but cannot be routed; needs manual review.
      console.error(`[stellarListener] skipping deposit ${ev.id}: eth recipient is not 20 bytes`);
      continue;
    }

    events.push({
      from: fromAddr,
      amount: BigInt(amount),
      ethRecipient: ethers.getAddress(ethers.hexlify(recipientBytes)),
      nonce: BigInt(nonce),
      txHash: ev.txHash,
      ledger: ev.ledger,
      id: stellarEventId(ev.id),
    });
  }

  return { events, next: { cursor: res.cursor || from.cursor, startLedger: from.startLedger } };
}

export type StellarListenerOptions = {
  server?: StellarRpc;
  contractId?: string;
  pollMs?: number;
  signal?: AbortSignal;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Poll the Stellar RPC for bridge `deposit` events. Starts at `fromLedger`
 * (or the latest ledger when 0) and then follows the RPC cursor. Delivery is
 * at-least-once: if `onDeposit` throws, the cursor does not advance and the
 * batch is retried; the destination contract's replay protection makes that safe.
 */
export async function listenStellarDeposits(
  onDeposit: (event: StellarDepositEvent) => Promise<void>,
  fromLedger = 0,
  opts: StellarListenerOptions = {}
): Promise<void> {
  const server = opts.server ?? new rpc.Server(config.stellar.rpcUrl);
  const contractId = opts.contractId ?? config.stellar.bridgeContractId;
  const pollMs = opts.pollMs ?? 5_000;

  let position: StellarCursor = {
    startLedger: fromLedger > 0 ? fromLedger : (await server.getLatestLedger()).sequence,
  };

  while (!opts.signal?.aborted) {
    try {
      const { events, next } = await scanStellarDeposits(server, contractId, position);
      for (const event of events) await onDeposit(event);
      position = next;
    } catch (err) {
      console.error("[stellarListener] poll failed, will retry:", err);
    }
    await sleep(pollMs);
  }
}
