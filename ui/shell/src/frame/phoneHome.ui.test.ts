// @vitest-environment happy-dom
// The shell at phone widths (labs.phoneshell), the follow-up: the home screen the mode opens on (a card for each room with
// its panes by name and, with Cairn on, its stones; a card enters that room at its first pane; the strip's Rooms button and
// Escape come back), the approval card as a sheet over the pane (the same card, buttons and decision; the focus goes back
// where it was), and no pane left out of stepping, since no app's manifest says it needs a computer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ApprovalRequest, InvokeRequest } from "@mini/types";
import type { Stone } from "../state/cairn";
import { resetCairnForTest } from "../state/cairnStore";
import { labCairn, labPhoneShell } from "../state/labs";
import { columns, type ViewItem } from "../state/layout";
import { __resetRoomsForTests, currentRoomId, rooms, saveAsRoom } from "../state/roomsStore";
import { folded, sidebarEntries } from "../state/sidebar";
import { apps, focusedId, layout, pendingRequests, phoneMode, reviewRequestId, sidebarSheet, toasts, winH, winW } from "../state/store";
import { fanOpen, goPhoneHome, phoneHome, wirePhoneShell } from "../state/phoneShellStore";
import { Panes } from "./Panes";
import { PaneFanMount } from "./PhoneShell";
import { PhoneHomeMount } from "./PhoneHome";
import { RequestReview } from "./Overlays";

vi.mock("./layer/FrameLayer", () => ({ FrameSlot: () => null, FrameLayer: () => null, syncFrameLayerNow: () => {} }));
const host = vi.hoisted(() => ({ decide: null as unknown as ReturnType<typeof vi.fn> }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  // The review decides through the module's own `decideShown`, which calls the real `api`: the spy goes on that one.
  host.decide = vi.fn(async () => ({}));
  (m.api as { decide: unknown }).decide = host.decide;
  return {
    ...m,
    api: {
      ...m.api,
      saveCoreSettings: vi.fn(async () => ({})), coreSettings: vi.fn(async () => ({})), iconUrl: () => "",
      actions: vi.fn(async () => []),
      requests: vi.fn(async () => []),
      decide: host.decide,
      usage: vi.fn(async () => ({ enabled: true, apps: [] })), usageRecord: vi.fn(async () => ({})),
      invoke: vi.fn(async (_r: InvokeRequest) => ({ status: "ok", invocation: "i", output: {} })),
    },
  };
});

const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], entry: { ui: "index.html" }, actions: [], views: [{ id: "main", title: name, slots: ["pane", "dock"] }] } }) as never;
const v = (id: string, appId: string, slot: ViewItem["slot"] = "pane"): ViewItem => ({ id, appId, viewId: "main", slot });
const THREE = { mode: 3 as const, items: [v("b", "browser"), v("n", "notes"), v("t", "term")] };

function sizeWindow(width: number, height = 820) {
  const hd = (window as unknown as { happyDOM?: { setInnerWidth?: (w: number) => void; setInnerHeight?: (h: number) => void } }).happyDOM;
  if (hd?.setInnerWidth) { hd.setInnerWidth(width); hd.setInnerHeight?.(height); }
  else Object.defineProperties(window, { innerWidth: { configurable: true, value: width }, innerHeight: { configurable: true, value: height } });
  window.dispatchEvent(new Event("resize"));
  winW.value = window.innerWidth;
  winH.value = window.innerHeight;
}

/** The review dialog as FrameOverlays mounts it: there while a request is under review. */
const ReviewMount = () => (reviewRequestId.value ? h(RequestReview, { id: reviewRequestId.value }) : null);

