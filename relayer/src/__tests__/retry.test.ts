import { withRetry } from "../retry";

const noSleep = async () => {};

describe("withRetry", () => {
  it("returns immediately on success", async () => {
    const fn = jest.fn(async () => "ok");
    await expect(withRetry(fn, { sleep: noSleep })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries until it succeeds", async () => {
    let n = 0;
    const fn = async () => {
      if (++n < 3) throw new Error("flaky");
      return n;
    };
    await expect(withRetry(fn, { sleep: noSleep })).resolves.toBe(3);
  });

  it("gives up after the configured attempts and rethrows the last error", async () => {
    const fn = jest.fn(async () => {
      throw new Error("always");
    });
    await expect(withRetry(fn, { attempts: 3, sleep: noSleep })).rejects.toThrow("always");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("stops at once when shouldRetry returns false", async () => {
    const fn = jest.fn(async () => {
      throw new Error("fatal");
    });
    await expect(withRetry(fn, { shouldRetry: () => false, sleep: noSleep })).rejects.toThrow("fatal");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("backs off exponentially and caps the delay", async () => {
    const delays: number[] = [];
    const fn = async () => {
      throw new Error("x");
    };
    await expect(
      withRetry(fn, {
        attempts: 5,
        baseMs: 100,
        maxMs: 350,
        random: () => 0.999999,
        sleep: async (ms) => {
          delays.push(ms);
        },
      })
    ).rejects.toThrow();
    // 100, 200, 400->350 cap, 800->350 cap  (jitter factor ~1)
    expect(delays).toEqual([99, 199, 349, 349]);
  });

  it("reports each retry", async () => {
    const onRetry = jest.fn();
    let n = 0;
    await withRetry(
      async () => {
        if (++n < 2) throw new Error("once");
      },
      { sleep: noSleep, onRetry }
    );
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry.mock.calls[0][1]).toBe(1);
  });
});
