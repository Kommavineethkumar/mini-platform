// @vitest-environment happy-dom
// Announcements over a pretend portal: the card on Home and its confirmation, one that changed meanwhile, writing one, and what a
// person who only reads sees.
import { h, render, type ComponentChildren } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
import { clearPortalGetCache, setAccount } from "./portal";

const fx = vi.hoisted(() => ({ request: vi.fn(), kv: new Map<string, unknown>(), params: {} as Record<string, string> }));
vi.mock("./host", async (orig) => ({
  ...(await orig<typeof import("./host")>()),
  mini: {
    context: {}, portal: { request: fx.request }, on: () => () => {}, onActive: () => () => {}, ui: { openView: () => {} },
    kv: { get: async (k: string) => fx.kv.get(k), set: async (k: string, v: unknown) => { fx.kv.set(k, v); }, delete: async (k: string) => { fx.kv.delete(k); } },
  },
}));
vi.mock("./session", () => ({ useSession: () => ({ account: "acct", role: "admin", isAdmin: true, me: { user: { id: "me", name: "Asha" } }, nameOf: (id: string) => id, org: { id: "org_1", name: "Acme", role: "admin", workspaces: [] }, nav: { params: fx.params }, go: () => {} }) }));
const { AnnouncementsProvider } = await import("./announcementsApi");
const { AnnounceButton, AnnouncementsHome } = await import("./sections/AnnouncementsHome");
const { Announcements } = await import("./sections/Announcements");

const one = (o: object = {}) => ({ id: "ann_1", title: "Office closed on Friday", body: "Please work from home.", state: "live", author: { id: "u2", name: "Ben" }, revision: 1, createdAt: Date.now(), publishedAt: Date.now(), askConfirm: true, forMe: true, toConfirm: true, ...o });
const org = { org: true, workspaces: [] }, nowhere = { org: false, workspaces: [] };
let mayPost: object = nowhere, list: ReturnType<typeof one>[] = [], calls: [string, string, unknown][] = [], confirms: (() => unknown) | undefined;
const root = document.body.appendChild(document.createElement("div"));
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const show = async (what: ComponentChildren) => { await act(async () => { render(h(AnnouncementsProvider, null, what), root); }); await settle(); };
const button = (name: RegExp) => [...document.querySelectorAll("button")].find((b) => name.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
const press = async (name: RegExp) => { const b = button(name); if (!b) throw new Error(`no ${name}: ${document.body.textContent}`); await act(async () => { b.click(); }); await settle(); };
const type = async (el: HTMLInputElement | HTMLTextAreaElement | null, value: string) => { if (!el) throw new Error("no field"); await act(async () => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); }); await settle(); };
const wrote = () => calls.filter(([m]) => m !== "GET");

beforeEach(() => {
  setAccount("acct"); clearPortalGetCache(); fx.kv.clear(); fx.params = {}; calls = []; list = [one()]; mayPost = nowhere; confirms = undefined;
  fx.request.mockImplementation(async (_a: string, m: string, path: string, body: unknown) => {
    calls.push([m, path, body]);
    if (path.endsWith("/announcements/home")) return { announcements: list, waiting: list.filter((a) => a.toConfirm).length, mayPost };
    if (path.includes("/audience")) return { people: 12, guests: 2 };
    if (path.endsWith("/confirm")) { const a = confirms ? confirms() : one({ toConfirm: false, confirmedAt: Date.now() }); list = []; return { announcement: a }; }
    if (path.endsWith("/seen")) return { announcement: one({ seenAt: Date.now() }) };
    if (m === "POST") return { announcement: one({ ...(body as object), id: "ann_2", mine: true, toConfirm: false }) };
    if (/\/announcements\/ann_/.test(path)) return { announcement: list[0] ?? one({ toConfirm: false }) };
    return { announcements: list, next: null, mayPost };
  });
});
afterEach(async () => { await act(async () => { render(null, root); }); await settle(); document.querySelectorAll("dialog,[role=dialog]").forEach((d) => { d.remove(); }); });

