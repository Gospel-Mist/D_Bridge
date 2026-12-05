import { Account, Address, Keypair, Networks, rpc, scValToNative, StrKey, Transaction } from "@stellar/stellar-sdk";
import {
  AlreadyProcessedError,
  EthBridge,
  releaseEthereum,
  releaseStellar,
  StellarSubmitRpc,
} from "../submitter";

const CONTRACT = StrKey.encodeContract(Buffer.alloc(32, 1));
const ID = "0x" + "cd".repeat(32);
const relayer = Keypair.random();
const recipient = Keypair.random().publicKey();

function fakeStellar(overrides: Partial<StellarSubmitRpc> = {}) {
  const sent: Transaction[] = [];
  const server: StellarSubmitRpc = {
    getAccount: async (addr: string) => new Account(addr, "100") as any,
    prepareTransaction: async (tx) => tx,
    sendTransaction: async (tx) => {
      sent.push(tx);
      return { status: "PENDING", hash: "stellar-hash" } as rpc.Api.SendTransactionResponse;
    },
    getTransaction: async () => ({ status: "SUCCESS" }) as rpc.Api.GetTransactionResponse,
    ...overrides,
  };
  return { server, sent };
}

const deps = (server: StellarSubmitRpc) => ({
  server,
  keypair: relayer,
  contractId: CONTRACT,
  networkPassphrase: Networks.TESTNET,
  pollMs: 1,
});

describe("releaseStellar", () => {
  it("submits a signed release(to, amount, id) call and returns the hash", async () => {
    const { server, sent } = fakeStellar();
    const hash = await releaseStellar(recipient, 25n, ID, deps(server));

    expect(hash).toBe("stellar-hash");
    expect(sent).toHaveLength(1);
    expect(sent[0].signatures).toHaveLength(1);

    const op: any = sent[0].operations[0];
    expect(op.func.invokeContract().functionName().toString()).toBe("release");
    const args = op.func.invokeContract().args();
    expect(Address.fromScVal(args[0]).toString()).toBe(recipient);
    expect(scValToNative(args[1])).toBe(25n);
    expect(Buffer.from(args[2].bytes()).toString("hex")).toBe("cd".repeat(32));
  });

  it("polls until the transaction is confirmed", async () => {
    let calls = 0;
    const { server } = fakeStellar({
      getTransaction: async () =>
        ({ status: ++calls < 3 ? "NOT_FOUND" : "SUCCESS" }) as rpc.Api.GetTransactionResponse,
    });
    await releaseStellar(recipient, 1n, ID, deps(server));
    expect(calls).toBe(3);
  });

  it("maps a simulation replay panic to AlreadyProcessedError", async () => {
    const { server } = fakeStellar({
      prepareTransaction: async () => {
        throw new Error("HostError: ... already processed ...");
      },
    });
    await expect(releaseStellar(recipient, 1n, ID, deps(server))).rejects.toBeInstanceOf(
      AlreadyProcessedError
    );
  });

  it("throws when the network rejects the submission", async () => {
    const { server } = fakeStellar({
      sendTransaction: async () => ({ status: "ERROR", hash: "x" }) as rpc.Api.SendTransactionResponse,
    });
    await expect(releaseStellar(recipient, 1n, ID, deps(server))).rejects.toThrow("stellar submit failed");
  });

  it("throws when the transaction fails on-chain", async () => {
    const { server } = fakeStellar({
      getTransaction: async () => ({ status: "FAILED" }) as rpc.Api.GetTransactionResponse,
    });
    await expect(releaseStellar(recipient, 1n, ID, deps(server))).rejects.toThrow("failed");
  });

  it("rejects an id that is not 32 bytes", async () => {
    const { server } = fakeStellar();
    await expect(releaseStellar(recipient, 1n, "0x1234", deps(server))).rejects.toThrow("invalid 32-byte id");
  });
});

describe("releaseEthereum", () => {
  const to = "0x" + "11".repeat(20);
  const token = "0x" + "22".repeat(20);

  it("calls release and returns the tx hash", async () => {
    const release = jest.fn(async () => ({ hash: "0xhash", wait: async () => ({ status: 1 }) }));
    const bridge = { release } as unknown as EthBridge;

    await expect(releaseEthereum(to, token, 5n, ID, { bridge })).resolves.toBe("0xhash");
    expect(release).toHaveBeenCalledWith(to, token, 5n, ID);
  });

  it("throws when the receipt shows a revert", async () => {
    const bridge: EthBridge = {
      release: async () => ({ hash: "0xhash", wait: async () => ({ status: 0 }) }),
    };
    await expect(releaseEthereum(to, token, 5n, ID, { bridge })).rejects.toThrow("reverted");
  });

  it("maps an 'already processed' revert to AlreadyProcessedError", async () => {
    const bridge: EthBridge = {
      release: async () => {
        throw Object.assign(new Error("execution reverted"), { reason: "already processed" });
      },
    };
    await expect(releaseEthereum(to, token, 5n, ID, { bridge })).rejects.toBeInstanceOf(
      AlreadyProcessedError
    );
  });

  it("propagates other errors", async () => {
    const bridge: EthBridge = {
      release: async () => {
        throw new Error("network down");
      },
    };
    await expect(releaseEthereum(to, token, 5n, ID, { bridge })).rejects.toThrow("network down");
  });
});
