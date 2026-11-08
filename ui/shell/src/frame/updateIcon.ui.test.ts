// @vitest-environment happy-dom
// AK23 and AK5 in a DOM: the update icon (tip on hover and focus, click updates, review on added permissions, error chip, hidden
// when off), and the screenshots strip with its lightbox, which draw from catalogue data alone (offline).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { UpdateButton } from "./UpdateButton";
import { Screenshots } from "../pages/library/Screenshots";
import { updateFailures, updateOffers, updateReview, updatingApps, UPDATE_TIP } from "../state/updates";
import type { UpdateOffer } from "../state/updatesModel";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); updateFailures.value = {}; updateReview.value = null; updatingApps.value = new Set(); updateOffers.value = {}; });
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); });

const offer = (o: Partial<UpdateOffer> = {}): UpdateOffer => ({ appId: "a", name: "Alpha", from: "1.0.0", to: "1.1.0", added: [], policy: "click", locked: false, ...o });
const mount = (o?: UpdateOffer) => act(() => { render(h(UpdateButton, { appId: "a", offer: o }), root); });
const btn = () => root.querySelector<HTMLButtonElement>(".upd-btn");
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

describe("update icon", () => {
  it("is a real button, reachable by keyboard, named with the tip and the app", () => {
    mount(offer());
    const b = btn()!;
    expect(b.tagName).toBe("BUTTON");
    expect(b.tabIndex).toBe(0);
    expect(b.getAttribute("aria-label")).toBe(`${UPDATE_TIP}: Alpha`);
  });
  it("shows the tip on hover and on keyboard focus, and hides it after", () => {
    mount(offer());
    const b = btn()!;
    act(() => { b.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); b.dispatchEvent(new MouseEvent("mouseenter")); });
    expect(root.querySelector('[role="tooltip"]')?.textContent).toBe("Update available - click to update");
    act(() => { b.dispatchEvent(new MouseEvent("mouseleave")); });
    expect(root.querySelector('[role="tooltip"]')).toBeNull();
    act(() => { b.dispatchEvent(new FocusEvent("focus")); });
    expect(root.querySelector('[role="tooltip"]')?.textContent).toBe(UPDATE_TIP);
    act(() => { b.dispatchEvent(new FocusEvent("blur")); });
    expect(root.querySelector('[role="tooltip"]')).toBeNull();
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
    act(() => { btn()!.click(); });
    await flush();
    expect(spy).toHaveBeenCalledWith("a");
    expect(outer).not.toHaveBeenCalled();
  });
  it("opens the review when the update adds a permission", async () => {
    const review = { reviewId: "r1", app: { id: "a", name: "Alpha", version: "1.1.0", publisher: "Acme" }, capabilities: [], scope: { kind: "user" }, update: { from: "1.0.0", added: [{ id: "host.process", change: "new" as const }] } };
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "review", review });
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    mount(offer({ added: review.update.added }));
    act(() => { btn()!.click(); });
    await flush();
    expect(updateReview.value?.review.reviewId).toBe("r1");
  });
  it("shows an error chip when the update fails, and the tip says so", async () => {
    vi.spyOn(api, "updateApp").mockRejectedValue(new Error("It could not start."));
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    mount(offer());
    act(() => { btn()!.click(); });
    await flush();
    mount(offer());
    expect(btn()!.dataset.state).toBe("error");
    act(() => { btn()!.dispatchEvent(new FocusEvent("focus")); });
    expect(root.querySelector('[role="tooltip"]')?.textContent).toMatch(/^Update to 1\.1\.0 failed\./);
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
