// @vitest-environment happy-dom
// "Who has room" with several people at once, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import type { Task } from "../src/core";
import { team, until } from "../../../tools/e2e/two-people";

const BOARD = "dev.mini.teamboard", off = !process.env.MINI_E2E_BINARY;
document.hasFocus = () => true;
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** "Who has room" as one person sees it, over their real `mini`. */
async function roomOf(mini: Mini) {
  vi.resetModules();
  const problems: string[] = [];
  const ui = new Proxy(mini.ui, { get: (t, k) => k === "openView" ? () => {} : k === "toastError" ? (x: string) => { problems.push(x); } : Reflect.get(t, k) });
  const seen = new Proxy(mini, { get: (t, k) => k === "ui" ? ui : k === "settings" ? { labsWhoHasRoom: true } : Reflect.get(t, k) });
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini: seen }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const view = () => root.querySelector<HTMLElement>('[role="dialog"][aria-label="Who has room"]');
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const fail = (e: Error) => { throw new Error(`${e.message}\n${problems.join("\n")}\n${view()?.textContent ?? root.textContent}`); };
  const press = async (what: string, find: () => HTMLElement | null | undefined) => { const b = await until(what, () => { const x = find(); return x && !(x as HTMLButtonElement).disabled ? x : null; }).catch(fail); await act(async () => { b?.click(); }); };
  await press("More", () => [...root.querySelectorAll<HTMLElement>("button")].find((b) => name(b) === "More"));
  await press("Who has room", () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].filter((b) => name(b) === "Who has room").at(-1));
  const button = (want: string) => [...(view()?.querySelectorAll<HTMLElement>("button") ?? [])].find((b) => name(b).startsWith(want));
  const page = {
    problems,
    press: (want: string) => press(want, () => button(want)),
    /** Hands a task to somebody. The list is opened again when the board was read meanwhile. Answers who was offered. */
    give: async (title: string, who: string): Promise<(string | null | undefined)[]> => {
      const offered = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
      await until(`${title} to be offered`, async () => {
        if (!offered().length) await act(async () => { button(`Hand “${title}” to`)?.click(); });
        return offered().some((o) => o.querySelector(".t")?.textContent === who);
      }).catch(fail);
      const all = offered();
      await act(async () => { all.find((o) => o.querySelector(".t")?.textContent === who)?.click(); });
      return all.map((o) => o.querySelector(".t")?.textContent);
    },
    says: (text: string) => until(`“${text}”`, () => view()?.textContent?.includes(text)).catch(fail),
    has: (text: string) => !!view()?.textContent?.includes(text),
  };
  return page;
}
/** The same `mini`, whose news of the Portal can be held back: what a teammate just did is not on this person's screen yet. */
function quiet(mini: Mini) {
  let held = false;
  const on = (name: string, cb: (e: unknown) => void) => mini.on(name as never, ((e: unknown) => { if (!held || !name.startsWith("portal.")) cb(e); }) as never);
  return { mini: new Proxy(mini, { get: (t, k) => k === "on" ? on : Reflect.get(t, k) }), hold: (now: boolean) => { held = now; } };
}
type Someone = ReturnType<Awaited<ReturnType<typeof team>>["of"]>;

async function start(people: Parameters<typeof team>[0]["people"]) {
  const t = await team({ people, apps: [BOARD], project: "Launch" });
  leave.push(() => t.end());
  const asha = t.of("Asha"), a = await asha.mini(BOARD);
  const make = async (title: string, who?: Someone) => (await a.portal.request<{ task: Task }>(asha.account, "POST", `projects/${t.project}/tasks`, { title, ...(who ? { assignee: `user:${who.id}` } : {}) })).task;
  const now = async (id: string) => (await a.portal.request<{ task: Task }>(asha.account, "GET", `tasks/${id}`)).task;
  return { t, asha, a, make, now };
}

