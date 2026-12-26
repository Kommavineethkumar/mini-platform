// @vitest-environment happy-dom
// A profile as people meet it: filled in and saved whole, kept when it changed elsewhere, found by what it says, and not a guest's to read.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ role: "member", puts: [] as Record<string, unknown>[], conflict: false, asked: [] as string[], own: {} as Record<string, unknown>, members: [] as unknown[], away: [] as unknown[] }));
const ben = { userId: "ben", help: ["Pricing", "Onboarding", "Tax"], languages: ["Czech"], zone: "Asia/Kolkata", hours: { from: 570, to: 1110 }, updatedAt: 3 };
vi.mock("./host", async (orig) => {
  const real = await orig<typeof import("./host")>();
  return { ...real, mini: { context: {}, visible: true, kv: { get: async () => undefined, set: async () => {} }, portal: { request: async (_a: string, method: string, path: string, body: Record<string, unknown>) => {
    world.asked.push(`${method} ${path}`);
    if (path.endsWith("/profiles")) return { profiles: world.role === "guest" ? [] : [ben], nextCursor: null };
    if (path.endsWith("/profiles/ben")) return { profile: { ...ben, about: "Bring me a half-formed idea." } };
    if (path.endsWith("/profiles/me")) return { profile: world.own };
    if (method === "PUT") {
      world.puts.push(body);
      if (world.conflict) { world.conflict = false; world.own = { ...world.own, languages: ["Czech"], updatedAt: 9 }; throw { code: "conflict", status: 409, message: "You changed it.", detail: { code: "profile_changed" } }; }
      return { profile: { userId: "me", ...body, updatedAt: 10, canSetHours: true } };
    }
    throw { code: "not_found", status: 404, message: "none" };
  } } } };
});
const patched = vi.fn(async (_o: string, _u: string, _b: unknown) => ({}));
const members = vi.fn(async (_o: string, _f: unknown) => world.members);
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), members, patchMember: patched, people: async () => [{ userId: "ben", name: "Ben", teams: [] }, { userId: "me", name: "Mia", teams: [] }], orgTasks: async () => [] }));
vi.mock("./timeAwayApi", async (orig) => ({ ...(await orig<object>()), readAway: async () => (await import("./timeAway")).parseRead({ away: world.away }) }));
vi.mock("./useStatuses", () => ({ useStatuses: () => ({ said: new Map(), now: Date.now() }) }));
vi.mock("./session", () => ({ useLive: () => {}, useSession: () => ({
  account: "acct", people: [], isAdmin: false, role: world.role, nav: { section: "people", params: {} }, me: { user: { id: "me", name: "Mia", email: "mia@x.test" }, orgs: [] },
  org: { id: "org1", name: "Acme", role: world.role, workspaces: [] }, nameOf: (id: string) => id, go: () => {}, reloadPeople: async () => {},
}) }));
const { People } = await import("./sections/People");
const { EditProfile } = await import("./sections/EditProfile");
const root = document.body.appendChild(document.createElement("div"));
const row = (userId: string, name: string, more = {}) => ({ userId, name, email: `${userId}@x.test`, role: "member", status: "active", ...more });
beforeEach(() => { world.role = "member"; world.puts = []; world.asked = []; world.away = []; world.conflict = false; world.own = { userId: "me", about: "", help: ["Mail"], languages: [], zone: null, hours: null, updatedAt: 5, canSetHours: true }; world.members = [row("ben", "Ben"), row("me", "Mia")]; });
afterEach(() => { render(null, root); vi.clearAllMocks(); });
const box = (label: string) => { const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label); const el = document.getElementById(l?.getAttribute("for") ?? ""); if (!el) throw new Error(`no ${label}`); return el as HTMLInputElement; };
const type = (el: HTMLInputElement, v: string) => act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });
const key = (el: HTMLElement, k: string) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const press = (name: string) => act(async () => { const b = [...document.querySelectorAll("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent) === name); if (!b) throw new Error(`no button ${name}`); b.click(); });

it("is filled in with the keyboard and saved whole over what it was read from", async () => {
  const saved = vi.fn(), closed = vi.fn();
  await act(async () => { render(<EditProfile onClose={closed} onSaved={saved} />, root); });
  await vi.waitFor(() => box("About you"));
  await type(box("About you"), "I do the books.");
  await type(box("What you can help with"), "Budgets, Travel, Tax");
  await key(box("What you can help with"), "Enter");
  await key(box("Languages you speak"), "Backspace");
  await act(async () => { box("Languages you speak").focus(); });
  await type(box("Languages you speak"), "tam");
  await key(box("Languages you speak"), "ArrowDown");
  await key(box("Languages you speak"), "Enter");
  await act(async () => { box("Your time zone").focus(); });
  await type(box("Your time zone"), "prague");
  await key(box("Your time zone"), "Enter");
  await press("Add your working hours");
  expect(document.body.textContent).toContain("What colleagues see");
  await press("Save profile");
  await vi.waitFor(() => expect(closed).toHaveBeenCalled());
  expect(world.puts).toEqual([{ about: "I do the books.", help: ["Mail", "Budgets", "Travel", "Tax"], languages: ["Tamil"], zone: "Europe/Prague", hours: { from: 540, to: 1080 }, from: 5 }]);
  expect(saved).toHaveBeenCalledOnce();
});

it("keeps what was written when it changed somewhere else, and saves over the newer one", async () => {
  world.conflict = true;
  await act(async () => { render(<EditProfile onClose={() => {}} onSaved={() => {}} />, root); });
  await vi.waitFor(() => box("About you"));
  await type(box("About you"), "Mine");
  await press("Save profile");
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("changed somewhere else"));
  await press("Save profile");
  await vi.waitFor(() => expect(world.puts).toHaveLength(2));
  expect(world.puts[1]).toMatchObject({ about: "Mine", languages: ["Czech"], from: 9 });
});

it("changes the title with the rest, and only when it was written in", async () => {
  const closed = vi.fn();
  await act(async () => { render(<EditProfile title="Clerk" onClose={closed} onSaved={() => {}} />, root); });
  await vi.waitFor(() => box("Your title"));
  expect(box("Your title").value).toBe("Clerk");
  await type(box("About you"), "Mine");
  await press("Save profile");
  await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
  expect(patched).not.toHaveBeenCalled();
  await type(box("Your title"), "x".repeat(81));
  expect(document.body.textContent).toContain("A title is at most 80 characters.");
  await press("Save profile");
  expect(patched).not.toHaveBeenCalled();
  await type(box("Your title"), " Head clerk ");
  await press("Save profile");
  await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(2));
  expect(patched.mock.calls).toEqual([["org1", "me", { title: "Head clerk" }]]);
});

it("saves nothing when the title is refused, and does not send a kept title again when the rest is", async () => {
  await act(async () => { render(<EditProfile title="" onClose={() => {}} onSaved={() => {}} />, root); });
  await vi.waitFor(() => box("Your title"));
  await type(box("Your title"), "Clerk");
  patched.mockRejectedValueOnce({ code: "forbidden", status: 403, message: "You cannot change this now." });
  await press("Save profile");
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("You cannot change this now."));
  expect(world.puts).toEqual([]);
  world.conflict = true;
  await press("Save profile");
  await vi.waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain("changed somewhere else"));
  await press("Save profile");
  await vi.waitFor(() => expect(world.puts).toHaveLength(2));
  expect(patched).toHaveBeenCalledTimes(2);
});

