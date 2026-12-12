// @vitest-environment happy-dom
// Kin, round seventy-three: the palette offers each set of loose tabs that came from one another, up to three, in the order
// the loose tray lists them, one row each ("Stack 4 tabs from the Ring buffers thread"). Each row is named by its set's key,
// so a press after the list changed never reaches another set; a press looks for its set again and stacks it only while it
// is still offered, tab ids only, with the tray's toast and Undo. With Kin off: nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests } from "../../state/roomsStore";
import { folded, lensByApp, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, toasts, winW } from "../../state/store";
import { paletteCommands, runCommand } from "../commands";
import { KIN_LOOSE_PREFIX, kinLoosePaletteCommands, kinStackTarget, runKinLooseCommand } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { looseNotNow } from "./kinLoose";
import { ThreadList } from "./Thread";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }
const B = "dev.mini.browser";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
let at = 0;
const tab = (id: string, extra: Partial<SbEntry> = {}): SbEntry => {
  at += 1;
  return { appId: B, id, kind: "tab", title: `Page ${id}`, openedAt: T - 90_000 + at, lastActiveAt: T - 10_000 + at, ownerInstance: "b", ...extra };
};
const from = (id: string) => ({ from: [{ rel: "opened" as const, id }] });
/** Four sets: Ring buffers (4 tabs), Durable queues (3), Back pressure (2), Lunch (2, the fourth). */
const sets = (): SbEntry[] => [
  tab("a1", { title: "Ring buffers" }), tab("a2", from("a1")), tab("a3", from("a2")), tab("a4", from("a1")),
  tab("b1", { title: "Durable queues" }), tab("b2", from("b1")), tab("b3", from("b1")),
  tab("c1", { title: "Back pressure" }), tab("c2", from("c1")),
  tab("d1", { title: "Lunch" }), tab("d2", from("d1")),
];

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.appendChild(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(B, "Browser"), app("editor", "Editor")];
  sidebarEntries.value = sets();
  folded.value = new Set();
  lensByApp.value = { [B]: "stacks" };
  now.value = T;
  // The editor in front: no "Stack N tabs from this thread" for the tab in front.
  layout.value = { mode: 2, items: [v("b", B), v("e", "editor")] };
  focusedId.value = "e";
  toasts.value = [];
  looseNotNow.value = new Set();
  setSidebarLayout("thread", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  vi.mocked(sidebarCommand).mockReset();
});
afterEach(() => { act(() => render(null, root)); root.remove(); resetLabsForTest(); __resetRoomsForTests(""); });
const draw = () => act(() => render(h(ThreadList, { onMenu: vi.fn() }), root));
const offers = () => [...root.querySelectorAll<HTMLElement>(".kin-loose > li")];
const btn = (el: Element, sel: string) => must(el.querySelector<HTMLButtonElement>(sel), sel);
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const rows = () => kinLoosePaletteCommands();
const titles = () => rows().map((r) => r.title);
const press = (name: string) => { let ran = false; act(() => { ran = runKinLooseCommand(name); }); return ran; };
const stackCall = (n: number) => {
  const [e, c, extra] = must(vi.mocked(sidebarCommand).mock.calls[n], `call ${n}`);
  return [(e as SbEntry).id, c, extra];
};

describe("the palette's loose sets, Kin off", () => {
  it("offers nothing and a press does nothing", () => {
    expect(rows()).toEqual([]);
    expect(paletteCommands().some((c) => c.name.startsWith(KIN_LOOSE_PREFIX))).toBe(false);
    labKin.value = true;
    const name = must(rows()[0], "row").name;
    labKin.value = false;
    expect(press(name)).toBe(false);
    expect(runCommand(name)).toBe(false);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });
});

