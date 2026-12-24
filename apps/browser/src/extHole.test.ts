// The extension-shaped hole (Labs): the live half. The listing is read only through the page-script runner it is handed, once per
// listing; an answer for a tab that moved on is dropped; the readings go with the tab, the listing and the switch.
import { signal } from "@preact/signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const settings = signal({ labsExtHole: true });
const tabs = signal<{ tabs: { id: string; url: string; title: string; agent: boolean; control?: "agent" | "person" }[] }>({ tabs: [] });
vi.mock("./state", () => ({ settings, tabs }));

const { emptyHole, extHoleOn, fillHole, holeFor, holeLink, holes, pruneHoles, readHole, READ_TRIES, READ_WAIT_MS, resetExtHoleForTests, startExtHole } = await import("./extHole");
const { LISTING_READ_SCRIPT } = await import("./core/extHole");

const URL_A = "https://chromewebstore.google.com/detail/ublock-origin/cjpalhdlnbpafiamejdnhcphjbkeiagm";
const page = (over: Record<string, unknown> = {}) => ({ url: URL_A, title: "uBlock Origin - Chrome Web Store", ogTitle: "uBlock Origin", ogDescription: "Finally, an efficient blocker.", categories: ["Privacy & Security"], ...over });
let tab = { id: "t1", url: URL_A, title: "uBlock Origin - Chrome Web Store", agent: false, control: "person" as "agent" | "person" };

beforeEach(() => {
  settings.value = { labsExtHole: true };
  tab = { id: "t1", url: URL_A, title: "uBlock Origin - Chrome Web Store", agent: false, control: "person" };
  tabs.value = { tabs: [tab] };
  resetExtHoleForTests();
});
afterEach(() => resetExtHoleForTests());

describe("the hole", () => {
  it("follows the Browser's own Labs switch, off by default elsewhere", () => {
    expect(extHoleOn.value).toBe(true);
    expect(holeLink(tab)?.store).toBe("chrome");
    settings.value = { labsExtHole: false };
    expect(holeLink(tab)).toBeNull();
  });

  it("is only on a listing, and never while the Agent drives the tab", () => {
    expect(holeLink({ ...tab, url: "https://example.com/" })).toBeNull();
    expect(holeLink({ ...tab, agent: true, control: "agent" })).toBeNull();
    expect(holeLink({ ...tab, agent: true, control: "person" })).not.toBeNull();
    expect(holeLink(null)).toBeNull();
  });
});

