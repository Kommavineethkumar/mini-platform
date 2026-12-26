// @vitest-environment happy-dom
// "Take to another project": who is answered, what the dialog shows, how it is run from the keyboard, and what the app is told.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Context, ContextsTree } from "@mini/types";
import type { TakeAnswer, TakeAsk } from "@mini/types/places";
import type { FrameCtx } from "./bridge";
import { must } from "../testSupport";

const m = vi.hoisted(() => ({
  opened: [] as unknown[], toasts: [] as string[], sent: [] as unknown[], asked: [] as string[],
  apps: (async () => []) as () => Promise<unknown>,
  central: new Map<string, (ctx: unknown, msg: unknown) => void>(),
}));
vi.mock("../api/client", async (o) => ({ ...(await o<object>()), req: (_m: string, path: string) => { m.asked.push(path); return m.apps(); } }));
vi.mock("./bridge", async (o) => ({
  ...(await o<object>()),
  handleCentrally: (type: string, fn: (ctx: unknown, msg: unknown) => void) => { m.central.set(type, fn); },
  post: (_c: unknown, msg: unknown) => { m.sent.push(msg); },
}));
vi.mock("../state/store", async (o) => ({ ...(await o<object>()), openView: (r: unknown) => { m.opened.push(r); m.sent.push("opened"); return null; }, toast: (t: string) => { m.toasts.push(t); } }));
const { TakeDialog } = await import("./TakeDialog");
const { TAKE_OPEN_MS, takeCard, takeElsewhere } = await import("../state/takeStore");
const { visibleFrames } = await import("../state/frames");
const { presenting } = await import("../state/audience");
const { apps, contexts } = await import("../state/store");

const CREATIVE = "dev.mini.creative";
const creative = { id: CREATIVE, enabled: true, manifest: { id: CREATIVE, name: "Creative", views: [{ id: "main", title: "Creative" }] }, scope: { kind: "user" } };
const tree = (projects: number, workspaces = 0): ContextsTree => ({
  local: [{ id: "local:home", name: "Home" }],
  accounts: [{ id: "acc", portalUrl: "", user: { id: "u", email: "", name: "Me" }, orgs: [{ id: "acme", name: "Acme", role: "member", workspaces: [
    { id: "acc/w", name: "Design", role: "member", projects: Array.from({ length: projects }, (_, i) => ({ id: `p${i}`, name: `P${i}`, role: "member" })) },
    ...Array.from({ length: workspaces }, (_, i) => ({ id: `acc/x${i}`, name: `X${i}`, role: "member", projects: [] })),
  ] }] }],
  active: { workspace: "local:home" },
});
const HOME: Context = { workspace: "local:home" }, SPACE: Context = { account: "acc", org: "acme", workspace: "acc/w" };
const frame = (context: Context | undefined = HOME, appId = CREATIVE, itemId = "i1") => ({ appId, itemId, context }) as unknown as FrameCtx;
const ASK: TakeAsk = { view: "main", params: { carry: { v: 1 } }, carries: "words", what: { title: "Names for the launch", lines: ["Sunrise", "Orbit"], count: 4 } };
const root = document.createElement("div");
const outside = document.createElement("button");

beforeEach(() => {
  m.opened = []; m.toasts = []; m.sent = []; m.asked = [];
  m.apps = async () => [creative];
  localStorage.clear();
  apps.value = [creative] as never;
  contexts.value = tree(2);
  visibleFrames.value = new Set(["i1"]);
  document.body.append(outside, root);
  outside.focus();
  act(() => render(h(TakeDialog, {}), root));
});
afterEach(async () => {
  await act(async () => { takeCard.peek()?.choose(null); presenting.value = false; });
  act(() => render(null, root)); root.remove(); outside.remove(); apps.value = []; contexts.value = null; vi.useRealTimers();
});

async function take(from = frame(), ask: TakeAsk = ASK) {
  const out: { answer?: TakeAnswer } = {};
  await act(async () => { void takeElsewhere(from, ask, (a) => { out.answer = a; m.sent.push(a); }); });
  return out;
}
const rows = () => [...root.querySelectorAll<HTMLElement>('[role="option"]')];
const names = () => rows().map((r) => r.querySelector(".ic-app")?.textContent);
const marked = () => rows().find((r) => r.getAttribute("aria-selected") === "true")?.querySelector(".ic-app")?.textContent;
/** Lets the answer of the host reach what waits for it. */
const settled = () => act(async () => { await new Promise((r) => setTimeout(r)); });
const press = (key: string) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); });
const dialog = () => root.querySelector('[role="dialog"]');

