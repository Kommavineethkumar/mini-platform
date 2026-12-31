// @vitest-environment happy-dom
// PTL-27: the offboard sheet previews what moves from the portal's own reads, then the page keeps a done note.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ConfirmHost, ToastHost } from "./kitx";
import { setAccount } from "./portal";
import { Offboarding } from "./sections/Offboarding";

const world = vi.hoisted(() => ({ calls: [] as string[], offboardWrites: [] as unknown[], peopleFails: false, leaving: false, refuse: null as unknown }));
const member = (userId: string, name: string, extra: Record<string, unknown> = {}) => ({ userId, name, email: `${userId}@x.test`, role: "member", status: "active", ...extra });
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", me: { user: { id: "lena" } }, org: { id: "org", name: "Halcyon" }, role: "admin", people: [], reloadPeople: async () => {},
  nameOf: (id: string) => ({ priya: "Priya Nair", lena: "Lena Brandt" })[id] ?? id,
}) }));
vi.mock("./host", async (orig) => ({ ...await orig<typeof import("./host")>(), mini: { portal: { request: async (_a: string, method: string, path: string, body?: unknown) => {
  world.calls.push(`${method} ${path.split("?")[0]}`);
  const p = path.split("?")[0];
  if (p === "/orgs/org/members") return { members: [member("lena", "Lena Brandt", { role: "owner" }), member("ines", "Ines Ferreira", { managerUserId: "priya", ...(world.leaving ? { status: "offboarding", offboardAt: Date.UTC(2100, 0, 1), transferTo: "priya" } : {}) }), member("priya", "Priya Nair"), member("olga", "Olga Berg", { role: "owner" })] };
  if (p === "/orgs/org/people") {
    if (world.peopleFails) throw { status: 503, message: "down" };
    return { people: [{ userId: "ines", name: "Ines Ferreira", managerUserId: "priya", teams: [{ workspaceId: "w1", name: "Finance", role: "member", lead: false }] }, { userId: "kofi", name: "Kofi", managerUserId: "ines" }] };
  }
  if (p === "/orgs/org/devices") return { devices: [{ id: "d1", userId: "ines", name: "Mac", os: "macOS", miniVersion: "1", status: "approved" }] };
  if (p === "/orgs/org/listings") return { listings: [] };
  if (p === "/orgs/org/tasks") return { tasks: path.includes("assignee=user%3Aines") ? [{ id: "t1", title: "Print" }] : [] };
  if (method === "DELETE" && p === "/orgs/org/members/ines/offboard") {
    if (world.refuse) throw world.refuse;
    world.leaving = false;
    return { member: member("ines", "Ines Ferreira") };
  }
  if (method === "POST") {
    world.offboardWrites.push(body);
    return { member: member("ines", "Ines Ferreira", { status: "removed" }) };
  }
  return {};
} } } }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); world.calls.length = 0; world.offboardWrites.length = 0; world.peopleFails = false; world.leaving = false; world.refuse = null; });
const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLButtonElement;
const preview = () => document.body.querySelector('section[aria-label="What moves"]')?.textContent ?? "";

it("says that only an owner offboards an owner, and offers an admin the others", async () => {
  setAccount("acct");
  await act(async () => { render(<Offboarding />, root); });
  const row = (name: string) => [...root.querySelectorAll("tr")].find((r) => r.textContent?.includes(name));
  await vi.waitFor(() => expect(row("Ines Ferreira")?.querySelector("button")).toBeTruthy());
  expect(row("Olga Berg")?.querySelector("button")).toBeNull();
  expect(row("Olga Berg")?.textContent).toContain("Only an owner can");
});

async function openSheet() {
  setAccount("acct");
  await act(async () => { render(<><ConfirmHost /><ToastHost /><Offboarding /></>, root); });
  await vi.waitFor(() => expect(button("Offboard…")).toBeTruthy());
  await act(async () => { [...document.body.querySelectorAll("button")].filter((b) => b.textContent === "Offboard…")[0].click(); });
}

