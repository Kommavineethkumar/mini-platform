// @vitest-environment happy-dom
// Updates that ask for more (LIB-09, core; the map and diff are the "What it can touch" lab's): the update icon says Needs
// review, and Keep current in the review leaves the installed version and says so. Nothing is granted without a press.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api } from "../api/client";
import { UpdateButton } from "./UpdateButton";
import { UpdateReview } from "./UpdateReview";
import { updateFailures, updateOffers, updateReview, updatingApps, UPDATE_TIP } from "../state/updates";
import { REVIEW_TIP, type UpdateOffer } from "../state/updatesModel";
import { labTouch, resetLabsForTest } from "../state/labs";
import { apps, toasts } from "../state/store";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest();
  updateFailures.value = {}; updateReview.value = null; updatingApps.value = new Set(); updateOffers.value = {}; toasts.value = [];
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
});
afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); resetLabsForTest(); apps.value = []; toasts.value = []; });

const offer = (o: Partial<UpdateOffer> = {}): UpdateOffer => ({ appId: "a", name: "Alpha", from: "1.0.0", to: "1.1.0", added: [], policy: "click", locked: false, ...o });
const btn = () => root.querySelector<HTMLButtonElement>(".upd-btn")!;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const action = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name);
const added = [{ id: "vault", change: "new" as const }];

it("marks an update that asks for more as Needs review, with the lab off too (LIB-09 is core)", () => {
  act(() => { render(h(UpdateButton, { appId: "a", offer: offer() }), root); });
  expect(btn().hasAttribute("data-needs")).toBe(false);
  expect(btn().getAttribute("aria-label")).toBe(`${UPDATE_TIP}: Alpha`);
  act(() => { render(h(UpdateButton, { appId: "a", offer: offer({ added }) }), root); });
  expect(btn().dataset.needs).toBe("review");
  expect(btn().getAttribute("aria-label")).toBe(`${REVIEW_TIP}: Alpha`);
  act(() => { btn().dispatchEvent(new FocusEvent("focus")); });
  expect(root.querySelector('[role="tooltip"]')?.textContent).toBe(REVIEW_TIP);
  // Same permissions: the plain update icon.
  act(() => { render(h(UpdateButton, { appId: "a", offer: offer() }), root); });
  expect(btn().hasAttribute("data-needs")).toBe(false);
});

it.each([true, false])("keeps the installed version on Keep current, grants nothing, and says the update stays in Updates (lab %s)", async (lab) => {
  labTouch.value = lab;
  apps.value = [{ id: "a", version: "1.0.0", enabled: true, manifest: { id: "a", name: "Alpha", capabilities: [{ id: "host.pty" }, { id: "host.git" }] } } as never];
  const review = { reviewId: "r1", app: { id: "a", name: "Alpha", version: "1.1.0", publisher: "Acme" }, scope: { kind: "user" },
    capabilities: [{ id: "host.pty", autoGranted: false }, { id: "vault", autoGranted: false }], update: { from: "1.0.0", added } };
  vi.spyOn(api, "updateApp").mockResolvedValue({ status: "review", review });
  const refresh = vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
  const confirm = vi.spyOn(api, "confirmInstall");
  act(() => render(h("div", {}, h(UpdateButton, { appId: "a", offer: offer({ added }) }), h(UpdateReview, {})), root));
  act(() => { btn().click(); });
  await flush();
  expect(root.textContent).toContain("Alpha 1.1.0 needs more");
  expect(action("Accept and update")).toBeTruthy();
  expect(action("Update without new access")).toBeTruthy();
  if (lab) {
    expect(root.querySelector('[data-testid="update-diff"]')?.textContent).toBe("1.1.0 adds Vault. 1.0.0 already asked for Terminal. It no longer asks for Git.");
    expect(root.querySelector<HTMLElement>('[data-cap="host.git"]')?.hasAttribute("data-dropped")).toBe(true);
  }
  act(() => action("Keep current")!.click());
  await flush();
  expect(confirm).not.toHaveBeenCalled();
  expect(updateReview.value).toBeNull();
  expect(toasts.value.map((t) => t.text)).toContain("Still on 1.0.0. Nothing was installed. 1.1.0 stays in Updates until you accept it.");
  expect(refresh).toHaveBeenCalled();
});
