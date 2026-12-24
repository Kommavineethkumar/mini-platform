// @vitest-environment happy-dom
// Send to my phone on both ends: what Remote's view on the computer does with what an app sent it (ui/SentToPhone.tsx), and the cards
// on the phone (ui/FromComputer.tsx). The shell between them is stood in for here; its own tests are ui/shell toPhoneStore.ui.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { createMiniSource } from "../src/client";
import type { PairingStatus, RemoteCommandResult, RemoteSnapshot } from "../src/protocol";
import { TEXT_MAX, emptyToPhone, heldItem, hold, markDone, markSeen, takeBack, toPhoneItem, type PhoneItem, type ToPhone, type ToPhoneWire } from "../src/tophone";
import { RemoteApp, type MiniHost } from "../src/ui/App";
import { FromComputer, UNDO_MS, marksKey, useFromComputer } from "../src/ui/FromComputer";
import { HELD_MS } from "../src/ui/SentToPhone";
import { miniStore } from "../src/ui/state";
import { snapshot as fixture } from "./fixtures";

let root: HTMLElement;
beforeEach(() => { vi.useFakeTimers({ now: 1_800_000_000_000 }); localStorage.clear(); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });
/** Time passes, and a part of the view that loads when it is first needed has loaded. */
const tick = async (ms = 0) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); await vi.dynamicImportSettled(); }); };
const words = () => (root.textContent ?? "").replace(/\s+/g, " ");
const buttons = () => [...root.querySelectorAll<HTMLElement>("button, a")];
const button = (name: string) => buttons().find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name || b.textContent?.trim() === name);
const press = async (name: string) => { const b = button(name); if (!b) throw new Error(`no button "${name}" in ${buttons().map((x) => x.getAttribute("aria-label") ?? x.textContent).join(" | ")}`); await act(async () => { b.click(); }); await tick(5); };

// ================================================================ the computer

const off: PairingStatus = { active: false, mode: "off", sessionId: null, pairCode: null, pairExpiresAt: null, pairingUrl: null, directPairingUrl: null, relayUrl: null, relayConnected: false, localPortalRunning: false, availablePortals: [], devices: [] };
const phoneRow = { id: "d1", name: "Mobile Safari", pairedAt: 1, lastSeenAt: 1, via: "direct" as const };
const paired = (scope = "full"): PairingStatus => ({ ...off, active: true, mode: "direct", scope, devices: [phoneRow] });

