// @vitest-environment happy-dom
// Saving a project's shape as a set and starting from it, in the shell against a small stand-in for the Portal. savedSets.e2e.test.ts
// does the same against the real Portal with two people.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { apps, contexts, layout, status, toasts } from "../state/store";
import { closeShape, closeStarters, openStarters, resetStartersForTests, shapeSheet, starterSheet } from "../state/starters";
import { resetShelfForTests } from "../state/teamShelf";
import { paletteCommands, runCommand } from "./commands";
import { KeepShapeDialog } from "./KeepShapeDialog";
import { StarterDialog } from "./StarterDialog";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
type Entry = { value: unknown; seq: number; by: string; at: number };
const portal = vi.hoisted(() => ({ rooms: new Map<string, Map<string, Entry>>(), tasks: [] as object[], writes: [] as string[], seq: 0, down: false, refuse: 0 }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const check = () => { if (portal.down) throw new m.HostError(502, { code: "upstream_error", message: "down" } as never); };
  const req = async (method: string, path: string, body?: { ops: { op: string; id: string; value?: unknown; ifSeq?: number }[] }) => {
    await Promise.resolve();
    const u = new URL(path, "http://x"), p = u.pathname.split("/");
    if (!u.pathname.startsWith("/api/v1/collab/")) return {};
    check();
    // The scope is in the key: a set is kept in the workspace, not in the project.
    const key = `${p[4]}:${u.searchParams.get("app_id")}/${p[6]}`, room = portal.rooms.get(key) ?? new Map<string, Entry>();
    portal.rooms.set(key, room);
    if (method === "GET") return JSON.parse(JSON.stringify({ head: portal.seq, entries: Object.fromEntries(room) }));
    if (portal.refuse) throw new m.HostError(portal.refuse, { code: "forbidden", message: "no" } as never);
    portal.writes.push(key);
    const applied: object[] = [], rejected: object[] = [];
    (body?.ops ?? []).forEach((op, i) => {
      if (op.ifSeq !== undefined && (room.get(op.id)?.seq ?? 0) !== op.ifSeq) { rejected.push({ i, code: "conflict" }); return; }
      const seq = ++portal.seq;
      if (op.op === "del") room.delete(op.id); else room.set(op.id, { value: JSON.parse(JSON.stringify(op.value)), seq, by: "u_me", at: 1 });
      applied.push({ i, seq });
    });
    return { applied, rejected };
  };
  const api = async (_a: string, _method: string, path: string) => { await Promise.resolve(); check(); return path.endsWith("/board") ? { tasks: portal.tasks } : {}; };
  return { ...m, req, api: { ...m.api, portal: api } };
});

let root: HTMLElement;
const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const dialog = () => must(document.querySelector<HTMLElement>(".starter"));
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === name);
const click = async (name: string) => { await act(async () => { must(button(name)).click(); }); await flush(5); };
const input = (label: string) => { const l = must([...document.querySelectorAll("label.lbl")].find((x) => x.textContent === label)); return must(document.getElementById(must(l.getAttribute("for")))) as HTMLInputElement; };
const type = (el: HTMLInputElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new InputEvent("input", { bubbles: true })); });
const checks = () => [...dialog().querySelectorAll<HTMLElement>(".mini-check")].map((l) => l.textContent);
const radios = () => [...dialog().querySelectorAll<HTMLElement>(".mini-radio")];
const sets = () => [...(portal.rooms.get("workspace:core/starters")?.values() ?? [])].map((e) => e.value as { name: string; tasks: object[] });
const tree = (role: string, project = role) => ({ active: { account: "acc", org: "org", workspace: "acc/ws", project: "acc/p1" }, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Sara" }, orgs: [{ id: "org", name: "Org", role, workspaces: [{ id: "acc/ws", name: "Design", role, projects: [{ id: "acc/p1", name: "Atlas", role: project }] }] }] }] }) as never;
const show = async (role = "member") => { contexts.value = tree(role); await act(async () => { render(h("div", {}, h(KeepShapeDialog, {}), h(StarterDialog, {})), root); }); await flush(5); };
const open = async () => { await act(async () => { runCommand("saveAsSet"); }); await flush(10); };

beforeEach(() => {
  Object.assign(portal, { rooms: new Map(), writes: [], seq: 0, down: false, refuse: 0, tasks: [{ id: "t1", title: "Try Atlas", due: "2026-11-13" }, { id: "t2", title: "Launch Atlas", due: "2026-11-27" }, { id: "t3", title: "Look back" }, { id: "t4", title: "Hidden thing" }] });
  portal.rooms.set("project:dev.mini.notes/notes", new Map([["n_1", { value: { id: "n_1", text: "Atlas brief\n## Who\nwords", createdAt: 1 }, seq: 1, by: "u", at: 1 }]]));
  localStorage.clear(); resetStartersForTests(); toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  status.value = { ...(status.value ?? {}), health: "ok" } as never;
  layout.value = { mode: 1, items: [] } as never;
  apps.value = [["dev.mini.teamboard", "Board"], ["dev.mini.notes", "Notes"]].map(([id, name]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } })) as never;
});
afterEach(async () => { await act(async () => { closeStarters(); closeShape(); render(null, root); }); root.remove(); await act(async () => { resetShelfForTests(); resetStartersForTests(); contexts.value = null; }); });

