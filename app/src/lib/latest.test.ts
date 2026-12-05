import { describe, it, expect, vi } from "vitest";
import { latestOnly } from "./latest";

describe("latestOnly", () => {
  it("runs the first call and then only the most recent pending one", async () => {
    const resolvers: { arg: number; resolve: (r: string) => void }[] = [];
    const fn = vi.fn((n: number) => new Promise<string>((resolve) => resolvers.push({ arg: n, resolve })));
    const results: string[] = [];
    const run = latestOnly(fn, (r) => results.push(r));

    run(1);
    run(2);
    run(3);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenLastCalledWith(1);

    resolvers[0].resolve("r1");
    await vi.waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
    expect(fn).toHaveBeenLastCalledWith(3);

    resolvers[1].resolve("r3");
    await vi.waitFor(() => expect(results).toEqual(["r1", "r3"]));
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls.map((c) => c[0])).toEqual([1, 3]);
    expect(results[results.length - 1]).toBe("r3");
  });

  it("keeps going after a rejected call", async () => {
    const fn = vi.fn(async (n: number) => {
      if (n === 1) throw new Error("boom");
      return n * 10;
    });
    const results: number[] = [];
    const run = latestOnly(fn, (r) => results.push(r));
    run(1);
    run(2);
    await vi.waitFor(() => expect(results).toEqual([20]));
  });
});