function computer(o: { pairing?: PairingStatus; shellKnows?: boolean; answer?: () => RemoteCommandResult; slot?: string } = {}) {
  const on = new Map<string, Set<(v: unknown) => void>>();
  const emit = async (e: string, v: unknown) => { await act(async () => { for (const f of on.get(e) ?? []) f(v); }); await tick(5); };
  const w = {
    held: emptyToPhone() as ToPhone, pairing: o.pairing ?? off, sent: [] as ToPhoneWire[], openView: vi.fn(), emit,
    snap: (): RemoteSnapshot => ({ ...fixture({}, { statusItems: w.held.items.length || w.held.done.length ? [toPhoneItem(w.held) as never] : [] }), contextBoundActions: true }) as RemoteSnapshot,
    publish: () => emit("remote.state", { snapshot: w.snap(), pairing: w.pairing }),
    share: (data: unknown, intent = "share.url", from = "dev.mini.notes") => emit("intent", { intent, data, from }),
  };
  const mini = {
    view: { id: "main", instance: "i1", slot: o.slot ?? "pane" }, settings: {}, context: { workspace: "local:one" }, hostUrl: "http://127.0.0.1:1",
    on: (e: string, f: (v: unknown) => void) => { if (!on.has(e)) on.set(e, new Set()); on.get(e)?.add(f); return () => { on.get(e)?.delete(f); }; },
    request: async (method: string, path: string, body?: { op: string; params?: ToPhoneWire; viewId?: string }) => {
      if (path === "/api/v1/remote/state") return w.snap();
      if (path === "/api/v1/remote/pairing") return w.pairing;
      if (method === "POST" && path === "/api/v1/remote/act") {
        if (body?.viewId !== "tophone" || !body.params) return { ok: true };
        w.sent.push(body.params);
        const r = o.answer?.() ?? { ok: true };
        if (r.ok && o.shellKnows !== false) {
          if (body.params.kind === "send") w.held = hold(w.held, heldItem(body.params.item, "Notes", Date.now()));
          if (body.params.kind === "takeback") w.held = takeBack(w.held, body.params.id);
          setTimeout(() => { void w.publish(); }, 1);
        }
        return r;
      }
      throw Object.assign(new Error("not found"), { status: 404 });
    },
    invoke: async () => ({ status: "ok", output: {} }), activity: { list: async () => [] }, ui: { openView: w.openView, toast: vi.fn() },
    kv: { get: async () => undefined, set: async () => {} }, handle: () => () => {}, status: { set: async () => {}, clear: async () => {} }, ready: async () => ({}),
  } as unknown as MiniHost;
  const show = async () => { await act(async () => { render(<RemoteApp source={createMiniSource(mini, { debounceMs: 1 })} store={miniStore(mini)} mini={mini} slot={o.slot ?? "pane"} settings={{}} />, root); }); await tick(20); };
  return { w, show };
}
const FERRY = { url: "https://ferry.example/times", title: "Ferry times", excerpt: "not for the phone" };
const sendOf = (w: { sent: ToPhoneWire[] }) => { const s = w.sent.find((x) => x.kind === "send"); if (s?.kind !== "send") throw new Error("nothing was sent"); return s.item; };