describe("who is answered", () => {
  it("refuses another app, and shows nothing while someone else may be looking, off screen, or for a view it does not have", async () => {
    expect((await take(frame(HOME, "dev.mini.notes"))).answer).toEqual({ ok: false, reason: "refused" });
    expect((await take(frame(HOME, CREATIVE, "off"))).answer).toEqual({ ok: false, reason: "failed" });
    expect((await take({ appId: CREATIVE, itemId: "i1" } as never)).answer).toEqual({ ok: false, reason: "failed" });
    expect((await take(frame(), { ...ASK, view: "gone" })).answer).toEqual({ ok: false, reason: "failed" });
    presenting.value = true;
    expect((await take()).answer).toEqual({ ok: false, reason: "hidden" });
    expect([dialog(), m.asked, m.opened]).toEqual([null, [], []]);
  });
  it("says nowhere, without a dialog, when there is no other place", async () => {
    contexts.value = { ...tree(0), accounts: [] };
    expect((await take()).answer).toEqual({ ok: false, reason: "nowhere" });
    expect(dialog()).toBeNull();
  });
  it("answers over the bridge, matched by the id", async () => {
    await act(async () => { m.central.get("places.take")?.(frame(), { type: "places.take", id: "q1", ...ASK }); });
    await press("Escape");
    expect(m.sent).toEqual([{ type: "places.take.result", re: "q1", answer: { ok: false, reason: "cancelled" } }]);
  });
  it("keeps one dialog: a second ask is turned away and the first stays", async () => {
    const first = await take(), second = await take(frame(), { ...ASK, what: { title: "Other" } });
    expect(second.answer).toEqual({ ok: false, reason: "cancelled" });
    expect(first.answer).toBeUndefined();
    expect(dialog()?.textContent).toContain("Names for the launch");
  });
});

