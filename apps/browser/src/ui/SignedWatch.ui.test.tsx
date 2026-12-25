// Watching a page with the person's sign-in, as they see it: the way there from the ordinary form, the yes, the rows, and that nothing
// else in the Browser can reach these watches.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const host = vi.hoisted(() => ({ now: null as unknown as ReturnType<typeof import("../test-support/watchHost").watchHost> }));
vi.mock("../mini", async (real) => ({ ...(await real<object>()), mini: new Proxy({}, { get: (_t, k) => (host.now?.mini as Record<PropertyKey, unknown> | undefined)?.[k] ?? (k === "on" ? () => () => {} : undefined) }) }));
const toasts = vi.hoisted(() => [] as { text: string; action?: { label: string; run(): void } }[]);
vi.mock("../live", async (real) => ({ ...(await real<object>()), quietToast: (text: string, action?: { label: string; run(): void }) => { toasts.push({ text, ...(action ? { action } : {}) }); } }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {}, activate: vi.fn(), openToolTab: vi.fn(), openTab: vi.fn() }));
vi.mock("../pages", async () => { const { signal } = await import("@preact/signals"); return { pages: signal({ t: { wvId: "wv_t", loading: false } }), visible: signal(true), cover: signal(false), audible: signal(new Set()), answersScripts: () => true, control: vi.fn(), iframeSrc: signal({}), pageRadius: () => 0 }; });

import { watchHost } from "../test-support/watchHost";
import { tabs } from "../state";
import { signedAsk, signedWatches, stopSigned } from "../signedWatch";
import { askWatch, loadWatched, watchAsk, watchLabel, watchTab, watched } from "../watchPages";
import type { SignedWatch } from "../watch/core/signed";
import { SignedDialog, SignedRows, signedLine } from "./SignedWatch";
import { WatchDialog } from "./WatchDialog";

const URL_ = "https://shop.example/account/orders/4711";
let root: HTMLElement;
const settle = (ms = 0) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const button = (name: string | RegExp) => { const b = [...document.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find((x) => { const n = x.getAttribute("aria-label") ?? x.textContent ?? ""; return typeof name === "string" ? n === name : name.test(n); }); if (!b) throw new Error(`no ${name}: ${document.body.textContent}`); return b; };
const press = async (name: string | RegExp) => { await act(async () => { button(name).click(); }); await settle(400); };
const type = async (v: string) => { const el = document.querySelector("textarea") as HTMLTextAreaElement; await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(400); };
const text = () => document.body.textContent ?? "";
const both = () => h("div", null, h(WatchDialog, {}), h(SignedDialog, {}));
const tab = (over = {}) => ({ id: "t", url: URL_, title: "Your order", pinned: false, private: false, agent: false, lastActive: 1, ...over });
const show = async (over = {}) => { tabs.value = { tabs: [tab(over)], groups: [], activeId: "t", rev: 1 } as never; await act(async () => { signedAsk.value = { tabId: "t", url: (over as { url?: string }).url ?? URL_, title: "Your order" }; render(both(), root); }); await settle(400); };

beforeEach(async () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 24, 9, 0) });
  host.now = watchHost(); host.now.state.site = { status: 401, body: "" }; toasts.length = 0; watchAsk.value = null; signedAsk.value = null; signedWatches.value = [];
  root = document.body.appendChild(document.createElement("div"));
  await loadWatched();
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; vi.useRealTimers(); });

describe("the way there", () => {
  it("is offered where the ordinary form ends, and takes the words along", async () => {
    await show(); await act(async () => { signedAsk.value = null; });
    host.now.kv.set("browser.tabs", { tabs: [tab()], groups: [], activeId: "t", rev: 1 });
    await act(async () => { askWatch({ url: URL_, title: "Your order", tabId: "t", ask: "when it says “Shipped”" }); }); await settle(400);
    expect(text()).toContain("This page needs a sign-in, and Mini checks pages without yours.Mini can read it in your own tab instead, while it’s open.");
    await press("Use my sign-in…");
    expect(watchAsk.value).toBeNull();
    expect(document.querySelector("textarea")?.value).toBe("when it says “Shipped”");
  });
  it("is not offered for an address that is typed: only an open tab has the person's sign-in", async () => {
    await act(async () => { askWatch({ url: "" }); render(both(), root); }); await settle(400);
    expect(text()).not.toContain("Use my sign-in");
  });
});

