// @vitest-environment happy-dom
// The install review says, in words, where the package comes from (the host's `source`). Mini has no reviewed/community
// ledger, so it names the source it knows and claims no trust tier.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type InstallReview } from "../../api/client";
import { InstallFlow } from "../library/InstallFlow";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const review = (source?: string): InstallReview => ({
  reviewId: "rev_1", app: { id: "dev.test.app", name: "Test App", version: "1.0.0", publisher: "Lantern Tools" }, scope: { kind: "user" },
  capabilities: [], ...(source ? { source } : {}),
});
const open = async (r: InstallReview) => {
  vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: r });
  act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.app" }, name: "Test App" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));
  await flush();
  if (!document.body.textContent?.includes("Review install")) {
    await act(async () => { [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Continue")?.click(); });
    await flush();
  }
};
const line = () => document.body.querySelector<HTMLElement>('[data-testid="install-source"]');

it("names the catalogue Mini ships with", async () => {
  await open(review("local"));
  expect(line()?.textContent).toBe("Comes from Mini's built-in catalogue.");
});

it("names a connected portal", async () => {
  await open(review("portal:acme"));
  expect(line()?.textContent).toBe("Comes from your organisation's portal.");
});

it("says nothing when the host sent no source", async () => {
  await open(review());
  expect(line()).toBeNull();
});
