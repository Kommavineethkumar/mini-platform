// @vitest-environment happy-dom
// PTL-27: the offboard sheet previews what moves from the portal's own reads, then the page keeps a done note.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { ConfirmHost, ToastHost } from "./kitx";
import { clearPortalGetCache, setAccount } from "./portal";
import { Offboarding } from "./sections/Offboarding";

const world = vi.hoisted(() => ({ calls: [] as string[], offboardWrites: [] as unknown[], peopleFails: false }));
const member = (userId: string, name: string, extra: Record<string, unknown> = {}) => ({ userId, name, email: `${userId}@x.test`, role: "member", status: "active", ...extra });
vi.mock("./session", () => ({ useSession: () => ({
  account: "acct", me: { user: { id: "lena" } }, org: { id: "org", name: "Halcyon" }, role: "admin", people: [], reloadPeople: async () => {},
  nameOf: (id: string) => ({ priya: "Priya Nair", lena: "Lena Brandt" })[id] ?? id,
}) }));
vi.mock("./host", async (orig) => ({ ...await orig<typeof import("./host")>(), mini: { portal: { request: async (_a: string, method: string, path: string, body?: unknown) => {
  world.calls.push(`${method} ${path.split("?")[0]}`);
  const p = path.split("?")[0];
  if (p === "/orgs/org/members") return { members: [member("lena", "Lena Brandt", { role: "owner" }), member("ines", "Ines Ferreira", { managerUserId: "priya" }), member("priya", "Priya Nair")] };
  if (p === "/orgs/org/people") {
    if (world.peopleFails) throw { status: 503, message: "down" };
    return { people: [{ userId: "ines", name: "Ines Ferreira", managerUserId: "priya", teams: [{ workspaceId: "w1", name: "Finance", role: "member", lead: false }] }, { userId: "kofi", name: "Kofi", managerUserId: "ines" }] };
  }
  if (p === "/orgs/org/devices") return { devices: [{ id: "d1", userId: "ines", name: "Mac", os: "macOS", miniVersion: "1", status: "approved" }] };
  if (p === "/orgs/org/listings") return { listings: [] };
  if (method === "POST") {
    world.offboardWrites.push(body);
    return { member: member("ines", "Ines Ferreira", { status: "removed" }) };
  }
  return {};
} } } }));

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { render(null, root); world.calls.length = 0; world.offboardWrites.length = 0; world.peopleFails = false; });
const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === label) as HTMLButtonElement;
const preview = () => document.body.querySelector('section[aria-label="What moves"]')?.textContent ?? "";

async function openSheet() {
  clearPortalGetCache();
  setAccount("acct");
  await act(async () => { render(<><ConfirmHost /><ToastHost /><Offboarding /></>, root); });
  await vi.waitFor(() => expect(button("Offboard…")).toBeTruthy());
  await act(async () => { [...document.body.querySelectorAll("button")].filter((b) => b.textContent === "Offboard…")[0].click(); });
}

it("previews what moves before the confirm, and keeps a done note after", async () => {
  await openSheet();
  await vi.waitFor(() => expect(preview()).toContain("1 workspace"));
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
  await vi.waitFor(() => expect(review()?.textContent).toContain("Ines Ferreira loses access now, and their work moves to Priya Nair."));
  expect(world.offboardWrites).toEqual([]);
  const confirm = [...(review()?.querySelectorAll("button") ?? [])].find(b => b.textContent === "Offboard now");
  if (!confirm) throw new Error("Missing reviewed offboarding confirmation");
  await act(async () => {
    recipient.value = "lena"; recipient.dispatchEvent(new Event("change", { bubbles: true }));
    confirm.click();
  });
  await vi.waitFor(() => expect(world.offboardWrites).toEqual([{ transferTo: "priya", at: undefined }]));
});

const offboardReview = () => [...document.body.querySelectorAll('[role="dialog"]')].find(d => d.textContent?.startsWith("Offboard Ines Ferreira?"));
const finalOffboard = (label: string) => [...(offboardReview()?.querySelectorAll("button") ?? [])].find(b => b.textContent === label);
const setOption = (select: HTMLSelectElement, value: string) => {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
};

it("P3789 does not execute an elapsed time from a scheduled offboarding confirmation", async () => {
  const start = new Date(2030, 10, 13, 12).getTime();
  const initialDeadline = start + 3_600_000;
  const tomorrow = new Date(start);
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(18, 0, 0, 0);
  let now = start;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  try {
    await openSheet();
    await vi.waitFor(() => expect(preview()).toContain("1 device"));
    const [when, recipient] = document.body.querySelectorAll<HTMLSelectElement>("select");
    if (!when || !recipient) throw new Error("Missing offboarding choices");
    await act(() => { setOption(when, "1h"); setOption(recipient, "priya"); });
    await act(async () => { button("Schedule offboarding").click(); });
    await vi.waitFor(() => expect(offboardReview()?.textContent).toContain("keeps access until"));
    const oldSchedule = finalOffboard("Schedule offboarding");
    if (!oldSchedule) throw new Error("Missing scheduled confirmation");
    now = initialDeadline;
    await act(async () => { oldSchedule.click(); });
    expect(world.offboardWrites, "A reviewed future offboarding must not run at its expired deadline").toEqual([]);
    const warning = [...document.body.querySelectorAll('[role="alert"]')].find(e => e.textContent?.includes("scheduled time has passed"));
    expect(warning?.textContent).toContain("Choose a new time or select Now.");
    expect(button("Schedule offboarding")?.disabled).toBe(true);
    expect(button("Offboard now")).toBeUndefined();
    expect(recipient.value).toBe("priya");
    expect(when.value).toBe("1h");

    await act(() => { setOption(when, "tomorrow"); oldSchedule.click(); });
    expect(world.offboardWrites).toEqual([]);
    await act(async () => { button("Schedule offboarding").click(); });
    await vi.waitFor(() => expect(offboardReview()?.textContent).toContain("work moves to Priya Nair"));
    const confirm = finalOffboard("Schedule offboarding");
    if (!confirm) throw new Error("Missing fresh confirmation");
    await act(async () => { confirm.click(); });
    expect(world.offboardWrites).toEqual([{ transferTo: "priya", at: tomorrow.getTime() }]);
  } finally { clock.mockRestore(); }
});

it("keeps the existing explicit immediate review for a still-future time within 90 seconds", async () => {
  const start = new Date(2030, 10, 13, 12).getTime();
  let now = start;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => now);
  try {
    await openSheet();
    await vi.waitFor(() => expect(preview()).toContain("1 device"));
    const [when, recipient] = document.body.querySelectorAll<HTMLSelectElement>("select");
    if (!when || !recipient) throw new Error("Missing offboarding choices");
    await act(() => { setOption(when, "1h"); });
    now = start + 3_600_000 - 60_000;
    await act(() => { setOption(recipient, "priya"); });
    expect(button("Offboard now")).toBeTruthy();
    await act(async () => { button("Offboard now").click(); });
    await vi.waitFor(() => expect(offboardReview()?.textContent).toContain("loses access now"));
    expect(world.offboardWrites).toEqual([]);
    const confirm = finalOffboard("Offboard now");
    if (!confirm) throw new Error("Missing immediate confirmation");
    await act(async () => { confirm.click(); });
    expect(world.offboardWrites).toEqual([{ transferTo: "priya", at: undefined }]);
  } finally { clock.mockRestore(); }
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
