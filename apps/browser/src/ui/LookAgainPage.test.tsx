// @vitest-environment happy-dom
// Look again (Labs) in the site panel: what Mini kept of the page in front, with Forget this page (asked once more) and Never keep
// this site. Hidden with the switch off, in a private or Agent tab, and for a page with no copy in this tab's profile.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { DEFAULT_SETTINGS, type Settings, type Tab, type TabsState } from "../core/types";
import type { SnapshotKv } from "../core/lookAgain";

const settings = signal<Settings>({ ...DEFAULT_SETTINGS });
const tabs = signal<TabsState>({ tabs: [], groups: [], activeId: null, rev: 0 });
const ready = signal(true);
vi.mock("../state", () => ({ settings, tabs, ready }));
vi.mock("../mini", () => ({ mini: { kv: {} } }));

const { LookAgainPage } = await import("./LookAgainPage");
const L = await import("../lookAgain");

function memKv() {
  const m = new Map<string, unknown>();
  const kv: SnapshotKv & { m: Map<string, unknown> } = {
    m,
    async get<T>(k: string) { return (m.has(k) ? JSON.parse(JSON.stringify(m.get(k))) : undefined) as T | undefined; },
    async set(k, v) { m.set(k, JSON.parse(JSON.stringify(v))); },
    async delete(k) { m.delete(k); },
    async list(prefix = "") { return [...m.keys()].filter((k) => k.startsWith(prefix)); },
  };
  return kv;
}

const URL1 = "https://news.example/story";
const tab = (over: Partial<Tab> = {}): Tab => ({ id: "t1", url: URL1, title: "Story", private: false, agent: false, ...over } as Tab);

let root: HTMLElement;
let kv: ReturnType<typeof memKv>;
const settle = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (t: Tab = tabs.value.tabs[0], onDone?: () => void) => {
  await act(async () => { render(h(LookAgainPage, { tab: t, ...(onDone ? { onDone } : {}) }), root); });
  await settle();
};
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = async (name: string) => {
  const b = button(name);
  if (!b) throw new Error(`no button ${name}`);
  await act(async () => { b.click(); });
  await settle();
};

beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  kv = memKv();
  L.resetSnapshotsForTests(kv);
  settings.value = { ...DEFAULT_SETTINGS, labsLookAgain: true };
  tabs.value = { tabs: [tab()], groups: [], activeId: "t1", rev: 1 };
});
afterEach(() => { render(null, root); root.remove(); });

describe("hidden", () => {
  it("with the switch off, in a private or Agent tab, or with no copy kept", async () => {
    await L.snapshots().record({ url: URL1, text: "kept" });
    await show(tab({ private: true }));
    expect(root.innerHTML).toBe("");
    await show(tab({ agent: true }));
    expect(root.innerHTML).toBe("");
    await show(tab({ profile: "project-work" }));
    expect(root.innerHTML).toBe("");
    settings.value = { ...DEFAULT_SETTINGS };
    await show();
    expect(root.innerHTML).toBe("");
  });
});

