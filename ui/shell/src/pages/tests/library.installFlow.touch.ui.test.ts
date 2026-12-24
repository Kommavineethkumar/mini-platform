// @vitest-environment happy-dom
// Lab "What it can touch": with the switch off the install review lists permissions as today; with it on the same
// review shows the map in place of the list, an update lights its new access, and a tile switches a permission off.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { api, type InstallReview } from "../../api/client";
import { InstallFlow, ReadyDialog, ReviewDialog } from "../library/InstallFlow";
import { apps } from "../../state/store";
import { reviewLines } from "../library/logic";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { hereWords } from "../common/hereWords";
import { must } from "../../testSupport";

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
  // The listing does not say what it asks for, so one dialog comes first and the review follows its press.
  const cont = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Install")!;
  await act(async () => { cont.click(); });
  await flush();
}

it("lists the permissions with the switch off, as today", async () => {
  await openReview();
  const text = document.body.textContent ?? "";
  expect(text).toContain("Review install");
  expect(text).toContain("Permissions");
  expect(text).toContain(hereWords("Open terminal sessions on this computer"));
  expect(document.body.querySelector('[data-testid="capability-map"]')).toBeNull();
  expect(document.body.querySelectorAll('input[type="checkbox"]').length).toBe(2);
});

it("shows the map in place of the list with the switch on", async () => {
  labTouch.value = true;
  await openReview();
  const map = document.body.querySelector<HTMLElement>('[data-testid="capability-map"]')!;
  expect(map).not.toBeNull();
  expect(document.body.textContent).not.toContain("Permissions");
  // Each access that can be switched off says so in the list that leads; the automatic one has no box.
  expect([...document.body.querySelectorAll('[data-testid="cmap-says"] label')].map((l) => l.textContent)).toEqual(["Terminal: Allow", "Network: Allow"]);
  expect(document.body.querySelectorAll('input[type="checkbox"]').length).toBe(2);
  const pty = map.querySelector<HTMLElement>('[data-cap="host.pty"]')!;
  expect(pty.dataset.state).toBe("lit");
  expect(pty.hasAttribute("data-amber")).toBe(true);
  expect(pty.textContent).toContain(hereWords("Open terminal sessions on this computer"));
  expect(map.querySelector<HTMLElement>('[data-cap="host.process"]')!.dataset.state).toBe("dim");
  expect(map.querySelector<HTMLElement>('[data-cap="storage.kv"]')!.textContent).toContain("Automatic.");
});

it("confirms only what stays lit when a tile is switched off", async () => {
  labTouch.value = true;
  const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.term", scope: { kind: "user" }, manifest: { name: "Terminal Buddy", capabilities: [] } } as never });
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

it("leads with the sentences, sensitive first, and keeps the whole map and the four cells one press away", async () => {
  labTouch.value = true;
  await openReview();
  const says = must(document.body.querySelector<HTMLElement>('[data-testid="cmap-says"]'));
  const fold = must(document.body.querySelector<HTMLDetailsElement>('[data-testid="cmap-fold"]'));
  expect([...says.querySelectorAll("[data-says]")].map((l) => l.getAttribute("data-says"))).toEqual(["host.pty", "net.fetch", "storage.kv"]);
  expect(says.querySelector('[data-says="host.pty"]')?.textContent).toContain("Sensitive");
  // What the person decides on is in sight: nothing about it is behind the fold.
  expect(fold.contains(says)).toBe(false);
  expect(fold.open).toBe(false);
  expect(fold.querySelector("summary")?.textContent).toBe("Everything it can and can't reach");
  expect(fold.querySelectorAll(".cmap-tile").length).toBeGreaterThan(20);
  expect(fold.querySelector('[data-testid="review-cells"]')).not.toBeNull();
});

it("switches an access off from its own line, and grants only what stays on", async () => {
  labTouch.value = true;
  const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.term", scope: { kind: "user" }, manifest: { name: "Terminal Buddy", capabilities: [] } } as never });
  await openReview();
  const box = () => must(document.body.querySelector<HTMLInputElement>('[data-says="host.pty"] input'));
  act(() => box().click());
  // It keeps its place and its sentence, so it can be switched on again.
  expect(box().checked).toBe(false);
  expect(must(document.body.querySelector<HTMLElement>('.cmap-tile[data-cap="host.pty"]')).dataset.state).toBe("off");
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => { must(button("Install and allow")).click(); });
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

// ---------------------------------------------------------------- LIB-03, LIB-05, LIB-09 with the lab on

const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === label);

/** A file's review opens by itself; a listing that does not say what it asks for has one dialog first. */
async function openWith(r: InstallReview, onDone = vi.fn(), toast = vi.fn(), kind: "file" | "catalog" = "file") {
  vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: r });
  act(() => render(h(InstallFlow, { target: { source: kind === "file" ? { kind, path: "/tmp/tb.minipkg" } : { kind, packageId: "dev.test.term" }, name: "Terminal Buddy" }, tree: undefined, onDone, onClose: () => {}, toast }), root));
  await act(async () => { button("Install")?.click(); });
  await flush();
  return { onDone, toast };
}

