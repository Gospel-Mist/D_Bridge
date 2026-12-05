import { DepositEvent } from "../ethListener";
import { createRelay } from "../relay";
import { StellarDepositEvent } from "../stellarListener";
import { AlreadyProcessedError } from "../submitter";

const TOKEN = "0x" + "11".repeat(20);
const pair = { erc20: TOKEN, ethDecimals: 18, stellarDecimals: 7 };
const ID = "0x" + "ab".repeat(32);
const fast = { sleep: async () => {}, attempts: 3 };

const ethEvent = (over: Partial<DepositEvent> = {}): DepositEvent => ({
  from: "0x" + "33".repeat(20),
  token: TOKEN,
  amount: 10n ** 18n,
  stellarRecipient: "G" + "A".repeat(55),
  nonce: 1n,
  txHash: "0x" + "cc".repeat(32),
  logIndex: 0,
  blockNumber: 1,
  id: ID,
  ...over,
});

const stellarEvent = (over: Partial<StellarDepositEvent> = {}): StellarDepositEvent => ({
  from: "G" + "B".repeat(55),
  amount: 10n ** 7n,
  ethRecipient: "0x" + "44".repeat(20),
  nonce: 1n,
  txHash: "dd".repeat(32),
  ledger: 9,
  id: ID,
  ...over,
});

const silent = () => {};

describe("handleEthDeposit (ETH -> Stellar)", () => {
  it("normalises the amount and releases on Stellar", async () => {
    const releaseStellar = jest.fn(async () => "stellar-hash");
    const { handleEthDeposit } = createRelay({ pair, releaseStellar, log: silent, retry: fast });

    await handleEthDeposit(ethEvent());
    expect(releaseStellar).toHaveBeenCalledWith("G" + "A".repeat(55), 10n ** 7n, ID);
  });

  it("ignores deposits of other tokens", async () => {
    const releaseStellar = jest.fn(async () => "h");
    const { handleEthDeposit } = createRelay({ pair, releaseStellar, log: silent, retry: fast });

    await handleEthDeposit(ethEvent({ token: "0x" + "99".repeat(20) }));
    expect(releaseStellar).not.toHaveBeenCalled();
  });

  it("drops dust instead of blocking the queue", async () => {
    const releaseStellar = jest.fn(async () => "h");
    const { handleEthDeposit } = createRelay({ pair, releaseStellar, log: silent, retry: fast });

    await expect(handleEthDeposit(ethEvent({ amount: 5n }))).resolves.toBeUndefined();
    expect(releaseStellar).not.toHaveBeenCalled();
  });

  it("retries transient failures", async () => {
    let n = 0;
    const releaseStellar = jest.fn(async () => {
      if (++n < 3) throw new Error("rpc down");
      return "h";
    });
    const { handleEthDeposit } = createRelay({ pair, releaseStellar, log: silent, retry: fast });

    await handleEthDeposit(ethEvent());
    expect(releaseStellar).toHaveBeenCalledTimes(3);
  });

  it("treats an already-processed release as success without retrying", async () => {
    const releaseStellar = jest.fn(async () => {
      throw new AlreadyProcessedError(ID);
    });
    const { handleEthDeposit } = createRelay({ pair, releaseStellar, log: silent, retry: fast });

    await expect(handleEthDeposit(ethEvent())).resolves.toBeUndefined();
    expect(releaseStellar).toHaveBeenCalledTimes(1);
  });

  it("rethrows once retries are exhausted so the listener redelivers", async () => {
    const releaseStellar = jest.fn(async () => {
      throw new Error("still down");
    });
    const { handleEthDeposit } = createRelay({ pair, releaseStellar, log: silent, retry: fast });

    await expect(handleEthDeposit(ethEvent())).rejects.toThrow("still down");
    expect(releaseStellar).toHaveBeenCalledTimes(3);
  });
});

describe("handleStellarDeposit (Stellar -> ETH)", () => {
  it("normalises the amount and releases on Ethereum", async () => {
    const releaseEthereum = jest.fn(async () => "0xhash");
    const { handleStellarDeposit } = createRelay({ pair, releaseEthereum, log: silent, retry: fast });

    await handleStellarDeposit(stellarEvent());
    expect(releaseEthereum).toHaveBeenCalledWith("0x" + "44".repeat(20), TOKEN, 10n ** 18n, ID);
  });

  it("treats an already-processed release as success", async () => {
    const releaseEthereum = jest.fn(async () => {
      throw new AlreadyProcessedError(ID);
    });
    const { handleStellarDeposit } = createRelay({ pair, releaseEthereum, log: silent, retry: fast });

    await expect(handleStellarDeposit(stellarEvent())).resolves.toBeUndefined();
    expect(releaseEthereum).toHaveBeenCalledTimes(1);
  });

  it("rethrows when the release keeps failing", async () => {
    const releaseEthereum = jest.fn(async () => {
      throw new Error("gas too low");
    });
    const { handleStellarDeposit } = createRelay({ pair, releaseEthereum, log: silent, retry: fast });

    await expect(handleStellarDeposit(stellarEvent())).rejects.toThrow("gas too low");
  });
});
