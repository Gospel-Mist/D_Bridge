import { ethers } from "ethers";
import { Address, Keypair, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";
import {
  listenStellarDeposits,
  scanStellarDeposits,
  stellarEventId,
  StellarRpc,
} from "../stellarListener";

const CONTRACT = "CA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ";
const USER = Keypair.random().publicKey();
const ETH = "0x" + "ab".repeat(20);

function depositEvent(opts: { id?: string; recipient?: Uint8Array; ok?: boolean } = {}) {
  const recipient = opts.recipient ?? Buffer.from(ETH.slice(2), "hex");
  return {
    id: opts.id ?? "0000000001-0000000001",
    type: "contract",
    ledger: 55,
    ledgerClosedAt: "",
    pagingToken: "",
    inSuccessfulContractCall: opts.ok ?? true,
    txHash: "aa".repeat(32),
    topic: [xdr.ScVal.scvSymbol("deposit"), new Address(USER).toScVal()],
    value: xdr.ScVal.scvVec([
      nativeToScVal(1_000_0000000n, { type: "i128" }),
      xdr.ScVal.scvBytes(Buffer.from(recipient)),
      nativeToScVal(7n, { type: "u64" }),
    ]),
  } as unknown as rpc.Api.EventResponse;
}

function fakeServer(batches: rpc.Api.EventResponse[][]): StellarRpc & { reqs: any[] } {
  const reqs: any[] = [];
  let i = 0;
  return {
    reqs,
    getLatestLedger: async () => ({ sequence: 500 }),
    getEvents: async (req) => {
      reqs.push(req);
      const events = batches[Math.min(i, batches.length - 1)];
      i++;
      return { events, cursor: `cursor-${i}`, latestLedger: 600 } as rpc.Api.GetEventsResponse;
    },
  };
}

describe("scanStellarDeposits", () => {
  it("parses a deposit event", async () => {
    const server = fakeServer([[depositEvent()]]);
    const { events, next } = await scanStellarDeposits(server, CONTRACT, { startLedger: 100 });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      from: USER,
      amount: 1_000_0000000n,
      ethRecipient: ethers.getAddress(ETH),
      nonce: 7n,
      ledger: 55,
    });
    expect(events[0].id).toBe(stellarEventId("0000000001-0000000001"));
    expect(events[0].id).toMatch(/^0x[0-9a-f]{64}$/);
    expect(next.cursor).toBe("cursor-1");
  });

  it("sends startLedger first, then only the cursor", async () => {
    const server = fakeServer([[]]);
    await scanStellarDeposits(server, CONTRACT, { startLedger: 100 });
    await scanStellarDeposits(server, CONTRACT, { startLedger: 100, cursor: "abc" });

    expect(server.reqs[0].startLedger).toBe(100);
    expect(server.reqs[0].cursor).toBeUndefined();
    expect(server.reqs[1].cursor).toBe("abc");
    expect(server.reqs[1].startLedger).toBeUndefined();
  });

  it("ignores events from failed contract calls", async () => {
    const server = fakeServer([[depositEvent({ ok: false })]]);
    const { events } = await scanStellarDeposits(server, CONTRACT, { startLedger: 1 });
    expect(events).toEqual([]);
  });

  it("skips deposits whose eth recipient is not 20 bytes", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const server = fakeServer([[depositEvent({ recipient: new Uint8Array(5) })]]);
    const { events } = await scanStellarDeposits(server, CONTRACT, { startLedger: 1 });

    expect(events).toEqual([]);
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe("listenStellarDeposits", () => {
  it("starts at the latest ledger and retries a failed batch", async () => {
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    const server = fakeServer([[depositEvent()]]);
    const ctrl = new AbortController();
    let attempts = 0;

    await listenStellarDeposits(
      async () => {
        attempts++;
        if (attempts === 1) throw new Error("boom");
        ctrl.abort();
      },
      0,
      { server, contractId: CONTRACT, pollMs: 1, signal: ctrl.signal }
    );

    expect(attempts).toBe(2);
    expect(server.reqs[0].startLedger).toBe(500);
    expect(server.reqs[1].startLedger).toBe(500); // cursor did not advance after failure
    spy.mockRestore();
  });
});