it("ends a fresh install on a ready screen that says what it can reach, and closes only on Done (LIB-03)", async () => {
  labTouch.value = true;
  vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.term", scope: { kind: "user" }, manifest: { name: "Terminal Buddy", capabilities: [] } } as never });
  const { onDone, toast } = await openWith(review);
  expect(document.body.textContent).toContain("Installs for just you");
  await act(async () => { must(button("Install and allow")).click(); });
  await flush();
  expect(toast).toHaveBeenCalledWith("Terminal Buddy installed");
  expect(onDone).not.toHaveBeenCalled();
  const ready = document.body.querySelector('[data-testid="install-ready"]')!;
  expect(document.body.textContent).toContain("Terminal Buddy is ready");
  expect(document.body.textContent).toContain("Installed for just you.");
  expect(ready.textContent).toContain("It can reach its own storage, Terminal and Network. Nothing else.");
  // Not in the shell's app list yet: no Open button, only Done.
  expect(button("Open Terminal Buddy")).toBeUndefined();
  act(() => button("Done")!.click());
  expect(onDone).toHaveBeenCalledTimes(1);
});

it("keeps today's install with the lab off: no ready screen, done at once", async () => {
  vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.term" } as never });
  const { onDone } = await openWith(review, vi.fn(), vi.fn(), "catalog");
  await act(async () => { must(button("Install and allow")).click(); });
  await flush();
  expect(onDone).toHaveBeenCalledTimes(1);
  expect(document.body.querySelector('[data-testid="install-ready"]')).toBeNull();
});

it("an app from a file says it is ready, with the lab off too: whoever was sent it has nowhere else to open it from yet", async () => {
  vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.term" } as never });
  const { onDone } = await openWith(review);
  await act(async () => { button("Install and allow")?.click(); });
  await flush();
  expect(document.body.querySelector('[data-testid="install-ready"]')).not.toBeNull();
  expect(onDone).not.toHaveBeenCalled();
});

it("warns that a file's publisher is not verified and asks to Install anyway (LIB-05)", async () => {
  labTouch.value = true;
  const confirm = vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.term", scope: { kind: "user" }, manifest: { name: "Terminal Buddy", capabilities: [] } } as never });
  await openWith({ ...review, source: "file" });
  const warn = document.body.querySelector('[data-testid="file-warning"]')!;
  expect(warn.textContent).toContain("Mini can't check who made this file");
  expect(document.body.textContent).toContain("From a file · publisher not verified");
  expect(document.body.textContent).toContain("Lantern Tools (not verified)");
  expect(button("Install and allow")).toBeUndefined();
  // Nothing installs until the press.
  expect(confirm).not.toHaveBeenCalled();
  await act(async () => { button("Install anyway")!.click(); });
  await flush();
  expect(confirm).toHaveBeenCalledWith("rev_1", ["storage.kv", "host.pty", "net.fetch"]);
});

it("shows no file warning for a catalogue install, and keeps it for a file with the lab off (LIB-05 is core)", async () => {
  labTouch.value = true;
  await openWith({ ...review, source: "local" });
  expect(document.body.querySelector('[data-testid="file-warning"]')).toBeNull();
  act(() => render(null, root));
  labTouch.value = false;
  await openWith({ ...review, source: "file" });
  expect(document.body.querySelector('[data-testid="file-warning"]')?.textContent).toContain("Mini can't check who made this file");
  expect(document.body.textContent).toContain("From a file · publisher not verified");
  expect(button("Install anyway")).toBeTruthy();
});

const upd: InstallReview = {
  ...review, app: { ...review.app, version: "1.0.0" },
  capabilities: [...review.capabilities, { id: "vault", autoGranted: false, perUse: true }],
  update: { from: "0.9.2", added: [{ id: "vault", change: "new" }, { id: "net.fetch", change: "wider" }] },
};
const renderUpdate = (o: { onConfirm?: (l: unknown) => void; onKeep?: () => void; onClose?: () => void; previous?: string[] } = {}) =>
  act(() => render(h(ReviewDialog, { target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term", updating: { version: "0.9.2" } as never }, review: upd, lines: reviewLines(upd), tree: undefined, updating: true, busy: false,
    onChange: () => {}, onConfirm: o.onConfirm ?? (() => {}), onClose: o.onClose ?? (() => {}), onKeep: o.onKeep, previous: o.previous }), root));

