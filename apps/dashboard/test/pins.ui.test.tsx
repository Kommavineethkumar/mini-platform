// @vitest-environment happy-dom
// Pin to Dashboard as a person meets it: it lands, says so, can be undone, says where it came from, and is never put on a
// dashboard that is not theirs without a word. And a tile's own menu, which sends it on.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let aud: Record<string, unknown> = {};
const sent = vi.hoisted(() => [] as unknown[]);
vi.mock("@mini/sdk", async () => ({
  mini: { context: { workspace: "w" }, get audience() { return aud; }, redactWidget: (d: unknown, p: string | undefined, s: "dashboard") => redactWidgetOutput(d, p, { ...aud, surface: s }), on: () => () => {}, ui: { setTitle: () => {} },
    intents: { send: async (r: unknown) => { sent.push(r); return { ok: true, handler: "dev.mini.browser/view:main", status: "opened" }; } } },
}));
import { redactWidgetOutput } from "@mini/types";
import { DOC_KEY } from "../src/core/doc";
import { PIN_MARK_KEY, wirePins, type Arrival } from "../src/pinState";
import { audience } from "../src/ui/Redacted";
import { button, decl, key, labHost, mountLab, press, settle } from "./labKit";

let root: HTMLElement;
beforeEach(() => { aud = {}; audience.value = {}; sent.length = 0; vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(async () => { render(null, root); }); root.remove(); document.body.innerHTML = ""; vi.unstubAllGlobals(); });

const LIST = "Shopping\n- [ ] milk\n- [ ] eggs\n- [x] bread";
const NOTE: Arrival = { intent: "share.text", data: { text: LIST, title: "Shopping", back: { view: "main", params: { noteId: "n1" } } }, from: "dev.mini.notes" };
/** The same words with no way back: a copy, which keeps its own ticks. */
const COPY: Arrival = { intent: "share.text", data: { text: LIST, title: "Shopping" }, from: "dev.mini.notes" };
const PAGE: Arrival = { intent: "share.url", data: { url: "https://www.example.com/a", title: "A page", excerpt: "What it says" }, from: "dev.mini.browser" };
const DECLS = [decl("dev.mini.notes", "pinned", { appName: "Notes" }), decl("dev.mini.browser", "tabs", { appName: "Browser" }), decl("dev.mini.teamboard", "due", { appName: "Board" })];
const CLOCK = { id: "clock1", ref: { t: "builtin" as const, id: "clock" }, size: "s" as const };
const host = (over = {}) => { const intents: { intent: string; data: Record<string, unknown>; choose?: boolean }[] = []; return Object.assign(labHost(DECLS, { sendIntent: async (intent: string, data: Record<string, unknown>, choose?: boolean) => { intents.push({ intent, data, choose }); return { ok: true, status: "ok" }; }, ...over }), { intents }); };
const receive = async (s: { pins: { receive(a: Arrival, opened?: boolean): Promise<void> } }, a: Arrival, opened?: boolean) => { await act(async () => { await s.pins.receive(a, opened); }); await settle(); };
const found = (kind: string) => root.querySelector<HTMLElement>(`section.w[data-kind="${kind}"]`);
const tile = (kind: string): HTMLElement => { const t = found(kind); if (!t) throw new Error(`no ${kind} tile`); return t; };
const dialogText = () => document.querySelector('[role="dialog"]')?.textContent;
const items = (s: { doc: { value: { items: { id: string; size: string }[] } | null } }) => s.doc.value?.items ?? [];
const TEAM = (mode: string) => ({ orgConfig: async () => ({ values: { layout: { items: [{ widget: "builtin:clock" }] }, layoutMode: mode } }) });

