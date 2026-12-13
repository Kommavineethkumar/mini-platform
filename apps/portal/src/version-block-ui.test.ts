// @vitest-environment happy-dom
// A version the portal operator blocked, as the Catalog's listing sheet shows it: everyone sees the notice; only the
// operator gets "Unblock version", which asks first, calls the portal, refreshes on success, and stays put on a refusal.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Listing } from "./types";
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };

const world = vi.hoisted(() => ({ operator: true, confirm: true, renderConfirmation: false, fail: false, calls: [] as string[], decisions: [] as unknown[], holdReview: undefined as Promise<boolean> | undefined, holdDecision: undefined as Promise<unknown> | undefined }));

vi.mock("./session", () => ({
  useSession: () => ({ isOperator: world.operator, org: { workspaces: [{ id: "design", name: "Design" }, { id: "support", name: "Support" }] }, nameOf: (id: string) => id }),
}));
vi.mock("./sections/common", async (orig) => {
  const actual = await orig<typeof import("./sections/common")>();
  return { ...actual, scopeLabel: (...args: Parameters<typeof actual.scopeLabel>) => world.renderConfirmation ? actual.scopeLabel(...args) : "Acme" };
});
vi.mock("./kitx", async (orig) => {
  const actual = await orig<typeof import("./kitx")>();
  return { ...actual, confirmDialog: async (o: Parameters<typeof actual.confirmDialog>[0]) => {
    world.calls.push(`confirm ${o.title}`);
    return world.renderConfirmation ? actual.confirmDialog(o) : world.holdReview ?? world.confirm;
  } };
});
vi.mock("./portal", async (orig) => ({
  ...(await orig<typeof import("./portal")>()),
  decideListing: async (id: string, body: { decision: string }) => { world.calls.push(`decide ${id} ${body.decision}`); world.decisions.push(body); return world.holdDecision; },
  unblockVersion: async (id: string, v: string) => { world.calls.push(`unblock ${id} ${v}`); if (world.fail) throw new Error("refused"); return {}; },
}));

const listing = (o: Partial<Listing> = {}) => ({
  id: "lst_1", packageId: "dev.acme.notes", version: "1.2.0", name: "Notes", status: "approved", availability: "available",
  scopeKind: "org", scopeId: "org_1", requestedBy: "u1", requestedAt: Date.now(), capabilities: [], versionBlockedAt: Date.UTC(2026, 11, 1), ...o,
}) as Listing;

const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => { render(null, root); Object.assign(world, { operator: true, confirm: true, renderConfirmation: false, fail: false, calls: [], decisions: [], holdReview: undefined, holdDecision: undefined }); });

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


it("sends only one Catalog decision when Approve and Reject are pressed before repaint", async () => {
  let release!: (result: unknown) => void;
  world.holdDecision = new Promise(resolve => { release = resolve; });
  try {
    const opened = await open(listing({ status: "pending", versionBlockedAt: null }));
    const buttons = [...root.querySelectorAll<HTMLButtonElement>("button")];
    const approve = buttons.find(b => b.textContent?.startsWith("Approve for "))!;
    const reject = buttons.find(b => b.textContent === "Reject")!;
    await act(() => { approve.click(); reject.click(); });
    expect(world.calls).toEqual(["decide lst_1 approve"]);
    expect(approve.disabled).toBe(true);
    expect(reject.disabled).toBe(true);
    expect(root.querySelector("textarea")?.disabled).toBe(true);
    await act(async () => { release({}); await world.holdDecision; });
    expect(opened.decided()).toBe(1);
  } finally { release({}); }
});

it("does not send a Catalog listing decision until the optional note is finished", async () => {
  await open(listing({ status: "pending", versionBlockedAt: null }));
  const note = root.querySelector("textarea") as HTMLTextAreaElement;
  const approval = () => must([...root.querySelectorAll("button")].find(b => b.textContent?.startsWith("Approve for ")));
  const fire = (name: string) => note.dispatchEvent(new Event(name, { bubbles: true }));
  await act(() => {
    fire("compositionstart");
    note.value = "確認"; fire("input");
    approval().click();
  });
  expect(world.decisions).toEqual([]);
  expect(approval().disabled).toBe(true);
  await act(() => { note.value = "確認して承認しました"; fire("compositionend"); });
  await click(approval());
  expect(world.decisions).toEqual([{ decision: "approve", note: "確認して承認しました", availability: "available" }]);
});