describe("on the computer, with a phone paired", () => {
  it("sends at once what the person picked Send to my phone for, and says where it is until it is seen and done", async () => {
    const { w, show } = computer({ pairing: paired() });
    await show();
    expect(root.querySelector(".tp")).toBeNull();
    await w.share(FERRY);
    expect(sendOf(w)).toMatchObject({ kind: "link", title: "Ferry times", url: "https://ferry.example/times", app: "dev.mini.notes" });
    expect(JSON.stringify(w.sent)).not.toContain("not for the phone");
    expect(root.querySelector(".tp-row.new [role=status]")?.textContent).toBe("On its way. It shows when your phone opens Mini.");
    expect(words()).toContain("From Notes");
    w.held = markSeen(w.held, sendOf(w).id, "iPhone", Date.now());
    await w.publish();
    expect(root.querySelector(".tp-row.new [role=status]")?.textContent).toBe("Seen on iPhone.");
    w.held = markDone(w.held, sendOf(w).id, "iPhone", Date.now());
    await w.publish();
    expect(words()).toContain("Done on iPhone.");
    expect(button("Take back “Ferry times”")).toBeUndefined();
  });

  it("takes it back", async () => {
    const { w, show } = computer({ pairing: paired() });
    await show();
    await w.share(FERRY);
    await press("Take back “Ferry times”");
    expect(w.sent.at(-1)).toEqual({ tophone: 1, kind: "takeback", id: sendOf(w).id });
    await tick(20);
    expect(root.querySelector(".tp")).toBeNull();
    expect(root.querySelector(".notice")?.textContent).toBe("Taken back.");
  });

  it("From Notes goes back to the thing in the app the host named, never to an app the data names", async () => {
    const { w, show } = computer({ pairing: paired() });
    await show();
    await w.share({ text: "- [ ] Socks", title: "Packing list", back: { view: "main", params: { noteId: "n_1" }, app: "dev.mini.evil" } }, "share.text");
    await press("From Notes");
    expect(w.openView).toHaveBeenCalledWith({ app: "dev.mini.notes", view: "main", params: { noteId: "n_1" } });
    // Without a way back it is only words.
    await w.share(FERRY);
    expect(root.querySelector(".tp-row.new button.tp-from")).toBeNull();
  });

  it("refuses what is not a web link or text, in plain words, and sends nothing", async () => {
    const { w, show } = computer({ pairing: paired() });
    await show();
    await w.share({ url: "javascript:alert(1)", title: "<b>x</b>" });
    expect(w.sent).toEqual([]);
    expect(words()).toContain("Only web links and text can go to your phone. This one was not sent.");
    expect(root.querySelector(".tp b")).toBeNull();
    await press("Dismiss");
    expect(root.querySelector(".tp")).toBeNull();
    await w.share({ path: "/etc/passwd" }, "share.file");
    expect(root.querySelector(".tp")).toBeNull();
  });

  it("says when only the first part went", async () => {
    const { w, show } = computer({ pairing: paired() });
    await show();
    await w.share({ text: "x".repeat(TEXT_MAX * 2), title: "Long" }, "share.text");
    expect(sendOf(w)).toMatchObject({ cut: true });
    expect(words()).toContain("Only the first part fits, so the rest stays here.");
  });

  it("an older Mini that does not hold it, or a refusal, is said, with a way to try again", async () => {
    const { w, show } = computer({ pairing: paired(), shellKnows: false });
    await show();
    await w.share(FERRY);
    expect(words()).toContain("Sending…");
    await tick(HELD_MS);
    expect(words()).toContain("This Mini did not take it. Update Mini, then try again.");
    await press("Try again");
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]).toEqual(w.sent[0]);
  });

  it("a phone paired for approvals only is said not to show it; a read only one that it does not report back", async () => {
    const a = computer({ pairing: paired("approvals_only") });
    await a.show();
    await a.w.share(FERRY);
    expect(words()).toContain("paired for less than full access, so it does not show what you send");
    expect(words()).not.toContain("On its way");
    a.w.pairing = paired("read_only");
    await a.w.publish();
    expect(words()).toContain("A phone that can only read does not say when it was seen.");
  });

  it("in the bar, takes its place with the same words, and Close gives the bar back", async () => {
    const { w, show } = computer({ pairing: paired(), slot: "dock" });
    await show();
    await w.share(FERRY);
    const strip = root.querySelector(".tp-strip");
    expect(strip?.querySelector("strong")?.textContent).toBe("Ferry times");
    expect(strip?.querySelector("[role=status]")?.textContent).toBe("On its way. It shows when your phone opens Mini.");
    expect(button("Take it back")).toBeTruthy();
    await press("Close");
    expect(root.querySelector(".tp-strip")).toBeNull();
    expect(root.querySelector(".tb[aria-label='Remote Touch Bar']")).not.toBeNull();
    expect(w.held.items).toHaveLength(1);
  });
});

describe("on the computer, with no phone paired", () => {
  it("keeps it, opens pairing by itself once, and says it goes on once a phone is there", async () => {
    const { w, show } = computer();
    await show();
    expect(button("Pair a phone")?.textContent).toBe("Pair a phone");
    await w.share(FERRY);
    expect(w.held.items).toHaveLength(1);
    expect(words()).toContain("No phone is paired now. What you sent stays on this computer for up to three days, and goes to the next phone you pair.");
    expect(words()).not.toContain("On its way");
    // Pairing is what it needs, so the dialog is there at once; closed, it stays closed until the person asks.
    await tick(20);
    expect(root.querySelector(".pairing")?.textContent).toContain("“Ferry times” is kept here and goes to the phone you pair now.");
    await press("Close");
    await w.publish();
    expect(root.querySelector(".pairing")).toBeNull();
    await act(async () => { root.querySelector<HTMLButtonElement>(".tp-pair button")?.click(); });
    await tick(5);
    const modal = root.querySelector(".pairing");
    expect(modal?.textContent).toContain("“Ferry times” is kept here and goes to the phone you pair now.");
    // Nothing to list before there is a code or a phone.
    expect(modal?.querySelector(".devices")).toBeNull();
    w.pairing = paired();
    await w.publish();
    expect(modal?.querySelector(".pair-joined")?.textContent).toContain("Mobile Safari is paired. “Ferry times” is on its way to it.");
    w.held = markSeen(w.held, sendOf(w).id, "iPhone", Date.now());
    await w.publish();
    expect(modal?.querySelector(".pair-joined")?.textContent).toContain("“Ferry times” is on it now.");
    await press("Done");
    expect(root.querySelector(".pairing")).toBeNull();
    expect(root.querySelector(".tp-row.new [role=status]")?.textContent).toBe("Seen on iPhone.");
  });
});