describe("what lands", () => {
  it("puts a note on the Dashboard, brings it into sight with the focus on it, and says where it came from", async () => {
    const h = host(), { store } = await mountLab(root, { host: h, items: [CLOCK] });
    await receive(store, NOTE);
    const t = tile("note");
    expect(t.hasAttribute("data-shown")).toBe(true);
    expect(document.activeElement).toBe(t);
    expect(t.getAttribute("aria-label")).toMatch(/^Shopping, medium, 2 of 2/);
    expect(root.querySelector(".mini-toast")?.textContent).toContain("“Shopping” is on your Dashboard.");
    expect(t.textContent).toContain("1 of 3 done");
    // The title is in the tile's header once, not again as the note's first line.
    expect(t.textContent?.match(/Shopping/g)).toHaveLength(1);
    await press(/^From Notes/);
    expect(h.opened).toEqual([{ app: "dev.mini.notes", view: "main", params: { noteId: "n1" } }]);
    store.dispose();
  });

  it("ticks a row on the tile, keeps it, and says the ticks stay there", async () => {
    const { store, mem } = await mountLab(root, { host: host(), items: [] });
    await receive(store, COPY);
    const box = tile("note").querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1];
    await act(async () => { box.click(); });
    await settle();
    expect(tile("note").textContent).toContain("2 of 3 done");
    expect(tile("note").textContent).toContain("ticks stay on this tile");
    await act(async () => { await store.flush(); });
    expect(JSON.stringify(mem.get(DOC_KEY))).toContain("- [x] eggs");
    store.dispose();
  });

  it("opens a pinned page in the browser of the person's choice, and shows its site and words", async () => {
    const { store } = await mountLab(root, { host: host(), items: [] });
    await receive(store, PAGE);
    expect(tile("page").textContent).toContain("example.com");
    expect(tile("page").textContent).toContain("What it says");
    expect(tile("page").textContent).toContain("From Browser");
    expect(button(/^From Browser/)).toBeUndefined(); // no way back was sent: words, not a button
    await press("Open A page, example.com");
    expect(sent).toEqual([{ intent: "open.url", data: { url: "https://www.example.com/a" } }]);
    store.dispose();
  });

  it("Undo takes the pin off again", async () => {
    const { store } = await mountLab(root, { host: host(), items: [CLOCK] });
    const before = store.doc.value;
    await receive(store, NOTE);
    await press("Undo");
    expect(store.doc.value?.items).toEqual(before?.items);
    expect(found("note")).toBeNull();
    store.dispose();
  });

  it("keeps what was ticked when a change from before it is taken back", async () => {
    const { store } = await mountLab(root, { host: host(), items: [CLOCK] });
    await receive(store, COPY);
    await act(async () => { store.resize("clock1", "m"); });
    await act(async () => { tile("note").querySelectorAll<HTMLInputElement>('input[type="checkbox"]')[1].click(); }); await settle();
    await act(async () => { store.undo(); }); await settle();
    expect(items(store).map((i) => i.size)).toEqual(["s", "m"]);
    expect(tile("note").textContent).toContain("2 of 3 done");
    store.dispose();
  });

  it("keeps what another view of the Dashboard added meanwhile", async () => {
    const { store, mem } = await mountLab(root, { host: host(), items: [CLOCK] });
    const there = structuredClone(store.doc.value);
    there?.items.push({ id: "p1", ref: { t: "builtin", id: "page" }, size: "m", input: { url: "https://www.example.com/a", title: "A page" } });
    mem.set(DOC_KEY, there);
    await receive(store, NOTE);
    expect(found("page")).not.toBeNull();
    await act(async () => { await store.flush(); });
    expect(items({ doc: { value: mem.get(DOC_KEY) as never } }).length).toBe(3);
    // Undo takes off what was added here, not what came from there.
    await press("Undo");
    expect(found("note")).toBeNull();
    expect(found("page")).not.toBeNull();
    store.dispose();
  });

  it("keeps a tile that was just added when what is read back is from before it, and takes several in the order they came", async () => {
    const { store, mem } = await mountLab(root, { host: host(), items: [CLOCK] });
    const old = structuredClone(mem.get(DOC_KEY));
    await act(async () => { await Promise.all([store.pins.receive(COPY), store.pins.receive(PAGE)]); await store.flush(); });
    await settle();
    expect(items(store)).toHaveLength(3);
    mem.set(DOC_KEY, old); // a late read
    await act(async () => { await store.adopt(); await store.flush(); });
    expect(items(store).map((i) => (i as { ref?: { id?: string } }).ref?.id)).toEqual(["clock", "note", "page"]);
    // Seen in storage once, a tile that is gone from it was taken off in another view.
    await act(async () => { await store.adopt(); });
    mem.set(DOC_KEY, old);
    await act(async () => { await store.adopt(); });
    expect(items(store)).toHaveLength(1);
    store.dispose();
  });

  it("shows the tile that is there instead of a second one", async () => {
    const { store } = await mountLab(root, { host: host(), items: [] });
    await receive(store, PAGE);
    await receive(store, { ...PAGE, data: { url: "https://www.example.com/a", title: "Another title" } });
    expect(items(store)).toHaveLength(1);
    expect(store.toastText.value).toBe("“Another title” is already on your Dashboard.");
    expect(store.toastOffer.value).toBeUndefined();
    store.dispose();
  });

  it("does nothing twice with what its pane was opened with, and shows one tile again when asked by id", async () => {
    const { store, mem } = await mountLab(root, { host: host(), items: [CLOCK] });
    const wires: { intent?: (a: Arrival) => void; params?: (p: unknown) => void } = {};
    const wire = (initial: Arrival | null, params?: unknown) => wirePins({ view: { instance: "p1", params }, initial: () => initial, onIntent: (f) => { wires.intent = f; }, onParams: (f) => { wires.params = f; }, store });
    wire(NOTE);
    await act(async () => { wires.intent?.(NOTE); }); await settle();
    expect(items(store)).toHaveLength(2);
    await press("Undo");
    // The page starts again with the same params: the pin the person undid does not come back.
    wire(NOTE);
    await act(async () => { wires.intent?.(NOTE); }); await settle();
    expect(items(store)).toHaveLength(1);
    // Sent again by hand while it is open: that is a new one.
    await act(async () => { wires.intent?.(NOTE); }); await settle();
    expect(items(store)).toHaveLength(2);
    expect(mem.has(PIN_MARK_KEY)).toBe(true);
    await act(async () => { wires.params?.({ tile: "clock1" }); }); await settle();
    expect(tile("clock").hasAttribute("data-shown")).toBe(true);
    await act(async () => { wires.params?.({ tile: "gone" }); }); await settle();
    expect(store.toastText.value).toBe("That tile is no longer on your Dashboard.");
    store.dispose();
  });

  it("says so when there is nothing it can keep", async () => {
    const { store } = await mountLab(root, { host: host(), items: [] });
    await receive(store, { intent: "share.url", data: { url: "file:///etc/hosts" }, from: "dev.mini.files" });
    expect(items(store)).toHaveLength(0);
    expect(store.toastText.value).toContain("It takes words and web pages.");
    store.dispose();
  });

  it("shows neither the words, the title nor the count while presenting", async () => {
    const { store } = await mountLab(root, { host: host(), items: [] });
    await receive(store, NOTE);
    await act(async () => { store.toastText.value = undefined; store.announce.value = ""; aud = { presenting: true }; audience.value = aud as never; });
    await settle();
    const t = tile("note");
    for (const secret of ["Shopping", "milk", "1 of 3"]) { expect(t.textContent).not.toContain(secret); expect(t.getAttribute("aria-label")).not.toContain(secret); }
    await press("More for Note");
    expect(document.querySelector('[role="menu"]')?.getAttribute("aria-label")).toBe("More for Note");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((r) => r.textContent)).toEqual(["Edit widget…", "Remove"]); // nothing goes out either
    store.dispose();
  });
});