let root: HTMLElement;
let unwire: (() => void) | null = null;
const draw = () => act(() => render(h("div", null, h(Panes, {}), h(PhoneHomeMount, {}), h(PaneFanMount, {}), h(ReviewMount, {})), root));
function q<T extends Element = HTMLElement>(sel: string, from: ParentNode = document): T {
  const el = from.querySelector<T>(sel);
  if (!el) throw new Error(`nothing matches ${sel}`);
  return el;
}
const click = (el: HTMLElement) => act(() => { el.click(); });
const key = (el: Element, k: string) => act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const frame = () => act(async () => { await new Promise((r) => requestAnimationFrame(() => r(null))); await new Promise((r) => setTimeout(r, 0)); });
const selectedTab = () => q<HTMLElement>('.phone-strip [role="tab"][aria-selected="true"]', root);
const cards = () => [...document.querySelectorAll<HTMLElement>(".ph-home .ph-card")];
const cardFor = (id: string) => q<HTMLElement>(`.ph-card[data-room="${id}"]`);
const pastHome = () => act(() => { phoneHome.value = false; });

/** Two rooms: Trip (Browser, Notes, Terminal; left with Terminal in front) and Writing (Notes alone, on screen now). */
function twoRooms() {
  layout.value = THREE;
  focusedId.value = "t";
  act(() => { saveAsRoom({ name: "Trip" }); });
  const tripRoom = rooms.value.find((r) => r.name === "Trip");
  layout.value = { mode: 1, items: [v("w", "notes")] };
  focusedId.value = "w";
  act(() => { saveAsRoom({ name: "Writing" }); });
  const writing = rooms.value.find((r) => r.name === "Writing");
  if (!tripRoom || !writing) throw new Error("rooms were not saved");
  return { trip: tripRoom, writing };
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear();
  labPhoneShell.value = false;
  labCairn.value = false;
  apps.value = [app("browser", "Browser"), app("notes", "Notes"), app("term", "Terminal"), app("files", "Files")];
  sidebarEntries.value = [];
  folded.value = new Set();
  layout.value = THREE;
  focusedId.value = "b";
  sidebarSheet.value = false;
  toasts.value = [];
  __resetRoomsForTests("");
  resetCairnForTest();
  root = document.createElement("div");
  document.body.appendChild(root);
  unwire = wirePhoneShell(window);
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  unwire?.();
  unwire = null;
  labPhoneShell.value = false;
  labCairn.value = false;
  fanOpen.value = false;
  phoneHome.value = false;
  reviewRequestId.value = null;
  pendingRequests.value = [];
  __resetRoomsForTests("");
  resetCairnForTest();
  layout.value = { mode: 1, items: [] };
  apps.value = [];
  toasts.value = [];
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("the home screen", () => {
  it("the mode opens on it; with the lab off, or 520 px and wider, it never shows", () => {
    sizeWindow(390);
    draw();
    expect(phoneHome.value).toBe(false);
    expect(document.querySelector(".ph-home")).toBeNull();
    act(() => { labPhoneShell.value = true; });
    draw();
    expect(phoneMode.value).toBe(true);
    expect(phoneHome.value).toBe(true);
    const home = q(".ph-home");
    expect(home.getAttribute("role")).toBe("dialog");
    expect(home.getAttribute("aria-modal")).toBe("true");
    expect(q("#ph-home-title").textContent).toBe("Rooms");
    // No pane is in front on the home screen, so the commands button is not there either.
    expect(document.querySelector(".pf-button")).toBeNull();
    sizeWindow(800);
    draw();
    expect(phoneHome.value).toBe(false);
    expect(document.querySelector(".ph-home")).toBeNull();
  });

  it("draws a card for each room: its miniature, its panes by name in order, and where you are", () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    const { trip, writing } = twoRooms();
    draw();
    expect(cards()).toHaveLength(2);
    const t = cardFor(trip.id);
    expect(t.querySelector(".rm-mini")).not.toBeNull();
    expect(q(".ph-card-name", t).textContent).toBe("Trip");
    expect(q(".ph-card-panes", t).textContent).toBe("Browser · Notes · Terminal");
    expect(t.getAttribute("aria-label")).toBe("Trip: 3 panes, Browser, Notes, Terminal");
    expect(t.hasAttribute("aria-current")).toBe(false);
    const w = cardFor(writing.id);
    expect(w.getAttribute("aria-current")).toBe("true");
    expect(w.getAttribute("aria-label")).toBe("Writing: 1 pane, Notes, you are here");
    expect(q(".ph-card-here", w).textContent).toBe("You are here");
  });

  it("the room you are in takes the focus; Up and Down move between the cards", async () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    const { trip, writing } = twoRooms();
    draw();
    await frame();
    expect(document.activeElement).toBe(cardFor(writing.id));
    const at = cards().indexOf(cardFor(writing.id));
    key(cardFor(writing.id), at === 0 ? "ArrowDown" : "ArrowUp");
    expect(document.activeElement).toBe(cardFor(trip.id));
    key(cardFor(trip.id), "End");
    expect(document.activeElement).toBe(cards()[1]);
  });

  it("pressing a card enters that room at its first pane, not the one it was left on, and the focus goes there", async () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    const { trip } = twoRooms();
    draw();
    click(cardFor(trip.id));
    draw();
    await frame();
    expect(currentRoomId.value).toBe(trip.id);
    // All three of its panes are there to step through (a phone-wide window would otherwise fold it to one).
    expect(columns(layout.value).map((c) => c.appId)).toEqual(["browser", "notes", "term"]);
    expect(phoneHome.value).toBe(false);
    expect(document.querySelector(".ph-home")).toBeNull();
    expect(layout.value.items.find((i) => i.id === focusedId.value)?.appId).toBe("browser");
    expect(selectedTab().textContent).toBe("Browser · 1 of 3");
    expect(document.activeElement).toBe(selectedTab());
    expect(document.querySelector(".pf-button")).not.toBeNull();
  });

  it("Escape on a pane's name, or the strip's Rooms button, comes back to it", async () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    const { writing } = twoRooms();
    pastHome();
    draw();
    key(selectedTab(), "Escape");
    draw();
    await frame();
    expect(phoneHome.value).toBe(true);
    expect(document.activeElement).toBe(cardFor(writing.id));
    pastHome();
    draw();
    click(q(".phone-strip .ph-rooms", root));
    draw();
    expect(phoneHome.value).toBe(true);
    expect(document.querySelector(".ph-home")).not.toBeNull();
  });

  it("Back to the room you are in leaves it for the pane on screen", async () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    twoRooms();
    draw();
    const back = [...document.querySelectorAll<HTMLButtonElement>(".ph-home-btn")].find((b) => b.textContent === "Back to Writing");
    if (!back) throw new Error("no Back to Writing");
    click(back);
    draw();
    await frame();
    expect(phoneHome.value).toBe(false);
    expect(document.activeElement).toBe(selectedTab());
    expect(selectedTab().textContent).toBe("Notes · 1 of 1");
  });

  it("with no rooms it says so, and can save the panes on screen as one", () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    draw();
    expect(cards()).toHaveLength(0);
    expect(q("#ph-home-sub").textContent).toMatch(/^No rooms yet\. Save the panes/);
    const backPanes = [...document.querySelectorAll<HTMLButtonElement>(".ph-home-btn")].find((b) => b.textContent === "Back to the panes");
    expect(backPanes).toBeTruthy();
    const save = [...document.querySelectorAll<HTMLButtonElement>(".ph-home-btn")].find((b) => b.textContent === "Save the panes as a room");
    if (!save) throw new Error("no Save");
    click(save);
    draw();
    expect(rooms.value).toHaveLength(1);
    expect(cards()).toHaveLength(1);
    expect(cards()[0]?.getAttribute("aria-current")).toBe("true");
    expect([...document.querySelectorAll(".ph-home-btn")].some((b) => b.textContent === "Save the panes as a room")).toBe(false);
  });

  it("with nothing open it offers the sidebar", () => {
    layout.value = { mode: 1, items: [] };
    sizeWindow(390);
    labPhoneShell.value = true;
    draw();
    expect(q("#ph-home-sub").textContent).toMatch(/Open an app from the sidebar/);
    expect([...document.querySelectorAll(".ph-home-btn")].some((b) => b.textContent?.startsWith("Back"))).toBe(false);
    const side = [...document.querySelectorAll<HTMLButtonElement>(".ph-home-btn")].find((b) => b.textContent === "Open the sidebar");
    if (!side) throw new Error("no Open the sidebar");
    click(side);
    expect(sidebarSheet.value).toBe(true);
    expect(phoneHome.value).toBe(false);
  });

  it("pane swipes do nothing while it is up", () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    draw();
    const touch = (type: string, id: number, x: number, y: number) =>
      document.body.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", clientX: x, clientY: y, bubbles: true, cancelable: true }));
    touch("pointerdown", 1, 300, 300); touch("pointerdown", 2, 320, 360);
    touch("pointerup", 1, 160, 305); touch("pointerup", 2, 180, 365);
    expect(focusedId.value).toBe("b");
    expect(goPhoneHome()).toBe(true);
  });

  it("with Cairn on, a card shows the stones from its panes; a draft says so; with Cairn off there are none", () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    const { trip, writing } = twoRooms();
    const now = Date.now();
    const stone = (id: string, appId: string, app: string, title: string, state: "draft" | "kept", at: number): Stone =>
      ({ id, paneId: `p_${id}`, appId, viewId: "main", app, title, kind: "other", where: {}, about: `Come back to ${title}.`, state, how: "left", createdAt: at, ...(state === "kept" ? { keptAt: at } : {}) });
    resetCairnForTest({ v: 1, notThis: [], stones: [
      stone("s1", "notes", "Notes", "Packing list", "draft", now - 1000),
      stone("s2", "browser", "Browser", "Fares", "kept", now - 2000),
      stone("s3", "term", "Terminal", "build", "draft", now - 3000),
      stone("s4", "vault", "Vault", "Keys", "kept", now - 4000),
    ] });
    draw();
    expect(document.querySelector(".ph-stone")).toBeNull();
    act(() => { labCairn.value = true; });
    draw();
    const t = cardFor(trip.id);
    const shown = [...t.querySelectorAll<HTMLElement>(".ph-stone")];
    expect(shown.map((s) => q(".ph-stone-text", s).textContent)).toEqual(["Notes: Packing list", "Browser: Fares"]);
    expect(shown.map((s) => s.dataset.state)).toEqual(["draft", "kept"]);
    expect(shown[0]?.querySelector(".ph-stone-draft")?.textContent).toBe("Draft");
    expect(q(".ph-stone-more", t).textContent).toBe("1 more");
    expect(t.getAttribute("aria-label")).toBe("Trip: 3 panes, Browser, Notes, Terminal, 3 pane notes (2 drafts)");
    const w = cardFor(writing.id);
    expect([...w.querySelectorAll(".ph-stone-text")].map((s) => s.textContent)).toEqual(["Notes: Packing list"]);
    act(() => { labCairn.value = false; });
    draw();
    expect(document.querySelector(".ph-stone")).toBeNull();
  });
});

