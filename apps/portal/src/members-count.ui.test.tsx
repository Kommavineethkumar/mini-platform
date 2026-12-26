// @vitest-environment happy-dom
// Members: how many people the list shows, and their addresses to paste into a mail or an invitation.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ next: null as string | null }));
const people = ["Ada", "Ben", "Cleo"].map((name) => ({ userId: name, name, email: `${name.toLowerCase()}@x.test`, role: "member", status: "active" }));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  memberPage: async (_org: string, f: { q?: string; role?: string }) => ({ rows: people.filter((p) => p.email.includes(f.q ?? "") && (!f.role || p.role === f.role)), nextCursor: world.next }),
  invites: async () => ({ rows: [], countKnown: true }),
}));
vi.mock("./session", () => ({ useSession: () => session, useLive: () => {} }));
const session = {
  account: "acct", people: [], isAdmin: true, role: "admin", nav: { section: "members", params: {} }, me: { user: { id: "u1", name: "Uma", email: "u@x.test" } },
  org: { id: "org_1", name: "Acme", role: "admin", workspaces: [] }, nameOf: () => "Someone", go: () => {}, refreshBadges: async () => {},
} as never;

const { Members, membersLine } = await import("./sections/Members");
const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); world.next = null; vi.restoreAllMocks(); });
const line = () => [...root.querySelectorAll('p[role="status"]')].map((p) => p.textContent).join("");
const type = (value: string) => act(async () => {
  const box = root.querySelector<HTMLInputElement>('input[placeholder="Search by name or email"]');
  if (!box) throw new Error("no search");
  box.value = value;
  box.dispatchEvent(new Event("input", { bubbles: true }));
});
const menu = async () => {
  await act(async () => { root.querySelector<HTMLButtonElement>("button[aria-label='More actions']")?.click(); });
  return [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
};

it("counts the people shown, says when they are matches, and copies only their addresses", async () => {
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await act(async () => { render(<Members />, root); });
  await vi.waitFor(() => expect(line()).toBe("3 people"));
  // While the search is still being typed there is nothing to count yet.
  await type("e");
  expect(line()).toBe("");
  await vi.waitFor(() => expect(line()).toBe("3 matching people"));
  await type("ben");
  await vi.waitFor(() => expect(line()).toBe("1 matching person"));
  // One address is one row's own text: no menu row for it.
  expect((await menu()).some((m) => m.textContent?.includes("Copy"))).toBe(false);
  await type("");
  await vi.waitFor(() => expect(line()).toBe("3 people"));
  const row = [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => m.textContent?.includes("Copy 3 email addresses"))
    ?? (await menu()).find((m) => m.textContent?.includes("Copy 3 email addresses"));
  await act(async () => { row?.click(); });
  expect(writeText).toHaveBeenCalledWith("ada@x.test, ben@x.test, cleo@x.test");
});

it("claims only its own page when the portal has more", async () => {
  world.next = "c2";
  await act(async () => { render(<Members />, root); });
  await vi.waitFor(() => expect(line()).toBe("3 people on this page"));
  expect(membersLine(50, { filtered: true, paged: true })).toBe("50 matching people on this page");
});

it("says the role as a sentence beside the count, and Clear puts it back", async () => {
  await act(async () => { render(<Members />, root); });
  await vi.waitFor(() => expect(line()).toBe("3 people"));
  const sentence = () => root.querySelector(".portal-sentence");
  const role = () => sentence()?.querySelector<HTMLSelectElement>('select[aria-label="Role"]');
  expect(sentence()?.querySelector("[aria-hidden]")?.textContent).toBe("With any role");
  await act(async () => { const el = role(); if (!el) throw new Error("no role"); el.value = "admin"; el.dispatchEvent(new Event("change", { bubbles: true })); });
  await vi.waitFor(() => expect(root.textContent).toContain("Nobody matches"));
  expect(sentence()?.querySelector("[aria-hidden]")?.textContent).toBe("With the role Admin");
  await act(async () => { [...(sentence()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Clear")?.click(); });
  await vi.waitFor(() => expect(line()).toBe("3 people"));
});
