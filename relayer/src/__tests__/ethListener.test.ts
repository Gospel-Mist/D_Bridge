import { ethers } from "ethers";
import { depositId, EthChain, listenEthDeposits, scanDeposits } from "../ethListener";

const BRIDGE = "0x" + "11".repeat(20);
const TOKEN = "0x" + "22".repeat(20);
const FROM = "0x" + "33".repeat(20);
const G_ADDR = "G" + "A".repeat(55);
const TX = "0x" + "ab".repeat(32);

const iface = new ethers.Interface([
  "event Deposit(address indexed from, address indexed token, uint256 amount, bytes stellarRecipient, uint64 nonce)",
]);

function depositLog(opts: { recipient?: string; index?: number; block?: number } = {}): ethers.Log {
  const { topics, data } = iface.encodeEventLog("Deposit", [
    FROM,
    TOKEN,
    5n,
    ethers.toUtf8Bytes(opts.recipient ?? G_ADDR),
    9n,
  ]);
  return {
    topics,
    data,
    transactionHash: TX,
    index: opts.index ?? 0,
    blockNumber: opts.block ?? 100,
  } as unknown as ethers.Log;
}

function fakeChain(latest: number, logs: ethers.Log[]): EthChain & { calls: any[] } {
  const calls: any[] = [];
  return {
    calls,
    getBlockNumber: async () => latest,
    getLogs: async (f) => {
      calls.push(f);
      return logs;
    },
  };
}

describe("scanDeposits", () => {
  it("parses a confirmed deposit", async () => {
    const chain = fakeChain(200, [depositLog()]);
    const { events, nextBlock } = await scanDeposits(chain, BRIDGE, 100, 12);

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      from: ethers.getAddress(FROM),
      token: ethers.getAddress(TOKEN),
      amount: 5n,
      stellarRecipient: G_ADDR,
      nonce: 9n,
      txHash: TX,
    });
    expect(nextBlock).toBe(189); // latest(200) - confirmations(12) + 1
  });

  it("does not query blocks that lack enough confirmations", async () => {
    const chain = fakeChain(105, [depositLog()]);
    const { events, nextBlock } = await scanDeposits(chain, BRIDGE, 100, 12);

    expect(events).toEqual([]);
    expect(nextBlock).toBe(100);
    expect(chain.calls).toHaveLength(0);
  });

  it("caps the scanned range", async () => {
    const chain = fakeChain(1_000_000, []);
    const { nextBlock } = await scanDeposits(chain, BRIDGE, 100, 12, 500);

    expect(chain.calls[0]).toMatchObject({ fromBlock: 100, toBlock: 599 });
    expect(nextBlock).toBe(600);
  });

  it("skips deposits with an invalid Stellar recipient", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const chain = fakeChain(200, [depositLog({ recipient: "not-a-stellar-address" })]);
    const { events } = await scanDeposits(chain, BRIDGE, 100, 12);

    expect(events).toEqual([]);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it("gives deposits in the same tx distinct ids", async () => {
    const chain = fakeChain(200, [depositLog({ index: 0 }), depositLog({ index: 1 })]);
    const { events } = await scanDeposits(chain, BRIDGE, 100, 12);

    expect(events[0].id).not.toBe(events[1].id);
    expect(events[0].id).toBe(depositId(TX, 0));
    expect(events[0].id).toMatch(/^0x[0-9a-f]{64}$/);
  });
});

describe("listenEthDeposits", () => {
  it("retries the same batch when the handler throws", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const chain = fakeChain(200, [depositLog()]);
    const ctrl = new AbortController();
    let attempts = 0;

    await listenEthDeposits(
      async () => {
        attempts++;
        if (attempts === 1) throw new Error("boom");
        ctrl.abort();
      },
      { chain, bridgeAddress: BRIDGE, confirmations: 12, fromBlock: 100, pollMs: 1, signal: ctrl.signal }
    );

    expect(attempts).toBe(2);
    expect(chain.calls[0].fromBlock).toBe(chain.calls[1].fromBlock); // cursor did not advance
    spy.mockRestore();
  });
});
