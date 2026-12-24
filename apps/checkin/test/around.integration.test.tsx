// @vitest-environment happy-dom
// What moves between two people reaches their check-ins, over one real Portal: tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { finishedBody, handoverBody } from "@mini/briefs/handover";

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

type Method = "GET" | "POST" | "PATCH";
interface Board { board: { columns: { id: string }[] }; tasks: { id: string; title: string }[]; people: { id: string; name: string }[] }
const box = (p: Page, label: string) => until(label, () => [...p.root.querySelectorAll("label")].find(l => l.textContent?.trim().startsWith(label))?.parentElement?.querySelector("textarea"));
const update = (blockers: string) => ({ health: "at_risk", body: `## Completed\nNone\n\n## Up next\n- Ship\n\n## Blockers\n${blockers}`, syncProjectHealth: false });

it.skipIf(!process.env.MINI_E2E_BINARY)("a blocker that names Ben waits for him until he answers, its task says where it stands, and Asha’s next draft knows what she handed over", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const by = { a: <T = unknown>(method: Method, path: string, sent?: unknown) => a.portal.request<T>(asha.account, method, path, sent), b: (method: Method, path: string, sent?: unknown) => b.portal.request(ben.account, method, path, sent) };
    await by.a("POST", `projects/${t.project}/updates`, update("- Waiting for Ben: the logo"));
    const [pa, pb, pv] = [await pageOf(a), await pageOf(b), await pageOf(v)];

    await pb.says("Waiting for you");
    await pb.press("I am on it");
    for (const p of [pa, pb, pv]) await until("the reply", () => p.button(/^1 reply/));
    await until("no card", () => !pb.root.querySelector(".waiting-card"));
    for (const p of [pa, pv]) expect(p.root.querySelector(".waiting-card")).toBeNull();

    // The blocker becomes a task; Ben has it and finishes it, and Asha is told to take it off her list.
    await pa.press(/^Make a task from/);
    for (const p of [pa, pb, pv]) await until("where it stands", () => p.root.querySelector(".task-stands"));
    const { board, tasks, people } = await by.a<Board>("GET", `projects/${t.project}/board`);
    const id = (name: string): string => people.find(p => p.name === name)?.id ?? "", last = board.columns.at(-1)?.id, logo = tasks.find(x => x.title.includes("logo"))?.id;
    await by.a("PATCH", `tasks/${logo}`, { assignee: `user:${id("Ben")}` });
    await by.b("POST", `tasks/${logo}/move`, { column: last });
    await pa.leave(); pages.splice(pages.indexOf(pa), 1);
    const again = await pageOf(a);
    await again.says("Done: remove it from your next check-in");

    // Since that check-in Asha finished one task with a word about it, and handed one to Ben that her own work waits for.
    const make = async (title: string) => (await by.a<{ task: { id: string } }>("POST", `projects/${t.project}/tasks`, { title, assignee: `user:${id("Asha")}` })).task;
    const copy = await make("Write the copy"), images = await make("Pick images"), page = await make("Launch page");
    await by.a("POST", `tasks/${copy.id}/move`, { column: last });
    await by.a("POST", `tasks/${copy.id}/comments`, { body: finishedBody([id("Ben")], "It is in the shared folder") });
    await by.a("PATCH", `tasks/${images.id}`, { assignee: `user:${id("Ben")}` });
    await by.a("POST", `tasks/${images.id}/comments`, { body: handoverBody(id("Ben"), { next: "Three will do" }) });
    await by.a("POST", `tasks/${page.id}/dependencies`, { dependsOnTaskId: images.id });
    await again.press("Draft from my tasks");
    await again.press("Add 3 lines");
    expect((await box(again, "Completed")).value.split("\n").sort()).toEqual(["- Handed Pick images to Ben", "- Write the copy: It is in the shared folder"]);
    expect((await box(again, "Blockers")).value).toContain("- Waiting for Ben: Pick images");
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