it("tells new access from wider access and from what it already had, and marks what it dropped (LIB-09)", () => {
  labTouch.value = true;
  renderUpdate({ previous: ["storage.kv", "host.pty", "net.fetch", "host.git"] });
  const tile = (id: string) => document.body.querySelector<HTMLElement>(`[data-cap="${id}"]`)!;
  expect(tile("vault").hasAttribute("data-new")).toBe(true);
  expect(tile("vault").hasAttribute("data-wider")).toBe(false);
  expect(tile("vault").textContent).toContain("New in this update.");
  expect(tile("net.fetch").hasAttribute("data-wider")).toBe(true);
  expect(tile("net.fetch").textContent).toContain("Reaches further in this update.");
  expect(tile("net.fetch").textContent).not.toContain("New in this update.");
  // The same words are in the list that leads, in sight without opening anything.
  const says = (id: string) => document.body.querySelector(`[data-testid="cmap-says"] [data-says="${id}"]`)?.textContent;
  expect(says("vault")).toContain("New in this update");
  expect(says("net.fetch")).toContain("Reaches further in this update");
  expect(tile("host.pty").hasAttribute("data-new")).toBe(false);
  expect(tile("host.git").dataset.state).toBe("dim");
  expect(tile("host.git").hasAttribute("data-dropped")).toBe(true);
  expect(tile("host.git").textContent).toContain("This version no longer asks for it.");
  expect(document.body.querySelector('[data-testid="update-diff"]')!.textContent).toBe(
    "1.0.0 adds Vault. Network reaches further than before. 0.9.2 already asked for its own storage and Terminal. It no longer asks for Git.");
  const legend = document.body.querySelector(".cmap-legend")!.textContent;
  expect(legend).toContain("New");
  expect(legend).toContain("Wider");
});

it("offers Keep current, Update without new access and Accept and update, and grants nothing on Keep current (LIB-09)", () => {
  labTouch.value = true;
  const onConfirm = vi.fn();
  const onKeep = vi.fn();
  const onClose = vi.fn();
  renderUpdate({ onConfirm, onKeep, onClose });
  expect(document.body.textContent).toContain("Terminal Buddy 1.0.0 needs more");
  expect(button("Not now")).toBeUndefined();
  act(() => button("Keep current")!.click());
  expect(onKeep).toHaveBeenCalledTimes(1);
  expect(onConfirm).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  act(() => button("Update without new access")!.click());
  const lines = onConfirm.mock.calls[0][0] as { id: string; accepted: boolean }[];
  expect(lines.filter((l) => !l.accepted).map((l) => l.id).sort()).toEqual(["net.fetch", "vault"]);
  act(() => button("Accept and update")!.click());
  expect((onConfirm.mock.calls[1][0] as { accepted: boolean }[]).every((l) => l.accepted)).toBe(true);
});

it("says what Keep current left when an update from Updates is kept back in the Library", async () => {
  labTouch.value = true;
  vi.spyOn(api, "updateApp").mockResolvedValue({ status: "review", review: upd });
  const toast = vi.fn();
  const onClose = vi.fn();
  const target = { source: {}, name: "Terminal Buddy", appId: "dev.test.term", updating: { id: "dev.test.term", version: "0.9.2", scope: { kind: "user" }, manifest: { capabilities: [{ id: "storage.kv" }, { id: "host.pty" }, { id: "net.fetch" }] } } as never, updateOffer: { version: "1.0.0" } };
  act(() => render(h(InstallFlow, { target, tree: undefined, onDone: () => {}, onClose, toast }), root));
  await flush();
  act(() => button("Keep current")!.click());
  expect(toast).toHaveBeenCalledWith("Still on 0.9.2. Nothing was installed. 1.0.0 stays in Updates until you accept it.");
  expect(onClose).toHaveBeenCalledTimes(1);
});

it("offers Open on the ready screen once the app is in the shell with a view to open", () => {
  const app = { id: "dev.test.term", scope: { kind: "user" }, manifest: { name: "Terminal Buddy", capabilities: [] } } as never;
  const onDone = vi.fn();
  act(() => render(h(ReadyDialog, { app, reach: ["notify"], name: "Terminal Buddy", tree: undefined, onDone }), root));
  expect(button("Open Terminal Buddy")).toBeUndefined();
  expect(document.body.textContent).toContain("It can reach Notifications. Nothing else.");
  act(() => { apps.value = [{ id: "dev.test.term", enabled: true, manifest: { name: "Terminal Buddy", views: [{ id: "main" }], capabilities: [] } } as never]; });
  act(() => render(h(ReadyDialog, { app, reach: [], name: "Terminal Buddy", tree: undefined, onDone }), root));
  expect(button("Open Terminal Buddy")).toBeDefined();
  expect(document.body.textContent).toContain("It reaches nothing outside itself.");
  expect(onDone).not.toHaveBeenCalled();
  apps.value = [];
});

it("puts a one-line summary of what the app uses above the permission lines", async () => {
  await openReview();
  const summary = document.body.querySelector('[data-testid="capability-summary"]');
  expect(summary?.textContent).toBe("Asks to use its own storage, terminal, network.");
});

it("shows the package fingerprint the host computed, and nothing when it sent none", async () => {
  const sha256 = "ab".repeat(32);
  review.sha256 = sha256;
  await openReview();
  const line = document.body.querySelector<HTMLElement>('[data-testid="package-sha256"]');
  expect(line?.textContent).toBe(`Package fingerprint (SHA-256) ${sha256}`);
  // It is one press away, under Technical details.
  expect(line?.closest("details")?.open).toBe(false);
  delete review.sha256;
});
