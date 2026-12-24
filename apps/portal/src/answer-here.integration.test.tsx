// @vitest-environment happy-dom
// Three people, each with their own Mini, and one Portal between them (tools/e2e/two-people.ts): what one answers in a row of
// Needs you is what the other is told.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import type { OrgNotification } from "@mini/types";
import { askHowBody, handoverBody, movedBody } from "@mini/briefs/handover";
import type { Session } from "./session";
import { team, until } from "../../../tools/e2e/two-people";

type Page = { root: HTMLElement; says(text: string): Promise<unknown>; press(name: string): Promise<void>; type(text: string): Promise<void>; names(): string[]; leave(): Promise<void> };
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** Portal's Needs you as one person: a fresh copy of its modules over that person's real `mini`. */
async function needsYou(mini: Mini, account: string): Promise<Page> {
  vi.resetModules();
  vi.doMock("@mini/sdk", async original => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act: acting }, { CollaborationInbox }, { SessionProvider }, { setAccount }] = await Promise.all([
    import("preact"), import("preact/test-utils"), import("./sections/CollaborationInbox"), import("./session"), import("./portal")]);
  setAccount(account);
  const me = await mini.portal.request<Session["me"]>(account, "GET", "/me"), org = me.orgs[0], noop = async () => {};
  if (!org) throw new Error("no organisation");
  const session = { account, me, org, role: org.role, isAdmin: false, seesAdmin: false, isOperator: false, portalHost: "h", people: [], nameOf: () => "Someone",
    badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, nav: { section: "home", params: {} }, go: () => {}, switchOrg: () => {}, reloadMe: noop, reloadOrg: noop,
    reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0 } as unknown as Session;
  const root = document.body.appendChild(document.createElement("div"));
  await acting(async () => { render(h(SessionProvider, { session, children: h(CollaborationInbox, {}) }), root); });
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const names = () => [...root.querySelectorAll("button")].map(name);
  const page: Page = {
    root, names,
    says: text => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
    press: async want => {
      const b = await until(`button ${want}`, () => [...root.querySelectorAll("button")].find(x => (name(x) === want || x.textContent === want) && !x.disabled)).catch(e => { throw new Error(`${e.message}\n${names().join(" | ")}`); });
      await acting(async () => { b.click(); });
    },
    type: async text => {
      const box = await until("the box", () => root.querySelector<HTMLInputElement>(".pt-answer input:not(:disabled)"));
      await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
    },
    leave: async () => { await acting(async () => { render(null, root); }); root.remove(); },
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("answers in the row reach the person who asked, and a viewer gets no answer to press", async () => {
  const APP = "dev.mini.portal";
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    await t.admin("POST", `/projects/${t.project}/members`, { userId: asha.id, role: "manager" });
    // biome-ignore lint/suspicious/noExplicitAny: Portal answers, read field by field
    const as = (m: Mini, account: string) => (method: string, path: string, body?: unknown) => m.portal.request<any>(account, method, path, body);
    const A = as(a, asha.account), B = as(b, ben.account);
    const inbox = async (ask: typeof A): Promise<OrgNotification[]> => (await ask("GET", `/orgs/${t.org}/notifications`)).notifications;

    // Asha hands Ben a task with a note; Ben sees the note in the row and says he has it, and Asha is told.
    const task = (await A("POST", `/projects/${t.project}/tasks`, { title: "Launch page", assignee: `user:${ben.id}` })).task;
    const note = (await A("POST", `/tasks/${task.id}/comments`, { body: handoverBody(ben.id, { stands: "Draft is written", next: "Check the prices" }) })).comment;
    await A("POST", `/tasks/${task.id}/comments`, { body: `Fyi @{${vic.id}}` });
    let page = await needsYou(b, ben.account);
    await page.says("Draft is written");
    await page.says("“I have this” tells Asha.");
    await page.press("I have this");
    await page.says("You have this");
    const comments = async () => (await A("GET", `/tasks/${task.id}/comments`)).comments;
    expect((await comments()).at(-1)).toMatchObject({ body: `I have this. @{${asha.id}}`, author: { id: ben.id }, thread: { parentId: note.id } });
    await page.leave(); pages.length = 0;

    page = await needsYou(v, vic.account);
    await page.says("Fyi @Vic");
    expect(page.names()).toEqual(["Open thread"]);
    await page.leave(); pages.length = 0;

    // Asha answers Ben's comment from her row.
    page = await needsYou(a, asha.account);
    await page.press("Reply to Ben in Launch page");
    await page.says("Ben is told.");
    await page.type("Thank you");
    await page.press("Send reply");
    await page.says("Replied");
    expect((await comments()).filter((c: { body: string }) => c.body === `@{${ben.id}} Thank you`)).toHaveLength(1);
    expect((await inbox(B)).some(n => n.kind === "task" && n.body.endsWith("Thank you") && !n.readAt)).toBe(true);
    await page.leave(); pages.length = 0;

    // She asks how it is going. Ben moves the date; the Portal refuses his first try, since she changed it while he was choosing.
    await A("PATCH", `/tasks/${task.id}`, { due: "2099-01-05" });
    await A("POST", `/tasks/${task.id}/comments`, { body: askHowBody(ben.id) });
    page = await needsYou(b, ben.account);
    await page.press("Need more time…");
    await page.type("2099-01-09");
    await A("PATCH", `/tasks/${task.id}`, { due: "2099-01-06" });
    await page.press("Move it and tell Asha");
    await page.says("It is Tuesday 6 January now, and Asha was not told.");
    await page.press("Move it and tell Asha");
    await page.says("Told Asha");
    expect((await A("GET", `/tasks/${task.id}`)).task.due).toBe("2099-01-09");
    const { board, tasks: all } = await A("GET", `/projects/${t.project}/board`), columnOf = board.columns.find((c: { id: string }) => c.id === all.find((x: { id: string }) => x.id === task.id).column).name;
    const moved = movedBody(asha.id, "2099-01-06", "2099-01-09", columnOf);
    expect((await comments()).at(-1)).toMatchObject({ body: moved, author: { id: ben.id } });
    expect((await inbox(A)).some(n => n.kind === "task" && n.body === moved && !n.readAt)).toBe(true);
    await page.leave(); pages.length = 0;

    // A message that mentions her is answered in its conversation.
    const channel = (await B("POST", `/orgs/${t.org}/conversations`, { kind: "channel", title: "launch", members: [`user:${asha.id}`], scope: { kind: "project", id: t.project } })).conversation;
    const asked = (await B("POST", `/orgs/${t.org}/conversations/${channel.id}/messages`, { body: `@{user:${asha.id}} which day?` })).message;
    page = await needsYou(a, asha.account);
    await page.press("Reply to Ben in launch");
    await page.says("Everyone in launch can read it.");
    await page.type("Thursday");
    await page.press("Send reply");
    await page.says("Replied");
    expect((await B("GET", `/orgs/${t.org}/conversations/${channel.id}/messages`)).messages.at(-1)).toMatchObject({ body: "Thursday", replyTo: asked.id, from: `user:${asha.id}` });
    await page.leave(); pages.length = 0;

    // Ben asks for approval; the task changes under Asha, so she reads it again and sends it back with a reason that reaches him.
    const risky = (await B("POST", `/projects/${t.project}/tasks`, { title: "Send the mail", notes: "To everyone", risk: "high" })).task;
    await B("POST", `/tasks/${risky.id}/request-approval`, {});
    page = await needsYou(a, asha.account);
    await page.press("Review what Ben asks");
    await page.says("To everyone");
    await page.says("Asked by Ben");
    await B("PATCH", `/tasks/${risky.id}`, { due: "2030-01-15" });
    await page.press("Approve");
    await page.says("This task changed after you opened it, so nothing was recorded.");
    // What she decides on next is the task as it is now, so it must be there before she presses.
    await page.says("Due 2030-01-15");
    await page.press("Send back");
    await page.says("Ben is told, and everyone on the board can read your reason.");
    await page.type("Only to customers, please");
    await page.press("Send back");
    await page.says("Sent back");
    const after = await B("GET", `/tasks/${risky.id}`);
    expect(after.task).toMatchObject({ approvalStatus: "rejected", approvedBy: asha.id });
    expect(after.comments).toMatchObject([{ body: `Sent back. @{${ben.id}}\nOnly to customers, please` }]);
    expect((await inbox(B)).some(n => n.kind === "task" && n.taskId === risky.id && !n.readAt)).toBe(true);
    // Decided: it leaves her list once the row has said so.
    await until("the row to go", () => !page.root.textContent?.includes("Send the mail"));
  } finally { await t.end(); }
}, 120_000);