describe("reading the listing", () => {
  it("runs only the read script, once per listing, and matches it", async () => {
    const run = vi.fn(async () => page());
    const h = await readHole(tab, run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run).toHaveBeenCalledWith(LISTING_READ_SCRIPT);
    expect(h).toMatchObject({ state: "ready", listing: { name: "uBlock Origin", fromPage: true }, match: { refused: false, kind: { id: "blocker" } } });
    expect(holeFor(tab)?.state).toBe("ready");
    await readHole(tab, run);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("shows reading while the page answers", async () => {
    let answer!: (v: unknown) => void;
    const p = readHole(tab, () => new Promise((r) => { answer = r; }));
    expect(holeFor(tab)?.state).toBe("reading");
    answer(page());
    await p;
    expect(holeFor(tab)?.state).toBe("ready");
  });

  it("a page that will not run the script leaves the name from the title, said plainly", async () => {
    const h = await readHole(tab, async () => { throw new Error("cross-origin"); });
    expect(h?.listing).toMatchObject({ name: "uBlock Origin", fromPage: false, description: "" });
  });

  it("falls back rather than leaving the listing spinner on a missing page reply", async () => {
    vi.useFakeTimers();
    let answer: (value: unknown) => void = () => {};
    const run = vi.fn(() => new Promise(resolve => { answer = resolve; }));
    const read = readHole(tab, run);
    try {
      expect(holeFor(tab)?.state).toBe("reading");
      await vi.advanceTimersByTimeAsync(3000);
      expect(holeFor(tab)).toMatchObject({ state: "ready", listing: { fromPage: false } });
      expect((await read)?.listing?.fromPage).toBe(false);
      answer(page());
      await vi.advanceTimersByTimeAsync(0);
      expect(holeFor(tab)?.listing?.fromPage).toBe(false);
      expect(run).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally { answer(page()); await read; vi.useRealTimers(); }
  });

  it("asks a page that is still arriving again, and never keeps the page before's name for it", async () => {
    vi.useFakeTimers();
    try {
      // The tab's title is still the listing it came from; the new page has answered before its head arrived.
      tab = { ...tab, title: "Dark Reader – Get this Extension for Firefox" };
      tabs.value = { tabs: [tab] };
      const run = vi.fn()
        .mockResolvedValueOnce({ url: URL_A, title: "", ogTitle: "", ogDescription: "", categories: [], loading: true })
        .mockResolvedValue(page());
      const p = readHole(tab, run);
      await vi.advanceTimersByTimeAsync(0);
      expect(holeFor(tab)?.state).toBe("reading");
      await vi.advanceTimersByTimeAsync(READ_WAIT_MS);
      expect((await p)?.listing).toMatchObject({ name: "uBlock Origin", fromPage: true });
      expect(run).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });

  it("gives up on a page that never finishes arriving: named from the address, and said to be unread", async () => {
    vi.useFakeTimers();
    try {
      tab = { ...tab, title: "Dark Reader – Get this Extension for Firefox" };
      tabs.value = { tabs: [tab] };
      const run = vi.fn(async () => ({ url: URL_A, title: "", ogTitle: "", ogDescription: "", categories: [], loading: true }));
      const p = readHole(tab, run);
      await vi.advanceTimersByTimeAsync(READ_TRIES * READ_WAIT_MS);
      expect((await p)?.listing).toMatchObject({ name: "Ublock Origin", fromPage: false, description: "" });
      expect(run).toHaveBeenCalledTimes(READ_TRIES);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("does not retain provisional metadata or classify from it after the final loading reply", async () => {
    vi.useFakeTimers();
    try {
      const url = "https://chromewebstore.google.com/detail/fixture-neutral/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
      tab = { ...tab, url, title: "Previous password manager" };
      tabs.value = { tabs: [tab] };
      const run = vi.fn(async () => ({ url, title: "Fixture provisional password manager", ogTitle: "Fixture provisional password manager", ogDescription: "Password vault", categories: ["Privacy"], loading: true }));
      const p = readHole(tab, run);
      await vi.advanceTimersByTimeAsync(READ_TRIES * READ_WAIT_MS);
      expect((await p)?.listing).toEqual({ store: "chrome", name: "Fixture Neutral", description: "", categories: [], fromPage: false });
      expect(holeFor(tab)?.match).toEqual({ kind: null, refused: false });
      expect(run).toHaveBeenCalledTimes(READ_TRIES);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("stops asking once the switch goes off while it waits", async () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn(async () => ({ url: URL_A, loading: true }));
      const p = readHole(tab, run);
      await vi.advanceTimersByTimeAsync(0);
      settings.value = { labsExtHole: false };
      await vi.advanceTimersByTimeAsync(READ_TRIES * READ_WAIT_MS);
      expect(await p).toBeUndefined();
      expect(run).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });

  it("drops an answer that comes after the tab moved on or the switch went off", async () => {
    let answer!: (v: unknown) => void;
    const p = readHole(tab, () => new Promise((r) => { answer = r; }));
    tabs.value = { tabs: [{ ...tab, url: "https://example.com/" }] };
    pruneHoles();
    answer(page());
    expect(await p).toBeUndefined();
    expect(holes.value.t1).toBeUndefined();

    const p2 = readHole(tab, () => new Promise((r) => { answer = r; }));
    settings.value = { labsExtHole: false };
    answer(page());
    expect(await p2).toBeUndefined();
  });

  it("reads nothing with the switch off or off a listing", async () => {
    const run = vi.fn(async () => page());
    settings.value = { labsExtHole: false };
    expect(await readHole(tab, run)).toBeUndefined();
    settings.value = { labsExtHole: true };
    expect(await readHole({ ...tab, url: "https://example.com/" }, run)).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });
});

describe("filling and forgetting", () => {
  it("Use this fills the hole with the offer's name, and Take it out empties it", async () => {
    await readHole(tab, async () => page());
    fillHole("t1", "X-ray");
    expect(holeFor(tab)?.filled).toBe("X-ray");
    emptyHole("t1");
    expect(holeFor(tab)?.filled).toBeUndefined();
    fillHole("nope", "X-ray");
    expect(holes.value.nope).toBeUndefined();
  });

  it("goes with the tab, its listing, and the switch", async () => {
    const stop = startExtHole();
    await readHole(tab, async () => page());
    tabs.value = { tabs: [{ ...tab, url: `${URL_A}?hl=fr` }] };
    expect(holes.value.t1).toBeDefined();
    tabs.value = { tabs: [{ ...tab, url: "https://example.com/" }] };
    expect(holes.value.t1).toBeUndefined();

    tabs.value = { tabs: [tab] };
    await readHole(tab, async () => page());
    tabs.value = { tabs: [] };
    expect(holes.value.t1).toBeUndefined();

    tabs.value = { tabs: [tab] };
    await readHole(tab, async () => page());
    settings.value = { labsExtHole: false };
    expect(holes.value).toEqual({});
    stop();
  });
});
