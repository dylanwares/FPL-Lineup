import { describe, expect, it, vi } from "vitest";
import { freshCache } from "./fresh-cache";

function setup(maxAgeMs = 1_000) {
  let time = 0;
  const load = vi.fn<() => Promise<string>>();
  const cache = freshCache(load, { maxAgeMs, now: () => time, usable: (v) => v !== "" });
  return { load, cache, advance: (ms: number) => (time += ms) };
}

describe("freshCache", () => {
  it("gives the first caller after expiry the new value, not the old one", async () => {
    const { load, cache, advance } = setup();
    load.mockResolvedValueOnce("GW16").mockResolvedValueOnce("GW18");
    expect(await cache.get()).toBe("GW16");
    advance(999);
    expect(await cache.get()).toBe("GW16");
    advance(1);
    expect(await cache.get()).toBe("GW18");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("shares one load between concurrent callers", async () => {
    const { load, cache } = setup();
    load.mockResolvedValue("a");
    expect(await Promise.all([cache.get(), cache.get(), cache.get()])).toEqual(["a", "a", "a"]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("serves the last good copy when a refresh fails or is unusable, then tries again", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { load, cache, advance } = setup();
    load.mockResolvedValueOnce("good").mockRejectedValueOnce(new Error("down"));
    load.mockResolvedValueOnce("").mockResolvedValueOnce("new");
    await cache.get();
    advance(1_000);
    expect(await cache.get()).toBe("good");
    expect(await cache.get()).toBe("good");
    expect(load).toHaveBeenCalledTimes(2); // not hammered while it's down
    advance(10_000);
    expect(await cache.get()).toBe("good");
    advance(10_000);
    expect(await cache.get()).toBe("new");
    warn.mockRestore();
  });

  it("throws when nothing has ever loaded, and recovers", async () => {
    const { load, cache } = setup();
    load.mockRejectedValueOnce(new Error("down")).mockResolvedValueOnce("ok");
    await expect(cache.get()).rejects.toThrow("down");
    expect(cache.peek()).toBeNull();
    expect(await cache.get()).toBe("ok");
    expect(cache.peek()).toBe("ok");
  });
});