it("a short one is read and confirmed on Home, with the words that were read", async () => {
  await show(h(AnnouncementsHome, null));
  expect(root.querySelector(".ann-hero h3")?.textContent).toBe("Office closed on Friday");
  expect(root.textContent).toContain("Please confirm");
  await press(/^I have read this$/);
  expect(wrote()).toEqual([["POST", "/orgs/org_1/announcements/ann_1/confirm", { revision: 1 }]]);
  expect(root.querySelector(".ann-hero h3")).toBeNull();
});

it("a long one has to be opened before it can be confirmed", async () => {
  list = [one({ body: "Read every word. ".repeat(60) })];
  await show(h(AnnouncementsHome, null));
  expect(button(/^I have read this$/)).toBeUndefined();
  await press(/^Read: Office closed/);
  expect(button(/^I have read this$/)).toBeDefined();
  expect(wrote()).toEqual([["POST", "/orgs/org_1/announcements/ann_1/seen", {}]]);
});

it("one that changed meanwhile is not confirmed: its new words are opened", async () => {
  confirms = () => { throw new MiniApiError("conflict", "It changed.", 409, { code: "announcement_changed" }); };
  await show(h(AnnouncementsHome, null));
  await press(/^I have read this$/);
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Office closed on Friday");
});

it("nothing is drawn when nothing was announced, and only who may post gets the button", async () => {
  list = [];
  await show(h("div", null, h(AnnounceButton, null), h(AnnouncementsHome, null)));
  expect(root.textContent).toBe("");
});

it("an admin writes one: it says how many people get it, names a missing title, and keeps the draft until it is posted", async () => {
  mayPost = org; list = [];
  await show(h(AnnounceButton, null));
  await press(/^New announcement$/);
  const dialog = () => document.querySelector("[role=dialog]");
  expect(dialog()?.textContent).toContain("Goes to 12 people. 2 guests are left out.");
  await press(/^Post to 12 people$/);
  expect(dialog()?.textContent).toContain("Add a title.");
  expect(wrote()).toEqual([]);
  await type(dialog()?.querySelector<HTMLInputElement>("input") ?? null, "New holiday");
  await type(dialog()?.querySelector("textarea") ?? null, "Monday is off.");
  await press(/^Close$/);
  expect([...fx.kv.values()]).toEqual([expect.objectContaining({ title: "New holiday", body: "Monday is off." })]);
  await press(/^New announcement$/);
  expect(dialog()?.textContent).toContain("This is the draft you left here.");
  await press(/^Post to 12 people$/);
  expect(wrote()).toEqual([["POST", "/orgs/org_1/announcements", expect.objectContaining({ title: "New holiday", body: "Monday is off.", guests: false, askConfirm: false })]]);
  expect(fx.kv.size).toBe(0);
});

it("the archive opens the one a link names, and offers no writing to a person who only reads", async () => {
  fx.params = { announcement: "ann_1" };
  await show(h(Announcements, null));
  expect(root.querySelector("h1")?.textContent).toBe("Announcements");
  expect(root.textContent).toContain("This month");
  expect(button(/^New announcement$/)).toBeUndefined();
  expect(document.querySelector("[role=dialog]")?.textContent).toContain("Please work from home.");
  expect(button(/^Edit$/)).toBeUndefined();
});

it("the archive says when there is nothing yet, and when it could not be read", async () => {
  list = [];
  await show(h(Announcements, null));
  expect(root.textContent).toContain("No announcements yet");
  await act(async () => { render(null, root); }); clearPortalGetCache();
  fx.request.mockRejectedValue(new MiniApiError("upstream_error", "The portal did not answer.", 502));
  await show(h(Announcements, null));
  expect(root.textContent).toContain("The portal did not answer.");
});
