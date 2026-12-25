// @vitest-environment happy-dom
// Two people and a viewer, each with their own Mini, and one Portal between them (tools/e2e/two-people.ts): what one sends or
// offers is what the other finds in Needs you, and the answer goes back.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import type { Session } from "./session";
import { team, until } from "../../../tools/e2e/two-people";

type Page = { root: HTMLElement; says(text: string): Promise<unknown>; press(name: string): Promise<void>; has(name: string): boolean; choose(name: string): Promise<void>; type(text: string): Promise<void>; leave(): Promise<void> };
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** One part of Portal as one person: a fresh copy of its modules over that person's real `mini`, with the nav working. */
async function portal(mini: Mini, account: string, start: { section: string; params?: Record<string, string>; send?: { id: string; title: string; projectId: string } }): Promise<Page> {
  vi.resetModules();
  vi.doMock("@mini/sdk", async original => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { useState }, inbox, requests, messages, { SendTo }, { SessionProvider }, { setAccount }, { WaitingProvider }, { ToastHost }] = await Promise.all([
    import("preact"), import("preact/test-utils"), import("preact/hooks"), import("./sections/CollaborationInbox"), import("./sections/MyRequests"), import("./sections/Messages"),
    import("./sections/SendTo"), import("./session"), import("./portal"), import("./waiting"), import("./kitx")]);
  setAccount(account);
  const me = await mini.portal.request<Session["me"]>(account, "GET", "/me"), org = me.orgs[0], noop = async () => {};
  if (!org) throw new Error("no organisation");
  const App = () => {
    const [nav, go] = useState<{ section: string; params: Record<string, string> }>({ section: start.section, params: start.params ?? {} });
    const session = { account, me, org, role: org.role, isAdmin: false, seesAdmin: false, isOperator: false, portalHost: "h", people: [], nameOf: () => "Someone",
      badges: { approvals: 0, catalog: 0, devices: 0, members: 0, invited: 0 }, nav, go: (section: string, params = {}) => go({ section, params }), switchOrg: () => {}, reloadMe: noop, reloadOrg: noop,
      reloadPeople: noop, refreshBadges: noop, liveOn: true, liveAt: 0 } as unknown as Session;
    const View = nav.section === "messages" ? messages.Messages : nav.section === "requests" ? requests.MyRequests : inbox.CollaborationInbox;
    return h(SessionProvider, { session, children: h(WaitingProvider, null, start.send && nav.section === start.section ? h(SendTo, { item: { kind: "shared", ...start.send }, onClose: () => {} }) : h(View, {}), h(ToastHost, null)) });
  };
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  const name = (b: Element) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim();
  const find = (want: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find(b => name(b) === want && !b.disabled);
  const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); };
  const page: Page = {
    root, has: want => !!find(want),
    says: text => until(`“${text}”`, () => document.body.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${document.body.textContent}`); }),
    press: async want => { await click(await until(`button ${want}`, () => find(want)).catch(e => { throw new Error(`${e.message}\n${[...document.querySelectorAll("button")].map(name).join(" | ")}`); })); },
    choose: async want => {
      await click(await until("the list of people", () => document.querySelector<HTMLElement>(".mini-listbox")));
      await click(await until(want, () => [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(o => o.querySelector(".t")?.textContent === want)));
    },
    type: async text => { const t = await until("the note", () => document.querySelector("textarea")); await act(async () => { t.value = text; t.dispatchEvent(new Event("input", { bubbles: true })); }); },
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); document.body.innerHTML = ""; },
  };
  pages.push(page);
  return page;
}
const over = async () => { for (const p of pages.splice(0)) await p.leave(); };

it.skipIf(!process.env.MINI_E2E_BINARY)("sends a shared item to a teammate who takes it, and an offered run and its answer reach the other side", async () => {
  const APP = "dev.mini.portal";
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b] = await Promise.all([asha.mini(APP), ben.mini(APP)]);
    // biome-ignore lint/suspicious/noExplicitAny: Portal answers, read field by field
    const A = (method: string, path: string, body?: unknown) => a.portal.request<any>(asha.account, method, path, body);
    const snap = (await A("POST", `/orgs/${t.org}/snapshots`, { kind: "note", title: "Launch prices", content: "9", projectId: t.project })).snapshot;

    let page = await portal(a, asha.account, { section: "shared", send: { id: snap.id, title: snap.title, projectId: t.project ?? "" } });
    await page.choose("Ben");
    await page.type("Check row two");
    await page.press("Send to Ben");
    await page.says("Sent to Ben");
    await over();

    // Ben finds it where he looks first, opens the conversation and takes it. The reference is not shown as text.
    page = await portal(b, ben.account, { section: "home" });
    await page.says("Asha sent you a direct message");
    await page.says("Here is the shared item “Launch prices”.");
    await page.says("Check row two");
    expect(document.body.textContent).not.toContain("mini-item:");
    await page.press("Open message from Asha in a message");
    await page.says("Check row two");
    expect(document.body.textContent).not.toContain("mini-item:");
    expect(page.has("Open shared item")).toBe(true);
    await page.press("Got it");
    await page.says("You have this");
    expect(page.has("Got it")).toBe(false);
    await over();

    page = await portal(a, asha.account, { section: "home" });
    await page.says("Ben sent you a direct message");
    await page.press("Open message from Ben in a message");
    await page.says("Ben has this");
    await until("the conversation to be read", async () => (await A("GET", `/orgs/${t.org}/conversations`)).conversations.every((c: { unread: number }) => !c.unread));
    await over();

    // A run: offered by Asha, found and accepted by Ben, and Asha is told once.
    await A("POST", `/orgs/${t.org}/handoffs`, { projectId: t.project, runId: "run_1", toUserId: ben.id,
      summary: { task: "Compare price pages", completedSteps: [], evidence: [], decision: { question: "Which price?", options: ["Old", "New"] }, nextSteps: [], localOnlySteps: [] } });
    page = await portal(b, ben.account, { section: "home" });
    await page.press("Review the run Asha offers: Compare price pages");
    await page.says("Which price?");
    await page.says("Handed-over work (1)");
    await page.press("Accept handoff");
    await page.says("Portal recorded the handoff.");
    await until("the count to go", () => !document.body.textContent?.includes("Handed-over work (1)"));
    await over();

    page = await portal(a, asha.account, { section: "home" });
    await page.says("Ben accepted your run Compare price pages");
    await page.press("Mark as read: Ben accepted your run Compare price pages");
    await until("the kept answer", async () => (await a.kv.list("portal.offers.seen.")).length);
    await over();
    page = await portal(a, asha.account, { section: "home" });
    // The message she read stays on the list, and waits on nobody.
    await page.says("Ben sent you a direct message");
    expect(page.has("Reply to Ben")).toBe(false);
    expect(document.body.textContent).not.toContain("accepted your run");

    // A viewer of the project reads the item too, so they can be sent it: they may write to a teammate in the organisation.
    expect((await vic.mini(APP).then(m => m.portal.request<{ snapshot: { id: string } }>(vic.account, "GET", `/snapshots/${snap.id}`))).snapshot.id).toBe(snap.id);
  } finally { await over(); await t.end(); }
}, 90_000);