describe("a dashboard that is not only theirs", () => {
  it("asks first on a dashboard that follows the team's layout, and says who will see it", async () => {
    const h = host(TEAM("suggested")), mem = new Map<string, unknown>([[DOC_KEY, null]]);
    const { store } = await mountLab(root, { host: h, mem });
    expect(store.followsTeam()).toBe(true);
    await receive(store, NOTE);
    expect(found("note")).toBeNull();
    expect(dialogText()).toContain("Only you will see it.");
    expect(dialogText()).toContain("Shopping");
    await press("Pin it");
    expect(found("note")).not.toBeNull();
    expect(store.followsTeam()).toBe(false);
    await press("Undo");
    expect(found("note")).toBeNull();
    store.dispose();
  });

  it("keeps what is sent while it asks: Pin it takes that too, Not now asks about the next", async () => {
    const two = { ...NOTE, data: { ...(NOTE.data as object), title: "Second list", back: { view: "main", params: { noteId: "n_two" } }, text: "- [ ] bread" } }, three = { ...NOTE, data: { ...(NOTE.data as object), title: "Third list", back: { view: "main", params: { noteId: "n_three" } }, text: "- [ ] tea" } };
    const { store } = await mountLab(root, { host: host(TEAM("suggested")), mem: new Map<string, unknown>([[DOC_KEY, null]]) });
    const before = items(store).length;
    await receive(store, NOTE); await receive(store, two); await receive(store, three);
    expect(dialogText()).toContain("Shopping");
    await press("Not now");
    expect(dialogText()).toContain("Second list");
    await press("Pin it");
    expect(dialogText()).toBeUndefined();
    expect(items(store)).toHaveLength(before + 2);
    store.dispose();
  });

  it("refuses in words on a dashboard the organization fixed, and offers to send it somewhere else", async () => {
    const h = host(TEAM("fixed"));
    const { store } = await mountLab(root, { host: h });
    await receive(store, NOTE);
    expect(items(store)).toHaveLength(1);
    expect(dialogText()).toContain("Your organization sets this dashboard");
    expect(dialogText()).toContain("This is still in Notes");
    await press("Send to…");
    expect(h.intents).toEqual([{ intent: "share.text", data: { text: LIST, title: "Shopping" }, choose: true }]);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    store.dispose();
  });
});

