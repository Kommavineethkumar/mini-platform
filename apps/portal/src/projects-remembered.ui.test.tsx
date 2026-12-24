// @vitest-environment happy-dom
// Projects opens the way the person left it (cards or roadmap, the order), and a link still decides for itself.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { choiceKey, forgetChoices } from "./choice";

const world = vi.hoisted(() => ({ store: new Map<string, unknown>(), broken: false, params: {} as Record<string, string> }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: {
  context: {}, portal: { request: async () => ({}) },
  kv: {
    get: async (key: string) => { if (world.broken) throw new Error("kv unavailable"); return world.store.get(key); },
    set: async (key: string, value: unknown) => { if (world.broken) throw new Error("kv unavailable"); world.store.set(key, value); },
  },
} }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  orgTasks: async () => [{ id: "t1", workspaceId: "ws_1", projectId: "p2", title: "Soon", due: "2099-01-01" }],
  projects: async () => [], projectSummaries: async () => null, milestones: async () => [],
}));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", people: [], isAdmin: false, role: "member", nav: { section: "projects", params: world.params }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: "member", workspaces: [{ id: "ws_1", name: "Engineering", role: "member", projects: [{ id: "p1", name: "Alpha", role: "" }, { id: "p2", name: "Beta", role: "" }] }] },
  badges: {}, go: () => {}, reloadMe: async () => {},
}) }));

const { Projects } = await import("./sections/Projects");
const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => { world.store.clear(); world.broken = false; world.params = {}; forgetChoices(); });
afterEach(() => { render(null, root); });

const cards = () => [...root.querySelectorAll('ul[aria-label="Projects"] article')].map((a) => a.getAttribute("aria-label"));
const open = async () => {
  render(null, root);
  await act(async () => { render(<Projects />, root); });
  for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const view = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim() === name);
const order = () => {
  const el = root.querySelector<HTMLSelectElement>('select[aria-label="Sort projects"]');
  if (!el) throw new Error("Missing the order");
  return el;
};

it("keeps the order picked last time, and says it in the sentence over the cards", async () => {
  await open();
  expect(cards()).toEqual(["Alpha", "Beta"]);
  await act(async () => { order().value = "date"; order().dispatchEvent(new Event("change", { bubbles: true })); });
  expect(cards()).toEqual(["Beta", "Alpha"]);
  expect(world.store.get(choiceKey("projects-order"))).toBe("date");
  forgetChoices(); // as after a restart: only what kv holds is left
  await open();
  expect(cards()).toEqual(["Beta", "Alpha"]);
  expect(root.querySelector(".portal-sentence .set")?.textContent).toContain("Next date first");
});

it("comes back on the roadmap after it was left there", async () => {
  await open();
  await act(async () => { view("Roadmap")?.click(); });
  expect(root.querySelector('ul[aria-label="Projects"]')).toBeNull();
  forgetChoices();
  await open();
  expect(root.querySelector('ul[aria-label="Projects"]')).toBeNull();
});

it("shows what a link asks for without remembering it, and opens with the default when nothing usable is stored", async () => {
  world.params = { view: "roadmap" };
  await open();
  expect(root.querySelector('ul[aria-label="Projects"]')).toBeNull();
  expect(world.store.size).toBe(0);
  world.params = {};
  world.store.set(choiceKey("projects-order"), "by-colour");
  await open();
  expect(cards()).toEqual(["Alpha", "Beta"]);
  forgetChoices();
  world.broken = true;
  await open();
  expect(cards()).toEqual(["Alpha", "Beta"]);
});

it("offers Clear only once the order is another one, and goes back to the plain one", async () => {
  const clear = () => [...root.querySelectorAll<HTMLButtonElement>(".portal-sentence button")].find((b) => b.textContent === "Clear");
  await open();
  expect(clear()).toBeUndefined();
  await act(async () => { order().value = "date"; order().dispatchEvent(new Event("change", { bubbles: true })); });
  expect(cards()).toEqual(["Beta", "Alpha"]);
  await act(async () => { clear()?.click(); });
  expect(cards()).toEqual(["Alpha", "Beta"]);
  expect(order().value).toBe("attention");
  expect(clear()).toBeUndefined();
});
