// @vitest-environment happy-dom
// AK23 and AK5 in a DOM: the update icon (tip on hover and focus, click updates, review on added permissions, error chip, hidden
// when off), and the screenshots strip with its lightbox, which draw from catalogue data alone (offline).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, HostError } from "../api/client";
import { UpdateButton, tipCentre } from "./UpdateButton";
import { UpdateReview } from "./UpdateReview";
import { Screenshots } from "../pages/library/Screenshots";
import { recentUpdates, updateFailures, updateOffers, updateReview, updatingApps, UPDATE_TIP } from "../state/updates";
import type { UpdateOffer } from "../state/updatesModel";
import { must } from "../testSupport";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); updateFailures.value = {}; recentUpdates.value = {}; updateReview.value = null; updatingApps.value = new Set(); updateOffers.value = {}; });
afterEach(() => { act(() => { render(null, root); }); root.remove(); document.getElementById("mini-overlay-root")?.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const offer = (o: Partial<UpdateOffer> = {}): UpdateOffer => ({ appId: "a", name: "Alpha", from: "1.0.0", to: "1.1.0", added: [], policy: "click", locked: false, ...o });
const mount = (o?: UpdateOffer) => act(() => { render(h(UpdateButton, { appId: "a", offer: o }), root); });
const btn = () => root.querySelector<HTMLButtonElement>(".upd-btn");
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("update icon", () => {
  it("keeps its tip inside the window when the icon sits at the window's edge", () => {
    expect(tipCentre(700, 180, 1440)).toBe(700);          // room on both sides: centred on the icon
    expect(tipCentre(30, 180, 1440)).toBe(98);            // first sidebar column: 8 px in from the left edge
    expect(tipCentre(1430, 180, 1440)).toBe(1342);        // and from the right
    expect(tipCentre(30, 400, 390)).toBe(195);            // wider than the window: centred in it
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(180);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 20, width: 20, bottom: 40 } as DOMRect);
    mount(offer());
    act(() => { must(btn()).dispatchEvent(new MouseEvent("mouseenter")); });
    expect(document.querySelector<HTMLElement>(".upd-tip")!.style.left).toBe("98px");
  });
  it("is a real button, reachable by keyboard, named with the tip and the app", () => {
    mount(offer());
    const b = must(btn());
    expect(b.tagName).toBe("BUTTON");
    expect(b.tabIndex).toBe(0);
    expect(b.getAttribute("aria-label")).toBe(`${UPDATE_TIP}: Alpha`);
  });
  it("shows the tip on hover and on keyboard focus, and hides it after", () => {
    mount(offer());
    const b = must(btn());
    act(() => { b.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); b.dispatchEvent(new MouseEvent("mouseenter")); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe("Update available - click to update");
    act(() => { b.dispatchEvent(new MouseEvent("mouseleave")); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    act(() => { b.focus(); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(UPDATE_TIP);
    act(() => { b.blur(); });
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
  });
  it("is hidden when the policy is off, and when nothing is on offer", () => {
    mount(offer({ policy: "off" }));
    expect(btn()).toBeNull();
    mount(undefined);
    expect(btn()).toBeNull();
  });
  it("updates on click and does not open the thing it sits on", async () => {
    const spy = vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: {} as never });
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    const outer = vi.fn();
    act(() => { render(h("div", { onClick: outer }, h(UpdateButton, { appId: "a", offer: offer() })), root); });
    act(() => { must(btn()).click(); });
    await flush();
    expect(spy).toHaveBeenCalledWith("a", { version: "1.1.0" });
    expect(outer).not.toHaveBeenCalled();
  });
  it("opens the review when the update adds a permission", async () => {
    const review = { reviewId: "r1", app: { id: "a", name: "Alpha", version: "1.1.0", publisher: "Acme" }, capabilities: [], scope: { kind: "user" }, update: { from: "1.0.0", added: [{ id: "host.process", change: "new" as const }] } };
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "review", review });
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    mount(offer({ added: review.update.added }));
    act(() => { must(btn()).click(); });
    await flush();
    expect(updateReview.value?.review.reviewId).toBe("r1");
  });
  it("closes a withdrawn permission review and checks offers without starting another update", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    const capability = { id: "host.process" as const, autoGranted: false };
    const review = { reviewId: "r1", app: { id: "a", name: "Alpha", version: "1.1.0", publisher: "Acme" }, capabilities: [capability], scope: { kind: "user" }, update: { from: "1.0.0", added: [{ ...capability, change: "new" as const }] } };
    const update = vi.spyOn(api, "updateApp").mockResolvedValue({ status: "review", review });
    const refresh = vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    const confirm = vi.spyOn(api, "confirmInstall")
      .mockRejectedValueOnce(new Error("Try the connection again."))
      .mockRejectedValueOnce(new HostError(409, { code: "conflict", message: "Offer changed.", detail: { reason: "update_review_offer_changed" } }));
    act(() => render(h("div", {}, h(UpdateButton, { appId: "a", offer: offer() }), h(UpdateReview, {})), root));
    const action = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name)!;
    act(() => { must(btn()).focus(); must(btn()).click(); });
    await flush();
    act(() => action("Update without new access").click());
    await flush();
    expect(root.textContent).toContain("Try the connection again.");
    expect(action("Accept and update").disabled).toBe(false);
    act(() => action("Accept and update").click());
    await flush();
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("This update offer changed");
    expect(document.activeElement).toBe(action("Check for updates"));
    expect(action("Accept and update").disabled).toBe(true);
    expect(action("Update without new access").disabled).toBe(true);
    act(() => action("Update without new access").click());
    expect(confirm.mock.calls).toEqual([["r1", []], ["r1", ["host.process"]]]);
    expect(refresh).toHaveBeenCalledTimes(1);
    act(() => action("Check for updates").click());
    await flush();
    expect(updateReview.value).toBeNull();
    expect(document.activeElement).toBe(btn());
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(update).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(2);
  });
  it("shows an error chip when the update fails, and the tip says so", async () => {
    vi.spyOn(api, "updateApp").mockRejectedValue(new Error("It could not start."));
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    mount(offer());
    act(() => { must(btn()).click(); });
    await flush();
    mount(offer());
    expect(must(btn()).dataset.state).toBe("error");
    act(() => { must(btn()).focus(); });
    expect(document.querySelector('[role="tooltip"]')?.textContent).toMatch(/^Update to 1\.1\.0 failed\./);
  });
});

