// @vitest-environment happy-dom
// "Add several…" in a member list, as it is drawn: another project's people are ticked, one is left out, and the rest are added and taken out again.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ToastHost } from "./kitx";
import { MembershipEditor } from "./sections/Memberships";

type Seat = { userId: string; name: string; email: string; role: string };
const portal = vi.hoisted(() => ({ seats: {} as Record<string, { userId: string; name: string; email: string; role: string }[]>, refuse: "", held: null as Promise<void> | null }));
const NAMES: Record<string, string> = { u1: "Asha", u2: "Ben", u3: "Cal", u4: "Dee" };
const seat = (userId: string, role: string): Seat => ({ userId, name: NAMES[userId] ?? "", email: `${userId}@example.test`, role });
vi.mock("./session", () => ({
  useSession: () => ({
    people: ["u1", "u2", "u3", "u4"].map((userId) => ({ userId, status: "active", name: ({ u1: "Asha", u2: "Ben", u3: "Cal", u4: "Dee" } as Record<string, string>)[userId], email: `${userId}@example.test`, role: "member" })),
    org: { workspaces: [{ id: "w", name: "Eng", role: "admin", projects: [{ id: "new", name: "Atlas" }, { id: "old", name: "Apollo" }] }] },
  }),
}));
vi.mock("./portal", async (original) => ({
  ...await original<typeof import("./portal")>(),
  scopeMembers: vi.fn(async (kind: string, id: string) => { if (id === "old") await portal.held; return [...(portal.seats[`${kind}:${id}`] ?? [])]; }),
  addScopeMember: vi.fn(async (kind: string, id: string, userId: string, role: string) => {
    if (userId === portal.refuse) throw { code: "invalid_input", status: 400, message: `${userId} is not an active member of the organisation.` }; // as the portal says it
    const all = [...(portal.seats[`${kind}:${id}`] ?? []), seat(userId, role)];
    portal.seats[`${kind}:${id}`] = all;
    return all;
  }),
  removeScopeMember: vi.fn(async (kind: string, id: string, userId: string) => {
    const left = (portal.seats[`${kind}:${id}`] ?? []).filter((m) => m.userId !== userId);
    portal.seats[`${kind}:${id}`] = left;
    return left;
  }),
}));

let root: HTMLElement;
const flush = () => act(async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); });
const button = (words: string) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === words); if (!b) throw new Error(`no button "${words}": ${[...document.querySelectorAll("button")].map((x) => x.textContent).join(" | ")}`); return b; };
const press = async (el: HTMLElement) => { await act(() => el.click()); await flush(); };
const dialog = () => document.querySelector<HTMLElement>("[role=dialog]");
const choose = async (label: string, value: string) => {
  const field = [...document.querySelectorAll("select")].find((x) => x.getAttribute("aria-label") === label || x.labels?.[0]?.textContent === label || [...document.querySelectorAll("label")].some((l) => l.textContent === label && l.htmlFor === x.id));
  if (!field) throw new Error(`no choice "${label}"`);
  await act(() => { field.value = value; field.dispatchEvent(new Event("change", { bubbles: true })); }); await flush();
};
const tick = async (name: string) => { const box = [...document.querySelectorAll<HTMLElement>(".add-people .mini-check")].find((x) => x.textContent?.startsWith(name))?.querySelector("input"); if (!box) throw new Error(`no ${name}`); await press(box); };
const seats = () => (portal.seats["project:new"] ?? []).map((m) => `${m.name} ${m.role}`);

beforeEach(async () => {
  root = document.body.appendChild(document.createElement("div"));
  portal.seats = { "project:new": [seat("u1", "manager")], "project:old": [seat("u1", "manager"), seat("u2", "manager"), seat("u3", "viewer")] }; portal.refuse = ""; portal.held = null;
  await act(() => render(h("div", {}, h(MembershipEditor, { kind: "project", id: "new", editable: true }), h(ToastHost, {})), root)); await flush();
  await press(button("Add several…"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

it("brings another project's people with their roles, and can be taken back", async () => {
  await choose("Same people as", "project:old");
  expect(dialog()?.textContent).toContain("Ticked 2 people from Apollo. 1 is here already.");
  await tick("Cal"); await tick("Dee"); await choose("Dee's role", "viewer");
  await press(button("Add 2 people"));
  expect(dialog()).toBeNull();
  expect(seats().sort()).toEqual(["Asha manager", "Ben manager", "Dee viewer"]);
  expect(document.body.textContent).toContain("Added Ben and Dee");
  await press(button("Undo"));
  expect(seats()).toEqual(["Asha manager"]);
});

it("keeps who could not be added ticked, and says why", async () => {
  portal.refuse = "u2";
  await tick("Ben"); await tick("Cal"); await press(button("Add 2 people"));
  expect(seats()).toEqual(["Asha manager", "Cal member"]);
  expect(dialog()?.textContent).toContain("Ben could not be added. They are not in the organisation any more.");
  expect(button("Add 1 person").disabled).toBe(false);
  expect([...document.querySelectorAll(".add-people .mini-check")].map((x) => x.textContent)).toEqual(["Benu2@example.test", "Deeu4@example.test"]);
});

it("keeps a tick made while another place is read, and adds nobody before that is done", async () => {
  let go = () => {}; portal.held = new Promise((done) => { go = done; });
  await choose("Same people as", "project:old"); await tick("Dee");
  expect(button("Add 1 person").disabled).toBe(true);
  go(); await flush();
  expect(button("Add 3 people").disabled).toBe(false);
});
