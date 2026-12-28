// @vitest-environment happy-dom
// The story so far as it is drawn, against a small stand-in for the Portal. storySoFar.e2e.test.ts reads a real one with two people.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { closeStory, openStory, resetStartersForTests, storySheet } from "../state/starters";
import { apps, contexts, layout, status, toasts } from "../state/store";
import { paletteCommands, runCommand } from "./commands";
import { StoryDialog } from "./StoryDialog";

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("not there"); return v; };
const portal = vi.hoisted(() => ({ answers: {} as Record<string, unknown>, rooms: {} as Record<string, Record<string, unknown>>, down: new Set<string>(), asked: [] as string[], paths: [] as string[] }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const down = () => { throw new m.HostError(502, { code: "upstream_error", message: "down" } as never); };
  const req = async (method: string, path: string) => {
    await Promise.resolve();
    portal.asked.push(method); portal.paths.push(path);
    const u = new URL(path, "http://x"), room = u.pathname.split("/")[6] ?? "";
    if (portal.down.has(room)) down();
    return { head: 1, entries: Object.fromEntries(Object.entries(portal.rooms[room] ?? {}).map(([id, value], i) => [id, { value, seq: i + 1, by: "u_ben", at: 1 }])) };
  };
  const api = async (_a: string, method: string, path: string) => { await Promise.resolve(); portal.asked.push(method); const what = path.split("/").at(-1) ?? ""; if (portal.down.has(what)) down(); return portal.answers[what] ?? {}; };
  return { ...m, req, api: { ...m.api, portal: api } };
});

let root: HTMLElement;
const flush = (ms = 0) => act(async () => { await new Promise((r) => setTimeout(r, ms)); for (let i = 0; i < 30; i++) await Promise.resolve(); });
const dialog = () => must(document.querySelector<HTMLElement>(".story"));
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const click = async (name: string) => { await act(async () => { must(button(name)).click(); }); await flush(5); };
const heads = () => [...dialog().querySelectorAll("h3")].map((x) => x.textContent);
const titles = () => [...dialog().querySelectorAll(".mini-lr-title")].map((x) => x.textContent);
const tree = (role: string) => ({ active: { account: "acc", org: "org", workspace: "acc/ws", project: "acc/p1" }, local: [{ id: "local:me", name: "Mine" }], accounts: [{ id: "acc", status: "online", user: { id: "u_me", name: "Me", email: "" }, orgs: [{ id: "org", name: "Org", role: "member", workspaces: [{ id: "acc/ws", name: "Team", role, projects: [{ id: "acc/p1", name: "Atlas", role }] }] }] }] }) as never;
const show = async (role = "member") => { contexts.value = tree(role); await act(async () => { render(h(StoryDialog, {}), root); }); await act(async () => { runCommand("readStory"); }); await flush(10); };
const WEEK = 7 * 864e5, ago = (weeks: number) => Date.now() - weeks * WEEK;