describe("screenshots", () => {
  const shots = [
    { file: "screenshots/a.png", alt: "The list view", url: "/api/v1/catalog/dev.x/listing/screenshots/a.png" },
    { file: "screenshots/b.png", alt: "The editor", url: "/api/v1/catalog/dev.x/listing/screenshots/b.png" },
  ];
  it("draws thumbnails with alt text from the catalogue data and opens a lightbox that closes on Escape", () => {
    act(() => { render(h(Screenshots, { shots }), root); });
    const imgs = [...root.querySelectorAll("img")];
    expect(imgs.map((i) => i.alt)).toEqual(["The list view", "The editor"]);
    expect(imgs[0].getAttribute("src")).toContain("/api/v1/catalog/dev.x/listing/screenshots/a.png");
    act(() => { root.querySelector<HTMLButtonElement>(".shot")!.click(); });
    const lb = root.querySelector('[role="dialog"]')!;
    expect(lb.getAttribute("aria-label")).toBe("Screenshot 1 of 2");
    act(() => { lb.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(root.querySelector('[role="dialog"]')!.getAttribute("aria-label")).toBe("Screenshot 2 of 2");
    act(() => { root.querySelector<HTMLButtonElement>(".lb-x")!.click(); });
    expect(root.querySelector('[role="dialog"]')).toBeNull();
  });
  it("draws nothing without screenshots", () => {
    act(() => { render(h(Screenshots, { shots: [] }), root); });
    expect(root.innerHTML).toBe("");
  });
});
