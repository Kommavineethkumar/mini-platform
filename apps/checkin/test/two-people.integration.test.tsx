// @vitest-environment happy-dom
// Three people in one project, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { key } from "../src/service";
import { ROOM, saidKey, type SignValue } from "../src/signoffs";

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

it.skipIf(!process.env.MINI_E2E_BINARY)("a release checklist is one list for everyone: adding and signing at once lose nothing, and only the signer takes it back", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const { milestone }: { milestone: { id: string } } = await t.admin("POST", `/projects/${t.project}/milestones`, { title: "Beta" });
    const { board } = await a.portal.request<{ board: { columns: { id: string }[] } }>(asha.account, "GET", `projects/${t.project}/board`);
    await t.admin("POST", `/projects/${t.project}/tasks`, { title: "Ship it", milestoneId: milestone.id, column: board.columns.at(-1)?.id });
    // What Asha had ticked for herself before is hers until she shares it.
    const own = key(asha.context, `signoffs:${milestone.id}`);
    await a.cap("storage.kv", "set", { key: own, value: [{ id: "x", title: "Security review", reviewedAt: 5, reviewer: "Asha" }] });

    const pages3 = [await pageOf(a), await pageOf(b), await pageOf(v)] as const, [pa, pb, pv] = pages3;
    for (const p of pages3) { const tab = await until("Release gates", () => [...p.root.querySelectorAll<HTMLElement>(".viewbar [role=radio], .viewbar button, .viewbar [role=tab]")].find(x => x.textContent?.trim() === "Release gates")); await act(async () => { tab.click(); }); }
    await pa.says("Nothing to sign yet. Add what has to be checked");
    await pa.says("kept only on this computer: “Security review”");
    await pv.says("Your access to this project is view only");
    expect(pb.root.textContent).not.toContain("Security review");

    // Both add a line in the same moment: both lines are there for all three.
    const add = async (p: Page, title: string) => {
      const field = await until("the field", () => p.root.querySelector<HTMLInputElement>('input[placeholder="QA smoke pass"]'));
      await act(async () => { field.value = title; field.dispatchEvent(new Event("input", { bubbles: true })); });
      return until("Add", () => { const x = p.button("Add to the checklist"); return x && !x.disabled ? x : undefined; });
    };
    const both = [await add(pa, "QA pass"), await add(pb, "Docs")];
    for (const x of both) x.click();
    for (const p of pages3) for (const title of ["QA pass", "Docs"]) await until(title, () => [...p.root.querySelectorAll(".sign-title")].some(x => x.textContent === title));

    // Both sign the same line in the same moment: two sign-offs, each with its own name.
    const line = (p: Page, title: string) => [...p.root.querySelectorAll<HTMLElement>(".sign-line")].find(l => l.querySelector(".sign-title")?.textContent === title);
    const sign = [await until("Asha’s button", () => pa.button("Sign off “QA pass”")), await until("Ben’s button", () => pb.button("Sign off “QA pass”"))];
    for (const x of sign) x.click();
    await until("both names for Vic", () => /Asha signed/.test(line(pv, "QA pass")?.textContent ?? "") && /Ben signed/.test(line(pv, "QA pass")?.textContent ?? ""));
    expect(line(pv, "QA pass")?.querySelector("button")).toBeNull();
    for (const p of pages3) { await p.says("1 / 2 lines signed"); await p.says("Not ready"); }
    await pb.press("Sign off “Docs”");
    for (const p of pages3) await p.says("Ready for release");
    expect((await asha.action("checkin.widget.latest.v1")).items.at(-1)).toEqual({ title: "Beta", subtitle: "Ready when you last looked" });

    // Ben takes back his own; Asha's stays, so the line is still signed. Then the words change and hers no longer counts.
    await pb.press("Take back your word on “QA pass”");
    await until("only Asha", () => !/Ben signed/.test(line(pa, "QA pass")?.textContent ?? "") && /You signed/.test(line(pa, "QA pass")?.textContent ?? ""));
    await pb.press("More for “QA pass”");
    const rename = await until("the menu", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(m => m.textContent === "Change the words"));
    await act(async () => { rename.click(); });
    const box = await until("the words", () => pb.root.querySelector<HTMLInputElement>(".sign-write input"));
    await act(async () => { box.value = "QA and load test"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await pb.press("Save");
    await pa.says("You signed when it read “QA pass”");
    await pv.says("Asha signed when it read “QA pass”");
    for (const p of pages3) await p.says("Not ready");

    // Asha shares what she had kept: the words go, her tick does not.
    await pa.press("Share it with the project");
    await pb.says("Security review");
    expect(line(pb, "Security review")?.textContent).toContain("Waiting for a sign-off");
    // Nobody's page takes a sign-off written in someone else's name.
    const room = await b.collab.room<SignValue>(ROOM, { scope: "team" });
    const docs = await until("the line", () => room.entries().find(e => e.value.kind === "line" && e.value.title === "Security review"));
    await room.update(saidKey(docs.id, asha.id), { kind: "said", on: milestone.id, line: docs.id, words: "Security review", name: "Asha", say: "signed" });
    await room.remove((await until("Docs", () => room.entries().find(e => e.value.kind === "line" && e.value.title === "Docs"))).id);
    await until("the later change", () => !line(pv, "Docs"));
    expect(line(pv, "Security review")?.textContent).not.toContain("signed");
    room.close();
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
