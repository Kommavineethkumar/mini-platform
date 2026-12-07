// @vitest-environment happy-dom
// A version the portal operator blocked, as the Catalog's listing sheet shows it: everyone sees the notice; only the
// operator gets "Unblock version", which asks first, calls the portal, refreshes on success, and stays put on a refusal.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Listing } from "./types";

const world = vi.hoisted(() => ({ operator: true, confirm: true, fail: false, calls: [] as string[] }));

vi.mock("./session", () => ({
  useSession: () => ({ isOperator: world.operator, nameOf: (id: string) => id }),
}));
vi.mock("./sections/common", async (orig) => ({
  ...(await orig<typeof import("./sections/common")>()),
  scopeLabel: () => "Acme",
}));
vi.mock("./kitx", async (orig) => ({
  ...(await orig<typeof import("./kitx")>()),
  confirmDialog: async (o: { title: string }) => { world.calls.push(`confirm ${o.title}`); return world.confirm; },
}));
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  unblockVersion: async (id: string, v: string) => { world.calls.push(`unblock ${id} ${v}`); if (world.fail) throw new Error("refused"); return {}; },
}));

const listing = (o: Partial<Listing> = {}) => ({
  id: "lst_1", packageId: "dev.acme.notes", version: "1.2.0", name: "Notes", status: "approved", availability: "available",
  scopeKind: "org", scopeId: "org_1", requestedBy: "u1", requestedAt: Date.now(), capabilities: [], versionBlockedAt: Date.UTC(2026, 11, 1), ...o,
}) as Listing;

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => { render(null, root); Object.assign(world, { operator: true, confirm: true, fail: false, calls: [] }); });

async function open(l: Listing) {
  const { ReviewSheet } = await import("./sections/Catalog");
  let decided = 0;
  await act(async () => { render(h(ReviewSheet, { listing: l, onClose: () => {}, onDecided: () => { decided++; } }), root); });
  return { decided: () => decided };
}
const unblockButton = () => [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Unblock version") as HTMLButtonElement | undefined;
const click = (b: HTMLButtonElement) => act(async () => { b.click(); await new Promise((r) => setTimeout(r, 0)); });

describe("a blocked version in the listing sheet", () => {
  it("tells a member it is blocked and that only the operator can unblock it, with no Unblock control", async () => {
    world.operator = false;
    await open(listing());
    expect(document.body.textContent).toContain("Version 1.2.0 is blocked on this whole portal");
    expect(document.body.textContent).toContain("Only the portal operator can unblock it.");
    expect(unblockButton()).toBeUndefined();
  });

  it("shows no notice for a version that is not blocked", async () => {
    await open(listing({ versionBlockedAt: null }));
    expect(document.body.textContent).not.toContain("is blocked on this whole portal");
    expect(unblockButton()).toBeUndefined();
  });

  it("lets the operator unblock after confirming, then refreshes", async () => {
    const s = await open(listing());
    expect(document.body.textContent).not.toContain("Only the portal operator");
    await click(unblockButton()!);
    expect(world.calls).toEqual(["confirm Unblock Notes 1.2.0?", "unblock dev.acme.notes 1.2.0"]);
    await vi.waitFor(() => expect(s.decided()).toBe(1));
  });

  it("does nothing when the operator cancels the confirmation", async () => {
    world.confirm = false;
    const s = await open(listing());
    await click(unblockButton()!);
    expect(world.calls).toEqual(["confirm Unblock Notes 1.2.0?"]);
    expect(s.decided()).toBe(0);
  });

  it("on a refusal keeps the sheet as it was, does not refresh, and the button works again", async () => {
    world.fail = true;
    const s = await open(listing());
    await click(unblockButton()!);
    expect(world.calls).toEqual(["confirm Unblock Notes 1.2.0?", "unblock dev.acme.notes 1.2.0"]);
    expect(s.decided()).toBe(0);
    await vi.waitFor(() => expect(unblockButton()!.disabled).toBe(false));
    expect(document.body.textContent).toContain("Version 1.2.0 is blocked on this whole portal");
  });
});