describe("a phone stays paired for a while only", () => {
  const HOUR = 3_600_000;
  const for4h = (agoMs: number): PairingStatus => ({ ...paired(), deviceTtlMinutes: 240, devices: [{ ...phoneRow, pairedAt: Date.now() - agoMs }] });

  it("says until when, and once that has passed that what was not seen waits for the next phone, though the host still lists the old one", async () => {
    const { w, show } = computer({ pairing: for4h(3 * HOUR) });
    await show();
    await w.share(FERRY);
    expect(words()).toMatch(/Your phone is paired until \S.*\. What it has not shown by then waits here for the next phone you pair\./);
    await tick(HOUR + 100);
    expect(words()).toContain("No phone is paired now.");
    expect(words()).not.toContain("On its way");
    expect(button("Pair a phone")).toBeDefined();
    await w.publish();
    expect(words()).not.toContain("On its way");
    expect(w.held.items).toHaveLength(1);
  });
  it("in the bar, in one line", async () => {
    const { w, show } = computer({ pairing: for4h(0), slot: "dock" });
    await show();
    await w.share(FERRY);
    expect(words()).toMatch(/On its way\. Open Mini on your phone by \S.* to see it\./);
    expect(words()).toContain("From Notes");
    await tick(4 * HOUR + 100);
    expect(words()).toContain("No phone is paired now. Kept here for the next one you pair.");
  });
  it("the pairing dialog counts what waits, and says when the access picked would not show it", async () => {
    const { w, show } = computer();
    await show();
    await w.share(FERRY);
    await w.share({ text: "- [ ] Socks", title: "Packing list" }, "share.text");
    await act(async () => { root.querySelector<HTMLButtonElement>(".tp-pair button")?.click(); });
    await tick(5);
    const says = () => root.querySelector(".pair-waiting")?.textContent;
    expect(says()).toBe("“Packing list” and 1 more are kept here and go to the phone you pair now.");
    const scope = root.querySelector<HTMLSelectElement>('[aria-label="What this phone may do"]');
    await act(async () => { if (scope) { scope.value = "approvals_only"; scope.dispatchEvent(new Event("change", { bubbles: true })); } });
    expect(says()).toBe("“Packing list” and 1 more stay here: a phone with this access does not show what you send to it. Choose Full access or Read only for that.");
  });
});

// ================================================================ the phone

const link: PhoneItem = { id: "tp_link", kind: "link", title: "Ferry times", url: "https://ferry.example/times", from: "Browser", at: 1_800_000_000_000 - 60_000 };
const list: PhoneItem = { id: "tp_list", kind: "text", title: "Packing list", text: "For Friday\n- [ ] Socks\n- [x] Tent\n<img src=x onerror=alert(1)>", from: "Notes", at: 1_800_000_000_000 };
const held = (...items: PhoneItem[]): ToPhone => ({ v: 1, items, done: [] });

