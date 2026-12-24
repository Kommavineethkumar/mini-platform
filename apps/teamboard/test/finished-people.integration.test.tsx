// @vitest-environment happy-dom
// Three people on one shared board, each with their own Mini and one Portal between them: tools/e2e/two-people.ts.
import { afterEach, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import type { Mini } from "@mini/sdk";
import type { OrgNotification } from "@mini/types";
import type { Comment, Task } from "../src/core";
import { team, until } from "../../../tools/e2e/two-people";

const BOARD = "dev.mini.teamboard";
document.hasFocus = () => true;
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  const ui = new Proxy(mini.ui, { get: (t, k) => k === "openView" ? () => {} : Reflect.get(t, k) });
  const seen = new Proxy(mini, { get: (t, k) => k === "ui" ? ui : Reflect.get(t, k) });
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini: seen }));
  const [{ render, h }, { act: acting }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await acting(async () => { render(h(App, {}), root); });
  leave.push(async () => { await acting(async () => { render(null, root); }); root.remove(); });
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const button = (want: string) => [...root.querySelectorAll("button")].find(b => name(b) === want);
  const card = (title: string) => [...root.querySelectorAll<HTMLElement>("[data-task]")].find(c => c.querySelector(".t-title")?.textContent === title);
  return {
    root, button, card,
    press: async (want: string) => { const b = await until(`button ${want}`, () => button(want)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }); await acting(async () => { b.click(); }); },
    open: async (title: string) => { const c = await until(title, () => card(title)); await acting(async () => { c.click(); }); await until("the sheet", () => root.querySelector("#ts-col")); },
    write: async (into: string, text: string) => {
      const box = await until(into, () => root.querySelector<HTMLInputElement>(into));
      await acting(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
    },
    key: async (title: string, key: string) => { const c = await until(title, () => card(title)); await acting(async () => { c.focus(); c.dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true, cancelable: true })); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a question reaches who has the blocker, and those who wait are told what was done", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cy"], apps: [BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cy = t.of("Cy");
    const [a, b, c] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD), cy.mini(BOARD)]);
    const make = async (m: Mini, account: string, body: object) => (await m.portal.request<{ task: Task }>(account, "POST", `projects/${t.project}/tasks`, body)).task;
    const keys = await make(b, ben.account, { title: "API keys", assignee: `user:${asha.id}` });
    const page = await make(c, cy.account, { title: "Launch page", assignee: `user:${cy.id}` });
    await c.portal.request(cy.account, "POST", `tasks/${page.id}/dependencies`, { dependsOnTaskId: keys.id });
    const comments = async () => (await a.portal.request<{ comments: Comment[] }>(asha.account, "GET", `tasks/${keys.id}/comments`)).comments;
    const told = async (m: Mini, account: string, start: string) => (await m.portal.request<{ notifications: OrgNotification[] }>(account, "GET", `orgs/${t.org}/notifications`)).notifications.filter(n => n.title === "API keys" && n.body.includes(start)).length;

    const pc = await pageOf(c);
    await pc.open("Launch page");
    await pc.says("Asha has it");
    await pc.press("Ask Asha about API keys");
    await pc.write(".dep-ask-form input", "Are they ready today?");
    await pc.press("Send to Asha");
    await pc.says("Asked Asha");
    expect((await comments()).map(x => x.body)).toEqual([`@{${asha.id}} Are they ready today?\nAsked about: Launch page`]);
    await until("Asha to be told", async () => await told(a, asha.account, "Are they ready today?") === 1);
    expect(await told(b, ben.account, "Are they ready today?")).toBe(0);
    await pc.press("Close");

    const pa = await pageOf(a);
    await pa.open("API keys");
    await pa.says("Waiting on this");
    await pa.says("Cy has it");
    await pa.press("Close");
    const columns = (await a.portal.request<{ board: { columns: { id: string }[] } }>(asha.account, "GET", `projects/${t.project}/board`)).board.columns;
    for (let i = 1; i < columns.length; i++) {
      await pa.key("API keys", "ArrowRight");
      await until(`column ${i}`, async () => (await a.portal.request<{ task: Task }>(asha.account, "GET", `tasks/${keys.id}`)).task.column === columns[i]?.id);
      await act(async () => { await new Promise(r => setTimeout(r, 150)); });
    }
    await until("the offer", () => pa.root.querySelector('[aria-label="Finished. Tell Ben and Cy?"]'));
    await pa.write(".done-tell input", "They are in the vault.");
    await pa.press("Tell them");
    await pa.says("Told Ben and Cy");
    expect((await comments()).at(-1)?.body).toBe(`Finished. @{${ben.id}} @{${cy.id}}\nThey are in the vault.`);
    for (const [m, who] of [[b, ben], [c, cy]] as const) await until(`${who.name} to be told`, async () => await told(m, who.account, "They are in the vault.") === 1);

    // Cy sees the blocker finished and what was done, without asking.
    await until("the change to arrive", () => pc.card("API keys")?.closest(".col")?.classList.contains("completed"));
    await pc.open("API keys");
    await until("what was done", () => pc.root.querySelector(".done-note")?.textContent?.includes("They are in the vault."));

    // Asha finishes another; Ben takes it back at the same moment, and the offer goes with it.
    const extra = await make(b, ben.account, { title: "Logo", column: columns.at(-2)?.id });
    await until("the new card", () => pa.card("Logo"));
    await pa.key("Logo", "ArrowRight");
    await until("the second offer", () => pa.root.querySelector('[aria-label="Finished. Tell Ben?"]'));
    await b.portal.request(ben.account, "PATCH", `tasks/${extra.id}`, { column: columns[0]?.id });
    await until("the offer to go", () => !pa.root.querySelector(".done-tell"));
  } finally { for (const l of leave.splice(0)) await l(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("unread comments, a review that is asked for, and an approval that comes back with its reason", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben"], apps: [BOARD], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [a, b] = await Promise.all([asha.mini(BOARD), ben.mini(BOARD)]);
    const task = (await a.portal.request<{ task: Task }>(asha.account, "POST", `projects/${t.project}/tasks`, { title: "Launch page", column: "doing", assignee: `user:${ben.id}` })).task;
    const comment = (m: Mini, account: string, body: string) => m.portal.request(account, "POST", `tasks/${task.id}/comments`, { body });
    const told = async (m: Mini, account: string, words: string) => (await m.portal.request<{ notifications: OrgNotification[] }>(account, "GET", `orgs/${t.org}/notifications`)).notifications.some(n => n.body.includes(words));
    await comment(a, asha.account, "From before");

    const pb = await pageOf(b);
    const news = () => pb.card("Launch page")?.querySelector(".new-cm")?.textContent;
    await until("the card", () => pb.card("Launch page")?.textContent?.includes("1 comment"));
    await until("the first visit to be kept", async () => (await b.kv.list("teamboard.read.")).length === 1);
    expect(news()).toBeUndefined();
    await comment(b, ben.account, "Mine, written elsewhere");
    await comment(a, asha.account, "Is the third region in?");
    await until("one new comment", () => news() === "1 new comment");
    await pb.open("Launch page");
    await until("the line", () => pb.root.querySelector(".cm-line + .cm")?.textContent?.includes("Is the third region in?"));
    await until("the mark to go", () => news() === undefined);
    await pb.press("Close");

    await pb.key("Launch page", "ArrowRight");
    await until("the review offer", () => pb.root.querySelector('[aria-label="Ready for review. Tell Asha?"]'));
    await pb.write(".done-tell input", "Only the last paragraph.");
    await pb.press("Tell them");
    await pb.says("Told Asha");
    await until("Asha to be told", () => told(a, asha.account, "Only the last paragraph."));

    await b.portal.request(ben.account, "PATCH", `tasks/${task.id}`, { risk: "high" });
    await until("the risk to show", () => pb.card("Launch page")?.textContent?.includes("High risk"));
    await pb.open("Launch page");
    await pb.write(".ap input", "The price in step 2");
    await pb.press("Request approval");
    await pb.says("What to check: The price in step 2");

    const pa = await pageOf(a);
    await pa.open("Launch page");
    await pa.says("What to check: The price in step 2");
    await pa.press("Send back");
    await pa.says("Ben is told, and everyone on the board can read your reason.");
    await pa.write(".ap input", "The price is from last year");
    await until("the reason to be taken", () => !pa.button("Send back")?.disabled);
    await pa.press("Send back");
    await pa.says("Why it came back: The price is from last year");
    await until("Ben to be told", () => told(b, ben.account, "The price is from last year"));
    await until("Ben's own sheet to say so", () => pb.root.textContent?.includes("Why it came back: The price is from last year"));
  } finally { for (const l of leave.splice(0)) await l(); await t.end(); }
}, 90_000);