describe("the palette's loose sets, Kin on", () => {
  beforeEach(() => { labKin.value = true; });

  it("offers three sets, one row each, in the order the loose tray lists them, and not the fourth", () => {
    draw();
    const tray = offers().map((o) => btn(o, ".t").textContent);
    expect(tray).toEqual(["4 tabs from the Ring buffers thread", "3 tabs from the Durable queues thread", "2 tabs from the Back pressure thread"]);
    expect(titles()).toEqual(tray.map((w) => `Stack ${w}`));
    expect(titles().join(" ")).not.toContain("Lunch");
    // Named by the set's key, never by its place; every row is available and unique.
    const names = rows().map((r) => r.name);
    expect(new Set(names).size).toBe(3);
    for (const n of names) expect(n.startsWith(KIN_LOOSE_PREFIX)).toBe(true);
    expect(names.map((n) => decodeURIComponent(n.slice(KIN_LOOSE_PREFIX.length)).split("\u001f")[1])).toEqual(["a1", "b1", "c1"]);
    expect(rows().every((r) => r.available())).toBe(true);
    // The palette lists the same rows, with the same names and words.
    const listed = paletteCommands().filter((c) => c.name.startsWith(KIN_LOOSE_PREFIX) && c.available());
    expect(listed.map((c) => [c.name, c.title])).toEqual(rows().map((r) => [r.name, r.title]));
  });

  it("drops only the second set's row after Not now on its line, and brings it back on Undo", () => {
    const before = rows().map((r) => r.name);
    draw();
    act(() => btn(must(offers()[1], "second line"), ".kin-loose-not").click());
    expect(rows().map((r) => r.name)).toEqual([before[0], before[2]]);
    expect(titles()).toEqual(["Stack 4 tabs from the Ring buffers thread", "Stack 2 tabs from the Back pressure thread"]);
    // The row the palette already drew for that set is no longer available, and a press on it does nothing.
    expect(press(must(before[1]))).toBe(false);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    act(() => must(must(toasts.value.at(-1), "toast").onAction, "undo")());
    expect(rows().map((r) => r.name)).toEqual(before);
  });

  it("stacks only the pressed row's own tabs, tab ids only, with the tray's toast and Undo", async () => {
    const [ra, rb, rc] = rows();
    const want: [string, { name: string } | undefined, string[]][] = [["a1", ra, ["a2", "a4", "a3"]], ["b1", rb, ["b2", "b3"]], ["c1", rc, ["c2"]]];
    let n = 0;
    for (const [anchor, row, rest] of want) {
      const ids = [anchor, ...rest];
      paletteOpen.value = true;
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: `g_${anchor}`, ids });
      expect(press(must(row, anchor).name)).toBe(true);
      expect(paletteOpen.value).toBe(false);
      await flush();
      const [id, c, extra] = stackCall(n);
      expect([id, c]).toEqual([anchor, "action"]);
      expect((extra as { action: string }).action).toBe("kin:stack");
      expect([...(extra as { with: string[] }).with].sort()).toEqual([...rest].sort());
      expect(JSON.stringify(extra)).not.toMatch(/Ring|Durable|Back|Lunch|Page/);
      const t = must(toasts.value.at(-1), "toast");
      expect([t.text, t.action, t.ttl]).toEqual([`Stacked ${ids.length} tabs from this thread.`, "Undo", 10_000]);
      vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true });
      act(() => must(t.onAction, "undo")());
      await flush();
      expect(stackCall(n + 1).slice(1)).toEqual(["action", { action: `kin:unstack:g_${anchor}`, expect: ids }]);
      n += 2;
    }
  });

  it("runs through the shell's own command path too", async () => {
    const rc = must(rows()[2], "third row");
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_c", ids: ["c1", "c2"] });
    act(() => { expect(runCommand(rc.name)).toBe(true); });
    await flush();
    expect(stackCall(0)).toEqual(["c1", "action", { action: "kin:stack", with: ["c2"] }]);
  });

  it("looks for the set again on the press: a set that went does nothing, one that grew stacks what it has now", async () => {
    const [ra, rb, rc] = rows().map((r) => r.name);
    // The order changes: Durable queues now has the most tabs. Ring buffers' row still stacks Ring buffers.
    sidebarEntries.value = [...sets(), tab("b4", from("b1")), tab("b5", from("b2"))];
    expect(titles()[0]).toBe("Stack 5 tabs from the Durable queues thread");
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_a", ids: ["a1", "a2", "a3", "a4"] });
    expect(press(must(ra))).toBe(true);
    await flush();
    expect(stackCall(0)[0]).toBe("a1");
    // Back pressure gains a tab before the press: the press gathers the three it has now.
    sidebarEntries.value = [...sets(), tab("c3", from("c2"))];
    vi.mocked(sidebarCommand).mockResolvedValueOnce({ ok: true, groupId: "g_c", ids: ["c1", "c2", "c3"] });
    expect(press(must(rc))).toBe(true);
    await flush();
    expect(stackCall(1)).toEqual(["c1", "action", { action: "kin:stack", with: ["c2", "c3"] }]);
    // Durable queues loses all but one tab before the press: nothing is sent, and its row is gone.
    sidebarEntries.value = sets().filter((e) => e.id !== "b2" && e.id !== "b3");
    expect(rows().map((r) => r.name)).not.toContain(rb);
    expect(press(must(rb))).toBe(false);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(2);
    // A name that was never a set's does nothing either.
    expect(press(`${KIN_LOOSE_PREFIX}nothing`)).toBe(false);
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledTimes(2);
  });

  it("offers no row for a thread through a private tab, and names no private tab", () => {
    sidebarEntries.value = [
      tab("p", { private: true, title: "Secret plans" }), tab("pa", { ...from("p"), title: "Secret a" }), tab("pb", { ...from("p"), title: "Secret b" }),
      ...sets(),
    ];
    expect(titles()).toEqual(["Stack 4 tabs from the Ring buffers thread", "Stack 3 tabs from the Durable queues thread", "Stack 2 tabs from the Back pressure thread"]);
    expect(rows().map((r) => decodeURIComponent(r.name.slice(KIN_LOOSE_PREFIX.length)).split("\u001f")[1])).toEqual(["a1", "b1", "c1"]);
    expect(titles().join(" ")).not.toContain("Secret");
  });

  it("leaves out the one set Stack N tabs from this thread would gather, and keeps the others", () => {
    // Back pressure's first tab in front: its thread's stack gathers exactly that set.
    sidebarEntries.value = sets().map((e) => (e.id === "c1" ? { ...e, state: { active: true }, lastActiveAt: T } : e));
    focusedId.value = "b";
    expect(must(kinStackTarget(), "front plan").tabs.map((x) => x.id)).toEqual(["c1", "c2"]);
    expect(titles()).toEqual(["Stack 4 tabs from the Ring buffers thread", "Stack 3 tabs from the Durable queues thread"]);
  });

  it("tells two sets with the same words apart by their tabs, as the tray names them, then by number", () => {
    sidebarEntries.value = [
      tab("x1", { title: "Research" }), tab("x2", { ...from("x1"), title: "Queues" }),
      tab("y1", { title: "Research" }), tab("y2", { ...from("y1"), title: "Buffers" }),
      tab("z1", { title: "Ring buffers" }), tab("z2", from("z1")),
    ];
    expect(titles()).toEqual([
      "Stack 2 tabs from the Research thread: Research, Queues",
      "Stack 2 tabs from the Research thread: Research, Buffers",
      "Stack 2 tabs from the Ring buffers thread",
    ]);
    sidebarEntries.value = [
      tab("x1", { title: "Research" }), tab("x2", { ...from("x1"), title: "Notes" }),
      tab("y1", { title: "Research" }), tab("y2", { ...from("y1"), title: "Notes" }),
    ];
    expect(titles()).toEqual([
      "Stack 2 tabs from the Research thread: Research, Notes (1)",
      "Stack 2 tabs from the Research thread: Research, Notes (2)",
    ]);
    expect(new Set(rows().map((r) => r.name)).size).toBe(2);
  });
});
