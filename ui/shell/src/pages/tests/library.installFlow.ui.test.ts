// @vitest-environment happy-dom
// Who an install is for is asked only when there is a real choice; a person alone gets one dialog, or the review itself.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ContextsTree } from "@mini/types";
import { api, type InstallReview } from "../../api/client";
import { InstallFlow, useReviewConfirmation, type InstallTarget } from "../library/InstallFlow";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = () => document.body.textContent ?? "";
const labels = () => [...document.body.querySelectorAll("button")].map((b) => b.textContent);
const press = async (label: string) => { const b = [...document.body.querySelectorAll("button")].find((x) => x.textContent === label); expect(b, label).toBeDefined(); await act(async () => { b?.click(); }); await flush(); };
const LOCAL = { local: [{ id: "personal", name: "Personal" }], accounts: [], active: { workspace: "personal" } } as unknown as ContextsTree;
const orgTree = (role: string) => ({ local: [], accounts: [{ id: "a", orgs: [{ id: "o", name: "Acme", role, workspaces: [{ id: "a/w", name: "Studio", role, projects: [] }] }] }], active: { account: "a", org: "o", workspace: "a/w" } }) as unknown as ContextsTree;
const review = (scope: InstallReview["scope"]): InstallReview => ({ reviewId: "r", app: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: "Lumen" }, scope,
  capabilities: [{ id: "host.pty", reason: "Run your build", autoGranted: false }] });
const TERM = { source: { catalog: "dev.test.term" }, name: "Terminal Buddy", version: "1.0.0" };

const mount = (target: InstallTarget, tree?: ContextsTree) => act(() => render(h(InstallFlow, { target, tree, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));

it("asks whoever can add it for others who it is for, then goes to the review without another question", async () => {
  const install = vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: review({ kind: "workspace", id: "a/w" }) });
  mount({ ...TERM, asks: [{ id: "host.pty" }] as never }, orgTree("admin"));
  expect(text()).toContain("Who is this for?");
  expect(text()).toContain("Pick who gets Terminal Buddy 1.0.0.");
  expect(labels()).toEqual(expect.arrayContaining(["Continue", "Cancel"]));
  act(() => [...document.body.querySelectorAll<HTMLInputElement>('input[type="radio"]')].at(-1)?.click());
  await press("Continue");
  expect(install).toHaveBeenCalledExactlyOnceWith(TERM.source, { kind: "workspace", id: "a/w" }, false);
  expect(text()).toContain("Review install");
  expect(text()).toContain("Installs for Studio");
});

it("installs from that same screen when it asks for nothing", async () => {
  const install = vi.spyOn(api, "install").mockReturnValue(new Promise(() => {}));
  mount({ ...TERM, asks: [] }, orgTree("admin"));
  expect(text()).toContain("Who is this for?");
  expect(labels()).toContain("Install");
  expect(install).not.toHaveBeenCalled();
  await press("Install");
  expect(install).toHaveBeenCalledExactlyOnceWith(TERM.source, { kind: "user" }, false);
});

it("a person alone goes straight to the review of what it can reach, and nothing is allowed before its Install", async () => {
  const install = vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: review({ kind: "user" }) });
  const confirm = vi.spyOn(api, "confirmInstall").mockReturnValue(new Promise(() => {}));
  mount({ ...TERM, asks: [{ id: "host.pty" }] as never }, LOCAL);
  await flush();
  expect(text()).not.toContain("Who is this for?");
  expect(install).toHaveBeenCalledExactlyOnceWith(TERM.source, { kind: "user" }, false);
  expect(text()).toContain("Review install");
  expect(text()).toContain("Run your build");
  expect(confirm).not.toHaveBeenCalled();
  await press("Install and allow");
  expect(confirm).toHaveBeenCalledExactlyOnceWith("r", ["host.pty"]);
});

it("a person alone gets one dialog with Install for an app that asks for nothing", async () => {
  const install = vi.spyOn(api, "install").mockReturnValue(new Promise(() => {}));
  mount({ ...TERM, asks: [{ id: "notify" }] as never }, LOCAL);
  await flush();
  expect(text()).toContain("Install Terminal Buddy?");
  expect(text()).toContain("It asks for nothing outside itself.");
  expect(install).not.toHaveBeenCalled();
  await press("Install");
  expect(install).toHaveBeenCalledTimes(1);
});

it("Change, beside who it installs for, opens the choice and asks for a review of the new place", async () => {
  const install = vi.spyOn(api, "install").mockImplementation(async (_s, scope) => ({ status: "review", review: review(scope as InstallReview["scope"]) }));
  const confirm = vi.spyOn(api, "confirmInstall");
  mount({ ...TERM, asks: [{ id: "host.pty" }] as never }, LOCAL);
  await flush();
  expect(document.body.querySelector('[data-testid="install-scope"]')?.textContent).toBe("Installs for just you · Change");
  await press("Change");
  expect(text()).toContain("Who is this for?");
  act(() => [...document.body.querySelectorAll<HTMLInputElement>('input[type="radio"]')].at(-1)?.click());
  await press("Continue");
  expect(install).toHaveBeenLastCalledWith(TERM.source, { kind: "workspace", id: "personal" }, false);
  expect(document.body.querySelector('[data-testid="install-scope"]')?.textContent).toContain("Installs for Personal");
  expect(confirm).not.toHaveBeenCalled();
});

it("offers no Change where there is nobody else to add it for", async () => {
  vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: review({ kind: "user" }) });
  mount({ ...TERM, asks: [{ id: "host.pty" }] as never }, orgTree("member"));
  await flush();
  expect(text()).toContain("Review install");
  expect(labels()).not.toContain("Change");
});

it("keeps what this computer is missing in sight on the review", async () => {
  vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: review({ kind: "user" }) });
  mount({ ...TERM, asks: [{ id: "host.pty" }] as never, missing: "Needs a microphone." }, LOCAL);
  await flush();
  expect(document.body.querySelector('[data-testid="install-missing"]')?.textContent).toBe("Needs a microphone.");
});

it("dispatches one same-frame install review confirmation and retires its late completion on close", async () => {
  type Receipt = Awaited<ReturnType<typeof api.confirmInstall>>;
  let resolve = (_receipt: Receipt): void => {};
  const pending = new Promise<Receipt>(finish => { resolve = finish; });
  const confirm = vi.spyOn(api, "confirmInstall").mockReturnValue(pending);
  const onDone = vi.fn();
  function Review({ id }: { id: string }) {
    const { confirm: submit } = useReviewConfirmation(id, false, onDone);
    return h("button", { onClick: () => void submit([]) }, "Install reviewed app");
  }
  const open = (id: string) => act(() => render(h(Review, { id, key: id }), root));
  const button = () => {
    const found = root.querySelector("button");
    if (!found) throw new Error("Missing review action");
    return found;
  };
  await open("old-review");
  const old = button();
  await act(() => { old.click(); old.click(); });
  expect(confirm).toHaveBeenCalledExactlyOnceWith("old-review", []);
  await act(() => render(null, root));
  const receipt = { status: "installed", app: { version: "2.0.0" } } as Receipt;
  await act(async () => { resolve(receipt); await pending; });
  expect(onDone).not.toHaveBeenCalled();

  await open("new-review");
  confirm.mockResolvedValue(receipt);
  await act(async () => { button().click(); });
  expect(confirm).toHaveBeenLastCalledWith("new-review", []);
  expect(onDone).toHaveBeenCalledExactlyOnceWith(receipt.app, []);
});
