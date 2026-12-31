import { beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => new Map<string, unknown>());
vi.mock("./mini", () => ({ mini: { kv: {
  get: async (key: string) => store.get(key),
  set: vi.fn(async (key: string, value: unknown) => { store.set(key, value); }),
  compareExchange: vi.fn(async (key: string, expected: unknown, value: unknown) => {
    if (store.get(key) !== expected) return false;
    store.set(key, value);
    return true;
  }),
} }, standalone: true }));
const T = await import("./thumbs");
type ThumbSource = import("./thumbs").ThumbSource;
const png = "iVBORw0KGgo=";

beforeEach(() => { T.resetThumbs(); store.clear(); });

it("persists the newest thumbnails without exceeding the host's one-MiB KV limit", async () => {
  const { mini } = await import("./mini");
  const { KV } = await import("./core/types");
  const set = vi.mocked(mini.kv.set);
  set.mockClear();
  vi.useFakeTimers();
  try {
    const data = `data:image/jpeg;base64,${"A".repeat(T.MAX_THUMB_BYTES - 32)}`;
    for (let i = 0; i < 24; i++) T.setThumb(`t${i}`, data);
    await vi.advanceTimersByTimeAsync(3000);
    expect(Object.keys(T.thumbs.peek())).toHaveLength(24);
    expect(set).toHaveBeenCalledTimes(1);
    const write = set.mock.calls[0];
    expect(write?.[0]).toBe(KV.thumbs);
    const saved = write?.[1];
    expect(new TextEncoder().encode(JSON.stringify(saved)).length).toBeLessThanOrEqual(1024 * 1024);
    const ids = Object.keys(saved as Record<string, string>);
    expect(ids.length).toBeGreaterThan(1);
    expect(ids).toEqual(Object.keys(T.thumbs.peek()).slice(-ids.length));
    expect(ids).not.toContain("t0");
  } finally { vi.useRealTimers(); }
});

it("accepts a thumbnail payload exactly at the serialized storage limit", async () => {
  const { mini } = await import("./mini");
  const set = vi.mocked(mini.kv.set);
  set.mockClear();
  vi.useFakeTimers();
  try {
    const prefix = "data:image/jpeg;base64,";
    const data = prefix + "A".repeat(T.MAX_THUMB_BYTES - 16 - prefix.length);
    const newest = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`t${i}`, data]));
    const max = 1024 * 1024;
    let remaining = max - new TextEncoder().encode(JSON.stringify(newest)).length;
    for (const [id, value] of Object.entries(newest)) {
      const extra = Math.min(remaining, T.MAX_THUMB_BYTES - value.length);
      newest[id] = value + "A".repeat(extra);
      remaining -= extra;
    }
    expect(remaining).toBe(0);
    T.setThumb("older", data);
    for (const [id, value] of Object.entries(newest)) T.setThumb(id, value);
    await vi.advanceTimersByTimeAsync(3000);
    const saved = set.mock.calls[0]?.[1];
    expect(saved).toEqual(newest);
    expect(new TextEncoder().encode(JSON.stringify(saved)).length).toBe(max);
  } finally { vi.useRealTimers(); }
});