describe("the dialog", () => {
  it("says what goes, and for each place where it is and who sees it", async () => {
    await take();
    expect(dialog()?.textContent).toContain("Take to another project");
    expect(dialog()?.textContent).toContain("4 cards from “Names for the launch”");
    expect([...root.querySelectorAll(".ic-line-text")].map((l) => l.textContent)).toEqual(["Sunrise", "Orbit"]);
    expect(rows().map((r) => [".ic-app", ".ic-does", ".tk-who"].map((s) => r.querySelector(s)?.textContent))).toEqual([
      ["Design", "Workspace · Acme", "Everyone in Design"], ["P0", "Design · Acme", "Everyone in P0"], ["P1", "Design · Acme", "Everyone in P1"],
    ]);
    expect(root.querySelector("input")).toBeNull();
    expect(root.querySelector(".tk-stays")).toBeNull();
  });
  it("shows no card for a shape, and Only you for a workspace of one's own", async () => {
    await take(frame(SPACE), { ...ASK, carries: "shape" });
    expect(dialog()?.textContent).toContain("The shape of “Names for the launch”, with no cards");
    expect(root.querySelector(".ic-sent")).toBeNull();
    expect(rows().find((r) => r.querySelector(".ic-app")?.textContent === "Home")?.querySelector(".tk-who")?.textContent).toBe("Only you");
  });
  it("gives a shape its own names only where words may go, and says so", async () => {
    const ask: TakeAsk = { ...ASK, carries: "shape", withWords: { carry: { v: 1, lanes: ["Wild ideas"] } } };
    const choose = async (name: string) => { await act(async () => { must(rows().find((r) => r.querySelector(".ic-app")?.textContent === name)).click(); }); await settled(); };
    await take(frame(SPACE), ask);
    expect(root.querySelector(".tk-stays")?.textContent).toBe("The names people gave its parts stay in Acme. Anywhere else it has the usual ones.");
    await choose("Home");
    await take(frame(SPACE), ask);
    await choose("P1");
    await take(frame(HOME), ask);
    expect(root.querySelector(".tk-stays")).toBeNull();
    await choose("Design");
    expect(m.opened.map((o) => (o as { params: unknown }).params)).toEqual([ask.params, ask.withWords, ask.withWords]);
  });
  it("runs from the keyboard: the list has it, the arrows go round, Return takes the marked place", async () => {
    const out = await take(), list = must(root.querySelector('[role="listbox"]'));
    expect(document.activeElement).toBe(list);
    expect(marked()).toBe("Design");
    await press("ArrowDown");
    expect(marked()).toBe("P0");
    expect(list.getAttribute("aria-activedescendant")).toBe(rows()[1]?.id);
    await press("ArrowUp"); await press("ArrowUp");
    expect(marked()).toBe("P1");
    await press("Home");
    expect(marked()).toBe("Design");
    await press("End"); await press("Enter"); await settled();
    expect(dialog()).toBeNull();
    expect(out.answer).toEqual({ ok: true });
    expect(m.opened).toEqual([{ appId: CREATIVE, viewId: "main", params: ASK.params, context: { ...SPACE, project: "p1" } }]);
  });
  it("follows the pointer with its mark, and a press takes the row", async () => {
    const out = await take();
    await act(async () => { rows()[2]?.dispatchEvent(new Event("pointermove", { bubbles: true })); });
    expect(marked()).toBe("P1");
    expect(root.querySelectorAll(".tk-mark")).toHaveLength(1);
    await act(async () => { rows()[1]?.click(); }); await settled();
    expect(out.answer).toEqual({ ok: true });
    expect(m.opened).toMatchObject([{ context: { project: "p0" } }]);
  });
  it("has a field to find a place only with more than seven", async () => {
    contexts.value = tree(6);
    await take();
    expect([rows().length, root.querySelector("input")]).toEqual([7, null]);
    await press("Escape");
    contexts.value = tree(7);
    const out = await take(), field = must(root.querySelector("input"));
    expect(rows()).toHaveLength(8);
    expect(document.activeElement).toBe(field);
    const type = (t: string) => act(async () => { field.value = t; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await type("nothing here");
    expect(root.querySelector('[role="status"].ic-none')?.textContent).toBe("No project or workspace matches “nothing here”.");
    await press("Enter");
    expect(dialog()).not.toBeNull();
    await press("Escape"); // empties the field first
    expect(dialog()).not.toBeNull();
    expect(rows()).toHaveLength(8);
    await type("p5");
    expect(names()).toEqual(["P5"]);
    await press("Enter"); await settled();
    expect(out.answer).toEqual({ ok: true });
  });
  it("says when a team's cards stay in its organisation, also when that leaves no place", async () => {
    await take(frame(SPACE));
    expect(names()).toEqual(["P0", "P1"]);
    expect(root.querySelector(".tk-stays")?.textContent).toBe("Cards from Acme stay in Acme. A session's shape can go further.");
    await press("Escape");
    contexts.value = tree(0);
    const out = await take(frame(SPACE));
    expect(rows()).toEqual([]);
    expect(root.querySelector(".tk-none")?.textContent).toBe("You have no other place in Acme where you can add cards.");
    await act(async () => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Close")?.click(); });
    expect(out.answer).toEqual({ ok: false, reason: "cancelled" });
  });
  it("closes on Escape and on Cancel with nothing opened", async () => {
    const a = await take();
    await press("Escape");
    const b = await take();
    await act(async () => { [...root.querySelectorAll("button")].find((x) => x.textContent === "Cancel")?.click(); });
    expect([a.answer, b.answer]).toEqual([{ ok: false, reason: "cancelled" }, { ok: false, reason: "cancelled" }]);
    expect([dialog(), m.opened, m.asked]).toEqual([null, [], []]);
  });
  it("goes away at once when someone else may be looking, and before the app stops waiting", async () => {
    const out = await take();
    await act(async () => { presenting.value = true; });
    expect([out.answer, dialog()]).toEqual([{ ok: false, reason: "hidden" }, null]);
    presenting.value = false;
    vi.useFakeTimers();
    const late = await take();
    await act(async () => { vi.advanceTimersByTime(TAKE_OPEN_MS); });
    expect([late.answer, dialog()]).toEqual([{ ok: false, reason: "cancelled" }, null]);
  });
});

describe("the chosen place", () => {
  it("is asked for the app, told to the app before the window goes there, and offered first the next time", async () => {
    await take();
    await press("End"); await press("Enter"); await settled();
    expect(m.asked).toEqual(["/api/v1/apps?workspace=acc%2Fw&account=acc&org=acme&project=p1"]);
    expect(m.sent).toEqual([{ ok: true }, "opened"]);
    await take();
    expect(names()).toEqual(["P1", "Design", "P0"]);
  });
  it("opens nothing when the app is not on there, or the host does not say", async () => {
    for (const [answer, words] of [
      [async () => [{ ...creative, enabled: false }], "Creative is not on in Design. Turn it on there first."],
      [async () => [], "Creative is not on in Design. Turn it on there first."],
      [async () => { throw new Error("offline"); }, "Mini could not open Creative in Design. Try again."],
    ] as const) {
      m.apps = answer; m.toasts = [];
      const out = await take();
      await press("Enter"); await settled();
      expect(out.answer).toEqual({ ok: false, reason: "failed" });
      expect(m.toasts).toEqual([words]);
    }
    expect(m.opened).toEqual([]);
    expect(localStorage.length).toBe(0);
  });
  it("is not opened when someone began to look while the host was asked", async () => {
    let say = (_: unknown) => {};
    m.apps = () => new Promise((r) => { say = r; });
    const out = await take();
    await press("Enter");
    presenting.value = true;
    await act(async () => { say([creative]); }); await settled();
    expect([out.answer, m.opened]).toEqual([{ ok: false, reason: "hidden" }, []]);
  });
});