describe("a tile's own menu", () => {
  const due = { id: "due", ref: { t: "app" as const, app: "dev.mini.teamboard", widget: "due" }, size: "m" as const };
  const row = (name: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((r) => r.textContent === name);
  it("sends a list widget's rows as text, with a way back to the tile", async () => {
    const h = host(); h.data["dev.mini.teamboard/due"] = { kind: "list", title: "Due soon", items: [{ title: "Ship the SDK", badge: "Fri" }] };
    const { store } = await mountLab(root, { host: h, items: [due] });
    await press("More for Due soon");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((r) => r.textContent)).toEqual(["Send to…", "Edit widget…", "Remove"]);
    await act(async () => { row("Send to…")?.click(); }); await settle();
    expect(h.intents).toEqual([{ intent: "share.text", data: { text: "- Ship the SDK · Fri", title: "Due soon", back: { view: "main", params: { tile: "due" } } }, choose: true }]);
    store.dispose();
  });
  it("opens with a right click too, closes with Escape, and takes a tile off with an Undo", async () => {
    const { store } = await mountLab(root, { host: host(), items: [] });
    await receive(store, NOTE);
    await act(async () => { tile("note").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 50 })); }); await settle();
    expect(row("Send to…")).toBeDefined();
    await key(document.activeElement ?? document.body, "Escape");
    expect(row("Send to…")).toBeUndefined();
    await press("More for Shopping");
    await act(async () => { row("Remove")?.click(); }); await settle();
    expect(found("note")).toBeNull();
    await press("Undo");
    expect(found("note")).not.toBeNull();
    store.dispose();
  });
  it("is not offered on a tile with nothing to send, and a fixed dashboard's only sends", async () => {
    const h = host(TEAM("fixed"));
    const { store } = await mountLab(root, { host: h });
    expect(button("More for Clock and date")).toBeUndefined();
    store.dispose();
  });
});