it("keeps the previews that another window saved when this one saves its own", async () => {
  const { KV } = await import("./core/types");
  const at = (x: string) => `data:image/jpeg;base64,${x}=`;
  store.set(KV.thumbs, { one: at("AAA"), two: at("BBB") });
  await T.loadThumbs();
  vi.useFakeTimers();
  try {
    // Meanwhile the other window took a new picture of its page, and one of a new tab.
    store.set(KV.thumbs, { one: at("AAA"), two: at("CCC"), theirs: at("DDD") });
    T.setThumb("one", at("EEE"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(store.get(KV.thumbs)).toEqual({ one: at("EEE"), two: at("CCC"), theirs: at("DDD") });
  } finally { vi.useRealTimers(); }
});

it("prunes a closed tab's saved thumbnail without discarding newer previews from another pane", async () => {
  const { mini } = await import("./mini");
  const { KV } = await import("./core/types");
  const swap = vi.mocked(mini.kv.compareExchange);
  if (!swap) throw new Error("Mock KV compareExchange is unavailable");
  swap.mockClear();
  vi.useFakeTimers();
  try {
    T.setThumb("closing", "data:image/jpeg;base64,AAA=");
    T.setThumb("open", "data:image/jpeg;base64,BBB=");
    await vi.advanceTimersByTimeAsync(3000);
    const initial = { closing: "data:image/jpeg;base64,AAA=", open: "data:image/jpeg;base64,BBB=" };
    expect(store.get(KV.thumbs)).toEqual(initial);
    swap.mockImplementationOnce(async () => {
      store.set(KV.thumbs, { ...initial, otherPane: "data:image/jpeg;base64,CCC=" });
      return false;
    });
    T.dropThumbs(new Set(["open", "otherPane"]));
    await vi.advanceTimersByTimeAsync(3000);
    expect(store.get(KV.thumbs)).toEqual({ open: initial.open, otherPane: "data:image/jpeg;base64,CCC=" });
    expect(swap).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

describe("thumbnails for Stacks", () => {
  it("fitToBudget steps down until the JPEG fits 64 KB, and gives up when nothing does", () => {
    const sizes: [number, number][] = [];
    const out = T.fitToBudget((w, q) => { sizes.push([w, q]); return `data:image/jpeg;base64,${"A".repeat(w === 200 ? 90_000 : 30_000)}`; });
    expect(out!.length).toBeLessThanOrEqual(T.MAX_THUMB_BYTES);
    expect(sizes[0]).toEqual([200, 0.62]);
    expect(sizes.at(-1)![0]).toBeLessThan(200);
    expect(T.fitToBudget(() => `data:image/jpeg;base64,${"A".repeat(100_000)}`)).toBeNull();
    expect(T.fitToBudget(() => "data:image/png;base64,AA")).toBeNull();
  });

  it("a host without capture is asked once and never again", async () => {
    const capture = vi.fn(async () => { throw Object.assign(new Error("unknown op"), { code: "not_found" }); });
    expect(await T.maybeCapture("t1", capture, 1_000_000)).toBe(false);
    expect(T.captureSupported()).toBe(false);
    expect(await T.maybeCapture("t2", capture, 2_000_000)).toBe(false);
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("is throttled per tab and overall", async () => {
    const capture = vi.fn(async () => { throw Object.assign(new Error("slow"), { code: "timeout" }); });
    await T.maybeCapture("t1", capture, 1_000_000);
    await T.maybeCapture("t1", capture, 1_010_000); // same tab, 10 s later
    await T.maybeCapture("t2", capture, 1_001_000); // another tab, 1 s later
    expect(capture).toHaveBeenCalledTimes(1);
    await T.maybeCapture("t2", capture, 1_005_000);
    expect(capture).toHaveBeenCalledTimes(2);
  });

  it("gives up after repeated failures that are not 'no such op'", async () => {
    const capture = vi.fn(async () => { throw Object.assign(new Error("busy"), { code: "timeout" }); });
    for (let i = 0; i < 6; i++) await T.maybeCapture(`t${i}`, capture, 1_000_000 + i * 100_000);
    expect(capture).toHaveBeenCalledTimes(3);
  });

  it("does not permanently stop capturing after intermittent failures separated by success", async () => {
    vi.stubGlobal("OffscreenCanvas", class {
      getContext() { return { fillRect() {}, drawImage() {}, fillStyle: "" }; }
      async convertToBlob() { return new Blob([new Uint8Array(10)], { type: "image/jpeg" }); }
    });
    const fail = async () => { throw Object.assign(new Error("Busy"), { code: "timeout" }); };
    const capture = vi.fn(async () => ({ source: { width: 100, height: 90 } as ThumbSource }));
    try {
      expect(await T.maybeCapture("a", fail, 1_000_000)).toBe(false);
      expect(await T.maybeCapture("b", fail, 1_010_000)).toBe(false);
      expect(await T.maybeCapture("c", capture, 1_020_000)).toBe(true);
      expect(await T.maybeCapture("d", fail, 1_030_000)).toBe(false);
      expect(await T.maybeCapture("e", capture, 1_040_000)).toBe(true);
      expect(capture).toHaveBeenCalledTimes(2);
      expect(T.thumbs.value.e).toMatch(/^data:image\/jpeg/);
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps at most 40 and drops thumbnails of closed tabs", () => {
    for (let i = 0; i < 50; i++) T.setThumb(`t${i}`, "data:image/jpeg;base64,xx");
    expect(Object.keys(T.thumbs.value)).toHaveLength(40);
    T.dropThumbs(new Set(["t49"]));
    expect(Object.keys(T.thumbs.value)).toEqual(["t49"]);
  });

  it("forgets the capture time of closed tabs too", async () => {
    const capture = vi.fn(async () => ({ png }));
    for (let i = 0; i < 200; i++) await T.maybeCapture(`t${i}`, capture, 1_000_000 + i * 10_000);
    const before = T.throttledTabsForTests();
    T.dropThumbs(new Set(["t199"]));
    console.log(`[measure] per-tab capture times kept after 200 tabs, 1 open: before=${before} after=${T.throttledTabsForTests()}`);
    expect(T.throttledTabsForTests()).toBe(1);
  });

  it("shrinks a canvas source once, then encodes only the small image asynchronously (no full-size PNG)", async () => {
    const resized: Array<{ resizeWidth?: number; resizeHeight?: number }> = [];
    const drawn: Array<[number, number]> = [];
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn(async (_src: unknown, o: { resizeWidth: number; resizeHeight: number }) => { resized.push(o); return { width: o.resizeWidth, height: o.resizeHeight, close }; }));
    vi.stubGlobal("OffscreenCanvas", class {
      constructor(public width: number, public height: number) {}
      getContext() { return { fillRect() {}, drawImage: (_s: unknown, _x: number, _y: number, w: number, h: number) => drawn.push([w, h]), fillStyle: "" }; }
      async convertToBlob(o: { type: string }) { return new Blob([new Uint8Array(10)], { type: o.type }); }
    });
    const canvas = { width: 3200, height: 2000, toDataURL: vi.fn() };
    const out = await T.shrinkSource(canvas as unknown as ThumbSource);
    expect(out?.startsWith("data:image/jpeg;base64,")).toBe(true);
    expect(resized).toEqual([{ resizeWidth: 200, resizeHeight: 125, resizeQuality: "medium" }]);
    expect(drawn).toEqual([[200, 125]]);
    expect(canvas.toDataURL).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("stores a thumbnail from a capture that gives a source", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn(async (_s: unknown, o: { resizeWidth: number; resizeHeight: number }) => ({ width: o.resizeWidth, height: o.resizeHeight })));
    vi.stubGlobal("OffscreenCanvas", class {
      constructor(public width: number, public height: number) {}
      getContext() { return { fillRect() {}, drawImage() {}, fillStyle: "" }; }
      async convertToBlob(o: { type: string }) { return new Blob([new Uint8Array(10)], { type: o.type }); }
    });
    expect(await T.maybeCapture("src1", async () => ({ source: { width: 800, height: 600 } as unknown as ThumbSource }), 5_000_000)).toBe(true);
    expect(T.thumbs.value.src1?.startsWith("data:image/jpeg;base64,")).toBe(true);
    vi.unstubAllGlobals();
  });

  void png;
});

it("does not restore a closed tab's thumbnail when encoding finishes late", async () => {
  let started!: () => void;
  const encoding = new Promise<void>(r => { started = r; });
  let finish!: (blob: Blob) => void;
  const image = new Promise<Blob>(r => { finish = r; });
  vi.stubGlobal("OffscreenCanvas", class {
    getContext() { return { fillRect() {}, drawImage() {}, fillStyle: "" }; }
    async convertToBlob() { started(); return image; }
  });
  try {
    const pending = T.maybeCapture("closed", async () => ({ source: { width: 100, height: 90 } as ThumbSource }), 1_000_000);
    await encoding;
    T.dropThumbs(new Set(["other"]));
    finish(new Blob([new Uint8Array(10)], { type: "image/jpeg" }));
    expect(await pending).toBe(false);
    expect(T.thumbs.value).not.toHaveProperty("closed");
  } finally { vi.unstubAllGlobals(); }
});
