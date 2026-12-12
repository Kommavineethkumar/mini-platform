// Passing paper's Copy in the Browser (core/duplicate.ts): a duplicate is a new tab on the same page, never for a page a copy would
// open signed in, and only a copy this view opened, still on its page, is ever closed on the shell's discard.
import { describe, expect, it, vi } from "vitest";
import { copyTitle, makeBrowserDuplicate, NOT_COPIED, samePage, whyNotCopied, type CopySource, type DuplicateDeps } from "./duplicate";

const PAGE: CopySource = { id: "t_1", url: "https://example.com/guide#part-2", title: "Queue guide", profile: "project-birch", group: "g_1" };

function setup(over: Partial<DuplicateDeps> = {}, front: CopySource | null = PAGE) {
  const open = new Map<string, { url: string; pinned?: boolean }>([["t_1", { url: PAGE.url }]]);
  let seq = 0;
  const deps: DuplicateDeps = {
    refusal: () => null,
    open: () => front,
    never: async () => [],
    openCopy: vi.fn(async (url: string) => { const id = `t_copy${++seq}`; open.set(id, { url }); return id; }),
    read: async (id) => open.get(id) ?? null,
    close: vi.fn(async (id: string) => { open.delete(id); }),
    note: vi.fn(),
    ...over,
  };
  return { open, deps, dup: makeBrowserDuplicate(() => deps) };
}