it("previews what moves before the confirm, and keeps a done note after", async () => {
  await openSheet();
  await vi.waitFor(() => expect(preview()).toContain("1 workspace"));
  expect(preview()).toContain("1 open taskIt stays on the board in their name. Give it to somebody else there.");
  expect(preview()).toContain("1 device");
  expect(preview()).toContain("1 report");
  expect(preview()).toContain("Move to their manager, Priya Nair.");
  expect(preview()).toContain("They have published nothing here.");
  const when = document.body.querySelector<HTMLSelectElement>('select[aria-label="When"]') ?? [...document.body.querySelectorAll("select")][0];
  await act(async () => { when.value = "now"; when.dispatchEvent(new Event("change")); });
  await act(async () => { button("Offboard now").click(); });
  await vi.waitFor(() => expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain("Offboard Ines Ferreira?"));
  const review = [...document.body.querySelectorAll('[role="dialog"]')].find((d) => d.textContent?.startsWith("Offboard Ines Ferreira?"));
  const confirm = [...(review?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Offboard now") as HTMLButtonElement;
  await act(async () => { confirm.click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("Done. Ines Ferreira's access ended. Everything moved as previewed."));
  expect(world.calls).toContain("POST /orgs/org/members/ines/offboard");
});

it("does not offboard a member from a confirmation after its sheet closes", async () => {
  await openSheet();
  await vi.waitFor(() => expect(preview()).toContain("1 device"));
  const when = [...document.body.querySelectorAll("select")][0];
  if (!when) throw new Error("Missing time picker");
  await act(async () => { when.value = "now"; when.dispatchEvent(new Event("change")); });
  const cancelSheet = button("Cancel");
  await act(async () => { button("Offboard now").click(); });
  const confirm = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(b => b.textContent === "Offboard now");
  await vi.waitFor(() => expect(confirm()).toBeDefined());
  const stale = confirm();
  await act(async () => { cancelSheet.click(); stale?.click(); });
  expect(world.calls.filter(c => c.startsWith("POST "))).toEqual([]);
  expect(root.textContent).not.toContain("Done. Ines Ferreira");
});

it("says a source could not be read rather than showing a count", async () => {
  world.peopleFails = true;
  await openSheet();
  await vi.waitFor(() => expect(preview()).toContain("1 device"));
  expect(preview()).toContain("Workspaces");
  expect(preview()).toContain("Could not be read.");
});

it("does not send an offboarding confirmation through a replacement Portal account", async () => {
  await openSheet();
  await vi.waitFor(() => expect(preview()).toContain("1 device"));
  const when = document.body.querySelector("select");
  if (!when) throw new Error("Missing time picker");
  await act(async () => { when.value = "now"; when.dispatchEvent(new Event("change")); });
  await act(async () => { button("Offboard now").click(); });
  const confirm = () => [...document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')]
    .find(b => b.textContent === "Offboard now");
  await vi.waitFor(() => expect(confirm()).toBeDefined());
  await act(async () => { setAccount("different-account"); confirm()?.click(); });
  expect(world.calls.filter(c => c.startsWith("POST "))).toEqual([]);
  expect(root.textContent).not.toContain("Done. Ines Ferreira");
});

it("reviews and submits the latest recipient and deadline changed before repaint", async () => {
  await openSheet();
  await vi.waitFor(() => expect(preview()).toContain("1 device"));
  const [when, recipient] = document.body.querySelectorAll<HTMLSelectElement>("select");
  if (!when || !recipient) throw new Error("Missing offboarding choices");
  const startReview = [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(b => b.textContent === "Schedule offboarding");
  if (!startReview) throw new Error("Missing offboarding review button");
  await act(async () => {
    recipient.value = "priya"; recipient.dispatchEvent(new Event("change", { bubbles: true }));
    when.value = "now"; when.dispatchEvent(new Event("change", { bubbles: true }));
    startReview.click();
  });
  const review = () => [...document.body.querySelectorAll('[role="dialog"]')].find(d => d.textContent?.startsWith("Offboard Ines Ferreira?"));
  await vi.waitFor(() => expect(review()?.textContent).toContain("Ines Ferreira loses access now, and their apps move to Priya Nair."));
  expect(world.offboardWrites).toEqual([]);
  const confirm = [...(review()?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Offboard now");
  if (!confirm) throw new Error("Missing reviewed offboarding confirmation");
  await act(async () => {
    recipient.value = "lena"; recipient.dispatchEvent(new Event("change", { bubbles: true }));
    confirm.click();
  });
  await vi.waitFor(() => expect(world.offboardWrites).toEqual([{ transferTo: "priya", at: undefined }]));
});

it("rechecks an incomplete offboarding preview without losing the choices or sending changes", async () => {
  world.peopleFails = true;
  await openSheet();
  await vi.waitFor(() => expect(preview()).toContain("Could not be read."));
  const [when, recipient] = document.body.querySelectorAll<HTMLSelectElement>("select");
  if (!when || !recipient) throw new Error("Missing offboarding choices");
  await act(() => {
    recipient.value = "priya";
    recipient.dispatchEvent(new Event("change", { bubbles: true }));
    when.value = "now";
    when.dispatchEvent(new Event("change", { bubbles: true }));
  });
  world.peopleFails = false;
  const retry = button("Retry preview");
  expect(retry).toBeTruthy();
  await act(() => retry.click());
  await vi.waitFor(() => expect(preview()).toContain("1 workspace"));
  expect(preview()).not.toContain("Could not be read.");
  expect(recipient.value).toBe("priya");
  expect(when.value).toBe("now");
  expect(world.calls.filter(c => c === "GET /orgs/org/people")).toHaveLength(2);
  expect(world.calls.every(c => c.startsWith("GET "))).toBe(true);
  expect(world.offboardWrites).toEqual([]);
});

// The portal ends their access when the removal is scheduled, not on the day (crates/mini-portal/tests/integration/api.rs).
it("says that access ends at once, also when the removal is scheduled for later", async () => {
  await openSheet();
  await vi.waitFor(() => expect(preview()).toContain("Their access ends as soon as you confirm."));
  await act(async () => { button("Schedule offboarding").click(); });
  const review = () => [...document.body.querySelectorAll('[role="dialog"]')].find(d => d.textContent?.startsWith("Offboard Ines Ferreira?"));
  await vi.waitFor(() => expect(review()?.textContent).toContain("Ines Ferreira loses access now. On "));
  expect(review()?.textContent).toContain("Until then you can keep them.");
  expect(document.body.textContent).not.toContain("keeps access");
});

it("keeps somebody whose removal was scheduled, and says why when it is too late", async () => {
  world.leaving = true;
  setAccount("acct");
  await act(async () => { render(<><ConfirmHost /><ToastHost /><Offboarding /></>, root); });
  await vi.waitFor(() => expect(button("Keep them")).toBeTruthy());
  expect(button("Keep them").getAttribute("aria-label")).toBe("Keep Ines Ferreira");
  world.refuse = { code: "conflict", status: 409, message: "", detail: { code: "already_removed" } };
  await act(async () => { button("Keep them").click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("They were already removed. Restore them from Removed people on Members."));
  world.refuse = null;
  await act(async () => { button("Keep them").click(); });
  await vi.waitFor(() => expect(document.body.textContent).toContain("Ines Ferreira stays, and can open Halcyon again"));
  expect(root.textContent).toContain("Nobody is being offboarded.");
});
