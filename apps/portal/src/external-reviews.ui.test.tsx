// @vitest-environment happy-dom
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ExternalReview } from "@mini/types";
import { ExternalReviews } from "./sections/ExternalReviews";
import { PortalError } from "./host";
import { clearPortalGetCache, setAccount } from "./portal";
import type { LinkedReview, ReviewSource } from "./externalReview";

const fx = vi.hoisted(() => ({ request: vi.fn(), confirm: vi.fn(), toast: vi.fn() }));
vi.mock("./host", async (original) => ({ ...await original<typeof import("./host")>(), mini: { portal: { request: fx.request } } }));
vi.mock("./kitx", async (original) => ({ ...await original<typeof import("./kitx")>(), confirmDialog: fx.confirm, toast: fx.toast }));

const SECRET = "whsec_fixture_value";
const source = (over: Partial<ReviewSource> = {}): ReviewSource =>
  ({ id: "rsrc_1", projectId: "prj_1", provider: "simulator", scope: "acme/widgets", status: "active", createdAt: 1, updatedAt: 1, ...over });
const link: ExternalReview = {
  id: "rlnk_1", taskId: "tsk_1", projectId: "prj_1",
  source: { id: "rsrc_1", provider: "simulator", scope: "acme/widgets", status: "active" },
  item: { kind: "pull_request", number: 42, title: "Add export", url: "https://sim.local/acme/widgets/pull/42", state: "open", author: "dee", updatedAt: 1 },
  state: "current", lastSyncedAt: Date.now(), lastCheckAt: null, lastError: null,
  mirrored: ["kind", "number", "title", "url", "state", "author", "updatedAt"], miniOwned: ["title", "assignee", "column", "notes", "due", "comments"],
};

/** The portal as this view sees it: one project's sources and links, and its members. */
let world: { sources: ReviewSource[]; links: LinkedReview[] };
let linkReply: () => unknown;
let unlinkReply: () => unknown;
const calls = () => fx.request.mock.calls.filter(([, method]) => method !== "GET").map(([, method, path, body]) => [method, path, body]);

let root: HTMLElement;
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const mount = async (manages: boolean) => {
  await act(() => render(h(ExternalReviews, { projectId: "prj_1", projectName: "Widgets", manages }), root));
  await flush();
};
const button = (text: string) => {
  const found = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
  if (!found) throw new Error(`No "${text}" button`);
  return found as HTMLButtonElement;
};
const press = async (text: string) => { await act(() => { button(text).click(); }); await flush(); };
const control = <T extends HTMLElement>(label: string): T => {
  const l = [...root.querySelectorAll("label")].find((x) => x.textContent?.trim() === label);
  const el = l && root.querySelector(`#${CSS.escape(l.getAttribute("for") ?? "")}`);
  if (!el) throw new Error(`No "${label}" control`);
  return el as T;
};
const type = async (label: string, value: string) => {
  const el = control<HTMLInputElement>(label);
  await act(() => { el.value = value; el.dispatchEvent(new Event("input", { bubbles: true })); });
};
const choose = async (label: string, value: string) => {
  const el = control<HTMLSelectElement>(label);
  await act(() => { el.value = value; el.dispatchEvent(new Event("change", { bubbles: true })); });
};

beforeEach(() => {
  clearPortalGetCache();
  setAccount("acct");
  fx.request.mockReset(); fx.confirm.mockReset(); fx.toast.mockReset();
  world = { sources: [source()], links: [] };
  linkReply = () => ({ link, created: true });
  unlinkReply = () => ({ unlinked: { id: "rlnk_1", taskId: "tsk_1", projectId: "prj_1" } });
  fx.request.mockImplementation(async (_account: string, method: string, path: string, body?: { scope?: string }) => {
    if (method === "GET" && path === "/projects/prj_1/review-links") return { sources: world.sources, links: world.links };
    if (method === "GET" && path === "/projects/prj_1/members") return { members: [{ userId: "usr_dee", name: "Dee", email: "dee@acme.test", role: "member" }] };
    if (method === "POST" && path === "/projects/prj_1/review-sources") {
      const made = source({ id: "rsrc_2", scope: body?.scope });
      world.sources = [...world.sources, made];
      return { source: made, secret: SECRET, created: true };
    }
    if (method === "DELETE" && path === "/review-sources/rsrc_1") {
      world.sources = [source({ status: "disconnected" })];
      return { source: world.sources[0] };
    }
    if (method === "POST" && path === "/projects/prj_1/review-links") {
      const r = linkReply();
      world.links = [link];
      return r;
    }
    if (method === "DELETE" && path === "/review-links/rlnk_1") {
      const r = unlinkReply();
      world.links = [];
      return r;
    }
    throw new Error(`Unexpected ${method} ${path}`);
  });
  root = document.body.appendChild(document.createElement("div"));
});
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