it.skipIf(off)("two people hand on one task in the same moment: one of them gives it, and the other is told", async () => {
  const { t, a, make, now } = await start(["Asha", "Ben", "Cy", { name: "Vic", role: "viewer" }]);
  const ben = t.of("Ben"), cy = t.of("Cy"), { id } = await make("Poster");
  const pa = await roomOf(a), b = quiet(await ben.mini(BOARD)), pb = await roomOf(b.mini);
  // Ben's Board has not heard of it when he presses, so the Portal turns his down.
  b.hold(true);
  expect(await pa.give("Poster", "Cy")).not.toContain("Vic"); // a viewer cannot take a task
  await pa.says("“Poster” is with Cy now.");
  await pb.give("Poster", "Ben (you)");
  await until("Ben is told", () => pb.problems.length);
  expect(pb.has("is with Ben (you) now")).toBe(false);
  expect((await now(id)).assignee).toBe(`user:${cy.id}`);
}, 90_000);

it.skipIf(off)("Undo leaves a task alone once a teammate handed it on, or finished it", async () => {
  const { t, a, make, now } = await start(["Asha", "Ben", "Cy"]);
  const ben = t.of("Ben"), cy = t.of("Cy"), b = await ben.mini(BOARD), first = await make("Poster"), second = await make("Leaflet");
  const mine = quiet(a), pa = await roomOf(mine.mini);
  await pa.give("Poster", "Ben");
  await pa.says("“Poster” is with Ben now.");
  // Asha's Board has not heard of it when she presses, so the Portal turns the Undo down.
  mine.hold(true);
  await b.portal.request(ben.account, "PATCH", `tasks/${first.id}`, { assignee: `user:${cy.id}`, notes: "Ben's words" });
  await pa.press("Undo");
  await until("the reason", () => pa.problems.length);
  mine.hold(false);
  expect(await now(first.id)).toMatchObject({ assignee: `user:${cy.id}`, notes: "Ben's words" });

  await pa.give("Leaflet", "Ben");
  await pa.says("“Leaflet” is with Ben now.");
  const { board } = await b.portal.request<{ board: { columns: { id: string }[] } }>(ben.account, "GET", `projects/${t.project}/board`);
  await b.portal.request(ben.account, "POST", `tasks/${second.id}/move`, { column: board.columns.at(-1)?.id });
  await pa.says("BenNothing open on this board");
  await pa.press("Undo");
  await pa.says("It is finished now, so it was left as it is.");
  expect(await now(second.id)).toMatchObject({ assignee: `user:${ben.id}`, column: board.columns.at(-1)?.id });
}, 90_000);

it.skipIf(off)("nobody gets a task after they left, and what they had can be handed on", async () => {
  const { t, a, make, now } = await start(["Asha", "Ben", "Cy"]);
  const ben = t.of("Ben"), cy = t.of("Cy"), one = await make("Poster", ben), two = await make("Leaflet", ben);
  const pa = await roomOf(a);
  await pa.press("Ben: 2 open");
  await pa.give("Poster", "Cy");
  await pa.says("“Poster” is with Cy now.");
  await t.admin("DELETE", `/orgs/${t.org}/members/${ben.id}`);
  await pa.press("Undo");
  await until("the reason", () => pa.problems.length);
  expect((await now(one.id)).assignee).toBe(`user:${cy.id}`);
  await pa.says("Poster");
  await until("Ben is no longer listed", () => pa.has("no longer on this board"));
  expect(await pa.give("Leaflet", "Cy")).not.toContain("Ben");
  await until("Cy has it", async () => (await now(two.id)).assignee === `user:${cy.id}`);
}, 90_000);

it.skipIf(off)("a hand-over made offline waits, and leaves the task with whoever a teammate gives it to meanwhile", async () => {
  const { t, asha, a, make } = await start(["Asha", "Ben"]);
  const { id } = await make("Poster"), ben = t.of("Ben"), b = await ben.mini(BOARD);
  const now = async () => (await b.portal.request<{ task: Task }>(ben.account, "GET", `tasks/${id}`)).task;
  const pa = await roomOf(a);
  await asha.offline();
  await pa.give("Poster", "Ben");
  await until("“once you are online”", () => pa.has("“Poster” goes to Ben once you are online."), 40_000);
  await b.portal.request(ben.account, "PATCH", `tasks/${id}`, { assignee: `user:${asha.id}` });
  await asha.online();
  await until("what became of it", () => document.body.textContent?.includes("Changed by someone else while you were offline") && !pa.has("goes to Ben"), 40_000).catch((e: Error) => { throw new Error(`${e.message}\n${document.body.textContent}`); });
  expect((await now()).assignee).toBe(`user:${asha.id}`);
}, 90_000);
