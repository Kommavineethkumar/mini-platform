// @vitest-environment happy-dom
// Lab "What it can touch": with the switch off the install review lists permissions as today; with it on the same
// review shows the map in place of the list, an update lights its new access, and a tile switches a permission off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type InstallReview } from "../../api/client";
import { InstallFlow, ReviewDialog } from "../library/InstallFlow";
import { reviewLines } from "../library/logic";
import { labTouch, resetLabsForTest } from "../../state/labs";

let root: HTMLElement;
// The app icon is fetched from the host; there is none here.
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); });

const review: InstallReview = {
  reviewId: "rev_1", app: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: "Lantern Tools" }, scope: { kind: "user" },
  capabilities: [
    { id: "storage.kv", autoGranted: true },
    { id: "host.pty", reason: "Run your build", autoGranted: false },
    { id: "net.fetch", constraints: { hosts: ["api.example.com"] }, autoGranted: false },
  ],
};

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

async function openReview() {
  vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
  act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.term" }, name: "Terminal Buddy" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), root));
  const cont = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Continue")!;
  await act(async () => { cont.click(); });
  await flush();
}

it("lists the permissions with the switch off, as today", async () => {
  await openReview();
  const text = document.body.textContent ?? "";
  expect(text).toContain("Review install");
  expect(text).toContain("Permissions");
  expect(text).toContain("Open terminal sessions on this Mac");
  expect(document.body.querySelector('[data-testid="capability-map"]')).toBeNull();
  expect(document.body.querySelectorAll('input[type="checkbox"]').length).toBe(2);
});

it("shows the map in place of the list with the switch on", async () => {
  labTouch.value = true;
  await openReview();
  const map = document.body.querySelector<HTMLElement>('[data-testid="capability-map"]')!;
  expect(map).not.toBeNull();
  expect(document.body.textContent).not.toContain("Permissions");
  expect(document.body.querySelectorAll('input[type="checkbox"]').length).toBe(0);
  const pty = map.querySelector<HTMLElement>('[data-cap="host.pty"]')!;
  expect(pty.dataset.state).toBe("lit");
  expect(pty.hasAttribute("data-amber")).toBe(true);
  expect(pty.textContent).toContain("Open terminal sessions on this Mac");
  expect(map.querySelector<HTMLElement>('[data-cap="host.process"]')!.dataset.state).toBe("dim");
  expect(map.querySelector<HTMLElement>('[data-cap="storage.kv"]')!.textContent).toContain("Automatic.");
});

it("confirms only what stays lit when a tile is switched off", async () => {
  labTouch.value = true;
  const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.term" } as never });
  await openReview();
  const pty = document.body.querySelector<HTMLButtonElement>('[data-cap="host.pty"]')!;
  act(() => pty.click());
  const after = document.body.querySelector<HTMLElement>('[data-cap="host.pty"]')!;
  expect(after.dataset.state).toBe("off");
  expect(after.getAttribute("aria-pressed")).toBe("false");
  const install = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Install and allow")!;
  await act(async () => { install.click(); });
  await flush();
  expect(confirm).toHaveBeenCalledWith("rev_1", ["storage.kv", "net.fetch"]);
});

it("lights an update's new access distinctly", () => {
  labTouch.value = true;
  const upd: InstallReview = { ...review, capabilities: [...review.capabilities, { id: "host.process", autoGranted: false }], update: { from: "0.9.0", added: [{ id: "host.process", change: "new" }] } };
  const lines = reviewLines(upd);
  act(() => render(h(ReviewDialog, { target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term", updating: { version: "0.9.0" } as never }, review: upd, lines, tree: undefined, updating: true, busy: false, onChange: () => {}, onConfirm: () => {}, onClose: () => {} }), root));
  const proc = document.body.querySelector<HTMLElement>('[data-cap="host.process"]')!;
  expect(proc.hasAttribute("data-new")).toBe(true);
  expect(proc.textContent).toContain("New in this update.");
  expect(document.body.querySelector<HTMLElement>('[data-cap="host.pty"]')!.hasAttribute("data-new")).toBe(false);
});
