// @vitest-environment happy-dom
// BLD-10: a build the Builder sends goes through Mini's own install review, for you alone. The review says "Local build · just
// you" and the end says "Installed locally · Not signed", installed on this computer only, with Share in Builder to give it to others.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type InstallReview } from "../../api/client";
import { InstallFlow, LOCAL_BUILD, LocalDoneDialog } from "../library/InstallFlow";
import { resetLabsForTest } from "../../state/labs";
import { apps } from "../../state/store";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

const review: InstallReview = {
  reviewId: "rev_local", app: { id: "com.acme.focus", name: "Focus timer", version: "0.1.0", publisher: "Acme" }, scope: { kind: "user" },
  capabilities: [{ id: "storage.kv", autoGranted: true }, { id: "notify", reason: "Tell you when a session is done", autoGranted: false }],
};
const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const text = () => document.body.textContent ?? "";
const press = async (label: string) => { const b = [...document.body.querySelectorAll("button")].find((x) => x.textContent === label); await act(async () => { b?.click(); }); await flush(); };

it("installs for you alone, with the local-build review and the not-signed note", async () => {
  const install = vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
  const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "com.acme.focus", version: "0.1.0", scope: { kind: "user" }, manifest: { name: "Focus timer", capabilities: [] } } as never });
  const done = vi.fn();
  act(() => render(h(InstallFlow, { target: { source: { kind: "bytes", base64: "AA==" }, name: "Focus timer", local: true }, tree: undefined, onDone: done, onClose: () => {}, toast: () => {} }), root));
  await flush();
  // No scope question: it goes straight to the review, for the user scope.
  expect(install).toHaveBeenCalledWith({ kind: "bytes", base64: "AA==" }, { kind: "user" }, false);
  expect(text()).not.toContain("Who is this for?");
  expect(text()).toContain(LOCAL_BUILD.title("Focus timer", "0.1.0"));
  expect(text()).toContain("Local build · just you");
  await press("Install");
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(document.querySelector("[data-testid=install-local]")?.textContent).toContain("Installed locally");
  expect(text()).toContain("Not signed");
  expect(text()).toContain("Installed on this computer only. Not signed, not shared.");
  expect(text()).toContain("press Share in Builder");
  expect(done).not.toHaveBeenCalled();
  await press("Done");
  expect(done).toHaveBeenCalledTimes(1);
});

it("an app from the catalogue names who it is for, and is no local build", () => {
  act(() => render(h(InstallFlow, { target: { source: { kind: "catalog", packageId: "com.acme.focus" }, name: "Focus timer" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));
  expect(text()).toContain("Installs for just you");
  expect(text()).not.toContain("Local build");
});

it("ends with a way to open the app once Mini lists it, and with Done alone before that", async () => {
  const app = { id: "com.acme.focus", version: "0.1.0", enabled: true, scope: { kind: "user" }, manifest: { name: "Focus timer", capabilities: [], views: [{ id: "main", title: "Focus timer" }] } } as never;
  const labels = () => [...document.body.querySelectorAll("button")].map((b) => b.textContent);
  act(() => render(h(LocalDoneDialog, { app, name: "Focus timer", onDone: () => {} }), root));
  expect(text()).toContain("Focus timer is ready");
  expect(labels()).toContain("Done");
  expect(labels()).not.toContain("Open Focus timer");
  apps.value = [app];
  await flush();
  expect(labels()).toContain("Open Focus timer");
  apps.value = [];
});

// A local build of an app that is here is an update: it says so, and starts from what the person allowed before.
const had = { id: "com.acme.focus", version: "0.1.0", enabled: true, source: "file", scope: { kind: "user" }, manifest: { name: "Focus timer", publisher: { id: "acme", name: "Acme" }, capabilities: [{ id: "storage.kv", reason: "x" }, { id: "notify", reason: "Tell you" }, { id: "model", reason: "Sum up" }], views: [] } } as never;
const again = (name: string, more: InstallReview["capabilities"] = []): InstallReview => ({ ...review, reviewId: "rev_again", source: "file", app: { ...review.app, name, version: "0.1.1" }, capabilities: [...review.capabilities, { id: "model", reason: "Sum up", autoGranted: false }, ...more] });
const grant = (capability: string, decision: string) => ({ id: `gr_${capability}`, appId: "com.acme.focus", capability, decision, scope: { kind: "user" }, constraints: {}, grantedBy: "user", createdAt: 1 });
const openWith = async (r: InstallReview, naming: boolean, grants = [grant("notify", "deny"), grant("model", "allow")]) => {
  apps.value = [had];
  vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: r });
  vi.spyOn(api, "grants").mockResolvedValue(grants as never);
  const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "com.acme.focus", version: "0.1.1", scope: { kind: "user" }, manifest: { name: r.app.name, capabilities: [] } } as never });
  const done = vi.fn(), toast = vi.fn();
  act(() => render(h(InstallFlow, { target: { source: { kind: "bytes", base64: "AA==" }, name: r.app.name, local: true, ...(naming ? { naming } : {}) }, tree: undefined, onDone: done, onClose: () => {}, toast }), root));
  await flush();
  await flush();
  return { confirm, done, toast };
};

it("a rename is called a rename, keeps a permission that was turned off turned off, and ends in one line", async () => {
  const { confirm, done, toast } = await openWith(again("Deep work"), true);
  expect(text()).toContain("Rename Focus timer to Deep work?");
  expect(text()).not.toContain("can't check who made this file");
  await press("Rename");
  expect(confirm).toHaveBeenCalledWith("rev_again", ["storage.kv", "model"]);
  expect(done).toHaveBeenCalledTimes(1);
  expect(toast).toHaveBeenCalledWith("Focus timer is now Deep work");
  expect(document.querySelector("[data-testid=install-local]")).toBeNull();
  apps.value = [];
});

it("a permission that was taken back altogether stays off too", async () => {
  const { confirm } = await openWith(again("Focus timer"), true, [grant("model", "allow")]);
  expect(text()).toContain("Change the icon of Focus timer?");
  await press("Change icon");
  expect(confirm).toHaveBeenCalledWith("rev_again", ["storage.kv", "model"]);
  apps.value = [];
});

it("a package that asks for more is never called a rename, whatever sent it", async () => {
  await openWith(again("Deep work", [{ id: "net.fetch", reason: "Weather", autoGranted: false }]), true);
  expect(text()).not.toContain("Rename");
  expect(text()).toContain("Update Deep work?");
  expect(text()).toContain("Added access is marked.");
  apps.value = [];
});

it("an ordinary update of an app that is here says Update, and still ends with a way to open it", async () => {
  await openWith(again("Focus timer"), false);
  expect(text()).toContain("Update Focus timer?");
  await press("Update");
  expect(document.querySelector("[data-testid=install-local]")).not.toBeNull();
  apps.value = [];
});