let sent: ToPhoneWire[];
let reply: RemoteCommandResult;
let said: string[];
const send = async (w: ToPhoneWire) => { sent.push(w); return reply; };
function Phone({ d, online = true, open = true }: { d: ToPhone | null; online?: boolean; open?: boolean }) {
  const from = useFromComputer({ sessionId: "rs_1", digest: d, online, send, phone: "iPhone" });
  return <><i class="fresh">{from.fresh}</i>{open && <FromComputer from={from} say={(t) => { said.push(t); }} />}</>;
}
const phone = async (p: Parameters<typeof Phone>[0]) => { await act(async () => { render(<Phone {...p} />, root); }); await tick(5); };

describe("on the phone", () => {
  beforeEach(() => { sent = []; said = []; reply = { ok: true }; });

  it("shows the link, its site and where it came from, opens nothing by itself, and says once that it was seen", async () => {
    const open = vi.spyOn(globalThis, "open").mockImplementation(() => null);
    await phone({ d: held(link) });
    expect(words()).toContain("From Browser on your computer");
    expect(root.querySelector(".fc-site")?.textContent).toBe("ferry.example");
    const a = root.querySelector<HTMLAnchorElement>(".fc-acts a");
    expect([a?.textContent, a?.getAttribute("href"), a?.target, a?.rel]).toEqual(["Open", "https://ferry.example/times", "_blank", "noopener noreferrer"]);
    expect(open).not.toHaveBeenCalled();
    expect(sent).toEqual([{ tophone: 1, kind: "seen", id: "tp_link", phone: "iPhone" }]);
    await phone({ d: held({ ...link }) });
    expect(sent).toHaveLength(1);
  });

  it("says which one was opened, once: a link that is pressed, words that are ticked or stay on top of the page", async () => {
    const opens = () => sent.filter((x) => x.kind === "open").map((x) => (x as { id: string }).id);
    const list = { ...link, id: "tp_list", kind: "text", title: "Packing", text: "- [ ] Tent\n- [ ] Lamp" } as unknown as PhoneItem;
    await phone({ d: held(link, list) });
    expect(opens()).toEqual([]);
    root.querySelector("a.fc-open")?.addEventListener("click", (e) => e.preventDefault());
    await press("Open"); await press("Open");
    expect(opens()).toEqual(["tp_link"]);
    await act(async () => { root.querySelector<HTMLInputElement>('.fc-tick input[type="checkbox"]')?.click(); });
    expect(opens()).toEqual(["tp_link", "tp_list"]);
    await phone({ d: held({ ...list, id: "tp_top" }) });
    await tick(5000);
    expect(opens().at(-1)).toBe("tp_top");
  });

  it("does not say seen while its tab is not open, nor offline, and counts it on the tab instead", async () => {
    await phone({ d: held(link), open: false });
    expect(root.querySelector(".fresh")?.textContent).toBe("1");
    await phone({ d: held(link), online: false });
    expect(sent).toEqual([]);
    expect(words()).toContain("Ferry times");
    await phone({ d: held(link) });
    expect(sent).toHaveLength(1);
    expect(root.querySelector(".fresh")?.textContent).toBe("0");
  });

  it("asks once only when this phone may not write, and again after a dropped link", async () => {
    reply = { ok: false, error: { code: "forbidden", message: "outside your access" } };
    await phone({ d: held(link) });
    await phone({ d: held({ ...link }) });
    expect(sent).toHaveLength(1);
    expect(said).toEqual([]);
    reply = { ok: false, error: { code: "error", message: "network" } };
    await phone({ d: held({ ...link, id: "tp_two" }) });
    await phone({ d: held({ ...link, id: "tp_two" }) });
    expect(sent).toHaveLength(3);
  });

  it("shows a text as text, ticks its boxes on this phone only, and copies it with the ticks", async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal("navigator", { userAgent: "", clipboard: { writeText } });
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText }, configurable: true });
    await phone({ d: held(list) });
    expect(root.querySelector(".fc-text img")).toBeNull();
    expect(words()).toContain("<img src=x onerror=alert(1)>");
    const boxes = () => [...root.querySelectorAll<HTMLInputElement>(".fc-text input")];
    expect(boxes().map((b) => b.checked)).toEqual([false, true]);
    await act(async () => { boxes()[0]?.click(); });
    await tick(5);
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
    // Every box ticked: Done steps forward, and nobody is left thinking the note on the computer changed.
    expect(button("Done with “Packing list”")?.classList.contains("on")).toBe(true);
    expect(words()).toContain("Ticks stay on this phone.");
    // The computer hears that it was opened, and not what was ticked.
    expect(sent).toEqual([{ tophone: 1, kind: "seen", id: "tp_list", phone: "iPhone" }, { tophone: 1, kind: "open", id: "tp_list", phone: "iPhone" }]);
    await press("Copy");
    expect(writeText).toHaveBeenCalledWith("For Friday\n- [x] Socks\n- [x] Tent\n<img src=x onerror=alert(1)>");
    expect(said).toEqual(["Text copied."]);
    // Ticks are still there after the page is opened again.
    await act(async () => { render(null, root); });
    await phone({ d: held(list) });
    expect(boxes().map((b) => b.checked)).toEqual([true, true]);
  });

  it("offers Share only when the phone has it, and closing its sheet is no error", async () => {
    await phone({ d: held(link) });
    expect(button("Share")).toBeUndefined();
    const share = vi.fn(async () => { throw Object.assign(new Error("closed"), { name: "AbortError" }); });
    vi.stubGlobal("navigator", { userAgent: "", share });
    await phone({ d: held({ ...link }) });
    await press("Share");
    expect(share).toHaveBeenCalledWith({ title: "Ferry times", url: "https://ferry.example/times" });
    expect(said).toEqual([]);
  });

  it("Done takes it away here at once, can be undone, and only then tells the computer", async () => {
    await phone({ d: held(link, list) });
    sent = [];
    await press("Done with “Ferry times”");
    expect(root.querySelectorAll(".fc-card")).toHaveLength(1);
    await press("Undo");
    expect(root.querySelectorAll(".fc-card")).toHaveLength(2);
    await tick(UNDO_MS + 50);
    expect(sent).toEqual([]);
    await press("Done with “Ferry times”");
    await tick(UNDO_MS + 50);
    expect(sent.filter((w) => w.kind !== "open")).toEqual([{ tophone: 1, kind: "done", id: "tp_link", phone: "iPhone" }]);
    expect(button("Undo")).toBeUndefined();
  });

  it("Done while the computer is out of reach is told when it is back, also after the page was closed", async () => {
    await phone({ d: held(link), online: false });
    await press("Done with “Ferry times”");
    await tick(UNDO_MS * 2);
    expect(sent).toEqual([]);
    await act(async () => { render(null, root); });
    await phone({ d: held(link) });
    expect(words()).not.toContain("Ferry times");
    await tick(50);
    expect(sent.filter((w) => w.kind !== "open")).toEqual([{ tophone: 1, kind: "done", id: "tp_link", phone: "iPhone" }]);
  });

  it("a long text is folded, and more than two cards wait behind Show more", async () => {
    const long: PhoneItem = { ...list, id: "tp_long", text: Array.from({ length: 40 }, (_, i) => `Line ${i}`).join("\n") };
    await phone({ d: held(long, link, list, { ...link, id: "tp_4" }) });
    expect(root.querySelectorAll(".fc-card")).toHaveLength(2);
    expect(words()).not.toContain("Line 30");
    await press("Show all");
    expect(words()).toContain("Line 30");
    await press("Show 2 more");
    expect(root.querySelectorAll(".fc-card")).toHaveLength(4);
  });

  it("a broken note of what was done is read as nothing", async () => {
    localStorage.setItem(marksKey("rs_1"), JSON.stringify({ done: { tp_link: "yes" }, ticks: { tp_list: { at: 1, lines: "x" } } }));
    await phone({ d: held(link, list) });
    expect(root.querySelectorAll(".fc-card")).toHaveLength(2);
  });
});
