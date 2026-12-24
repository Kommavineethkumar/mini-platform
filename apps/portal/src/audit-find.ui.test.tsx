// @vitest-environment happy-dom
// The Activity filters find what the page itself shows: a person's name, an email, "removed". The portal matches only
// recorded action names, kinds and ids, so sending it those words found nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ list: vi.fn(), exported: vi.fn(), download: vi.fn(), toast: vi.fn() }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), audit: world.list, auditCsvExport: world.exported }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", nav: { section: "audit", params: {} }, people: [{ userId: "usr_sara", name: "Sara Okafor", email: "sara@acme.test" }],
  org: { id: "org", name: "Acme", workspaces: [{ id: "acct/ws_design", name: "Design", projects: [] }] },
  nameOf: (id?: string | null) => (id === "usr_sara" ? "Sara Okafor" : id === "usr_kofi" ? "Kofi Mensah" : "Someone"),
}) }));
vi.mock("./kitx", async (orig) => ({ ...(await orig<typeof import("./kitx")>()), downloadText: world.download, toast: world.toast }));

const { Audit } = await import("./sections/Audit");
const { AUDIT_LIMIT, AUDIT_MAX } = await import("./portal");

const event = (id: string, action: string, targetKind: string, targetId: string, detail: object = {}) =>
  ({ id, action, targetKind, targetId, detail, at: Date.now() - 60_000, actorKind: "system" });
const log = [
  event("a1", "member.remove", "user", "usr_sara", { tokensRevoked: 2 }),
  event("a2", "invite.create", "invite", "inv_1", { email: "lena@acme.test", role: "member" }),
  event("a3", "workspace.members", "workspace", "ws_design", { userId: "usr_kofi", role: "member" }),
];

const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => { world.list.mockResolvedValue(log); world.download.mockReturnValue(true); });
afterEach(() => { render(null, root); vi.resetAllMocks(); });
const rows = () => [...root.querySelectorAll("tbody tr")].map((r) => r.textContent ?? "");
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const type = (placeholder: string, value: string) => act(() => {
  const input = root.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`);
  if (!input) throw new Error(`Missing ${placeholder}`);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
});
const open = async () => {
  await act(async () => { render(<Audit />, root); });
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
};

it("says who and which workspace an event was about when the portal recorded only an id", async () => {
  await open();
  expect(rows()[0]).toContain("Sara Okafor");
  expect(rows()[2]).toContain("Kofi Mensah · Design");
  expect(root.textContent).not.toContain("usr_");
});

it("finds events by a person's name or an email, in more events than it lists at first", async () => {
  await open();
  expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ limit: AUDIT_LIMIT }));
  await type("Filter by name or email", "sara");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(rows()[0]).toContain("Removed a member");
  // The name is never sent as a target: the portal would match it against record ids and answer with nothing.
  expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ target: undefined, limit: AUDIT_MAX }));
  await type("Filter by name or email", "lena@acme.test");
  await vi.waitFor(() => expect(rows()[0]).toContain("Invited someone"));
  expect(rows()).toHaveLength(1);
});

it("finds events by the words in the Did column", async () => {
  await open();
  await type("Filter by action", "removed");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(rows()[0]).toContain("Removed a member");
  expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ action: undefined, limit: AUDIT_MAX }));
});

it("exports the events shown when the portal cannot apply the same search", async () => {
  await open();
  await type("Filter by name or email", "sara");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  await vi.waitFor(() => expect(button("Export CSV")?.disabled).toBe(false));
  await act(async () => { button("Export CSV")?.click(); });
  expect(world.exported).not.toHaveBeenCalled();
  const csv = String(world.download.mock.calls[0]?.[1]);
  expect(csv).toContain("member.remove");
  expect(csv).not.toContain("invite.create");
});

it("clears every filter from the empty result", async () => {
  await open();
  await type("Filter by name or email", "nobody here");
  await vi.waitFor(() => expect(root.textContent).toContain("No events match"));
  expect(root.textContent).toContain("mention “nobody here”");
  await act(async () => { button("Clear filters")?.click(); });
  await vi.waitFor(() => expect(rows()).toHaveLength(3));
});

const chip = (label: string) => [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Kind of activity"] button')].find((b) => b.textContent?.startsWith(label));

it("narrows the log to one kind of activity from a chip that counts it", async () => {
  await open();
  expect(chip("People")?.textContent).toContain("2");
  expect(chip("Projects and tasks")?.textContent).toContain("1");
  // A kind with no events has no chip.
  expect(chip("Apps")).toBeUndefined();
  await act(async () => { chip("Projects and tasks")?.click(); });
  expect(rows()).toHaveLength(1);
  expect(rows()[0]).toContain("Changed workspace members");
  expect(chip("Projects and tasks")?.getAttribute("aria-pressed")).toBe("true");
  // The portal cannot filter by kind, so the export is what the page shows.
  await act(async () => { button("Export CSV")?.click(); });
  expect(world.exported).not.toHaveBeenCalled();
  expect(String(world.download.mock.calls[0]?.[1])).not.toContain("member.remove");
  // A search that leaves nothing of the chosen kind says so and offers the way back.
  await type("Filter by name or email", "lena@acme.test");
  await vi.waitFor(() => expect(root.textContent).toContain("No events of this kind"));
  await act(async () => { button("Show all kinds")?.click(); });
  expect(rows()).toHaveLength(1);
});

it("puts a heading over each day, with how many events it had", async () => {
  const day = 86_400_000;
  // Noon, so neither the minute before nor the last millisecond falls on another day.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 5, 17, 12, 0) });
  world.list.mockResolvedValue([{ ...event("b0", "member.remove", "user", "usr_sara") }, { ...event("b1", "invite.create", "invite", "inv_1"), at: Date.now() - 3 * day }, { ...event("b2", "invite.create", "invite", "inv_2"), at: Date.now() - 3 * day - 1 }]);
  try {
    await open();
    const heads = [...root.querySelectorAll("h2")].map((h) => h.textContent);
    expect(heads).toEqual(["Today 1 event", expect.stringMatching(/14.* 2 events$/)]);
    expect([...root.querySelectorAll("section table")].map((t) => t.querySelectorAll("tbody tr").length)).toEqual([1, 2]);
  } finally { vi.useRealTimers(); }
});
