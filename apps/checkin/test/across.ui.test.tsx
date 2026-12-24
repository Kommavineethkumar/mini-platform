// @vitest-environment happy-dom
// "All your projects' check-ins in one page" (Labs `labsAcrossProjects`): what is read and when, the order, the filter and a press.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { body, button, click, LOCAL, mount, must, post, request, reset, root, send, settle, SHARED, state } from "./labsHarness";

const h = vi.hoisted(() => ({ opened: [] as unknown[], copied: [] as string[] }));
vi.mock("@mini/sdk", async original => {
  const { fake } = await import("./labsHarness");
  return { ...await original<object>(), mini: new Proxy(fake, { get: (t, k) => k === "ui" ? { setTitle() {}, toast() {}, openView: (o: unknown) => { h.opened.push(o); } } : Reflect.get(t, k) }) };
});
const { App } = await import("../src/App");
const ON = { labsAcrossProjects: true }, day = 86_400_000;
const NAMES = ["Atlas", "Billing", "Chat", "Docs", "Mobile", "Website"];
/** What each project answers; a function waits until the test lets it go. */
let feeds: Record<string, unknown>, held: Record<string, () => void>, most = 0, going = 0;
const base = must(request.getMockImplementation(), "the harness's portal");
beforeEach(() => {
  h.opened.length = h.copied.length = 0; most = going = 0; held = {};
  state.context = SHARED;
  const by = { id: "ben", name: "Ben" };
  feeds = { Atlas: [post("a", Date.now() - day, body("- Shipped sign-up\n- Fixed the form", "- Pricing page", ""), by)], Billing: [], Chat: [post("c", Date.now() - 2 * day, body("", "- Move the server", "- Waiting on keys\n- Legal"), by, "off_track")],
    Docs: [post("d", Date.now() - 12 * day, body("- Wrote the guide", "", ""), by)], Mobile: new Error("You no longer have access to this project."), Website: [post("w", Date.now(), body("- Colours", "", ""), by, "at_risk")] };
  request.mockImplementation(async (account, method, path, input) => {
    if (path === "me") return { user: { id: "me1", name: "Me" }, orgs: [{ id: "org1", workspaces: [{ id: "ws1", name: "Design", projects: NAMES.map(name => ({ id: name, name })) }] }] };
    if (path === "workspaces/ws1/projects") return { projects: NAMES.map(id => ({ id, status: "active" })) };
    const id = /^projects\/([A-Z]\w+)\/updates/.exec(path)?.[1];
    if (!id) return base(account, method, path, input);
    most = Math.max(most, ++going);
    await new Promise<void>(go => { held[id] = go; });
    going--;
    if (feeds[id] instanceof Error) throw feeds[id];
    return { updates: feeds[id] };
  });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (s: string) => { h.copied.push(s); } } });
});
afterEach(async () => { await reset(); request.mockImplementation(base); });
const letGo = async (...ids: string[]) => { for (const id of ids) { must(held[id], `a read of ${id}`)(); await settle(); } };
const names = () => [...root.querySelectorAll(".across-open")].map(b => b.textContent);
const card = (name: string) => must([...root.querySelectorAll<HTMLElement>(".across-card")].find(c => c.querySelector(".across-open")?.textContent === name), name);
const all = async () => { await letGo("Atlas", "Billing", "Chat"); await letGo("Docs", "Mobile", "Website"); };

it("is not there without the switch or outside an organisation", async () => {
  await mount(App);
  expect(button("All projects")).toBeUndefined();
  await reset();
  state.context = LOCAL;
  await mount(App, ON);
  expect(button("All projects")).toBeUndefined();
});

it("reads three at a time, shows each as it comes, and puts the ones that need a look first", async () => {
  await mount(App, ON);
  await click("All projects");
  expect(names()).toEqual(NAMES);
  expect(Object.keys(held)).toEqual(["Atlas", "Billing", "Chat"]);
  await letGo("Chat");
  expect(names()[0]).toBe("Chat");
  expect(card("Chat").textContent).toContain("Off track");
  expect(root.textContent).toContain("Reading 1 of 6 projects…");
  await letGo("Atlas", "Billing"); await letGo("Docs", "Mobile", "Website");
  expect(most).toBe(3);
  expect(names()).toEqual(["Chat", "Website", "Billing", "Docs", "Atlas", "Mobile"]);
  expect(root.textContent).toContain("6 projects: 1 off track, 1 at risk, 2 quiet, 1 on track, 1 not read.");
  expect(card("Chat").textContent).toContain("BlockersWaiting on keys and 1 more");
  expect(card("Docs").textContent).toContain("No check-in for 12 days");
  expect(card("Billing").textContent).toContain("No check-in yet");
  expect(card("Mobile").textContent).toContain("You no longer have access to this project.");
});

it("filters by health, copies what is shown, and opens a project where it lives", async () => {
  await mount(App, ON);
  await click("All projects"); await all();
  await act(async () => { must([...root.querySelectorAll<HTMLButtonElement>("button")].find(b => /^At risk/.test(b.textContent ?? "") && b.hasAttribute("aria-pressed")), "the At risk chip").click(); });
  expect(names()).toEqual(["Website"]);
  await click("Copy as text");
  expect(h.copied[0]).toMatch(/\n\nWebsite: at risk\. Ben, today\n- Completed: Colours$/);
  expect(root.textContent).toContain("Copied as text.");
  await act(async () => { must(card("Website").querySelector<HTMLButtonElement>(".across-open"), "its name").click(); });
  expect(h.opened).toEqual([{ view: "main", context: { account: "acct", org: "org1", workspace: "acct/ws1", project: "Website" } }]);
  expect(button("Post check-in")).toBeDefined();
});

it("goes to the form for the project already in front", async () => {
  state.context = { ...SHARED, project: "Website" };
  await mount(App, ON);
  await letGo("Website");
  await click("All projects"); await all();
  await act(async () => { must(card("Website").querySelector<HTMLButtonElement>(".across-open"), "its name").click(); });
  expect(h.opened).toEqual([]);
  expect(button("Post check-in")).toBeDefined();
});

it("tries one project again on its own, and leaves for the form when the person goes to a personal workspace", async () => {
  await mount(App, ON);
  await click("All projects"); await all();
  feeds.Mobile = [];
  await click("Try again");
  await letGo("Mobile");
  expect(card("Mobile").textContent).toContain("No check-in yet");
  state.context = LOCAL;
  await send("context", LOCAL);
  expect(button("All projects")).toBeUndefined();
  expect(button("Post check-in")).toBeDefined();
});