describe("a kept page", () => {
  beforeEach(async () => { await L.snapshots().record({ url: URL1, text: "kept" }); });

  it("lets the reader retry a failed local lookup without reloading or forgetting the page", async () => {
    const snapshot = L.snapshots();
    const read = vi.spyOn(snapshot, "read").mockRejectedValueOnce(new Error("Fixture storage unavailable"));
    const forget = vi.spyOn(snapshot, "forgetPage");
    try {
      await show();
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t check what Mini kept of this page");
      expect(button("Forget this page")).toBeUndefined();
      const retry = button("Retry kept text check");
      if (!retry) throw new Error("Missing local retry");
      await act(() => { retry.click(); retry.click(); });
      await settle();
      expect(read.mock.calls).toEqual([[URL1, undefined], [URL1, undefined]]);
      expect(forget).not.toHaveBeenCalled();
      expect(button("Retry kept text check")).toBeUndefined();
      expect(root.querySelector('[role="alert"]')).toBeNull();
      expect(root.textContent).toContain("Mini kept this page's text on this device");
    } finally { read.mockRestore(); forget.mockRestore(); }
  });

  it("keeps keyboard focus on the same local retry while checking and after another failed read", async () => {
    const snapshot = L.snapshots();
    let failRetry!: (reason: Error) => void;
    const read = vi.spyOn(snapshot, "read")
      .mockRejectedValueOnce(new Error("Fixture storage unavailable"))
      .mockImplementationOnce(() => new Promise((_resolve, reject) => { failRetry = reject; }));
    try {
      await show();
      const retry = button("Retry kept text check");
      if (!retry) throw new Error("Missing local retry");
      retry.focus();
      expect(document.activeElement === retry).toBe(true);
      await act(() => { retry.click(); });
      expect(root.querySelector('[role="status"]')?.textContent).toContain("Checking kept text");
      expect(document.activeElement === retry).toBe(true);
      expect(retry.getAttribute("aria-busy")).toBe("true");
      await act(() => { retry.click(); });
      expect(read).toHaveBeenCalledTimes(2);

      await act(async () => { failRetry(new Error("Still unavailable")); });
      await settle();
      expect(root.querySelector('[role="alert"]')?.textContent).toContain("Couldn’t check");
      expect(button("Retry kept text check") === retry && document.activeElement === retry).toBe(true);
      expect(retry.hasAttribute("aria-busy")).toBe(false);
      await press("Retry kept text check");
      expect(read).toHaveBeenCalledTimes(3);
      expect(root.textContent).toContain("Mini kept this page's text on this device");
    } finally { read.mockRestore(); }
  });

  it.each([false, true])("hands a successful focused Retry to the recovered summary unless focus moved (%s)", async (movesFocus) => {
    const snapshot = L.snapshots();
    const saved = await snapshot.read(URL1);
    let recover!: (value: typeof saved) => void;
    const held = new Promise<typeof saved>(resolve => { recover = resolve; });
    const read = vi.spyOn(snapshot, "read").mockRejectedValueOnce(new Error("Fixture unavailable")).mockReturnValueOnce(held);
    const forget = vi.spyOn(snapshot, "forgetPage");
    const other = document.body.appendChild(document.createElement("button"));
    try {
      await show();
      const retry = button("Retry kept text check");
      if (!retry) throw new Error("Missing local retry");
      retry.focus();
      await act(() => { retry.click(); });
      expect(document.activeElement).toBe(retry);
      if (movesFocus) other.focus();
      await act(async () => { recover(saved); await held; });
      await settle();

      const summary = root.querySelector<HTMLElement>(".la-page-t");
      expect(summary?.textContent).toContain("Mini kept this page's text on this device");
      expect(document.activeElement).toBe(movesFocus ? other : summary);
      expect(summary?.tabIndex).toBe(-1);
      expect(button("Retry kept text check")).toBeUndefined();
      expect(read.mock.calls).toEqual([[URL1, undefined], [URL1, undefined]]);
      expect(forget).not.toHaveBeenCalled();
    } finally { recover(saved); read.mockRestore(); forget.mockRestore(); other.remove(); }
  });

  it.each(["focused Retry", "focus moved", "different page", "private tab", "Look Again off"] as const)(
    "handles a confirmed empty kept text Retry (%s)", async (outcome) => {
      const snapshots = L.snapshots();
      let recover!: (record: Awaited<ReturnType<typeof snapshots.read>>) => void;
      const held = new Promise<Awaited<ReturnType<typeof snapshots.read>>>(resolve => { recover = resolve; });
      const read = vi.spyOn(snapshots, "read")
        .mockRejectedValueOnce(new Error("Fixture temporarily unreadable"))
        .mockReturnValueOnce(held);
      const forget = vi.spyOn(snapshots, "forgetPage");
      const write = vi.spyOn(kv, "set");
      const remove = vi.spyOn(kv, "delete");
      const other = document.body.appendChild(document.createElement("button"));
      const onDone = vi.fn();
      try {
        await show(tab(), onDone);
        const retry = button("Retry kept text check");
        if (!retry) throw new Error("Missing local retry");
        retry.focus();
        await act(() => { retry.click(); });
        await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(2));
        expect(root.querySelector('[role="status"]')?.textContent).toContain("Checking kept text");
        expect(document.activeElement).toBe(retry);
        if (outcome === "focus moved") other.focus();
        if (outcome === "private tab" || outcome === "different page") {
          const changed = outcome === "private tab" ? tab({ private: true }) : tab({ url: "https://news.example/other" });
          await act(() => { tabs.value = { ...tabs.peek(), tabs: [changed] }; });
          await show(changed, onDone);
          other.focus();
        }
        if (outcome === "Look Again off") {
          await act(() => { settings.value = { ...DEFAULT_SETTINGS }; });
          other.focus();
        }
        await act(async () => { recover(undefined); await held; });
        await settle();

        const status = root.querySelector<HTMLElement>('[role="status"]');
        if (outcome === "focused Retry" || outcome === "focus moved") {
          if (outcome === "focused Retry") expect(document.activeElement).not.toBe(document.body);
          expect(status?.textContent).toBe("No kept text was found for this page on this device.");
          expect(status?.tabIndex).toBe(-1);
          expect(document.activeElement).toBe(outcome === "focused Retry" ? status : other);
        } else {
          expect(status).toBeNull();
          expect(document.activeElement).toBe(other);
        }
        expect(button("Retry kept text check")).toBeUndefined();
        expect(button("Forget this page")).toBeUndefined();
        expect(root.querySelector('[role="alert"]')).toBeNull();
        expect(read.mock.calls).toEqual([[URL1, undefined], [URL1, undefined],
          ...(outcome === "different page" ? [["https://news.example/other", undefined]] : [])]);
        expect(forget).not.toHaveBeenCalled();
        expect(write).not.toHaveBeenCalled();
        expect(remove).not.toHaveBeenCalled();
        expect(onDone).not.toHaveBeenCalled();
      } finally {
        recover(undefined); read.mockRestore(); forget.mockRestore(); write.mockRestore(); remove.mockRestore(); other.remove();
      }
    },
  );

  it("focuses the safe Cancel choice when the focused page opener is replaced", async () => {
    const forget = vi.spyOn(L.snapshots(), "forgetPage");
    try {
      await show();
      const opener = button("Forget this page");
      if (!opener) throw new Error("Missing review opener");
      opener.focus();
      expect(document.activeElement === opener).toBe(true);
      await press("Forget this page");
      const cancel = button("Cancel");
      if (!cancel) throw new Error("Missing Cancel");
      expect(document.activeElement === cancel).toBe(true);
      const describedBy = cancel.getAttribute("aria-describedby");
      expect(describedBy && document.getElementById(describedBy)?.textContent).toContain("Forget what Mini kept of this page?");
      expect(forget).not.toHaveBeenCalled();
    } finally { forget.mockRestore(); }
  });

  it.each(["opener", "another control"] as const)("sends focus to the exact %s when cancelling the page review", async target => {
    const forget = vi.spyOn(L.snapshots(), "forgetPage");
    const original = await L.snapshots().read(URL1);
    const elsewhere = document.body.appendChild(document.createElement("button"));
    try {
      await show();
      const opener = button("Forget this page");
      if (!opener) throw new Error("Missing review opener");
      opener.focus();
      await press("Forget this page");
      const cancel = button("Cancel");
      if (!cancel) throw new Error("Missing Cancel");
      cancel.focus();
      await act(() => {
        cancel.click();
        if (target === "another control") elsewhere.focus();
      });
      await settle();
      const restored = button("Forget this page");
      if (!restored) throw new Error("Missing restored review opener");
      expect(document.activeElement === (target === "opener" ? restored : elsewhere)).toBe(true);
      expect(forget).not.toHaveBeenCalled();
      expect(await L.snapshots().read(URL1)).toEqual(original);
    } finally { elsewhere.remove(); forget.mockRestore(); }
  });

  it("says what Mini kept and forgets it only after a second press", async () => {
    await show();
    expect(root.textContent).toContain("Mini kept this page's text on this device, last read at");
    await press("Forget this page");
    expect(root.textContent).toContain("Forget what Mini kept of this page? This can't be undone.");
    expect(await L.snapshots().read(URL1)).toBeDefined();
    await press("Cancel");
    expect(button("Forget this page")).toBeDefined();
    expect(await L.snapshots().read(URL1)).toBeDefined();

    await press("Forget this page");
    await press("Forget");
    expect(await L.snapshots().read(URL1)).toBeUndefined();
    expect(root.querySelector("[role=status]")?.textContent).toContain("Mini forgot this page's text.");
    expect(button("Forget this page")).toBeUndefined();
  });

  it.each(["cancelled", "switched tabs"] as const)("leaves retained text alone when the current review was %s before repaint", async (retired) => {
    const other = tab({ id: "other", url: "https://other.fixture.invalid/article" });
    const storage = L.snapshots();
    await storage.record({ url: other.url, text: "unrelated fixture text" });
    const forget = vi.spyOn(storage, "forgetPage");
    const original = await storage.read(URL1);
    expect(original).toBeDefined();
    try {
      await show();
      await press("Forget this page");
      const cancel = button("Cancel");
      const obsolete = button("Forget");
      if (!cancel || !obsolete) throw new Error("Missing page review");
      await act(() => {
        if (retired === "cancelled") cancel.click();
        else tabs.value = { ...tabs.peek(), tabs: [tab(), other], activeId: "other" };
        obsolete.click();
      });
      await settle();
      expect(forget).not.toHaveBeenCalled();
      expect(await storage.read(URL1)).toEqual(original);
      expect(await storage.read(other.url)).toBeDefined();
      if (retired !== "cancelled") return;
      await press("Forget this page");
      const fresh = button("Forget");
      if (!fresh) throw new Error("Missing fresh page review");
      await act(() => { fresh.click(); fresh.click(); });
      await settle();
      expect(forget).toHaveBeenCalledExactlyOnceWith(URL1, undefined);
      expect(await storage.read(URL1)).toBeUndefined();
      expect(await storage.read(other.url)).toBeDefined();
    } finally { forget.mockRestore(); }
  });

  it("forgets nothing when the tab moved to another page before the press", async () => {
    await show();
    await press("Forget this page");
    tabs.value = { tabs: [tab({ url: "https://news.example/next" })], groups: [], activeId: "t1", rev: 2 };
    await press("Forget");
    expect(await L.snapshots().read(URL1)).toBeDefined();
  });

  it.each([{ private: true }, { agent: true }])("does not claim Forget succeeded after the tab becomes ineligible (%j)", async (changed) => {
    await show();
    await press("Forget this page");
    tabs.value = { tabs: [tab(changed)], groups: [], activeId: "t1", rev: 2 };
    await press("Forget");
    expect(await L.snapshots().read(URL1)).toBeDefined();
    expect(root.textContent).not.toContain("Mini forgot this page's text.");
  });

  it("keeps the current page panel after forgetting a different page", async () => {
    const next = tab({ url: "https://other.example/story" });
    await L.snapshots().record({ url: next.url, text: "other kept page" });
    const originalForget = L.snapshots().forgetPage;
    let resume = () => {};
    const hold = new Promise<void>((resolve) => { resume = resolve; });
    const forget = vi.spyOn(L.snapshots(), "forgetPage").mockImplementation(async (url, profile) => {
      await hold;
      return originalForget(url, profile);
    });
    try {
      await show();
      await press("Forget this page");
      await press("Forget");
      expect(forget).toHaveBeenCalledWith(URL1, undefined);
      tabs.value = { tabs: [next], groups: [], activeId: "t1", rev: 2 };
      await show(next);
      await act(async () => { resume(); await hold; });
      await settle();
      expect(await L.snapshots().read(URL1)).toBeUndefined();
      expect(await L.snapshots().read(next.url)).toBeDefined();
      expect(root.textContent).not.toContain("Mini forgot this page's text.");
      expect(button("Forget this page")?.disabled).toBe(false);
    } finally { resume(); forget.mockRestore(); }
  });

  it("names the changes not looked at yet in the question", async () => {
    const words = (s: string) => `${s} ${"lorem ipsum dolor sit amet ".repeat(3)}`.trim();
    await L.snapshots().record({ url: URL1, text: [words("One"), words("Two")].join("\n\n") });
    await L.snapshots().record({ url: URL1, text: [words("One"), words("Two"), words("Three is new")].join("\n\n") });
    await show();
    await press("Forget this page");
    // Against the one-line copy kept first, all three paragraphs are new.
    expect(root.textContent).toContain("The 3 changes you haven't looked at yet will go too.");
  });

  it("Never keep this site lists the site, forgets it and closes the panel", async () => {
    const onDone = vi.fn();
    await show(tabs.value.tabs[0], onDone);
    await press("Never keep this site");
    expect(L.ownNeverHosts.value).toContain("news.example");
    expect(await L.snapshots().read(URL1)).toBeUndefined();
    expect(L.neverNotice.value).toEqual({ tabId: "t1", host: "news.example" });
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
