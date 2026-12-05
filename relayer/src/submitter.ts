import { ethers } from "ethers";
import {
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  nativeToScVal,
  rpc,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { config } from "./config";

/**
 * The destination contract already released this transfer. Safe to treat as
 * success: it means an earlier attempt landed and this one is a redelivery.
 */
export class AlreadyProcessedError extends Error {
  constructor(public readonly id: string) {
    super(`transfer ${id} was already processed`);
    this.name = "AlreadyProcessedError";
  }
}

function idToBytes32(id: string): Buffer {
  if (!/^0x[0-9a-fA-F]{64}$/.test(id)) throw new Error(`invalid 32-byte id: ${id}`);
  return Buffer.from(id.slice(2), "hex");
}

// ── Stellar ──────────────────────────────────────────────────────────────────

/** The slice of the Soroban RPC server used to submit a transaction. */
export interface StellarSubmitRpc {
  getAccount(address: string): ReturnType<rpc.Server["getAccount"]>;
  prepareTransaction(tx: Transaction): Promise<Transaction>;
  sendTransaction(tx: Transaction): Promise<rpc.Api.SendTransactionResponse>;
  getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse>;
}

export type StellarSubmitDeps = {
  server?: StellarSubmitRpc;
  keypair?: Keypair;
  contractId?: string;
  networkPassphrase?: string;
  pollMs?: number;
  maxPolls?: number;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Call `release(to, amount, id)` on the Soroban bridge, signed by the relayer.
 * `amount` is in SEP-41 units. Returns the Stellar transaction hash.
 */
export async function releaseStellar(
  recipient: string,
  amount: bigint,
  id: string,
  deps: StellarSubmitDeps = {}
): Promise<string> {
  const server = deps.server ?? (new rpc.Server(config.stellar.rpcUrl) as unknown as StellarSubmitRpc);
  const keypair = deps.keypair ?? Keypair.fromSecret(config.stellar.relayerSecretKey);
  const contract = new Contract(deps.contractId ?? config.stellar.bridgeContractId);
  const passphrase = deps.networkPassphrase ?? config.stellar.networkPassphrase;

  const account = await server.getAccount(keypair.publicKey());
  const built = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: passphrase })
    .addOperation(
      contract.call(
        "release",
        new Address(recipient).toScVal(),
        nativeToScVal(amount, { type: "i128" }),
        xdr.ScVal.scvBytes(idToBytes32(id))
      )
    )
    .setTimeout(60)
    .build();

  let prepared: Transaction;
  try {
    prepared = await server.prepareTransaction(built);
  } catch (err) {
    // Simulation runs the contract; a replay panics with "already processed".
    if (String((err as Error)?.message ?? err).includes("already processed")) {
      throw new AlreadyProcessedError(id);
    }
    throw err;
  }
  prepared.sign(keypair);

  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
    throw new Error(`stellar submit failed: ${sent.status}`);
  }

  const pollMs = deps.pollMs ?? 1000;
  for (let i = 0; i < (deps.maxPolls ?? 30); i++) {
    const res = await server.getTransaction(sent.hash);
    if (res.status === "SUCCESS") return sent.hash;
    if (res.status === "FAILED") throw new Error(`stellar tx ${sent.hash} failed`);
    await sleep(pollMs); // NOT_FOUND: still pending
  }
  throw new Error(`stellar tx ${sent.hash} not confirmed in time`);
}

// ── Ethereum ─────────────────────────────────────────────────────────────────

/** The slice of the StellarBridge contract used to release funds. */
export interface EthBridge {
  release(
    to: string,
    token: string,
    amount: bigint,
    stellarTxHash: string
  ): Promise<{ hash: string; wait(): Promise<{ status?: number | null } | null> }>;
}

export type EthSubmitDeps = { bridge?: EthBridge };

function defaultEthBridge(): EthBridge {
  const provider = new ethers.JsonRpcProvider(config.ethereum.rpcUrl);
  const wallet = new ethers.Wallet(config.ethereum.relayerPrivateKey, provider);
  return new ethers.Contract(
    config.ethereum.bridgeAddress,
    ["function release(address to, address token, uint256 amount, bytes32 stellarTxHash)"],
    wallet
  ) as unknown as EthBridge;
}

/**
 * Call `release(to, token, amount, id)` on StellarBridge.sol, signed by the
 * relayer. `amount` is in ERC-20 units. Returns the Ethereum transaction hash.
 */
export async function releaseEthereum(
  to: string,
  token: string,
  amount: bigint,
  id: string,
  deps: EthSubmitDeps = {}
): Promise<string> {
  const bridge = deps.bridge ?? defaultEthBridge();
  idToBytes32(id);

  try {
    const tx = await bridge.release(to, token, amount, id);
    const receipt = await tx.wait();
    if (!receipt || receipt.status !== 1) throw new Error(`ethereum tx ${tx.hash} reverted`);
    return tx.hash;
  } catch (err) {
    const e = err as { reason?: string; shortMessage?: string; message?: string };
    const text = `${e.reason ?? ""} ${e.shortMessage ?? ""} ${e.message ?? ""}`;
    if (text.includes("already processed")) throw new AlreadyProcessedError(id);
    throw err;
  }
}