describe("the approval card as a sheet over the pane", () => {
  const req = (o: Partial<ApprovalRequest> = {}): ApprovalRequest => ({
    id: "req_a", kind: "action", actor: { kind: "agent", runId: "run_1", appId: "dev.mini.agent" }, summary: "Send an email to accounts@northwind.example",
    risk: "medium", status: "pending", limits: {}, createdAt: Date.now(), expiresAt: Date.now() + 600_000, routedTo: "user",
    action: "mail.send.v1", task: "t1", detail: { input: { to: ["accounts@northwind.example"] } }, ...o,
  });
  const openReview = (r: ApprovalRequest) => { act(() => { pendingRequests.value = [r]; reviewRequestId.value = r.id; }); draw(); };
  const offers = () => [...document.querySelectorAll<HTMLButtonElement>(".trust-offer")].map((b) => b.textContent?.trim());
  const terms = () => [...document.querySelectorAll(".approval-card dt")].map((d) => d.textContent);
  const pressEscape = () => key(document.activeElement ?? document.body, "Escape");

  it("is the same card with the same buttons, placed as a sheet only in the mode", () => {
    sizeWindow(390);
    openReview(req());
    const plain = q(".mini-dialog");
    expect(plain.classList.contains("ac-phone-sheet")).toBe(false);
    const before = { offers: offers(), terms: terms(), label: plain.getAttribute("aria-label") };
    act(() => { reviewRequestId.value = null; });
    draw();
    act(() => { labPhoneShell.value = true; });
    pastHome();
    openReview(req());
    const sheet = q(".mini-dialog");
    expect(sheet.classList.contains("ac-phone-sheet")).toBe(true);
    expect(sheet.getAttribute("role")).toBe("dialog");
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect({ offers: offers(), terms: terms(), label: sheet.getAttribute("aria-label") }).toEqual(before);
    expect(offers()).toEqual(["Don't allow", "Allow once"]);
    expect(terms()).toEqual(["What", "Where", "Cost", "Undo"]);
  });

  it("holds the grant for its 500 ms and sends the host the decision pressed, as off the mode", async () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    pastHome();
    openReview(req());
    const once = () => [...document.querySelectorAll<HTMLButtonElement>(".trust-offer")].find((b) => b.textContent?.trim() === "Allow once");
    expect(once()?.disabled).toBe(true);
    await act(async () => { await new Promise((r) => setTimeout(r, 560)); });
    expect(once()?.disabled).toBe(false);
    await act(async () => { once()?.click(); await Promise.resolve(); });
    expect(host.decide).toHaveBeenCalledWith("req_a", "allow_once", undefined);
  });

  it("dismissing it gives the focus back to the pane's name it came up over", async () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    pastHome();
    draw();
    selectedTab().focus();
    const tab = selectedTab();
    openReview(req({ risk: "high", action: "terminal.run.v1", summary: "Run a script", detail: { input: { command: "ls", cwd: "~/p" } } }));
    await frame();
    expect(q(".mini-dialog.ac-phone-sheet").contains(document.activeElement)).toBe(true);
    pressEscape();
    draw();
    await frame();
    expect(document.querySelector(".mini-dialog")).toBeNull();
    expect(reviewRequestId.value).toBe(null);
    expect(document.activeElement).toBe(tab);
    expect(host.decide).not.toHaveBeenCalled();
  });

  it("when what had the focus is gone (a toast's Review), the focus goes to the pane on screen", async () => {
    sizeWindow(390);
    labPhoneShell.value = true;
    pastHome();
    draw();
    const review = document.createElement("button");
    review.textContent = "Review";
    document.body.appendChild(review);
    review.focus();
    openReview(req());
    await frame();
    review.remove();
    pressEscape();
    draw();
    await frame();
    await frame();
    expect(document.activeElement).toBe(selectedTab());
  });
});

describe("panes that need a computer", () => {
  it("no app's manifest says it needs one, so Terminal and Files stay in the steps", () => {
    layout.value = { mode: 2, items: [v("t", "term"), v("f", "files")] };
    focusedId.value = "t";
    sizeWindow(390);
    labPhoneShell.value = true;
    pastHome();
    draw();
    expect([...root.querySelectorAll(".phone-strip [role=tab]")].map((t) => t.getAttribute("aria-label"))).toEqual(["Terminal, pane 1 of 2", "Files, pane 2 of 2"]);
    expect(root.querySelector(".phone-strip [role=note]")).toBeNull();
  });
});