it("does not ask for a title it was not told", async () => {
  await act(async () => { render(<EditProfile onClose={() => {}} onSaved={() => {}} />, root); });
  await vi.waitFor(() => box("About you"));
  expect(() => box("Your title")).toThrow();
});

it("asks for hours that make sense, and leaves them out where there is no workspace to keep them in", async () => {
  world.own = { ...world.own, zone: "Europe/Prague" };
  await act(async () => { render(<EditProfile onClose={() => {}} onSaved={() => {}} />, root); });
  await vi.waitFor(() => box("About you"));
  await press("Add your working hours");
  await type(box("Until"), "09:00");
  expect(document.body.textContent).toContain("Your day needs to end at another time than it begins.");
  await press("Save profile");
  expect(world.puts).toEqual([]);
  await act(async () => { render(null, root); });
  world.own = { ...world.own, zone: null, canSetHours: false };
  await act(async () => { render(<EditProfile onClose={() => {}} onSaved={() => {}} />, root); });
  await vi.waitFor(() => box("About you"));
  expect(document.body.textContent).toContain("once you are in a workspace");
});

it("searches names, titles and skills, shows what matched and opens the profile", async () => {
  await act(async () => { render(<People />, root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Can help with"));
  expect(root.textContent).toContain("Local time");
  world.members = [row("ben", "Ben", { found: { kind: "help", text: "Tax" } })];
  const search = root.querySelector<HTMLInputElement>('input[placeholder="Search by name, title or skill"]');
  if (!search) throw new Error("no search");
  await type(search, "tax");
  await vi.waitFor(() => expect(root.querySelector("[data-found]")?.textContent).toBe("Tax"));
  expect(members).toHaveBeenLastCalledWith("org1", { q: "tax", role: "", within: "profile" });
  await act(async () => { root.querySelector<HTMLElement>("tbody tr")?.click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Bring me a half-formed idea."));
  expect(document.body.textContent).toMatch(/working hours/);
  expect(document.body.textContent).toContain("Speaks");
});

it("goes by time away before usual hours", async () => {
  const at = new Date(), day = (n: number) => { const d = new Date(at.getTime() + n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  world.away = [{ id: "a1", userId: "ben", name: "Ben", from: day(-1), until: day(2), note: "" }];
  await act(async () => { render(<People />, root); });
  await vi.waitFor(() => expect(root.querySelector(".pt-prof-dot")?.textContent).toBe("Away"));
  await act(async () => { root.querySelector<HTMLElement>("tbody tr")?.click(); });
  await vi.waitFor(() => expect(document.querySelector(".pt-prof-state")?.textContent).toBe("Away now"));
});

it("gives a guest names only, and their own profile to fill in", async () => {
  world.role = "guest";
  await act(async () => { render(<People />, root); });
  await vi.waitFor(() => expect(root.textContent).toContain("Ben"));
  expect(root.textContent).not.toMatch(/Can help with|Local time|What can you help with/);
  const search = root.querySelector<HTMLInputElement>('input[placeholder="Search by name"]');
  if (!search) throw new Error("no search");
  await type(search, "tax");
  await vi.waitFor(() => expect(members).toHaveBeenLastCalledWith("org1", { q: "tax", role: "" }));
  expect(world.asked.some((a) => a.includes("/profiles/"))).toBe(false);
  await press("Your profile");
  await vi.waitFor(() => box("About you"));
});