it("uses the latest suggested choice and note in a Catalog approval before repaint", async () => {
  await open(listing({ status: "pending", versionBlockedAt: null, availability: "required" }));
  const menu = root.querySelector("select") as HTMLSelectElement, note = root.querySelector("textarea") as HTMLTextAreaElement;
  const approve = must([...root.querySelectorAll("button")].find(b => b.textContent?.startsWith("Approve for ")));
  expect(menu.value).toBe("required");
  await act(async () => {
    menu.value = "available"; menu.dispatchEvent(new Event("change", { bubbles: true }));
    note.value = " Let teammates choose "; note.dispatchEvent(new Event("input", { bubbles: true }));
    approve.click();
  });
  expect(world.decisions).toEqual([{ decision: "approve", note: "Let teammates choose", availability: "available" }]);
});

it("retires Catalog approvals immediately after the listing sheet closes", async () => {
  const { ReviewSheet } = await import("./sections/Catalog");
  const l = listing({ status: "pending", versionBlockedAt: null });
  const close = vi.fn(), decided = vi.fn();
  const show = () => act(async () => { render(h(ReviewSheet, { listing: l, onClose: close, onDecided: decided }), root); });
  const approve = () => must([...root.querySelectorAll("button")].find(b => b.textContent?.startsWith("Approve for ")));
  await show();
  const x = root.querySelector<HTMLButtonElement>('button[aria-label="Close"]') as HTMLButtonElement;
  const stale = approve();
  await act(() => { x.click(); stale.click(); x.click(); });
  expect(world.calls).toEqual([]);
  expect(close).toHaveBeenCalledOnce();
  await act(() => render(null, root));
  await show();
  await click(approve());
  expect(world.calls).toEqual(["decide lst_1 approve"]);
  expect(decided).toHaveBeenCalledOnce();
});

it("does not apply an old Unblock confirmation after the listing sheet is replaced", async () => {
  let release!: (approved: boolean) => void;
  world.holdReview = new Promise(resolve => { release = resolve; });
  try {
    const first = await open(listing());
    await act(() => { unblockButton()!.click(); });
    const next = await open(listing({ id: "lst_2", packageId: "dev.fixture.reader", version: "2.0.0", name: "Reader" }));
    await act(async () => { release(true); await world.holdReview; });
    expect(world.calls).toEqual(["confirm Unblock Notes 1.2.0?"]);
    expect(first.decided()).toBe(0);
    expect(next.decided()).toBe(0);
    expect(unblockButton()?.disabled).toBe(false);
    expect(root.textContent).toContain("Version 2.0.0 is blocked");
  } finally { release(false); }
});

describe("the listing sheet's wording (PTL-36)", () => {
  it("calls an available listing suggested, as the publish and template forms do", async () => {
    await open(listing({ versionBlockedAt: null }));
    expect(document.body.textContent).toContain("Members get it as: suggested (members choose).");
    await open(listing({ versionBlockedAt: null, availability: "required" }));
    expect(document.body.textContent).toContain("Members get it as: required (installed for everyone it covers).");
  });
});

it("names the one scoped Catalog listing that Block will change", async () => {
  world.renderConfirmation = true;
  const { ReviewSheet } = await import("./sections/Catalog");
  const { ConfirmHost } = await import("./kitx");
  const selected = listing({ id: "lst_design", scopeKind: "workspace", scopeId: "design", versionBlockedAt: null });
  await act(() => render(h("div", {}, h(ReviewSheet, { listing: selected, onClose: () => {}, onDecided: () => {} }), h(ConfirmHost, {})), root));
  const block = (scope: ParentNode) => must([...scope.querySelectorAll("button")].find(b => b.textContent?.trim() === "Block"));
  await click(block(root));
  const confirmation = must([...document.body.querySelectorAll('[role="dialog"]')].find(d => d.textContent?.includes("Notes 1.2.0?")));
  expect(confirmation.textContent).toContain("This blocks only the listing for Workspace · Design.");
  expect(confirmation.textContent).toContain("Other listings of this version are unchanged.");
  expect(confirmation.textContent).not.toContain("everywhere");
  expect(world.decisions).toEqual([]);
  await click(block(confirmation));
  expect(world.calls).toEqual(["confirm Block this listing for Notes 1.2.0?", "decide lst_design block"]);
});
