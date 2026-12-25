import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  cap: vi.fn(),
  fsRead: vi.fn(),
}));
vi.mock("@mini/sdk", () => ({ mini: { cap: h.cap, fs: { read: h.fsRead } } }));
import { makeRangeSource, openWorkspaceBytes, MIB, SLICE_BYTES, WHOLE_FILE_MAX } from "../src/ranged";
import { WORKSPACE } from "../src/policy";

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const pattern = (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + (i >> 8)) & 255);

beforeEach(() => { h.cap.mockReset(); h.fsRead.mockReset(); });

describe("makeRangeSource (slice-aligned, cached, de-duplicated)", () => {
  const data = pattern(10_000);
  const make = (slice = 1024, cache = 4) => {
    const read = vi.fn(async (offset: number, length: number) => data.slice(offset, offset + length));
    return { read, src: makeRangeSource(data.length, data.slice(0, slice), read, slice, cache) };
  };

  it("answers an arbitrary byte range, across slice borders, with the exact bytes", async () => {
    const { src } = make();
    expect(await src.read(0, 100)).toEqual(data.subarray(0, 100));
    expect(await src.read(1000, 2100)).toEqual(data.subarray(1000, 2100)); // crosses 3 slices
    expect(await src.read(9_000, 10_000)).toEqual(data.subarray(9000, 10_000)); // the short last slice
    expect(await src.read(9_990, 20_000)).toEqual(data.subarray(9990)); // clamped to the file length
    expect((await src.read(5, 5)).length).toBe(0);
  });

  it("serves the first slice from the probe without a second read, and reads each slice once", async () => {
    const { src, read } = make();
    await src.read(10, 900);
    expect(read).not.toHaveBeenCalled();
    await Promise.all([src.read(1024, 1100), src.read(1500, 1600), src.read(1100, 2000)]); // three requests, one slice
    expect(read).toHaveBeenCalledTimes(1);
    expect(src.reads).toBe(1);
  });

  it("shares a slow overlapping read even when other slices fill the cache", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const read = vi.fn(async (offset: number, length: number) => {
      if (offset === 1024) await held;
      return data.slice(offset, offset + length);
    });
    const src = makeRangeSource(data.length, data.slice(0, 1024), read, 1024, 2);
    const first = src.read(1024, 1060);
    await Promise.all([src.read(2048, 2050), src.read(3072, 3080)]);
    const overlap = src.read(1030, 1040);
    release();
    expect(await first).toEqual(data.slice(1024, 1060));
    expect(await overlap).toEqual(data.slice(1030, 1040));
    expect(read.mock.calls.filter(([offset]) => offset === 1024)).toEqual([[1024, 1024]]);
  });

  it("evicts the least recently used slice beyond the cache size", async () => {
    const { src, read } = make(1024, 2);
    await src.read(1024, 1025); await src.read(2048, 2049); await src.read(3072, 3073); // slice 0 (probe) and 1 fall out
    read.mockClear();
    await src.read(3072, 3073);
    expect(read).not.toHaveBeenCalled();
    await src.read(1024, 1025);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("retries a failed slice and gives up with the error; a failure is not cached", async () => {
    let failures = 2;
    const read = vi.fn(async (o: number, l: number) => { if (failures-- > 0) throw new Error("io"); return data.slice(o, o + l); });
    const src = makeRangeSource(data.length, data.slice(0, 1024), read, 1024, 4);
    expect(await src.read(2048, 2100)).toEqual(data.subarray(2048, 2100)); // 2 failures, 3rd attempt works
    const always = vi.fn(async () => { throw new Error("gone"); });
    const bad = makeRangeSource(data.length, data.slice(0, 1024), always, 1024, 4);
    await expect(bad.read(2048, 2100)).rejects.toThrow("gone");
    await expect(bad.read(2048, 2100)).rejects.toThrow("gone");
    expect(always).toHaveBeenCalledTimes(6);
  });

  it("treats a short answer as an error rather than corrupt data", async () => {
    const read = vi.fn(async (o: number, l: number) => data.slice(o, o + l - 1));
    const src = makeRangeSource(data.length, data.slice(0, 1024), read, 1024, 4);
    await expect(src.read(2048, 2100)).rejects.toThrow(/short read/);
  });
});

describe("openWorkspaceBytes (what the host can do decides)", () => {
  const path = `${WORKSPACE}/books/big.pdf`;

  it("reads a small file whole in one call, without probing", async () => {
    h.fsRead.mockResolvedValue(b64(pattern(1000)));
    const r = await openWorkspaceBytes(path, 1000);
    expect(r.kind).toBe("whole");
    expect(h.cap).not.toHaveBeenCalled();
  });

  it("a host with offset/length gives a range source; later slices are separate ranged reads", async () => {
    const size = 28 * MIB;
    const file = pattern(5 * MIB); // only the first part is ever materialised below
    h.cap.mockImplementation(async (_c: string, _op: string, a: { offset: number; length: number }) => ({ content: b64(file.subarray(a.offset % file.length, (a.offset % file.length) + a.length)) }));
    const r = await openWorkspaceBytes(path, size);
    expect(r.kind).toBe("ranged");
    expect(h.cap).toHaveBeenCalledTimes(1);
    expect(h.cap).toHaveBeenCalledWith("host.fs", "read", { path, encoding: "base64", offset: 0, length: SLICE_BYTES });
    if (r.kind !== "ranged") return;
    expect(r.source.length).toBe(size);
    await r.source.read(20 * MIB, 20 * MIB + 10);
    expect(h.cap).toHaveBeenLastCalledWith("host.fs", "read", { path, encoding: "base64", offset: 20 * MIB, length: SLICE_BYTES });
    expect(h.fsRead).not.toHaveBeenCalled();
  });

  it("an older host that ignores offset/length returns the whole file: it is used as is (no second read)", async () => {
    const whole = pattern(6 * MIB);
    h.cap.mockResolvedValue({ content: b64(whole) });
    const r = await openWorkspaceBytes(path, whole.length);
    expect(r).toMatchObject({ kind: "whole" });
    expect(r.kind === "whole" && r.bytes.length).toBe(whole.length);
    expect(h.cap).toHaveBeenCalledTimes(1);
    expect(h.fsRead).not.toHaveBeenCalled();
  });

  it("an older host that refuses files over 10 MB keeps the familiar 'larger than 10 MB' error", async () => {
    h.cap.mockRejectedValue(Object.assign(new Error("file is larger than the 10 MB limit"), { code: "invalid_input" }));
    await expect(openWorkspaceBytes(path, 28 * MIB)).rejects.toThrow(/larger than 10 MB/);
    h.cap.mockResolvedValue({ content: b64(pattern(11 * MIB)) }); // ignored ranges on a file that is too big anyway
    await expect(openWorkspaceBytes(path, 11 * MIB)).rejects.toThrow(/larger than 10 MB/);
  });

  it("a mid-size file on a host that fails the ranged probe still opens with one whole read", async () => {
    h.cap.mockRejectedValue(new Error("unknown argument offset"));
    h.fsRead.mockResolvedValue(b64(pattern(WHOLE_FILE_MAX + 1)));
    const r = await openWorkspaceBytes(path, WHOLE_FILE_MAX + 1);
    expect(r.kind).toBe("whole");
  });

  it.each([
    ["not_found", "no such file"],
    ["capability_not_granted", "Reader does not have folder access"],
    ["timeout", "The workspace read timed out"],
  ])("preserves an actual %s error rather than claiming a large PDF is unsupported", async (code, message) => {
    const failure = Object.assign(new Error(message), { code });
    h.cap.mockRejectedValue(failure);
    await expect(openWorkspaceBytes(path, 28 * MIB)).rejects.toBe(failure);
    expect(h.cap).toHaveBeenCalledOnce();
    expect(h.fsRead).not.toHaveBeenCalled();
  });

  it("a missing file is reported as missing, not retried as a whole read", async () => {
    h.cap.mockRejectedValue(Object.assign(new Error("no such file"), { code: "not_found" }));
    await expect(openWorkspaceBytes(path, 9 * MIB)).rejects.toMatchObject({ code: "not_found" });
    expect(h.fsRead).not.toHaveBeenCalled();
  });
});