describe("saving a set", () => {
  it("shows what is kept, saves what is ticked in the workspace, and can be undone", async () => {
    await show(); await open();
    expect(dialog().querySelector("h2")?.textContent).toBe("Save Atlas as a set");
    expect(dialog().textContent).toContain("Everyone in the workspace Design can start from it.");
    expect(checks()).toEqual(["Try name2 weeks before", "Launch nameOn the day", "Look backNo day", "Hidden thingNo day", "name briefWho"]);
    expect([input("Name of the set").value, input("It led up to").value]).toEqual(["Like Atlas", "2026-11-27"]);
    expect(portal.writes).toEqual([]);
    await act(async () => { must([...dialog().querySelectorAll<HTMLElement>(".mini-check")][3].querySelector("input")).click(); });
    await type(input("Name of the set"), "Our launches");
    await click("Save set");
    expect(document.querySelector(".starter")).toBeNull();
    expect(portal.writes).toEqual(["workspace:core/starters"]);
    expect(sets()).toMatchObject([{ name: "Our launches", byName: "Sara", tasks: [{ title: "Try {name}", day: -14 }, { title: "Launch {name}", day: 0 }, { title: "Look back", day: null }], notes: [{ title: "{name} brief", text: "## Who" }] }]);
    expect(toasts.value.at(-1)?.text).toBe("“Our launches” is there for everyone in Design");
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(10);
    expect(sets()).toEqual([]);
  });
  it("needs a name, a day and at least one item", async () => {
    await show(); await open();
    const save = () => must(button("Save set")).disabled;
    await type(input("Name of the set"), "  "); expect(save()).toBe(true);
    await type(input("Name of the set"), "A"); expect(save()).toBe(false);
    await type(input("It led up to"), ""); expect(save()).toBe(true);
    await type(input("It led up to"), "2026-11-20"); expect(save()).toBe(false);
    expect(checks()[0]).toBe("Try name7 days before");
    await click("Leave out all tasks"); expect(save()).toBe(false);
    await act(async () => { must([...dialog().querySelectorAll<HTMLElement>(".mini-check input")].at(-1)).click(); });
    expect(save()).toBe(true);
    await click("Keep all tasks"); expect(save()).toBe(false);
  });
  it("says why when it does not go through, keeps what was chosen, and can read again", async () => {
    portal.down = true;
    await show(); await open();
    expect(dialog().textContent).toContain("Mini could not read this project");
    portal.down = false;
    await click("Try again");
    portal.refuse = 403;
    await click("Save set");
    expect(dialog().textContent).toContain("You can look at the workspace Design but not add to it.");
    expect(checks().length).toBe(5);
    expect(must(button("Save set")).disabled).toBe(false);
  });
  it("has nothing to save in an empty place, and is not there for a viewer", async () => {
    portal.tasks = []; portal.rooms.clear();
    await show(); await open();
    expect(dialog().textContent).toContain("Nothing is in Atlas yet");
    expect(must(button("Save set")).disabled).toBe(true);
    await act(async () => { closeShape(); });
    contexts.value = tree("viewer");
    await open();
    expect(shapeSheet.value).toBeNull();
    expect(paletteCommands().find((c) => c.name === "saveAsSet")?.available?.()).toBe(false);
  });

  it("is not offered to someone who manages the project but may only look at its workspace, where sets are kept", async () => {
    await show(); await open(); await click("Save set");
    contexts.value = tree("viewer", "manager");
    await open();
    expect(shapeSheet.value).toBeNull();
    expect(paletteCommands().find((c) => c.name === "saveAsSet")?.available?.()).toBe(false);
    await act(async () => { openStarters(); }); await flush(10);
    await act(async () => { must(radios().at(-1)?.querySelector("input")).click(); });
    expect(dialog().textContent).toContain("Like Atlas");
    expect([button("Take out this set"), button("Save this project as a set…")]).toEqual([undefined, undefined]);
  });
});

describe("starting from it", () => {
  it("is in the list with who saved it, fills the preview, and can be taken out and put back", async () => {
    await show(); await open(); await click("Save set");
    await act(async () => { openStarters(); }); await flush(10);
    expect(radios().map((r) => r.textContent).at(-1)).toBe("Like Atlas4 tasks, 1 note. Saved by you");
    await act(async () => { must(radios().at(-1)?.querySelector("input")).click(); });
    await type(input("What is it about?"), "Orion");
    expect(checks().map((c) => c?.split(/Due|No day|Who/)[0])).toEqual(["Try Orion", "Launch Orion", "Look back", "Hidden thing", "Orion brief"]);
    await click("Take out this set");
    expect(radios().length).toBe(3);
    expect(sets()).toEqual([]);
    expect(document.activeElement).toBe(radios()[0].querySelector("input"));
    await act(async () => { toasts.value.at(-1)?.onAction?.(); }); await flush(10);
    expect(sets().map((s) => s.name)).toEqual(["Like Atlas"]);
  });
  it("leads to saving one, and holds no more than twelve", async () => {
    await show();
    await act(async () => { openStarters(); }); await flush(10);
    await click("Save this project as a set…");
    expect([starterSheet.value, shapeSheet.value?.label.project]).toEqual([null, "Atlas"]);
    await flush(10);
    portal.rooms.set("workspace:core/starters", new Map(Array.from({ length: 12 }, (_, i) => [`set-${i}`, { value: { v: 1, name: `S${i}`, tasks: [{ title: "a", day: 0 }] }, seq: i + 1, by: "u", at: 1 }])));
    await click("Save set");
    expect(dialog().textContent).toContain("Design keeps 12 sets. Take one out first");
  });
});