describe("copyTitle", () => {
  it("names the copy after the page, else its site, inside 120 characters", () => {
    expect(copyTitle("Queue guide", "https://example.com/")).toBe("Copy of Queue guide");
    expect(copyTitle("  ", "https://www.example.com/a")).toBe("Copy of example.com");
    expect(copyTitle("a‮b", "https://x.test/")).toBe("Copy of a b");
    const long = copyTitle("x".repeat(300), "https://x.test/");
    expect(long.length).toBe(120);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("whyNotCopied", () => {
  it("refuses pages a copy would open signed in: the never-store list, the person's own list, account addresses", () => {
    expect(whyNotCopied({ ...PAGE, url: "https://mail.google.com/mail/u/0/" })).toBe(NOT_COPIED.signedIn);
    expect(whyNotCopied({ ...PAGE, url: "https://www.chase.com/" })).toBe(NOT_COPIED.signedIn);
    expect(whyNotCopied({ ...PAGE, url: "https://netbank.example/" })).toBe(NOT_COPIED.signedIn);
    expect(whyNotCopied({ ...PAGE, url: "https://shop.example/checkout" })).toBe(NOT_COPIED.signedIn);
    expect(whyNotCopied({ ...PAGE, url: "https://notes.example/a" }, ["notes.example"])).toBe(NOT_COPIED.signedIn);
    expect(whyNotCopied({ ...PAGE, private: true })).toBe(NOT_COPIED.private);
    expect(whyNotCopied({ ...PAGE, agent: true })).toBe(NOT_COPIED.agent);
    expect(whyNotCopied(PAGE)).toBeNull();
  });
});

describe("samePage", () => {
  it("reads a fragment, tracking, http, www and a trailing slash as the same page, and another path as another", () => {
    expect(samePage("https://example.com/guide#a", "http://www.example.com/guide/?utm_source=x")).toBe(true);
    expect(samePage("https://example.com", "https://example.com/")).toBe(true);
    expect(samePage("https://example.com/guide", "https://example.com/other")).toBe(false);
    expect(samePage("https://example.com/guide?p=1", "https://example.com/guide?p=2")).toBe(false);
    expect(samePage("https://example.com/", "https://example.org/")).toBe(false);
  });
});

describe("a duplicate for Passing paper", () => {
  it("opens the same address in a new tab of its own and answers the params that open it", async () => {
    const { dup, deps, open } = setup();
    const a = await dup.duplicate({ params: { tabId: "t_1" } });
    expect(a).toEqual({ params: { tabId: "t_copy1" }, title: "Copy of Queue guide" });
    expect(deps.openCopy).toHaveBeenCalledWith(PAGE.url, PAGE);
    expect(open.get("t_copy1")).toEqual({ url: PAGE.url });
    expect(deps.close).not.toHaveBeenCalled();
    expect(deps.note).not.toHaveBeenCalled();
  });

  it("makes nothing with no web page in front or while the Browser is starting", async () => {
    expect(await setup({}, null).dup.duplicate({ params: null })).toBeNull();
    const internal = setup({}, { ...PAGE, url: "mini://newtab" });
    expect(await internal.dup.duplicate({ params: null })).toBeNull();
    const starting = setup({ refusal: () => "The Browser is still starting." });
    expect(await starting.dup.duplicate({ params: null })).toBeNull();
    expect(internal.deps.openCopy).not.toHaveBeenCalled();
    expect(starting.deps.openCopy).not.toHaveBeenCalled();
  });

  it("never copies a page a copy would open signed in, and says so", async () => {
    const mail = setup({}, { ...PAGE, url: "https://outlook.office.com/mail/" });
    expect(await mail.dup.duplicate({ params: null })).toBeNull();
    expect(mail.deps.openCopy).not.toHaveBeenCalled();
    expect(mail.deps.note).toHaveBeenCalledWith(NOT_COPIED.signedIn);
    const own = setup({ never: async () => ["intranet.example"] }, { ...PAGE, url: "https://wiki.intranet.example/page" });
    expect(await own.dup.duplicate({ params: null })).toBeNull();
    expect(own.deps.openCopy).not.toHaveBeenCalled();
    const priv = setup({}, { ...PAGE, private: true });
    expect(await priv.dup.duplicate({ params: null })).toBeNull();
    expect(priv.deps.note).toHaveBeenCalledWith(NOT_COPIED.private);
  });

  it("closes the copy on discard only while it is still on the page it was opened on", async () => {
    const { dup, open, deps } = setup();
    const a = await dup.duplicate({ params: null });
    open.set("t_copy1", { url: "https://example.com/elsewhere" });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: false, reason: "It went to another page after it was opened, so it stays." });
    expect(deps.close).not.toHaveBeenCalled();
    open.set("t_copy1", { url: "https://example.com/guide", pinned: true });
    expect(await dup.discard({ params: a?.params ?? null })).toMatchObject({ deleted: false });
    open.set("t_copy1", { url: "https://www.example.com/guide/" });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    expect(deps.close).toHaveBeenCalledWith("t_copy1");
    expect(open.has("t_copy1")).toBe(false);
    expect(open.has("t_1")).toBe(true);
  });

  it("never closes a tab it did not open, and only once", async () => {
    const { dup, deps } = setup();
    expect(await dup.discard({ params: { tabId: "t_1" } })).toMatchObject({ deleted: false });
    expect(await dup.discard({ params: null })).toMatchObject({ deleted: false });
    const a = await dup.duplicate({ params: null });
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: true });
    expect(await dup.discard({ params: a?.params ?? null })).toMatchObject({ deleted: false });
    expect(deps.close).toHaveBeenCalledTimes(1);
  });

  it("does not try to close the same copy twice while the first close is pending", async () => {
    let finish!: () => void;
    let signalClose!: () => void;
    const closing = new Promise<void>((resolve) => { finish = resolve; });
    const started = new Promise<void>((resolve) => { signalClose = resolve; });
    const close = vi.fn(async () => { signalClose(); await closing; });
    const { dup } = setup({ close });
    const a = await dup.duplicate({ params: null });
    const req = { params: a?.params ?? null };
    const first = dup.discard(req);
    await started;
    const second = dup.discard(req);
    await Promise.resolve();
    finish();
    expect(await first).toEqual({ deleted: true });
    expect(await second).toMatchObject({ deleted: false });
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("allows an explicit retry after the close was refused", async () => {
    const close = vi.fn(async () => {}).mockRejectedValueOnce(new Error("close refused"));
    const { dup } = setup({ close });
    const a = await dup.duplicate({ params: null });
    const req = { params: a?.params ?? null };
    await expect(dup.discard(req)).rejects.toThrow("close refused");
    expect(await dup.discard(req)).toEqual({ deleted: true });
    expect(close).toHaveBeenCalledTimes(2);
  });

  it("says so when the copy was already closed by hand", async () => {
    const { dup, open, deps } = setup();
    const a = await dup.duplicate({ params: null });
    open.delete("t_copy1");
    expect(await dup.discard({ params: a?.params ?? null })).toEqual({ deleted: false, reason: "It is no longer open." });
    expect(deps.close).not.toHaveBeenCalled();
  });
});
