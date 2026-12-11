// @vitest-environment happy-dom
// BLD-13: Publish starts by choosing the package from a list (the packages used here before) or typing its path, and ends with a
// pointer to My listings. BLD-14: a listing that was sent back offers Resubmit, which opens Publish for the next version with the
// approver's note, and warns when the chosen package is still the version that was sent back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../../api/client";
import { PublishDialog } from "../library/PublishDialog";
import { MyListings } from "../library/MyListings";
import { MAX_RECENT_PACKAGES, RECENT_PACKAGES_KEY, recentPackages, rememberPackage } from "../library/recentPackages";

const tree = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@x.test" }, orgs: [{ id: "org1", name: "Acme", role: "owner", workspaces: [] }] }] } as never;
const INFO = { appId: "com.acme.quick", name: "Quick commands", version: "0.1.0", publisher: "Acme", sha256: "x", capabilities: [] };
let root: HTMLElement;
beforeEach(() => { localStorage.clear(); root = document.createElement("div"); document.body.appendChild(root); vi.spyOn(api, "inspectPackage").mockResolvedValue(INFO as never); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); localStorage.clear(); });
const flush = async () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const text = () => document.body.textContent ?? "";
const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
const click = async (label: string) => { await act(async () => { btn(label)?.click(); }); await flush(); };

describe("the packages to choose from", () => {
  it("keeps package paths newest first, without repeats or other paths, up to the limit", () => {
    rememberPackage("/b/one.minipkg"); rememberPackage("/b/two.minipkg"); rememberPackage("/b/one.minipkg");
    rememberPackage("relative.minipkg"); rememberPackage("/b/notes.txt");
    expect(recentPackages()).toEqual(["/b/one.minipkg", "/b/two.minipkg"]);
    for (let i = 0; i < 10; i++) rememberPackage(`/b/p${i}.minipkg`);
    expect(recentPackages()).toHaveLength(MAX_RECENT_PACKAGES);
    localStorage.setItem(RECENT_PACKAGES_KEY, "{not json");
    expect(recentPackages()).toEqual([]);
  });

  it("step 1 lists them; choosing one fills the path and goes on with it", async () => {
    rememberPackage("/builds/notes-1.0.0.minipkg");
    rememberPackage("/builds/quick-0.1.0.minipkg");
    const pub = vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "pending" } });
    await act(async () => { render(h(PublishDialog, { tree, onClose: () => {}, goAccounts: () => {} }), root); });
    const list = document.querySelector("[data-testid=publish-recent]") as HTMLElement;
    expect(list.textContent).toContain("quick-0.1.0.minipkg");
    expect(list.textContent).toContain("notes-1.0.0.minipkg");
    const row = [...list.querySelectorAll("[role=radio]")].find((r) => r.textContent?.includes("notes-1.0.0")) as HTMLElement;
    await act(async () => { row.click(); });
    expect((document.querySelector("input") as HTMLInputElement).value).toBe("/builds/notes-1.0.0.minipkg");
    expect(row.getAttribute("aria-checked")).toBe("true");
    await click("Continue"); await click("Continue"); await click("Looks right");
    await click("Publish");
    expect(pub).toHaveBeenCalledWith(expect.objectContaining({ path: "/builds/notes-1.0.0.minipkg" }));
    expect(recentPackages()[0]).toBe("/builds/notes-1.0.0.minipkg");
    expect(document.querySelector("[data-testid=publish-listings-pointer]")?.textContent).toContain("My listings");
  });

  it("with nothing used before, there is no list and the path is typed", async () => {
    await act(async () => { render(h(PublishDialog, { tree, onClose: () => {}, goAccounts: () => {} }), root); });
    expect(document.querySelector("[data-testid=publish-recent]")).toBeNull();
    expect(text()).toContain("Choose a package to publish, or type its path.");
  });
});

describe("Resubmit after Sent back", () => {
  const raw = { listings: [
    { id: "l1", packageId: "com.acme.focus", name: "Focus timer", version: "0.1.0", scopeKind: "org", status: "pending", requestedBy: "u1", requestedAt: 3 },
    { id: "l2", packageId: "com.acme.quick", name: "Quick commands", version: "0.1.0", scopeKind: "org", status: "rejected", requestedBy: "u1", requestedAt: 2, note: "Remove Run programs" },
  ] };

  it("only a sent-back listing offers Resubmit, and only where Publish can open", async () => {
    vi.spyOn(api, "portal").mockResolvedValue(raw);
    const resubmit = vi.fn();
    await act(async () => { render(h(MyListings, { tree, onClose: () => {}, onResubmit: resubmit }), root); });
    await flush();
    expect(text()).toContain("Sent back");
    expect(text()).not.toContain("Rejected");
    const buttons = [...document.body.querySelectorAll("button")].filter((b) => b.textContent?.trim() === "Resubmit…");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.getAttribute("aria-label")).toBe("Resubmit Quick commands");
    await act(async () => { buttons[0]?.click(); });
    expect(resubmit).toHaveBeenCalledWith(expect.objectContaining({ id: "l2", version: "0.1.0" }), "acc1");
    act(() => render(null, root));
    await act(async () => { render(h(MyListings, { tree, onClose: () => {} }), root); });
    await flush();
    expect(btn("Resubmit…")).toBeUndefined();
  });

  it("Publish names what was sent back and why, and warns about the same version", async () => {
    await act(async () => { render(h(PublishDialog, { tree, onClose: () => {}, goAccounts: () => {}, initialAccount: "acc1",
      resubmit: { name: "Quick commands", version: "0.1.0", packageId: "com.acme.quick", note: "Remove Run programs" } }), root); });
    expect(text()).toContain("Resubmit Quick commands");
    expect(text()).toContain("Quick commands 0.1.0 was sent back");
    expect(text()).toContain("Remove Run programs");
    const i = document.querySelector(".mini-dialog input, input") as HTMLInputElement;
    await act(async () => { i.value = "/builds/quick-0.1.0.minipkg"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Continue"); await click("Continue");
    expect(text()).toContain("Same version as the one sent back");
  });
});
