// @vitest-environment happy-dom
// Publishing is a short flow: package, target, approver, confirm, then the status.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PublishDialog } from "../library/PublishDialog";
import { api } from "../../api/client";
import { MyListings } from "../library/MyListings";
import { myListingRows, listingCounts } from "../library/publish";

const tree = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { email: "me@x.test" }, orgs: [] }] } as never;
let root: HTMLElement;
const INFO = { appId: "dev.acme.notes", name: "Notes", version: "1.0.0", publisher: "Acme", sha256: "x", capabilities: [{ id: "storage.kv", label: "Keep its own data", autoGranted: true }, { id: "net.fetch", label: "Reach the internet", reason: "Sync", autoGranted: false }] };
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); vi.spyOn(api, "inspectPackage").mockResolvedValue(INFO as never); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const mount = async (t: unknown = tree, onClose = () => {}) => act(async () => { render(h(PublishDialog, { tree: t as never, onClose, goAccounts: () => {} }), root); });
const flush = async () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const text = () => document.body.textContent ?? "";
const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing value"); return v; };
const click = async (label: string) => act(async () => { must(btn(label)).click(); });
const type = async (v: string) => act(async () => {
  const i = document.body.querySelector("input")!; i.value = v; i.dispatchEvent(new Event("input", { bubbles: true }));
});