it("lists sources with the secret shown only as set, and shows a new source's secret once until Done", async () => {
  await mount(true);
  expect(root.textContent).toContain("acme/widgets");
  expect(root.textContent).toContain("Signing secret set");

  await type("Repository or project", "acme widgets");
  await press("Connect");
  expect(root.textContent).toContain("Use letters, digits and - _ . / only");
  expect(calls()).toEqual([]);

  await type("Repository or project", " acme/gadgets ");
  await press("Connect");
  expect(calls()).toEqual([["POST", "/projects/prj_1/review-sources", { provider: "simulator", scope: "acme/gadgets" }]]);
  expect(fx.toast).toHaveBeenCalledWith("Connected acme/gadgets");
  expect(root.textContent).toContain("acme/gadgets");
  expect(document.body.textContent).toContain("Save the signing secret");
  expect(document.body.textContent).toContain(SECRET);
  await act(() => { ([...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Done") as HTMLButtonElement).click(); });
  await flush();
  expect(document.body.innerHTML).not.toContain(SECRET);
  await mount(true);
  expect(document.body.innerHTML).not.toContain(SECRET);
  expect(control<HTMLInputElement>("Repository or project").value).toBe("");
});

it("shows the portal's refusal when connecting fails", async () => {
  await mount(true);
  fx.request.mockImplementationOnce(async () => { throw new PortalError("forbidden", "Only a project manager can connect a source.", 403); });
  await type("Repository or project", "acme/gadgets");
  await press("Connect");
  expect(root.querySelector("[role=alert]")?.textContent).toBe("Only a project manager can connect a source.");
});

it("asks before disconnecting a source", async () => {
  await mount(true);
  fx.confirm.mockResolvedValueOnce(false);
  await press("Disconnect acme/widgets");
  expect(fx.confirm.mock.calls[0]?.[0]?.title).toBe("Disconnect acme/widgets?");
  expect(calls()).toEqual([]);

  fx.confirm.mockResolvedValueOnce(true);
  await press("Disconnect acme/widgets");
  expect(calls()).toEqual([["DELETE", "/review-sources/rsrc_1", undefined]]);
  expect(root.textContent).toContain("Disconnected");
  expect(() => button("Disconnect acme/widgets")).toThrow();
  expect(() => button("Link an item")).toThrow();
});

it("hides the source controls from people who do not manage the project", async () => {
  await mount(false);
  expect(root.textContent).toContain("acme/widgets");
  expect(root.querySelector("input")).toBeNull();
  expect(() => button("Disconnect acme/widgets")).toThrow();
  expect(button("Link an item")).toBeTruthy();
});

it("links a pull request as a review task for the chosen teammate", async () => {
  await mount(false);
  expect(root.textContent).toContain("No linked items yet");
  await press("Link an item");
  await press("Link item");
  expect(root.textContent).toContain("Enter the item's number");
  expect(root.textContent).toContain("Choose who reviews it");
  expect(calls()).toEqual([]);

  await type("Number", "#42");
  await choose("Reviewer", "usr_dee");
  await press("Link item");
  expect(calls()).toEqual([["POST", "/projects/prj_1/review-links", { sourceId: "rsrc_1", kind: "pull_request", number: 42, reviewer: "usr_dee" }]]);
  expect(fx.toast).toHaveBeenCalledWith("Linked Pull request #42 in acme/widgets");
  expect(root.textContent).toContain("Add export");
  const open = root.querySelector("a");
  expect(open?.textContent).toBe("Open pull request #42");
  expect(open?.getAttribute("href")).toBe("https://sim.local/acme/widgets/pull/42");
  expect(() => button("Link item")).toThrow();
});

it("keeps the form open and says why when the provider cannot be read", async () => {
  linkReply = () => { throw new PortalError("upstream_error", "Could not read the item, so no review was created.", 502, { code: "provider_unavailable" }); };
  await mount(false);
  await press("Link an item");
  await choose("Kind", "issue");
  await type("Number", "9");
  await choose("Reviewer", "usr_dee");
  await press("Link item");
  expect(calls()).toEqual([["POST", "/projects/prj_1/review-links", { sourceId: "rsrc_1", kind: "issue", number: 9, reviewer: "usr_dee" }]]);
  expect(root.querySelector("[role=alert]")?.textContent).toBe("Mini could not reach the provider, so nothing was linked. Try again later.");
  expect(button("Link item")).toBeTruthy();
});

it("unlinks an item after saying the review task stays, then refreshes the list", async () => {
  world.links = [{ ...link, canUnlink: true }];
  await mount(false);
  fx.confirm.mockResolvedValueOnce(false);
  await press("Unlink pull request #42");
  const asked = fx.confirm.mock.calls[0]?.[0];
  expect(asked?.title).toBe("Unlink pull request #42?");
  expect(asked?.body).toContain("The review task stays");
  expect(asked?.confirmLabel).toBe("Unlink");
  expect(calls()).toEqual([]);

  fx.confirm.mockResolvedValueOnce(true);
  await press("Unlink pull request #42");
  expect(calls()).toEqual([["DELETE", "/review-links/rlnk_1", undefined]]);
  expect(fx.toast).toHaveBeenCalledWith("Unlinked pull request #42. The review task stays.");
  expect(root.textContent).toContain("No linked items yet");
  expect(() => button("Unlink pull request #42")).toThrow();
});

it("offers Unlink only where the portal allows it, or to managers when it does not say", async () => {
  world.links = [{ ...link, canUnlink: false }];
  await mount(true);
  expect(root.textContent).toContain("Add export");
  expect(() => button("Unlink pull request #42")).toThrow();

  const again = async (manages: boolean) => { await act(() => render(null, root)); clearPortalGetCache(); await mount(manages); };
  world.links = [link];
  await again(false);
  expect(root.textContent).toContain("Add export");
  expect(() => button("Unlink pull request #42")).toThrow();
  await again(true);
  expect(button("Unlink pull request #42")).toBeTruthy();
});

it("says why when unlinking is refused and keeps the item", async () => {
  world.links = [{ ...link, canUnlink: true }];
  unlinkReply = () => { throw new PortalError("forbidden", "Only a project manager or the person who linked this item can unlink it.", 403); };
  await mount(false);
  fx.confirm.mockResolvedValueOnce(true);
  await press("Unlink pull request #42");
  expect(fx.toast).toHaveBeenCalledWith("Only a project manager or the person who linked this item can unlink it.", "error");
  expect(root.textContent).toContain("Add export");
});