describe("the yes", () => {
  it("names the site and says what Mini does, never does and keeps, before one button", async () => {
    await show();
    expect(text()).toContain("Allow Mini to read this page on shop.example?");
    for (const says of ["only in your open tab, on this computer", "never presses, types or signs in", "No AI service", "none of its words", "Not for banking or health pages"]) expect(text()).toContain(says);
    expect(document.querySelector<HTMLInputElement>("input[type=checkbox]")?.checked).toBe(false);
    await press("Allow and watch");
    expect(signedWatches.value).toMatchObject([{ url: URL_, host: "shop.example", refresh: false, rule: { kind: "change" } }]);
    expect(watched.value).toEqual([]);
    expect(watchLabel(URL_)).toBe("Edit this watch…");
  });
  it("is asked once for a site, and again after it was taken back", async () => {
    await show(); await press("Allow and watch");
    await show({ url: "https://shop.example/account/orders/4712" });
    expect(text()).toContain("You allowed shop.example today"); button("Watch page");
    await act(async () => { signedAsk.value = null; await stopSigned({ host: "shop.example" }); });
    await show(); button("Allow and watch");
  });
  it("cannot be given for a page about payments, nor for words that need an AI service", async () => {
    await show({ url: "https://shop.example/account/billing" });
    expect(text()).toContain("Mini doesn’t watch pages about payments, health or signing in."); expect(button("Allow and watch").disabled).toBe(true);
    await act(async () => { signedAsk.value = null; }); await show();
    await type("when my parcel is on its way"); expect(text()).toContain("Nothing is sent to an AI service"); expect(button("Allow and watch").disabled).toBe(true);
    await type("when it says “Shipped”"); expect(button("Allow and watch").disabled).toBe(false);
  });
  it("offers no refresh for an address that may do something", async () => { await show({ url: "https://shop.example/orders/4711/cancel" }); expect(document.querySelector("input[type=checkbox]")).toBeNull(); });
});

describe("the rows", () => {
  it("say what they wait for, and taking the last one off takes the yes back", async () => {
    await show(); await press("Allow and watch");
    await act(async () => { render(h(SignedRows, { words: [], onOpen: vi.fn() }), root); });
    expect(text()).toContain("With your sign-in"); expect(text()).toContain("Any change · while it’s open");
    await press("More for Your order"); await press(/^Stop watching/);
    expect(signedWatches.value).toEqual([]); expect(toasts.at(-1)?.text).toBe("Stopped. Mini no longer reads shop.example with your sign-in.");
  });
  it("open the form with what is there from the page's own menu", async () => {
    await show(); await press("Allow and watch");
    await act(async () => { watchTab(tab()); }); await settle(400);
    expect(text()).toContain("Edit watch"); expect(text()).not.toContain("Allow Mini"); await press("Save");
  });
  it("say that nobody checks the page once its tab is closed, asleep or snoozed, and offer to open it", async () => {
    const onOpen = vi.fn(), put = (list: unknown[]) => act(async () => { tabs.value = { tabs: list, groups: [], activeId: "t", rev: 2 } as never; });
    await show(); await press("Allow and watch");
    await act(async () => { render(h(SignedRows, { words: [], onOpen }), root); });
    expect(text()).not.toContain("Not being checked"); button("Pause: Your order");
    for (const [list, says] of [[[tab({ sleeping: true })], "asleep"], [[tab({ snoozedUntil: Date.now() + 1e6 })], "snoozed"], [[tab({ private: true })], "closed"], [[], "closed"]] as const) {
      await put([...list]); expect(text()).toContain(`Not being checked: its tab is ${says}.`);
    }
    await press("Open page: Your order"); expect(onOpen).toHaveBeenCalledWith(signedWatches.value[0]);
    await put([tab()]); expect(text()).not.toContain("Not being checked");
  });
  it("say it when the tab is closed or signed out", () => {
    const now = Date.now(), w = { id: "s", url: URL_, host: "shop.example", title: "", ask: "", rule: { kind: "change" }, status: "on", until: now + 1e9, readAt: now - 3 * 3_600_000 } as SignedWatch;
    expect(signedLine(w, now, "open").text).toBe("Nothing new · last read 3 hours ago");
    expect(signedLine(w, now, "closed").text).toBe("Not being checked: its tab is closed. Last read 3 hours ago");
    expect(signedLine({ ...w, news: { at: now - 3 * 3_600_000 } }, now, "closed").text).toBe("Something changed, 3 hours ago. Not being checked: its tab is closed");
    expect(signedLine({ ...w, status: "paused" }, now, "closed").text).toBe("Last read 3 hours ago");
    expect(signedLine({ ...w, out: "signed_out" }, now, "open").text).toBe("You’re signed out there. Sign in and open the page, and Mini goes on.");
  });
});

it("stands apart: only its own files and the Browser's own screens know of these watches", () => {
  const src = join(__dirname, ".."), files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f) && !/\.test\.|test-support/.test(f));
  const know = files.filter((f) => /signedWatch|SignedWatch|core\/signed"/.test(readFileSync(join(src, f), "utf8"))).map((f) => f.replace(/\\/g, "/")).sort();
  // Another name here means another reader of what a person sees behind their sign-in: docs/design/watch-signed-in.md, "Apart".
  expect(know).toEqual(["signedWatch.ts", "signedWatchRun.ts", "ui/Main.tsx", "ui/SignedWatch.tsx", "ui/WatchDialog.tsx", "ui/WatchedPages.tsx", "watch/core/signed.ts", "watchPages.ts"]);
  expect(readFileSync(join(src, "../manifest.json"), "utf8")).not.toMatch(/signedWatch/);
});
