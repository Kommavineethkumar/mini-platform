// @vitest-environment happy-dom
// The Activity filters find what the page itself shows: a person's name, an email, "removed". The portal matches only
// recorded action names, kinds and ids, so sending it those words found nothing.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ list: vi.fn(), exported: vi.fn(), download: vi.fn(), toast: vi.fn(), params: {} as Record<string, string>, go: vi.fn(), role: "admin" }));
vi.mock("./portal", async (orig) => ({ ...(await orig<typeof import("./portal")>()), audit: world.list, auditCsvExport: world.exported }));
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", role: world.role, isOperator: false, go: world.go, nav: { section: "audit", params: world.params }, people: [{ userId: "usr_sara", name: "Sara Okafor", email: "sara@acme.test" }],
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

const SEARCH = "Search by person, email or action";
const root = document.body.appendChild(document.createElement("div"));
beforeEach(() => { world.list.mockResolvedValue(log); world.download.mockReturnValue(true); });
afterEach(() => { world.params = {}; render(null, root); vi.resetAllMocks(); });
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

it("opens for one person from a link, says who, and Clear leaves everyone", async () => {
  world.params = { actor: "usr_kofi", range: "all" };
  await open();
  expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ actor: "usr_kofi", since: undefined }));
  // Kofi is not in the list of people any more: the sentence still names them.
  expect(root.querySelector("fieldset")?.textContent).toContain("Kofi Mensah,");
  await act(async () => { button("Clear")?.click(); });
  await vi.waitFor(() => expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ actor: undefined })));
});

it("finds events by a person's name or an email, in more events than it lists at first", async () => {
  await open();
  expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ limit: AUDIT_LIMIT }));
  await type(SEARCH, "sara");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(rows()[0]).toContain("Removed a member");
  // The name is never sent as a target: the portal would match it against record ids and answer with nothing.
  expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ target: undefined, limit: AUDIT_MAX }));
  await type(SEARCH, "lena@acme.test");
  await vi.waitFor(() => expect(rows()[0]).toContain("Invited someone"));
  expect(rows()).toHaveLength(1);
});

it("finds events by the words in the Did column", async () => {
  await open();
  await type(SEARCH, "removed");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(rows()[0]).toContain("Removed a member");
  expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ action: undefined, limit: AUDIT_MAX }));
});

it("exports the events shown when the portal cannot apply the same search", async () => {
  await open();
  await type(SEARCH, "sara");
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
  await type(SEARCH, "nobody here");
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
  await type(SEARCH, "lena@acme.test");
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

it("shows equal actions in a row as one line that opens, and leaves What empty for someone's own account", async () => {
  const by = (id: string, action: string, kind: string, target: string, name: string) => ({ ...event(id, action, kind, target, { name }), actorKind: "user", actorUserId: "usr_sara" });
  world.list.mockResolvedValue([
    by("t3", "task.create", "task", "tsk_3", "Fix sign-in"), by("t2", "task.create", "task", "tsk_2", "Write the guide"), by("t1", "task.create", "task", "tsk_1", "Book the room"),
    by("l1", "auth.login", "user", "usr_sara", "Sara Okafor"),
  ]);
  await act(async () => { render(<Audit />, root); });
  await vi.waitFor(() => expect(rows()).toHaveLength(2));
  expect(root.textContent).toContain("4 events");
  expect(rows()[0]).toContain("Created 3 tasks");
  expect(rows()[0]).toContain("Fix sign-in, Write the guide and 1 more");
  const cells = [...root.querySelectorAll("tbody tr:nth-child(2) td")].map((c) => c.textContent);
  expect(cells[2]).toBe("Signed in");
  expect(cells[3]).toBe("");
  const more = () => root.querySelector<HTMLButtonElement>('button[aria-expanded][aria-label*="Created 3 tasks"]');
  expect(more()?.getAttribute("aria-expanded")).toBe("false");
  await act(async () => { more()?.click(); });
  expect(more()?.getAttribute("aria-expanded")).toBe("true");
  expect(rows()).toHaveLength(5);
  expect(rows()[3]).toContain("Book the room");
  // The row itself closes it again, as a press on its button does.
  await act(async () => { root.querySelector<HTMLElement>("tbody tr")?.click(); });
  expect(rows()).toHaveLength(2);
});

it("puts what an event was about under what was done in a pane too narrow for both columns", async () => {
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 560, height: 0, top: 0, left: 0, right: 560, bottom: 0, x: 0, y: 0 } as DOMRect);
  try {
    await open();
    await vi.waitFor(() => expect(root.querySelectorAll("thead th")).toHaveLength(4));
    const cells = [...root.querySelectorAll("tbody tr:first-child td")];
    expect(cells[2]?.textContent).toMatch(/^Removed a member.*Sara Okafor$/);
    expect(cells[2]?.querySelector(".adm-about")?.textContent).toMatch(/Sara Okafor$/);
  } finally { box.mockRestore(); }
});

