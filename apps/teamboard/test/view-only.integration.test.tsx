// @vitest-environment happy-dom
// The request forms and the More menu as somebody who may only look, with real people on one Portal: Vic is a viewer and Gus a guest of
// the organisation who was given the project. Each is told why they cannot send, and a guest is not offered to share the board, which
// the Portal refuses them. Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts).
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import type { FormEntry } from "../src/forms";
import { team, until } from "../../../tools/e2e/two-people";

const BOARD = "dev.mini.teamboard", ID = "form.design-1";
document.hasFocus = () => true;
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });
type Team = Awaited<ReturnType<typeof team>>;
type Someone = ReturnType<Team["of"]>;

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  const problems: string[] = [];
  const ui = new Proxy(mini.ui, { get: (t, k) => k === "openView" ? () => {} : k === "toastError" ? (x: string) => { problems.push(x); } : Reflect.get(t, k) });
  const seen = new Proxy(mini, { get: (t, k) => k === "ui" ? ui : Reflect.get(t, k) });
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini: seen }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  let there = true;
  const close = async () => { if (!there) return; there = false; await act(async () => { render(null, root); }); root.remove(); };
  leave.push(close);
  const name = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const button = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]"), ...root.querySelectorAll<HTMLButtonElement>("button")].filter((b) => (name(b) === want || (b.matches(".rf-list button, [role=menuitem], .work-row") && name(b).startsWith(want))) && !b.disabled).at(-1);
  const why = (e: Error) => { throw new Error(`${e.message}\n${root.textContent}\n${problems.join("\n")}`); };
  const card = (title: string) => [...root.querySelectorAll<HTMLElement>("[data-task]")].find((c) => c.querySelector(".t-title")?.textContent === title);
  const page = {
    problems, close, button, card,
    press: async (want: string) => { const b = await until(want, () => button(want)).catch(why); await act(async () => { b.click(); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text), 30_000).catch(why),
  };
  return page;
}
const form = (by: Someone): FormEntry => ({ v: 1, name: "Design request", asks: [{ id: "q1", kind: "line", label: "What do you need?", need: true }], by: { id: by.id, name: by.name }, at: 5 });

it.skipIf(!process.env.MINI_E2E_BINARY)("tells a viewer and a guest why they cannot send a request, and offers a guest no sharing", async () => {
  const t = await team({ people: ["Ben", { name: "Gus", role: "guest" }, { name: "Vic", role: "viewer" }], apps: [BOARD], project: "Launch" });
  leave.push(() => t.end());
  const ben = t.of("Ben"), b = await ben.mini(BOARD);
  await (await b.collab.room<FormEntry>("board.forms")).update(ID, form(ben));
  await b.portal.request(ben.account, "POST", `projects/${t.project}/tasks`, { title: "Fair poster" });
  for (const name of ["Vic", "Gus"]) {
    const p = await pageOf(await t.of(name).mini(BOARD));
    await until("the task", () => p.card("Fair poster"));
    await p.press("More");
    await until("the menu", () => p.button("Request forms"));
    expect(!!p.button("Share snapshot")).toBe(name === "Vic");
    await p.press("Request forms");
    await p.says("You can view this board but not add to it, so you cannot send a request here yet.");
    await p.press("Design request");
    await p.says("What do you need?");
    expect(p.button("Send request")).toBeUndefined();
    expect(p.button("Send")).toBeUndefined();
    expect(p.problems).toEqual([]);
    await p.close();
  }
}, 90_000);
