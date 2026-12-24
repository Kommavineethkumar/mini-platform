// @vitest-environment happy-dom
// Three people in one project, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.checkin", BOARD = "dev.mini.teamboard";
type Page = { root: HTMLElement; opened: unknown[]; leave(): Promise<void>; button(name: string | RegExp, scope?: ParentNode): HTMLButtonElement | undefined; press(name: string | RegExp): Promise<void>; says(text: string): Promise<unknown> };
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini): Promise<Page> {
  vi.resetModules();
  const opened: unknown[] = [];
  const ui = new Proxy(mini.ui, { get: (t, k) => k === "openView" ? (o: unknown) => { opened.push(o); } : Reflect.get(t, k) });
  const seen = new Proxy(mini, { get: (t, k) => k === "ui" ? ui : Reflect.get(t, k) });
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini: seen }));
  const [{ render, h }, { act: acting }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await acting(async () => { render(h(App, {}), root); });
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const button = (want: string | RegExp, scope: ParentNode = root) => [...scope.querySelectorAll("button")].find(b => typeof want === "string" ? name(b) === want : want.test(name(b)));
  const page: Page = {
    root, opened, button,
    leave: async () => { await acting(async () => { render(null, root); }); root.remove(); },
    press: async want => { const b = await until(`button ${want}`, () => button(want)); await acting(async () => { b.click(); }); },
    says: text => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
  pages.push(page);
  return page;
}
const write = async (page: Page, text: string) => {
  const box = await until("the reply box", () => page.root.querySelector<HTMLTextAreaElement>(".talk-box textarea"));
  await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await until("Send reply", () => page.button("Send reply")?.disabled === false);
};

it.skipIf(!process.env.MINI_E2E_BINARY)("a reply and a blocker’s task reach the others, a viewer only reads, and two presses make one task", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    await a.portal.request(asha.account, "POST", `projects/${t.project}/updates`, { health: "at_risk", body: "## Completed\nNone\n\n## Up next\n- Ship\n\n## Blockers\n- Vendor access", syncProjectHealth: false });
    await a.portal.request(asha.account, "POST", `projects/${t.project}/updates`, { health: "at_risk", body: "## Completed\nNone\n\n## Up next\n- Ship\n\n## Blockers\n- Waiting on API keys\n- Legal review", syncProjectHealth: false });
    const [pa, pb, pv] = [await pageOf(a), await pageOf(b), await pageOf(v)];
    await pb.says("Waiting on API keys");
    await until("Reply for Ben", () => pb.button("Reply to Asha"));
    await pv.says("Waiting on API keys");

    await pb.press("Reply to Asha");
    await write(pb, "I can ask Dana today");
    await pb.press("Send reply");
    // Asha sees it arrive, marked in words, and it is no longer new once she has opened it.
    await pa.says("1 reply, 1 new");
    await pa.press("1 reply, 1 new");
    await pa.says("I can ask Dana today");
    expect(pa.root.querySelector(".talk-by strong")?.textContent).toBe("Ben");
    await until("read", () => pa.button("1 reply"));
    expect(pa.button("Delete your reply")).toBeUndefined();
    await pv.press(/^1 reply/);
    await pv.says("view only");
    expect(pv.button("Reply to Asha")).toBeUndefined();
    expect(pv.button("Make a task")).toBeUndefined();

    // Ben takes it back and puts it back again; it keeps its time.
    await pb.press("Delete your reply");
    await until("gone for Asha", () => !pa.root.textContent?.includes("I can ask Dana today"));
    await pb.press("Undo");
    await pa.says("I can ask Dana today");

    // Asha picks one of the two blockers, and everyone gets the link to its task.
    await pa.press("Make a task");
    const item = await until("the blocker", () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(m => m.textContent?.includes("API keys")));
    await act(async () => { item.click(); });
    for (const p of [pa, pb, pv]) await p.says("Task: Waiting on API keys");
    const board = await a.portal.request<{ tasks: { id: string; title: string; notes?: string }[] }>(asha.account, "GET", `projects/${t.project}/board`);
    const made = board.tasks.filter(x => x.title === "Waiting on API keys");
    expect(made).toHaveLength(1);
    await pv.press("Task: Waiting on API keys");
    expect(pv.opened).toEqual([{ app: BOARD, view: "main", params: { task: made[0]?.id } }]);

    // The other blocker is already a task: it is linked and not made again.
    await b.portal.request(ben.account, "POST", `projects/${t.project}/tasks`, { title: "Legal review" });
    await pb.press(/^Make a task from “Legal review”/);
    await pa.says("Task: Legal review");
    const after = await a.portal.request<{ tasks: { title: string }[] }>(asha.account, "GET", `projects/${t.project}/board`);
    expect(after.tasks.map(x => x.title).sort()).toEqual(["Legal review", "Waiting on API keys"]);

    // Asha and Ben press for the same blocker in the same moment: one task, and both see it.
    const name = /^Make a task from “Vendor access”/;
    const both = [await until("Asha’s button", () => pa.button(name)), await until("Ben’s button", () => pb.button(name))];
    for (const x of both) x.click();
    for (const p of [pa, pb, pv]) await p.says("Task: Vendor access");
    await new Promise(r => setTimeout(r, 1500));
    const raced = await a.portal.request<{ tasks: { title: string }[] }>(asha.account, "GET", `projects/${t.project}/board`);
    expect(raced.tasks.filter(x => x.title === "Vendor access")).toHaveLength(1);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