it("says who and when as a sentence, and Clear puts it back", async () => {
  await open();
  const sentence = () => root.querySelector<HTMLElement>('fieldset[aria-label="Whose activity, and when"]');
  const said = () => [...(sentence()?.querySelectorAll('.portal-quiet > [aria-hidden]:first-child') ?? [])].map((e) => e.textContent).join(" ");
  expect(said()).toBe("Anyone, in the last 24 hours");
  expect(button("Clear")).toBeUndefined();
  const pick = (label: string, value: string) => act(async () => {
    const select = root.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`);
    if (select) { select.value = value; select.dispatchEvent(new Event("change", { bubbles: true })); }
  });
  await pick("Who", "usr_sara");
  await pick("Time range", "all");
  expect(said()).toBe("Sara Okafor, at any time");
  await vi.waitFor(() => expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ actor: "usr_sara", since: undefined })));
  await act(async () => { button("Clear")?.click(); });
  expect(said()).toBe("Anyone, in the last 24 hours");
});

it("says how far back it looked when nothing happened", async () => {
  world.params = { range: "1h" };
  world.list.mockResolvedValue([]);
  await act(async () => { render(<Audit />, root); });
  await vi.waitFor(() => expect(root.textContent).toContain("No events in the last hour"));
  expect(root.textContent).not.toContain("No events in the last 24 hours");
});

it("finds what a person did by their name, together with words for the action", async () => {
  world.list.mockResolvedValue([...log, { ...event("a4", "auth.login", "user", "usr_sara"), actorKind: "user", actorUserId: "usr_sara" }]);
  await act(async () => { render(<Audit />, root); });
  await vi.waitFor(() => expect(rows()).toHaveLength(4));
  await type(SEARCH, "sara@acme.test signed in");
  await vi.waitFor(() => expect(rows()).toHaveLength(1));
  expect(rows()[0]).toContain("Signed in");
});

it("puts the time under the name in a slim pane, so what was done has the room", async () => {
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 400, height: 0, top: 0, left: 0, right: 400, bottom: 0, x: 0, y: 0 } as DOMRect);
  try {
    await open();
    await vi.waitFor(() => expect([...root.querySelectorAll("thead th")].map((h) => h.textContent)).toEqual(["Who and when", "Did", "Details"]));
    const first = root.querySelector("tbody tr td");
    expect(first?.querySelector(".adm-when")?.textContent).toMatch(/\S/);
    expect(first?.textContent).toMatch(/^System./);
  } finally { box.mockRestore(); }
});

it("keeps the page's height while a changed filter loads", async () => {
  const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(420);
  try {
    await open();
    let finish!: (rows: typeof log) => void;
    world.list.mockReturnValue(new Promise<typeof log>((done) => { finish = done; }));
    const range = root.querySelector<HTMLSelectElement>('select[aria-label="Time range"]');
    await act(async () => { if (range) { range.value = "7d"; range.dispatchEvent(new Event("change", { bubbles: true })); } });
    const held = () => root.querySelector<HTMLElement>('[aria-label="Loading"]')?.parentElement?.style.minHeight;
    await vi.waitFor(() => expect(held()).toBe("420px"));
    await act(async () => { finish(log); });
    await vi.waitFor(() => expect(rows()).toHaveLength(3));
    expect(root.querySelector('[style*="min-height: 420px"]')).toBeNull();
  } finally { height.mockRestore(); }
});

it("a person an event was about shows with their picture, and pressing a name leaves only what they did", async () => {
  world.list.mockResolvedValue([...log, { ...event("a4", "task.create", "task", "tsk_1", { title: "Plan the launch" }), actorKind: "user", actorUserId: "usr_gone", actor: { id: "usr_gone", name: "Lena Ruiz" } }]);
  await act(async () => { render(<Audit />, root); });
  await vi.waitFor(() => expect(rows()).toHaveLength(4));
  const name = (who: string) => [...root.querySelectorAll<HTMLButtonElement>("tbody button")].find((b) => b.getAttribute("aria-label") === `Show only what ${who} did`);
  // The member who was removed, and the one who was added to a workspace.
  expect(name("Sara Okafor")?.textContent).toContain("Sara Okafor");
  expect(name("Kofi Mensah")?.closest("td")?.textContent).toContain("· Design");
  await act(async () => { name("Lena Ruiz")?.click(); });
  await vi.waitFor(() => expect(world.list).toHaveBeenLastCalledWith("org", expect.objectContaining({ actor: "usr_gone" })));
  // It pressed the name, not the row, and someone who left is still named in the sentence.
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(root.querySelector(".portal-sentence")?.textContent).toContain("Lena Ruiz");
  // The name that is already chosen is not a button.
  await vi.waitFor(() => expect(rows().some((r) => r.includes("Lena Ruiz"))).toBe(true));
  expect(name("Lena Ruiz")).toBeUndefined();
});

const wide = (px: number) => vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: px, height: 0, top: 0, left: 0, right: px, bottom: 0, x: 0, y: 0 } as DOMRect);
const key = (k: string) => act(async () => { (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const pressRow = (i: number) => act(async () => { const row = root.querySelectorAll<HTMLElement>("tbody tr")[i]; row?.focus(); row?.click(); });

it("opens an event beside the log in a wide pane, and the arrows go from one event to the next", async () => {
  const box = wide(1100);
  try {
    await open();
    const panel = () => root.querySelector<HTMLElement>('aside[aria-label="Event details"]');
    const said = () => panel()?.querySelector("h2")?.textContent;
    expect(panel()).toBeNull();
    await pressRow(0);
    expect(said()).toBe("The system removed a member: Sara Okafor.");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(panel()?.querySelector("details")?.open).toBe(false);
    expect(panel()?.querySelector("details")?.textContent).toContain("member.remove");
    await key("ArrowDown");
    expect(said()).toMatch(/^The system invited someone: lena@acme\.test/);
    expect(document.activeElement).toBe(root.querySelectorAll("tbody tr")[1]);
    await key("ArrowDown"); await key("ArrowDown");
    expect(said()).toContain("Kofi Mensah");
    expect(panel()?.querySelector<HTMLButtonElement>('button[aria-label="Older event"]')?.disabled).toBe(true);
    await key("Escape");
    expect(panel()).toBeNull();
    expect(document.activeElement).toBe(root.querySelectorAll("tbody tr")[2]);
  } finally { box.mockRestore(); }
});

it("steps into a closed run, and lets go of an event that a filter leaves out", async () => {
  const box = wide(1100);
  const by = (id: string, name: string) => ({ ...event(id, "task.create", "task", `tsk_${id}`, { name }), actorKind: "user", actorUserId: "usr_sara" });
  world.list.mockResolvedValue([event("m1", "member.remove", "user", "usr_kofi"), by("t3", "Fix sign-in"), by("t2", "Write the guide"), by("t1", "Book the room")]);
  try {
    await act(async () => { render(<Audit />, root); });
    await vi.waitFor(() => expect(rows()).toHaveLength(2));
    await pressRow(0);
    await key("ArrowDown");
    expect(rows()).toHaveLength(5);
    expect(root.querySelector("aside h2")?.textContent).toBe("Sara Okafor created a task: Fix sign-in.");
    await act(async () => { chip("People")?.click(); });
    expect(root.querySelector("aside")).toBeNull();
  } finally { box.mockRestore(); }
});

it("opens an event over the log in a narrow pane, with buttons to the next one", async () => {
  await open();
  await pressRow(0);
  const sheet = () => document.querySelector<HTMLElement>('[role="dialog"]');
  await vi.waitFor(() => expect(sheet()?.textContent).toContain("The system removed a member: Sara Okafor."));
  await act(async () => { sheet()?.querySelector<HTMLButtonElement>('button[aria-label="Older event"]')?.click(); });
  await vi.waitFor(() => expect(sheet()?.textContent).toContain("lena@acme.test"));
});

it("opens the page of what an event was about, for someone who may open it", async () => {
  await open();
  const facts = () => root.ownerDocument.querySelector('[aria-label="Event details"]');
  await act(async () => { [...root.querySelectorAll("tbody tr")].at(2)?.querySelector<HTMLButtonElement>('button[aria-label^="Details of"]')?.click(); });
  await vi.waitFor(() => expect(facts()?.textContent).toContain("About"));
  const link = [...(facts()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Design");
  await act(async () => link?.click());
  expect(world.go).toHaveBeenCalledWith("adminws", { workspace: "ws_design" });
});