describe("publish flow", () => {
  it("asks to connect a portal when there is no account", async () => {
    await mount({ active: {}, local: [], accounts: [] });
    expect(text()).toContain("Connect a portal first");
  });

  it("blocks Continue on a bad package path", async () => {
    await mount();
    expect(text()).toContain("Step 1 of 4");
    await click("Continue");
    expect(text()).toContain("Step 1 of 4");
    expect(document.body.querySelector("[role=alert], .mini-field-error, [aria-invalid=true]")).not.toBeNull();
  });

  it("walks forward and back", async () => {
    await mount();
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); expect(text()).toContain("Step 2 of 4");
    await click("Continue"); expect(text()).toContain("Step 3 of 4");
    await click("Looks right"); expect(text()).toContain("Step 4 of 4");
    expect(text()).toContain("/tmp/notes-1.0.0.minipkg");
    await click("Back"); expect(text()).toContain("Step 3 of 4");
    await click("Back"); await click("Back");
    expect((document.body.querySelector("input") as HTMLInputElement).value).toBe("/tmp/notes-1.0.0.minipkg");
  });

  it("submits and shows the status", async () => {
    const pub = vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "approved" } });
    await mount();
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); await click("Continue"); await click("Looks right");
    await click("Publish");
    expect(pub).toHaveBeenCalledWith({ path: "/tmp/notes-1.0.0.minipkg", account: "acc1", scope: { kind: "user" } });
    expect(btn("Done")).toBeDefined();
  });

  it("submits one reviewed listing and stays open until its confirmation", async () => {
    let confirm!: (result: Awaited<ReturnType<typeof api.publish>>) => void;
    const pending = new Promise<Awaited<ReturnType<typeof api.publish>>>(resolve => { confirm = resolve; });
    const pub = vi.spyOn(api, "publish").mockReturnValue(pending);
    const close = vi.fn();
    await mount(tree, close);
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); await click("Continue"); await click("Looks right");
    const publish = btn("Publish")!;
    const back = btn("Back")!;
    const closeIcon = root.querySelector<HTMLButtonElement>('[aria-label="Close"]')!;
    await act(() => { publish.click(); publish.click(); back.click(); closeIcon.click(); });
    try {
      expect(pub).toHaveBeenCalledExactlyOnceWith({ path: "/tmp/notes-1.0.0.minipkg", account: "acc1", scope: { kind: "user" } });
      expect(close).not.toHaveBeenCalled();
      expect(text()).toContain("Step 4 of 4");
      expect(btn("Publishing…")?.disabled).toBe(true);
    } finally { await act(async () => { confirm({ listing: { status: "approved" } }); await pending; }); }
    await vi.waitFor(() => expect(btn("Done")).toBeDefined());
    expect(pub).toHaveBeenCalledTimes(1);
  });

  it("treats a response without a listing status as unconfirmed", async () => {
    const pub = vi.spyOn(api, "publish").mockResolvedValue({});
    await mount();
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); await click("Continue"); await click("Looks right");
    await click("Publish");
    expect(text()).toContain("Publication not confirmed");
    expect(text()).not.toContain("Published.");
    expect(btn("Publish")).toBeUndefined();
    expect(pub).toHaveBeenCalledTimes(1);
  });

  it("shows the error on the last step and stays there", async () => {
    vi.spyOn(api, "publish").mockRejectedValue(new Error("portal refused"));
    await mount();
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); await click("Continue"); await click("Looks right");
    await click("Publish");
    expect(text()).toContain("Step 4 of 4");
    expect(text()).toContain("portal refused");
  });

  const org = { id: "org1", name: "Acme", role: "owner", workspaces: [{ id: "ws1", name: "Platform", role: "admin", projects: [] }] };
  const tree2 = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@x.test" }, orgs: [org] }] } as never;

  it("offers the scopes as option cards and moves with the arrow keys", async () => {
    await mount(tree2);
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue");
    const group = document.body.querySelector("[role=radiogroup]") as HTMLElement;
    const cards = [...group.querySelectorAll("[role=radio]")] as HTMLElement[];
    expect(cards.length).toBe(3);
    expect(cards.map((c) => c.getAttribute("aria-checked"))).toEqual(["true", "false", "false"]);
    expect(cards[0]!.textContent).toContain("Just me");
    expect(cards[0]!.textContent).toContain("Only you can install it.");
    await act(async () => { cards[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    const now = [...group.querySelectorAll("[role=radio]")] as HTMLElement[];
    expect(now.map((c) => c.getAttribute("aria-checked"))).toEqual(["false", "true", "false"]);
    expect(now.map((c) => c.tabIndex)).toEqual([-1, 0, -1]);
    await act(async () => { now[1]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
    expect((group.querySelectorAll("[role=radio]")[0] as HTMLElement).getAttribute("aria-checked")).toBe("true");
  });

  it("shows what the package can use and names the submit after it", async () => {
    await mount();
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); await click("Continue");
    expect(api.inspectPackage).toHaveBeenCalledWith("/tmp/notes-1.0.0.minipkg");
    expect(text()).toContain("What Notes can use");
    expect(text()).toContain("net.fetch");
    expect(text()).toContain("You'll see the status in My listings.");
    await click("Looks right");
    expect(text()).toContain("Submit Notes 1.0.0?");
  });

  it("carries on when the package cannot be read", async () => {
    vi.spyOn(api, "inspectPackage").mockRejectedValue(new Error("Package file not found."));
    await mount();
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); await click("Continue");
    expect(text()).toContain("could not read the package's permissions");
    await click("Looks right");
    expect(text()).toContain("Submit notes-1.0.0.minipkg?");
  });

  it("hands over to My listings after a submit", async () => {
    vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "pending" } });
    const closed = vi.fn(); const sent = vi.fn();
    await act(async () => { render(h(PublishDialog, { tree: tree as never, onClose: closed, goAccounts: () => {}, onSubmitted: sent }), root); });
    await type("/tmp/notes-1.0.0.minipkg");
    await click("Continue"); await click("Continue"); await click("Looks right");
    await click("Publish");
    expect(closed).toHaveBeenCalled();
    expect(sent).toHaveBeenCalledWith("acc1", expect.objectContaining({ status: "pending" }));
  });
});