beforeEach(() => {
  Object.assign(portal, { down: new Set(), asked: [], paths: [], rooms: { notes: { n1: { id: "n1", text: "Brief", createdAt: ago(1) } } }, answers: {
    board: { board: { columns: [{ id: "todo" }, { id: "done" }] }, tasks: [{ id: "t1", title: "Book the room", column: "done", updatedAt: ago(1) }, { id: "t2", title: "Print", column: "todo", due: "2020-01-02" }] },
    updates: { updates: [{ id: "u", title: "Nearly there", body: "One thing left", health: "at_risk", createdAt: ago(0) - 1000, author: { name: "Ben" } }] },
    members: { members: [{ userId: "u_ben", name: "Ben", role: "member" }] },
  } });
  localStorage.clear(); resetStartersForTests(); toasts.value = [];
  root = document.createElement("div"); document.body.appendChild(root);
  status.value = { ...(status.value ?? {}), health: "ok" } as never;
  layout.value = { mode: 1, items: [] } as never;
  apps.value = [["dev.mini.teamboard", "Board"]].map(([id, name]) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { id, name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane"] }] } })) as never;
});
afterEach(async () => { await act(async () => { closeStory(); render(null, root); }); root.remove(); await act(async () => { resetStartersForTests(); contexts.value = null; }); });

describe("reading the story so far", () => {
  it("says where it stands, what is next and what happened, and writes nothing", async () => {
    await show("viewer");
    expect(heads()).toEqual(["Where it standsAt risk", "What is next", "Last week1 task finished, 1 note written"]);
    expect(dialog().textContent).toContain("1 task finished, 1 still open.");
    expect(dialog().textContent).toContain("Nearly there");
    expect(titles()).toEqual(["Print", ...["Book the room", "Brief"]]);
    expect(dialog().querySelector(".story-day")?.textContent).toMatch(/^Was due .*2020/);
    expect(new Set(portal.asked)).toEqual(new Set(["GET"]));
  });

  it("opens an item where it lives, and only what an app here can open", async () => {
    await show();
    const row = (t: string) => must([...dialog().querySelectorAll<HTMLElement>(".mini-lr")].find((r) => r.textContent?.includes(t)));
    expect([row("Book the room").tagName, row("Brief").tagName]).toEqual(["BUTTON", "DIV"]);
    await act(async () => { row("Book the room").click(); });
    expect(storySheet.value).toBeNull();
    expect(JSON.stringify(layout.value)).toContain("t1");
  });

  it("shows what is under way with who has it, and opens it", async () => {
    portal.answers.board = { board: { columns: [{ id: "todo", name: "To do" }, { id: "doing", name: "Doing" }, { id: "done", name: "Done" }] }, tasks: [{ id: "t5", title: "Final copy", column: "doing", updatedAt: ago(1) }] };
    await show();
    const part = must(document.getElementById("story-under")).parentElement as HTMLElement;
    expect(part.textContent).toContain("Under way now");
    expect(part.textContent).toMatch(/Final copy.*Nobody has this/);
    await act(async () => { must(part.querySelector("button")).click(); });
    expect(layout.value.items.map((i) => i.params)).toEqual([{ sharedItem: "task:t5" }]);
  });
  it("starts with four weeks, and the rest of a full week and the earlier ones are asked for", async () => {
    portal.answers.board = { board: { columns: [{ id: "done" }] }, tasks: [...Array.from({ length: 9 }, (_, i) => ({ id: `w${i}`, title: `Task ${i}`, column: "done", updatedAt: ago(1) + i })), ...[2, 3, 4, 5, 6].map((w) => ({ id: `e${w}`, title: `Early ${w}`, column: "done", updatedAt: ago(w) }))] };
    portal.rooms = {}; portal.answers.updates = {};
    await show();
    expect(titles()).toHaveLength(6 + 3);
    await click("Show 3 more from last week");
    expect(titles()).toHaveLength(9 + 3);
    expect(document.activeElement?.textContent).toContain("Task 2");
    await click("Show 2 earlier weeks");
    expect(titles()).toHaveLength(9 + 5);
    expect(document.activeElement?.textContent).toContain("Early 5");
  });

  it("says what could not be read, and shows the rest", async () => {
    portal.down = new Set(["notes", "milestones"]);
    await show();
    expect(dialog().querySelector(".story-lost")?.textContent).toBe("Mini could not read the milestones and the notes, so this is not all of it.");
    expect(titles()).toEqual(["Print", "Book the room"]);
  });

  it("offers to try again when the place does not answer, and says when there is nothing yet", async () => {
    portal.down = new Set(["board"]);
    await show();
    expect(dialog().textContent).toContain("Mini could not read this project");
    portal.down = new Set(); portal.answers = {}; portal.rooms = {};
    await click("Try again");
    expect(dialog().textContent).toContain("Nothing has happened here yet");
  });

  it("is in the command bar for anybody in a team's place, and not in a personal one", async () => {
    contexts.value = tree("viewer");
    const there = () => paletteCommands().find((c) => c.name === "readStory")?.available?.();
    expect(there()).toBe(true);
    contexts.value = { ...(tree("member") as object), active: { account: "local:me" } } as never;
    expect(there()).toBe(false);
    openStory();
    expect(storySheet.value).toBeNull();
  });

  describe("with Creative", () => {
    const creative = (enabled: boolean) => { apps.value = [...apps.value, { id: "dev.mini.creative", enabled, scope: { kind: "local" }, manifest: { id: "dev.mini.creative", name: "Creative", capabilities: [], views: [{ id: "main", title: "Creative", slots: ["pane"] }] } }] as never; };
    beforeEach(() => { portal.rooms.sessions = { c1: { title: "Pricing ideas", kind: "brainstorm", by: { id: "u_ben", name: "Ben" }, at: ago(1) } }; });

    it("tells its sessions to a viewer too, only reads them, and opens one", async () => {
      creative(true);
      await show("viewer");
      const row = must([...dialog().querySelectorAll<HTMLElement>(".mini-lr")].find((r) => r.textContent?.includes("Brainstorm: Pricing ideas")));
      expect(portal.paths.filter((p) => p.includes("/sessions"))).toEqual([expect.stringMatching(/^\/api\/v1\/collab\/project\/acc%2Fp1\/sessions\?.*app_id=dev\.mini\.creative/)]);
      expect(new Set(portal.asked)).toEqual(new Set(["GET"]));
      await act(async () => { row.click(); });
      expect(storySheet.value).toBeNull();
      expect(JSON.stringify(layout.value)).toContain('"sharedItem":"c1"');
    });

    it("does not ask for them when Creative is turned off or not here", async () => {
      await show();
      creative(false);
      await act(async () => { closeStory(); });
      await show();
      expect(portal.paths.some((p) => p.includes("/sessions"))).toBe(false);
      expect(titles()).toEqual(["Print", "Book the room", "Brief"]);
    });

    it("says that they could not be read, and shows the rest", async () => {
      creative(true); portal.down = new Set(["sessions"]);
      await show();
      expect(dialog().querySelector(".story-lost")?.textContent).toBe("Mini could not read the sessions, so this is not all of it.");
      expect(titles()).toEqual(["Print", "Book the room", "Brief"]);
    });
  });
});