describe("my listings", () => {
  const raw = { listings: [
    { id: "l1", packageId: "p1", name: "Focus timer", version: "0.1.0", scope: { kind: "workspace", id: "ws1" }, status: "pending", requestedBy: { id: "u1" }, requestedAt: 3 },
    { id: "l2", packageId: "p2", name: "Quick commands", version: "0.1.0", scopeKind: "org", status: "rejected", requestedBy: "u1", requestedAt: 2, note: "Remove Run programs" },
    { id: "l3", packageId: "p3", name: "Other", version: "1.0.0", scopeKind: "org", status: "approved", requestedBy: "u2", requestedAt: 5 },
    { id: "l4", packageId: "p4", name: "Gradient charts", version: "0.7.0", scopeKind: "org", status: "approved", requestedBy: "u1", requestedAt: 1 },
  ] };
  const org = { id: "org1", name: "Acme", role: "owner", workspaces: [{ id: "ws1", name: "Platform", role: "admin", projects: [] }] };
  const t = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@x.test" }, orgs: [org] }] } as never;

  it("keeps only the caller's rows, newest first, and counts them by status", () => {
    const rows = myListingRows(raw, "u1");
    expect(rows.map((r) => r.id)).toEqual(["l1", "l2", "l4"]);
    expect(listingCounts(rows)).toEqual({ pending: 1, approved: 1, rejected: 1, withdrawn: 0 });
  });

  it("shows chips with counts and rows, and filters by chip", async () => {
    const call = vi.spyOn(api, "portal").mockResolvedValue(raw);
    await act(async () => { render(h(MyListings, { tree: t, onClose: () => {} }), root); });
    await flush();
    expect(call).toHaveBeenCalledWith("acc1", "GET", "orgs/org1/listings");
    const chips = [...document.body.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(chips).toEqual(expect.arrayContaining(["Pending 1", "Approved 1", "Sent back 1", "Withdrawn 0"]));
    expect(text()).toContain("Focus timer 0.1.0");
    expect(text()).not.toContain("Other 1.0.0");
    expect(text()).toContain("Remove Run programs");
    await click("Sent back 1");
    expect(text()).toContain("Quick commands 0.1.0");
    expect(text()).not.toContain("Focus timer 0.1.0");
  });

  it("checks listings without implying an unconfirmed publication succeeded or failed", async () => {
    const portal = vi.spyOn(api, "portal").mockResolvedValue({ listings: [] });
    const publish = vi.spyOn(api, "publish");
    await act(() => render(h(MyListings, { tree: t, account: "acc1", onClose: () => {},
      outcome: { status: "unknown", text: "Portal did not confirm the status." },
    }), root));
    await flush();
    expect(text()).toContain("Publication not confirmed");
    expect(text()).toContain("No listing was returned");
    expect(text()).not.toContain("Nothing published yet");
    expect(portal).toHaveBeenCalledExactlyOnceWith("acc1", "GET", "orgs/org1/listings");
    expect(publish).not.toHaveBeenCalled();
  });

  it("hides the first account's rows and publication notice while checking another account", async () => {
    const sharedOrg = { ...org };
    const accounts = [{ id: "acc1", portalUrl: "https://first.example", user: { id: "u1", email: "first@fixture.test" }, orgs: [sharedOrg] }, { id: "acc2", portalUrl: "https://second.example", user: { id: "u2", email: "second@fixture.test" }, orgs: [sharedOrg] }];
    let finish!: () => void;
    const held = new Promise((_, reject) => { finish = () => reject(new Error("Second account offline")); });
    void held.catch(() => {});
    const portal = vi.spyOn(api, "portal").mockResolvedValueOnce(raw).mockReturnValueOnce(held).mockResolvedValueOnce({ listings: [] });
    await act(() => render(h(MyListings, { tree: { active: {}, local: [], accounts } as never, account: "acc1",
      outcome: { status: "pending", text: "First account submitted." }, onClose: () => {},
    }), root));
    await vi.waitFor(() => expect(text()).toContain("Focus timer"));
    expect(text()).toContain("First account submitted.");
    const account = root.querySelector("select")!;
    await act(() => { account.value = "acc2"; account.dispatchEvent(new Event("change", { bubbles: true })); });
    try {
      expect(text()).not.toContain("Focus timer");
      expect(text()).not.toContain("First account submitted.");
    } finally { await act(() => finish()); }
    await vi.waitFor(() => expect(text()).toContain("Mini cannot load your listings"));
    expect(text()).not.toContain("Focus timer");
    await act(() => root.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    await vi.waitFor(() => expect(text()).toContain("Nothing published yet"));
    expect(portal.mock.calls.map(([account, method]) => [account, method])).toEqual([["acc1", "GET"], ["acc2", "GET"], ["acc2", "GET"]]);
  });

  it("does not claim nothing was published when one organisation did not answer", async () => {
    const accounts = [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@fixture.test" },
      orgs: [org, { ...org, id: "org2" }] }];
    let available = false;
    const portal = vi.spyOn(api, "portal").mockImplementation(async (_account, _method, path) => {
      if (path.includes("/org2/")) {
        if (!available) throw new Error("Second organisation unavailable");
        return raw;
      }
      return { listings: [] };
    });
    await act(() => render(h(MyListings, { tree: { active: {}, local: [], accounts } as never, onClose: () => {} }), root));
    await flush();
    expect(text()).not.toContain("Nothing published yet");
    expect(text()).toContain("Some listings couldn’t be checked");
    expect(text()).not.toContain("Focus timer");
    available = true;
    await click("Retry listing check");
    await vi.waitFor(() => expect(text()).toContain("Focus timer"));
    expect(text()).not.toContain("Some listings couldn’t be checked");
    expect(portal.mock.calls.map(([, method, path]) => [method, path])).toEqual([
      ["GET", "orgs/org1/listings"], ["GET", "orgs/org2/listings"],
      ["GET", "orgs/org1/listings"], ["GET", "orgs/org2/listings"],
    ]);
  });

  it.each([["missing", {}], ["not an array", { listings: null }]] as const)(
    "lets My listings retry when the response array is %s",
    async (_shape, unreadable) => {
      const portal = vi.spyOn(api, "portal").mockResolvedValueOnce(unreadable).mockResolvedValueOnce({ listings: [] });
      const publish = vi.spyOn(api, "publish").mockRejectedValue(new Error("Unexpected publish from a read"));
      const open = () => h(MyListings, { tree: t, account: "acc1", onClose: () => {} });
      await act(() => render(open(), root));
      await flush();
      expect(text()).not.toContain("Nothing published yet");
      expect(text()).toContain("Mini cannot load your listings");
      await click("Try again");
      await vi.waitFor(() => expect(text()).toContain("Nothing published yet"));
      expect(text()).not.toContain("Mini cannot load your listings");
      expect(portal.mock.calls).toEqual([
        ["acc1", "GET", "orgs/org1/listings"],
        ["acc1", "GET", "orgs/org1/listings"],
      ]);
      expect(publish).not.toHaveBeenCalled();
    },
  );

  it("keeps confirmed My listings rows when another organisation returns no listings array", async () => {
    const accounts = [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@fixture.test" },
      orgs: [org, { ...org, id: "org2" }] }];
    let available = false;
    const later = { ...raw.listings[0]!, id: "l5", name: "Teammate checklist" };
    const portal = vi.spyOn(api, "portal").mockImplementation(async (_account, _method, path) => {
      if (path === "orgs/org1/listings") return raw;
      if (path === "orgs/org2/listings") return available ? [later] : {};
      throw new Error("Unexpected fixture path");
    });
    const publish = vi.spyOn(api, "publish").mockRejectedValue(new Error("Unexpected publish from a read"));
    await act(() => render(h(MyListings, { tree: { active: {}, local: [], accounts } as never, onClose: () => {} }), root));
    await flush();
    expect(text()).toContain("Focus timer 0.1.0");
    expect(text()).not.toContain("Teammate checklist");
    expect(text()).toContain("Some listings couldn’t be checked");

    available = true;
    await click("Retry listing check");
    await vi.waitFor(() => expect(text()).toContain("Teammate checklist 0.1.0"));
    expect(text()).toContain("Focus timer 0.1.0");
    expect(text()).not.toContain("Some listings couldn’t be checked");
    expect(portal.mock.calls).toEqual([
      ["acc1", "GET", "orgs/org1/listings"], ["acc1", "GET", "orgs/org2/listings"],
      ["acc1", "GET", "orgs/org1/listings"], ["acc1", "GET", "orgs/org2/listings"],
    ]);
    expect(publish).not.toHaveBeenCalled();
  });

  it("treats a legacy bare empty array as a confirmed empty listing read", async () => {
    const portal = vi.spyOn(api, "portal").mockResolvedValue([]);
    await act(() => render(h(MyListings, { tree: t, onClose: () => {} }), root));
    await flush();
    expect(text()).toContain("Nothing published yet");
    expect(text()).not.toContain("Mini cannot load your listings");
    expect(portal).toHaveBeenCalledExactlyOnceWith("acc1", "GET", "orgs/org1/listings");
  });

  it("says so when nothing was published, and when the portal fails", async () => {
    vi.spyOn(api, "portal").mockResolvedValue({ listings: [] });
    await act(async () => { render(h(MyListings, { tree: t, onClose: () => {} }), root); });
    await flush();
    expect(text()).toContain("Nothing published yet");
    act(() => render(null, root));
    vi.spyOn(api, "portal").mockRejectedValue(new Error("offline"));
    await act(async () => { render(h(MyListings, { tree: t, onClose: () => {} }), root); });
    await flush();
    expect(text()).toContain("Mini cannot load your listings");
  });
});
