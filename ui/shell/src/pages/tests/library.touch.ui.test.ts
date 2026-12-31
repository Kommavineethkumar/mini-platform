// @vitest-environment happy-dom
// Consolidated Library UI suite (install flow touch, publish touch, touch listing, touch tick again, touch undo, touch update trial) using libraryHarness.
import { api, type InstallReview, type ShellApp } from "../../api/client";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { PROBATION_MS, probation, resetProbationForTest, type ProbationRow } from "../../state/probation";
import { apps } from "../../state/store";
import { CapabilityMap, useMapRevoke, type MapNotify } from "../common/CapabilityMap";
import { hereWords } from "../common/hereWords";
import { TILE_UNDO_MS, TOUCH_UNDO_MS, heldAnew, heldLines, lastUsedByAgent, putBackText, revokeFromMap, tileStatus, touchAreas, undoMapRevoke, undoRefusal, endedWords, type RevokeApi } from "../common/touchMap";
import { AppDetail } from "../library/AppDetail";
import { AppSettings } from "../library/AppSettings";
import { InstallFlow, ReadyDialog, ReviewDialog, touchLines } from "../library/InstallFlow";
import { PublishDialog } from "../library/PublishDialog";
import { reviewLines, type RichEntry } from "../library/logic";
import { comparable, publishDiff, publishLines, publishNote, publishReach } from "../library/publishTouch";
import { reviewCells } from "../library/reviewCells";
import { recentUpdate, updateNote, withUpdateMarks } from "../library/trialTouch";
import type { Grant } from "@mini/types";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLibraryEnv, must } from "./library.fixture";

const env = useLibraryEnv();
describe("Library · install flow touch", () => {
  // The app icon is fetched from the host; there is none here.
  beforeEach(() => { resetLabsForTest(); vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });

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
    act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.term" }, name: "Terminal Buddy" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), env.root));
    const cont = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Continue")!;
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
    expect(document.body.querySelectorAll('input[type="checkbox"]').length).toBe(0);
    const pty = map.querySelector<HTMLElement>('[data-cap="host.pty"]')!;
    expect(pty.dataset.state).toBe("lit");
    expect(pty.hasAttribute("data-amber")).toBe(true);
    expect(pty.textContent).toContain(hereWords("Open terminal sessions on this computer"));
    // What it can't reach is one line until the button under it lights the whole map.
    expect(map.querySelector('[data-cap="host.process"]')).toBeNull();
    act(() => map.querySelector<HTMLButtonElement>(".cmap-more")?.click());
    expect(map.querySelector<HTMLElement>('[data-cap="host.process"]')?.dataset.state).toBe("dim");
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
    const install = [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Install for just me")!;
    await act(async () => { install.click(); });
    await flush();
    expect(confirm).toHaveBeenCalledWith("rev_1", ["storage.kv", "net.fetch"]);
  });

  it("lights an update's new access distinctly", () => {
    labTouch.value = true;
    const upd: InstallReview = { ...review, capabilities: [...review.capabilities, { id: "host.process", autoGranted: false }], update: { from: "0.9.0", added: [{ id: "host.process", change: "new" }] } };
    const lines = reviewLines(upd);
    act(() => render(h(ReviewDialog, { target: { source: {}, name: "Terminal Buddy", appId: "dev.test.term", updating: { version: "0.9.0" } as never }, review: upd, lines, tree: undefined, updating: true, busy: false, onChange: () => {}, onConfirm: () => {}, onClose: () => {} }), env.root));
    const proc = document.body.querySelector<HTMLElement>('[data-cap="host.process"]')!;
    expect(proc.hasAttribute("data-new")).toBe(true);
    expect(proc.textContent).toContain("New in this update.");
    expect(document.body.querySelector<HTMLElement>('[data-cap="host.pty"]')!.hasAttribute("data-new")).toBe(false);
  });

  // ---------------------------------------------------------------- LIB-03, LIB-05, LIB-09 with the lab on

  const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === label);

  /** A file is for the person alone here (nobody else can be chosen), so its review opens by itself; a catalogue app asks who it is for. */
  async function openWith(r: InstallReview, onDone = vi.fn(), toast = vi.fn(), kind: "file" | "catalog" = "file") {
    vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: r });
    act(() => render(h(InstallFlow, { target: { source: kind === "file" ? { kind, path: "/tmp/tb.minipkg" } : { kind, packageId: "dev.test.term" }, name: "Terminal Buddy" }, tree: undefined, onDone, onClose: () => {}, toast }), env.root));
    await act(async () => { button("Continue")?.click(); });
    await flush();
    return { onDone, toast };
  }

  it("ends a fresh install on a ready screen that says what it can reach, and closes only on Done (LIB-03)", async () => {
    labTouch.value = true;
    vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.term", scope: { kind: "user" }, manifest: { name: "Terminal Buddy", capabilities: [] } } as never });
    const { onDone, toast } = await openWith(review);
    expect(document.body.textContent).not.toContain("Installs for just me");
    await act(async () => { button("Install for just me")!.click(); });
    await flush();
    expect(toast).not.toHaveBeenCalled(); // its own screen says so
    expect(onDone).not.toHaveBeenCalled();
    const ready = document.body.querySelector('[data-testid="install-ready"]')!;
    expect(document.body.textContent).toContain("Terminal Buddy is ready");
    expect(document.body.textContent).toContain("Installed for you only.");
    expect(ready.textContent).toContain("It can reach its own storage, terminal and network, and nothing else.");
    // Not in the shell's app list yet: no Open button, only Done.
    expect(button("Open Terminal Buddy")).toBeUndefined();
    act(() => button("Done")!.click());
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("the ready screen leads with what the app is good for, then what it can reach", () => {
    const app = { id: "dev.test.term", scope: { kind: "user" }, manifest: { name: "Terminal Buddy", description: "From its manifest.", capabilities: [] } } as never;
    const text = () => document.body.querySelector('[data-testid="install-ready"]')?.textContent ?? "";
    act(() => render(h(ReadyDialog, { app, reach: ["notify"], about: "Runs your builds.", name: "Terminal Buddy", tree: undefined, onDone: () => {} }), env.root));
    expect(text()).toMatch(/^Runs your builds\.It can reach notifications, and nothing else\. You can change that in its settings, in the Library\.$/);
    act(() => render(h(ReadyDialog, { app, reach: [], name: "Terminal Buddy", tree: undefined, onDone: () => {} }), env.root));
    expect(text()).toContain("From its manifest.");
  });

  it("an install that failed says so in its title, with Try again", async () => {
    vi.spyOn(api, "install").mockRejectedValue(new Error("The download stopped."));
    act(() => render(h(InstallFlow, { target: { source: { kind: "file", path: "/tmp/tb.minipkg" }, name: "Terminal Buddy" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), env.root));
    await flush();
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("Couldn’t install Terminal Buddy");
    expect(dialog?.textContent).toContain("The download stopped.");
    expect(button("Try again")).toBeDefined();
  });

  it("keeps today's install with the lab off: no ready screen, done at once", async () => {
    vi.spyOn(api, "confirmInstall").mockResolvedValue({ status: "installed", app: { id: "dev.test.term" } as never });
    const { onDone } = await openWith(review, vi.fn(), vi.fn(), "catalog");
    await act(async () => { button("Install and allow")!.click(); });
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
    expect(button("Install for just me")).toBeUndefined();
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
    act(() => render(null, env.root));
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
      onChange: () => {}, onConfirm: o.onConfirm ?? (() => {}), onClose: o.onClose ?? (() => {}), onKeep: o.onKeep, previous: o.previous }), env.root));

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
    act(() => render(h(InstallFlow, { target, tree: undefined, onDone: () => {}, onClose, toast }), env.root));
    await flush();
    act(() => button("Keep current")!.click());
    expect(toast).toHaveBeenCalledWith("Still on 0.9.2. Nothing was installed. 1.0.0 stays in Updates until you accept it.");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("offers Open on the ready screen once the app is in the shell with a view to open", () => {
    const app = { id: "dev.test.term", scope: { kind: "user" }, manifest: { name: "Terminal Buddy", capabilities: [] } } as never;
    const onDone = vi.fn();
    act(() => render(h(ReadyDialog, { app, reach: ["notify"], name: "Terminal Buddy", tree: undefined, onDone }), env.root));
    expect(button("Open Terminal Buddy")).toBeUndefined();
    expect(document.body.textContent).toContain("It can reach notifications, and nothing else.");
    act(() => { apps.value = [{ id: "dev.test.term", enabled: true, manifest: { name: "Terminal Buddy", views: [{ id: "main" }], capabilities: [] } } as never]; });
    act(() => render(h(ReadyDialog, { app, reach: [], name: "Terminal Buddy", tree: undefined, onDone }), env.root));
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
});

describe("Library · publish touch", () => {
  const org = { id: "org1", name: "Acme", role: "member", workspaces: [] };
  const tree = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@x.test" }, orgs: [org] }] } as never;
  const CAPS = [
    { id: "storage.kv", label: "Keep its own data", autoGranted: true },
    { id: "host.pty", reason: "Run your build", autoGranted: false },
    { id: "net.fetch", autoGranted: false },
  ];
  const INFO = { appId: "dev.test.term", name: "Terminal Buddy", version: "1.3.0", publisher: "Lantern Tools", sha256: "x", capabilities: CAPS };

  beforeEach(() => {
    resetLabsForTest();
    vi.spyOn(api, "inspectPackage").mockResolvedValue(INFO as never);
  });

  const text = () => document.body.textContent ?? "";
  const q = <T extends Element = HTMLElement>(s: string) => document.body.querySelector<T>(s);
  const tile = (id: string) => q(`.cmap-tile[data-cap="${id}"]`);
  const btn = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement | undefined;
  const click = async (label: string) => act(async () => { (btn(label) as HTMLButtonElement).click(); });
  const flush = async () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const pickScope = async (label: string) => act(async () => {
    const card = [...document.body.querySelectorAll<HTMLElement>("[role=radio]")].find((c) => c.textContent?.includes(label)) as HTMLElement;
    card.click();
  });

  async function toApprover(scope?: string) {
    await act(async () => { render(h(PublishDialog, { tree, onClose: () => {}, goAccounts: () => {} }), env.root); });
    await act(async () => { const i = q("input") as HTMLInputElement; i.value = "/tmp/term-1.3.0.minipkg"; i.dispatchEvent(new Event("input", { bubbles: true })); });
    await click("Continue");
    if (scope) await pickScope(scope);
    await click("Continue");
    await flush();
  }

  describe("publishing with the map", () => {
    it("keeps the plain list with the lab off", async () => {
      await toApprover();
      expect(text()).toContain("Step 3 of 4");
      expect(q("[data-testid=capability-map]")).toBeNull();
      expect(text()).toContain("What Terminal Buddy can use");
    });

    it("draws the map, amber where sensitive, compact, and nothing on it can be pressed or changes", async () => {
      labTouch.value = true;
      const pub = vi.spyOn(api, "publish");
      await toApprover();
      const map = q("[data-testid=capability-map]") as HTMLElement;
      expect(map).not.toBeNull();
      expect(map.getAttribute("data-mode")).toBe("review");
      expect(map.getAttribute("data-form")).toBe("compact");
      expect(text()).toContain("What Terminal Buddy 1.3.0 can touch");
      expect(tile("host.pty")?.getAttribute("data-state")).toBe("lit");
      expect(tile("host.pty")?.hasAttribute("data-amber")).toBe(true);
      expect(tile("vault")?.getAttribute("data-state")).toBe("dim");
      expect(map.querySelectorAll("button.cmap-tile")).toHaveLength(0);
      expect(q('[data-says="host.pty"]')?.textContent).toContain(hereWords("Terminal Buddy could open terminal sessions on this computer."));
      expect(q("[data-testid=publish-touch-diff]")).toBeNull();
      // Just me needs no approver, so the note says only that publishing allows nothing.
      expect(q("[data-testid=publish-touch-note]")?.textContent).toBe("Publishing allows nothing by itself. Each person who installs it reviews this access first and can switch off anything not marked Automatic.");
      act(() => { (tile("host.pty") as HTMLElement).click(); });
      expect(tile("host.pty")?.getAttribute("data-state")).toBe("lit");
      expect(text()).not.toContain("What Terminal Buddy can use");
      expect(pub).not.toHaveBeenCalled();
    });

    it("says an approver reads the access before deciding, when one must", async () => {
      labTouch.value = true;
      await toApprover("Acme (organisation)");
      expect(text()).toContain("Needs approval.");
      expect(q("[data-testid=publish-touch-note]")?.textContent).toMatch(/^Whoever approves it sees what it asks for before they decide\. Publishing allows nothing by itself\./);
    });

    it("marks what this version adds and no longer asks for against the copy installed here", async () => {
      labTouch.value = true;
      apps.value = [{ id: "dev.test.term", version: "1.2.0", manifest: { capabilities: [{ id: "storage.kv" }, { id: "host.pty" }, { id: "host.git" }] } } as unknown as ShellApp];
      await toApprover();
      expect(q("[data-testid=publish-touch-diff]")?.textContent).toBe("Compared with 1.2.0 on this computer: 1.3.0 adds Network. 1.2.0 already asked for its own storage and Terminal. It no longer asks for Git.");
      expect(tile("net.fetch")?.hasAttribute("data-new")).toBe(true);
      expect(tile("host.pty")?.hasAttribute("data-new")).toBe(false);
      expect(tile("host.git")?.hasAttribute("data-dropped")).toBe(true);
      expect(tile("host.git")?.getAttribute("data-state")).toBe("dim");
    });

    it("names what it can reach on the confirm step, and publishes exactly as before", async () => {
      labTouch.value = true;
      const pub = vi.spyOn(api, "publish").mockResolvedValue({ listing: { status: "approved" } });
      await toApprover();
      await click("Looks right");
      expect(text()).toContain("Step 4 of 4");
      expect(text()).toContain("What it can touch");
      expect(text()).toContain("Its own storage, Terminal and Network. Sensitive: Terminal and Network.");
      await click("Publish");
      expect(pub).toHaveBeenCalledExactlyOnceWith({ path: "/tmp/term-1.3.0.minipkg", account: "acc1", scope: { kind: "user" } });
    });

    it("keeps the no-permissions line for a package that asks for nothing", async () => {
      labTouch.value = true;
      vi.spyOn(api, "inspectPackage").mockResolvedValue({ ...INFO, capabilities: [] } as never);
      await toApprover();
      expect(q("[data-testid=capability-map]")).toBeNull();
      expect(text()).toContain("It asks for no permissions.");
      await click("Looks right");
      expect(text()).not.toContain("What it can touch");
    });
  });

  describe("publishTouch", () => {
    it("lights every ask once, and marks nothing without a copy to compare with", () => {
      const lines = publishLines([...CAPS, CAPS[1]] as never);
      expect(lines.map((l) => l.id)).toEqual(["storage.kv", "host.pty", "net.fetch"]);
      expect(lines.every((l) => l.on && !l.isNew && !l.dropped)).toBe(true);
      expect(lines[0]?.autoGranted).toBe(true);
      expect(publishDiff(lines, "1.3.0", undefined)).toBe("");
    });

    it("compares only with another version of a copy whose asks are known", () => {
      expect(comparable("1.3.0", { version: "1.3.0", capabilities: [] })).toBe(false);
      expect(comparable("1.3.0", { version: "1.2.0" })).toBe(false);
      expect(comparable("1.3.0", { version: "1.2.0", capabilities: [] })).toBe(true);
      const lines = publishLines(CAPS as never, { version: "1.2.0", capabilities: ["storage.kv", "host.pty", "net.fetch"] });
      expect(publishDiff(lines, "1.3.0", { version: "1.2.0", capabilities: ["storage.kv", "host.pty", "net.fetch"] })).toBe("Compared with 1.2.0 on this computer: 1.3.0 asks for nothing new. 1.2.0 already asked for its own storage, Terminal and Network.");
    });

    it("says what it reaches, what is sensitive and what is new, and nothing for no asks", () => {
      const lines = publishLines(CAPS as never, { version: "1.2.0", capabilities: ["storage.kv", "host.pty"] });
      expect(publishReach(lines)).toBe("Its own storage, Terminal and Network. Sensitive: Terminal and Network. New in this version: Network.");
      expect(publishReach([])).toBe("");
    });

    it("names the approver only when someone else must approve", () => {
      expect(publishNote({ needsApproval: true, self: false })).toContain("Whoever approves it");
      expect(publishNote({ needsApproval: true, self: true })).not.toContain("Whoever approves it");
      expect(publishNote({ needsApproval: false, self: false })).not.toContain("Whoever approves it");
    });
  });
});

describe("Library · touch listing", () => {
  const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
    packageId: "dev.test.term", version: "1.3.0", name: "Terminal Buddy", publisher: "Lantern Tools", description: "A terminal helper", category: "developer",
    scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1",
    capabilities: [{ id: "storage.kv" }, { id: "host.pty", reason: "Run your build" }, { id: "net.fetch" }], ...o,
  } as RichEntry);

  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    vi.spyOn(api, "portal").mockImplementation((async () => [{ version: "1.3.0", createdAt: 1 }]) as typeof api.portal);
    resetLabsForTest();
  });

  const calls: string[] = [];
  async function open(e: RichEntry) {
    calls.length = 0;
    const note = (n: string) => () => { calls.push(n); };
    await act(async () => { render(h(AppDetail, { entry: e, tree: undefined, onClose: note("close"), onGet: note("get"), onUpdate: note("update"), onSettings: note("settings") }), env.root); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
  const q = <T extends Element = HTMLElement>(s: string) => document.body.querySelector<T>(s);
  const tile = (id: string) => q(`.cmap-tile[data-cap="${id}"]`);

  describe("a listing's map", () => {
    it("draws the map for an entry as the host sends it: what it asks for inside its manifest", async () => {
      labTouch.value = true;
      await open({ ...entry(), capabilities: undefined, manifest: { capabilities: [{ id: "storage.kv" }, { id: "host.pty", reason: "Run your build" }] } } as unknown as RichEntry);
      expect(must(q("[data-testid=capability-map]"), "the capability map").getAttribute("data-mode")).toBe("review");
      expect(tile("host.pty")?.getAttribute("data-state")).toBe("lit");
      expect(tile("net.fetch")).toBeNull(); // out of reach: named under the map, lit by "Show everything it can't reach"
    });

    it("comes right after what the app does: its widgets, as tall as the sheet, stand below what it can reach", async () => {
      labTouch.value = true;
      await open({ ...entry(), widgets: [{ id: "recent", title: "Recent" }] } as unknown as RichEntry);
      const at = (el: Element | null) => must(el, "a part of the sheet");
      const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      expect(follows(at(q(".lib-lead")), at(q("[data-testid=listing-touch]")))).toBe(true);
      expect(follows(at(q("[data-testid=listing-touch]")), at(q("[data-testid=app-widgets]")))).toBe(true);
    });

    it("shows the plain list with the lab off", async () => {
      await open(entry());
      expect(q("[data-testid=listing-touch]")).toBeNull();
      expect(q("[data-testid=capability-map]")).toBeNull();
      expect(document.body.textContent).toContain("What it can do");
    });

    it("lights what the listing asks for, amber where sensitive, in the compact form, and nothing on it can be pressed", async () => {
      labTouch.value = true;
      await open(entry());
      const map = must(q("[data-testid=capability-map]"), "the capability map");
      expect(map.getAttribute("data-mode")).toBe("review");
      expect(map.getAttribute("data-form")).toBe("compact");
      expect(tile("host.pty")?.getAttribute("data-state")).toBe("lit");
      expect(tile("host.pty")?.hasAttribute("data-amber")).toBe(true);
      expect(tile("vault")).toBeNull(); // out of reach: named under the map, lit by "Show everything it can't reach"
      expect(map.querySelectorAll("button.cmap-tile")).toHaveLength(0);
      expect(q('[data-says="host.pty"]')?.textContent).toContain(hereWords("Terminal Buddy could open terminal sessions on this computer."));
      expect(q("[data-says-off]")).toBeNull();
      expect(q("[data-testid=listing-touch-note]")?.textContent).toBe("Nothing is allowed until you install it. The install review lets you switch off anything not marked Automatic.");
      // A press on a tile changes nothing and calls nothing.
      act(() => { must(tile("host.pty"), "the host.pty tile").click(); });
      expect(tile("host.pty")?.getAttribute("data-state")).toBe("lit");
      expect(calls).toEqual([]);
      expect(document.body.textContent).not.toContain("What it can do");
    });

    it("for an update on offer, marks what it adds and no longer asks for, and says it once above the map", async () => {
      labTouch.value = true;
      apps.value = [{ id: "dev.test.term", version: "1.2.0", manifest: { capabilities: [{ id: "storage.kv" }, { id: "host.pty" }, { id: "host.git" }] } } as unknown as ShellApp];
      await open(entry({ installed: true, installedVersion: "1.2.0", updateAvailable: true, whatsNew: "Talks to the build server.",
        permissionsAdded: [{ id: "net.fetch", label: "Use the network", change: "new" }] }));
      expect(q("[data-testid=listing-diff]")?.textContent).toBe("1.3.0 adds Network. 1.2.0 already asked for its own storage and Terminal. It no longer asks for Git.");
      expect(tile("net.fetch")?.hasAttribute("data-new")).toBe(true);
      expect(tile("host.git")?.hasAttribute("data-dropped")).toBe(true);
      expect(tile("host.git")?.getAttribute("data-state")).toBe("dim");
      expect(document.body.textContent).toContain("What 1.3.0 can touch");
      // "What is new" keeps the notes and leaves the access to the map.
      const news = q("[data-testid=whats-new]")?.textContent ?? "";
      expect(news).toContain("Talks to the build server.");
      expect(news).not.toContain("Asks for more");
      expect(q("[data-testid=listing-touch-note]")?.textContent).toBe("This is what version 1.3.0 asks for. Settings, below, shows what it can reach now and what you can take back. Uninstall is there too.");
    });

    it("keeps the old message when the catalogue does not say what it asks for", async () => {
      labTouch.value = true;
      await open(entry({ capabilities: undefined }));
      expect(q("[data-testid=listing-touch]")).toBeNull();
      expect(document.body.textContent).toContain("Its permissions are listed before it installs.");
    });
  });
});

describe("Library · touch tick again", () => {
  beforeEach(() => {
    resetLabsForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });

  function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const ticks = async () => { await act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); }); };

  const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow", constraints: unknown = {}): Grant =>
    ({ id, appId: "dev.test.term", capability, constraints, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

  /** A host like crates/mini-host/src/trust.rs: a struck `request` grant is kept whole and restored as that very grant. */
  function fakeHost(initial: Grant[]) {
    let grants = [...initial];
    const stones = new Map<string, Grant>();
    const calls: string[] = [];
    return {
      get grants() { return grants; },
      set grants(g: Grant[]) { grants = g; },
      calls,
      revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); grants = grants.filter((g) => g.id !== id); }),
      revokeTrust: vi.fn(async (line: string) => {
        calls.push(`strike ${line}`);
        const g = grants.find((x) => `grant:${x.id}` === line && x.grantedBy === "request");
        if (!g) throw Object.assign(new Error("No such line."), { status: 404 });
        stones.set(line, g); grants = grants.filter((x) => x !== g);
      }),
      restoreTrust: vi.fn(async (line: string) => {
        calls.push(`restore ${line}`);
        const g = stones.get(line);
        if (!g) throw Object.assign(new Error("There is no struck line to restore."), { status: 404 });
        stones.delete(line); grants = [...grants, g];
      }),
    };
  }

  function Harness({ host, notify, onReload }: { host: ReturnType<typeof fakeHost>; notify: MapNotify; onReload: () => void }) {
    const m = useMapRevoke({ api: host, grants: host.grants, appName: "Terminal Buddy", notify, reload: onReload });
    return h("div", null,
      h(CapabilityMap, { lines: heldLines([], host.grants), onRevoke: (id: string) => { void m.revoke(id); }, busy: m.busy, recent: m.recent }),
      m.error ? h("p", { role: "alert" }, m.error) : null);
  }

  function mountHarness(initial: Grant[]) {
    const host = fakeHost(initial);
    const notify = vi.fn<MapNotify>();
    let rerender = () => {};
    const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender() }), env.root));
    rerender = () => { void Promise.resolve().then(draw); };
    draw();
    return { host, notify, draw };
  }
  const tile = (id: string) => must(env.root.querySelector<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));
  const foot = () => env.root.querySelector(".cmap-foot")?.textContent ?? "";

  describe("tick it again", () => {
    it("a revoked tile is a button for 10 minutes, and pressing it puts back exactly that grant", async () => {
      vi.useFakeTimers();
      const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request", "allow", { cwd: "~/src" }), grant("g2", "net.fetch", "request")]);
      await act(async () => { tile("host.pty").click(); });
      await ticks(); draw();
      const t = tile("host.pty");
      expect(t.tagName).toBe("BUTTON");
      expect(t.dataset.state).toBe("dim");
      expect(t.hasAttribute("data-revoked")).toBe(true);
      expect(t.textContent).toContain("Revoked");
      expect(t.querySelector(".sr-only")?.textContent).toMatch(/Revoked\. Press to put it back, until /);
      expect(foot()).toContain("Press a revoked area again to put it back.");
      // Past the toast's 10 seconds, the tile still puts it back.
      act(() => { vi.advanceTimersByTime(TOUCH_UNDO_MS * 3); });
      draw();
      expect(tile("host.pty").tagName).toBe("BUTTON");
      await act(async () => { tile("host.pty").click(); });
      await ticks(); draw();
      expect(host.calls).toEqual(["strike grant:g1", "restore grant:g1"]);
      expect(host.grants.find((g) => g.id === "g1")?.constraints).toEqual({ cwd: "~/src" });
      expect(tile("host.pty").dataset.state).toBe("lit");
      expect(tile("host.pty").hasAttribute("data-revoked")).toBe(false);
      expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can reach Terminal again");
      expect(foot()).not.toContain("put it back");
    });

    it("the tile, its Undo and the toast are one undo: restored once", async () => {
      const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request")]);
      await act(async () => { tile("host.pty").click(); });
      await flush(); draw();
      const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
      await act(async () => { tile("host.pty").click(); onAction(); env.root.querySelector<HTMLButtonElement>(".cmap-undo-btn")?.click(); });
      await flush(); draw();
      expect(host.restoreTrust).toHaveBeenCalledTimes(1);
      expect(host.revokeTrust).toHaveBeenCalledTimes(1);
    });

    it("after 10 minutes the tile is plain again and a press does nothing", async () => {
      vi.useFakeTimers();
      const { host, draw } = mountHarness([grant("g1", "host.pty", "request")]);
      await act(async () => { tile("host.pty").click(); });
      await ticks(); draw();
      act(() => { vi.advanceTimersByTime(TILE_UNDO_MS + 10); });
      draw();
      expect(tile("host.pty").tagName).toBe("DIV");
      await act(async () => { tile("host.pty").click(); });
      await ticks();
      expect(host.restoreTrust).not.toHaveBeenCalled();
    });

    it("an install grant offers no put-back, and its note goes after 10 seconds", async () => {
      vi.useFakeTimers();
      const { host, draw } = mountHarness([grant("g1", "host.pty", "user")]);
      await act(async () => { tile("host.pty").click(); });
      await ticks(); draw();
      expect(tile("host.pty").tagName).toBe("DIV");
      expect(env.root.querySelector('[data-testid="cmap-undo"]')?.textContent).toContain("You can allow it again");
      expect(foot()).not.toContain("put it back");
      act(() => { vi.advanceTimersByTime(TOUCH_UNDO_MS + 10); });
      draw();
      expect(env.root.querySelector('[data-testid="cmap-undo"]')).toBeNull();
      expect(host.restoreTrust).not.toHaveBeenCalled();
    });

    it("held again by a newer yes: the put-back goes, and no second grant is added", async () => {
      const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request")]);
      await act(async () => { tile("host.pty").click(); });
      await flush(); draw();
      const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
      // The app asked again and the person allowed it: a new grant holds Terminal.
      host.grants = [...host.grants, grant("g9", "host.pty", "request")];
      draw();
      expect(tile("host.pty").dataset.state).toBe("lit");
      expect(env.root.querySelector('[data-testid="cmap-undo"]')).toBeNull();
      await act(async () => { onAction(); });
      await flush(); draw();
      expect(host.restoreTrust).not.toHaveBeenCalled();
      expect(host.grants.map((g) => g.id)).toEqual(["g9"]);
      expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can already reach Terminal again, from a newer yes");
    });

    it("a refused put-back is said, and the tile stays revoked", async () => {
      const { host, draw } = mountHarness([grant("g1", "host.pty", "request")]);
      await act(async () => { tile("host.pty").click(); });
      await flush(); draw();
      host.restoreTrust.mockRejectedValueOnce(Object.assign(new Error("x"), { detail: { reason: "expired_while_struck" } }));
      await act(async () => { tile("host.pty").click(); });
      await flush(); draw();
      expect(env.root.querySelector('[role="alert"]')?.textContent).toContain("ended while it was revoked");
      expect(tile("host.pty").dataset.state).toBe("dim");
      expect(tile("host.pty").tagName).toBe("DIV");
    });
  });

  describe("words and checks", () => {
    it("says until when a tile can be put back", () => {
      expect(putBackText()).toBe("Revoked. Press to put it back.");
      expect(putBackText(Date.UTC(2026, 0, 1, 15, 42))).toMatch(/^Revoked\. Press to put it back, until .+\.$/);
    });
    it("a grant the press took is not a newer yes; another holding grant is", () => {
      const r = { capability: "host.pty", struck: ["grant:g1"], deleted: ["g2"] };
      expect(heldAnew(r, [grant("g1", "host.pty", "request"), grant("g2", "host.pty", "user")])).toBe(false);
      expect(heldAnew(r, [grant("g3", "host.pty", "request", "deny")])).toBe(false);
      expect(heldAnew(r, [grant("g3", "net.fetch", "request")])).toBe(false);
      expect(heldAnew(r, [grant("g3", "host.pty", "request")])).toBe(true);
    });
  });

  describe("the Library page", () => {
    const app = (grants: Grant[]) => ({
      id: "dev.test.term", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
      manifest: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }], settings: [] },
      grants, settings: {},
    });

    it("with the lab on, pressing the revoked tile puts it back through the ledger and the Undo cell says 10 minutes", async () => {
      labTouch.value = true;
      const g1 = grant("g1", "host.pty", "request");
      const load = vi.spyOn(api, "app").mockResolvedValue(app([g1]) as never);
      vi.spyOn(api, "activity").mockResolvedValue([]);
      const revokeTrust = vi.spyOn(api, "revokeTrust").mockResolvedValue({ line: {} } as never);
      const restoreTrust = vi.spyOn(api, "restoreTrust").mockResolvedValue({ line: {} } as never);
      const revokeGrant = vi.spyOn(api, "revokeGrant");
      act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), env.root));
      await flush(); await flush();
      load.mockResolvedValue(app([]) as never);
      await act(async () => { tile("host.pty").click(); });
      await flush(); await flush();
      expect(revokeTrust).toHaveBeenCalledWith("grant:g1");
      const cell = env.root.querySelector('[data-testid="installed-cells"] [data-cell="undo"]')?.textContent ?? "";
      expect(cell).toContain("Undo for 10 minutes");
      expect(cell).toContain("Terminal can still come back: press its tile again");
      load.mockResolvedValue(app([g1]) as never);
      await act(async () => { tile("host.pty").click(); });
      await flush(); await flush();
      expect(restoreTrust).toHaveBeenCalledWith("grant:g1");
      expect(revokeGrant).not.toHaveBeenCalled();
      expect(tile("host.pty").dataset.state).toBe("lit");
    });

    it("with the lab off: no map at all", async () => {
      vi.spyOn(api, "app").mockResolvedValue(app([grant("g1", "host.pty", "request")]) as never);
      vi.spyOn(api, "activity").mockResolvedValue([]);
      act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), env.root));
      await flush(); await flush();
      expect(env.root.querySelector('[data-testid="capability-map"]')).toBeNull();
    });
  });
});

describe("Library · touch undo", () => {
  beforeEach(() => {
    resetLabsForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });

  /** The value, or a failed test where it is missing. */
  function must<T>(v: T | null | undefined): T { if (v == null) throw new Error("missing"); return v; }
  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

  const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow", constraints: unknown = {}): Grant =>
    ({ id, appId: "dev.test.term", capability, constraints, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;

  /**
   * A host that keeps grants and the ledger's tombstones like crates/mini-host/src/trust.rs: striking a `request` grant
   * keeps it whole, restoring re-inserts that very grant. Every call is recorded, and anything else that could grant
   * (install confirm, rules, ledger lines) throws.
   */
  function fakeHost(initial: Grant[]) {
    let grants = [...initial];
    const stones = new Map<string, Grant>();
    const calls: string[] = [];
    const host = {
      get grants() { return grants; },
      calls,
      revokeGrant: vi.fn(async (id: string) => { calls.push(`delete ${id}`); grants = grants.filter((g) => g.id !== id); }),
      revokeTrust: vi.fn(async (line: string) => {
        calls.push(`strike ${line}`);
        const id = line.replace(/^grant:/, "");
        const g = grants.find((x) => x.id === id && x.grantedBy === "request");
        if (!g) throw Object.assign(new Error("No such line."), { status: 404 });
        stones.set(line, g); grants = grants.filter((x) => x !== g);
      }),
      restoreTrust: vi.fn(async (line: string) => {
        calls.push(`restore ${line}`);
        const g = stones.get(line);
        if (!g) throw Object.assign(new Error("There is no struck line to restore."), { status: 404 });
        stones.delete(line); grants = [...grants, g];
      }),
      confirmInstall: vi.fn(async () => { throw new Error("never"); }),
      createRule: vi.fn(async () => { throw new Error("never"); }),
      createTrustLine: vi.fn(async () => { throw new Error("never"); }),
    };
    return host;
  }

  describe("revokeFromMap and undoMapRevoke", () => {
    it("strikes an always-allow from a request through the ledger, and undo restores exactly that line", async () => {
      const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request"), grant("g3", "host.pty", "user", "deny")]);
      const r = await revokeFromMap(host, host.grants, "host.pty");
      expect(r).toEqual({ capability: "host.pty", struck: ["grant:g1"], deleted: [], undoable: true });
      expect(host.grants.map((g) => g.id)).toEqual(["g2", "g3"]);
      await undoMapRevoke(host, r);
      expect(host.calls).toEqual(["strike grant:g1", "restore grant:g1"]);
      expect(host.grants.find((g) => g.id === "g1")).toEqual(grant("g1", "host.pty", "request"));
    });

    it("deletes a grant from the install review for good and offers no undo", async () => {
      const host = fakeHost([grant("g1", "host.pty", "user")]);
      const r = await revokeFromMap(host, host.grants, "host.pty");
      expect(r).toMatchObject({ struck: [], deleted: ["g1"], undoable: false });
      await expect(undoMapRevoke(host, r)).rejects.toThrow();
      expect(host.restoreTrust).not.toHaveBeenCalled();
    });

    it("has no undo when one press mixes a restorable grant with one that is not", async () => {
      const host = fakeHost([grant("g1", "host.pty", "request"), grant("g2", "host.pty", "dev")]);
      const r = await revokeFromMap(host, host.grants, "host.pty");
      expect(r).toMatchObject({ struck: ["grant:g1"], deleted: ["g2"], undoable: false });
    });

    it("falls back to deleting on a host without the ledger, without undo", async () => {
      const old: RevokeApi = {
        revokeGrant: vi.fn(async () => {}),
        revokeTrust: vi.fn(async () => { throw Object.assign(new Error("Not found"), { status: 404 }); }),
        restoreTrust: vi.fn(async () => {}),
      };
      const r = await revokeFromMap(old, [grant("g1", "host.pty", "request")], "host.pty");
      expect(r).toMatchObject({ struck: [], deleted: ["g1"], undoable: false });
      expect(old.revokeGrant).toHaveBeenCalledWith("g1");
    });

    it("carries what closed with the access, when the host says so", async () => {
      const answers = (ended: unknown): RevokeApi => ({ revokeGrant: vi.fn(async () => ended), revokeTrust: vi.fn(async () => {}), restoreTrust: vi.fn(async () => {}) });
      expect((await revokeFromMap(answers({ ended: 2 }), [grant("g1", "host.pty", "user")], "host.pty")).ended).toBe("2 open terminals closed");
      expect((await revokeFromMap(answers({ ended: 0 }), [grant("g1", "host.pty", "user")], "host.pty")).ended).toBeUndefined();
      expect(endedWords("host.pty", { ended: 1 })).toBe("1 open terminal closed");
      expect(endedWords("host.process", { ended: 1 })).toBe("1 running program stopped");
      // An older host answers nothing, and what a stopped server was called is not the person's word.
      expect(endedWords("host.process", undefined)).toBeUndefined();
      expect(endedWords("net.listen", { ended: 3 })).toBeUndefined();
    });

    it("says a refused restore in plain words", () => {
      expect(undoRefusal({ detail: { reason: "expired_while_struck" } })).toContain("ended while it was revoked");
      expect(undoRefusal({ status: 404 })).toContain("can no longer be put back");
    });
  });

  /** The installed map with press-to-revoke, as the Library page wires it, over a fake host. */
  function Harness({ host, notify, onReload }: { host: ReturnType<typeof fakeHost>; notify: MapNotify; onReload: () => void }) {
    const m = useMapRevoke({ api: host, grants: host.grants, appName: "Terminal Buddy", notify, reload: onReload });
    return h("div", null,
      h(CapabilityMap, { lines: heldLines([], host.grants), onRevoke: (id: string) => { void m.revoke(id); }, busy: m.busy, recent: m.recent }),
      m.error ? h("p", { role: "alert" }, m.error) : null);
  }

  function mountHarness(initial: Grant[]) {
    const host = fakeHost(initial);
    const notify = vi.fn<MapNotify>();
    let rerender = () => {};
    const draw = () => act(() => render(h(Harness, { host, notify, onReload: () => rerender() }), env.root));
    rerender = () => { void Promise.resolve().then(draw); };
    draw();
    return { host, notify, draw };
  }
  const tile = (id: string) => must(env.root.querySelector<HTMLElement>(`.cmap-tile[data-cap="${id}"]`));
  const undoButton = () => env.root.querySelector<HTMLButtonElement>(".cmap-undo-btn");

  describe("undo on the map", () => {
    it("revoke then Undo on the tile restores that grant, and the tile lights again", async () => {
      const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request", "allow", { cwd: "~/src" }), grant("g2", "net.fetch", "request")]);
      expect(tile("host.pty").dataset.state).toBe("lit");
      await act(async () => { tile("host.pty").click(); });
      await flush(); draw();
      expect(tile("host.pty").dataset.state).toBe("dim");
      expect(env.root.querySelector('[data-testid="cmap-undo"]')?.textContent).toBe("Revoked · Undo");
      expect(notify).toHaveBeenCalledWith("Terminal Buddy can no longer reach Terminal", expect.objectContaining({ action: "Undo", ttl: TOUCH_UNDO_MS }));
      await act(async () => { must(undoButton()).click(); });
      await flush(); draw();
      expect(host.calls).toEqual(["strike grant:g1", "restore grant:g1"]);
      expect(host.grants.find((g) => g.id === "g1")?.constraints).toEqual({ cwd: "~/src" });
      expect(tile("host.pty").dataset.state).toBe("lit");
      expect(env.root.querySelector('[data-testid="cmap-undo"]')).toBeNull();
      expect(notify).toHaveBeenLastCalledWith("Terminal Buddy can reach Terminal again");
    });

    it("the toast's Undo and the tile's are one undo: never restored twice, never anything else", async () => {
      const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request"), grant("g3", "vault", "user", "deny")]);
      await act(async () => { tile("host.pty").click(); });
      await flush(); draw();
      const onAction = must(must(must(notify.mock.calls[0])[1]).onAction);
      await act(async () => { onAction(); undoButton()?.click(); onAction(); });
      await flush(); draw();
      expect(host.restoreTrust).toHaveBeenCalledTimes(1);
      expect(host.restoreTrust).toHaveBeenCalledWith("grant:g1");
      expect(host.confirmInstall).not.toHaveBeenCalled();
      expect(host.createRule).not.toHaveBeenCalled();
      expect(host.createTrustLine).not.toHaveBeenCalled();
      // Exactly what was held before, no more: net.fetch untouched, the denial still a denial.
      expect(host.grants.map((g) => `${g.id}:${g.capability}:${g.decision}`).sort()).toEqual(["g1:host.pty:allow", "g2:net.fetch:allow", "g3:vault:deny"]);
    });

    it("an install grant: the tile says it can be allowed again, and nothing is restored", async () => {
      const { host, notify, draw } = mountHarness([grant("g1", "host.pty", "user")]);
      await act(async () => { tile("host.pty").click(); });
      await flush(); draw();
      expect(undoButton()).toBeNull();
      expect(env.root.querySelector('[data-testid="cmap-undo"]')?.textContent).toContain("You can allow it again on its page in the Library");
      expect(must(notify.mock.calls[0])[1]).toBeUndefined();
      expect(host.restoreTrust).not.toHaveBeenCalled();
    });

    it("the inline Undo outlasts the toast and goes after the tile's 10 minutes", async () => {
      vi.useFakeTimers();
      const { draw } = mountHarness([grant("g1", "host.pty", "request")]);
      await act(async () => { tile("host.pty").click(); await Promise.resolve(); await Promise.resolve(); });
      draw();
      expect(undoButton()).not.toBeNull();
      act(() => { vi.advanceTimersByTime(TOUCH_UNDO_MS + 10); });
      draw();
      expect(undoButton()).not.toBeNull();
      act(() => { vi.advanceTimersByTime(TILE_UNDO_MS); });
      draw();
      expect(undoButton()).toBeNull();
    });

    it("a restore the host refuses is said in plain words", async () => {
      const { host, draw } = mountHarness([grant("g1", "host.pty", "request")]);
      await act(async () => { tile("host.pty").click(); });
      await flush(); draw();
      host.restoreTrust.mockRejectedValueOnce(Object.assign(new Error("x"), { detail: { reason: "expired_while_struck" } }));
      await act(async () => { must(undoButton()).click(); });
      await flush(); draw();
      expect(env.root.querySelector('[role="alert"]')?.textContent).toContain("ended while it was revoked");
      expect(tile("host.pty").dataset.state).toBe("dim");
    });
  });

  describe("last used", () => {
    it("reads the newest successful capability call by an agent for each capability", () => {
      const rows = [
        { kind: "capability.call", action: "cap:host.pty.spawn", at: 100, result: "ok" },
        { kind: "capability.call", action: "cap:host.pty.write", at: 300, result: "ok" },
        { kind: "capability.call", action: "cap:host.pty.spawn", at: 500, result: "error" },
        { kind: "capability.call", action: "cap:model.chat", at: 200, result: "ok" },
        { kind: "action.invoke", action: "cap:net.fetch.get", at: 900, result: "ok" },
      ];
      expect(lastUsedByAgent(rows)).toEqual({ "host.pty": 300, model: 200 });
    });
    it("shows on lit tiles only", () => {
      act(() => render(h(CapabilityMap, { lines: [{ id: "host.pty", on: true }], onRevoke: () => {}, lastUsed: { "host.pty": Date.now(), "net.fetch": Date.now() } }), env.root));
      expect(tile("host.pty").querySelector('[data-testid="cmap-last"]')?.textContent).toMatch(/^Last used by an agent: Today, /);
      expect(tile("net.fetch").querySelector('[data-testid="cmap-last"]')).toBeNull();
    });
  });

  describe("the Library page", () => {
    const app = {
      id: "dev.test.term", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
      manifest: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty", reason: "Run your build" }], settings: [] },
      grants: [grant("g1", "host.pty", "request")], settings: {},
    };
    const mountPage = async () => {
      vi.spyOn(api, "app").mockResolvedValue(app as never);
      act(() => render(h(AppSettings, { appId: app.id, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), env.root));
      await flush(); await flush();
    };

    it("with the lab off: no map, no activity read, the table's Revoke deletes as before", async () => {
      const activity = vi.spyOn(api, "activity").mockResolvedValue([]);
      const revokeGrant = vi.spyOn(api, "revokeGrant").mockResolvedValue({} as never);
      const revokeTrust = vi.spyOn(api, "revokeTrust");
      await mountPage();
      expect(env.root.querySelector('[data-testid="capability-map"]')).toBeNull();
      expect(activity).not.toHaveBeenCalled();
      const btn = must([...env.root.querySelectorAll("button")].find((b) => b.textContent === "Revoke"));
      await act(async () => { btn.click(); });
      await flush();
      expect(revokeGrant).toHaveBeenCalledWith("g1");
      expect(revokeTrust).not.toHaveBeenCalled();
    });

    it("with the lab on: the map reads last use and revokes through the ledger", async () => {
      labTouch.value = true;
      const at = Date.now();
      const activity = vi.spyOn(api, "activity").mockResolvedValue([{ id: "a1", at, actor: { kind: "agent" }, appId: app.id, kind: "capability.call", action: "cap:host.pty.spawn", summary: "", result: "ok", detail: {} }] as never);
      const revokeTrust = vi.spyOn(api, "revokeTrust").mockResolvedValue({ line: {} } as never);
      await mountPage();
      expect(activity).toHaveBeenCalledWith({ app: app.id, q: "capability.call", limit: 1000 });
      expect(tile("host.pty").textContent).toContain("Used by an agent 1 time in 30 days, last Today");
      await act(async () => { tile("host.pty").click(); });
      await flush();
      expect(revokeTrust).toHaveBeenCalledWith("grant:g1");
      expect(env.root.querySelector('[data-testid="cmap-undo"]')?.textContent).toBe("Revoked · Undo");
    });
  });
});

describe("Library · touch update trial", () => {
  beforeEach(() => {
    resetLabsForTest(); resetProbationForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });

  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const HOUR = 3_600_000;
  const NOW = 1_800_000_000_000;
  const APP = { id: "dev.test.term", version: "1.3.0", scope: { kind: "user" as const } };
  const grant = (id: string, capability: string, decision: Grant["decision"] = "allow"): Grant =>
    ({ id, appId: APP.id, capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy: "user", createdAt: 1, expiresAt: 9e15 }) as Grant;
  const caps = (...ids: string[]) => ids.map((id) => ({ id }));
  const updated = (o: { from?: string; to?: string; at?: number; added?: string[] } = {}) =>
    ({ from: "1.2.0", to: "1.3.0", at: NOW - 5 * HOUR, via: "click", result: "updated", added: ["net.fetch", "host.pty"], ...o });
  const onTrial = (o: Partial<ProbationRow> = {}): ProbationRow => ({ appId: APP.id, version: "1.3.0", scope: { kind: "user" }, at: NOW - 5 * HOUR, ...o });

  describe("recentUpdate", () => {
    it("reads the update that put this version in, with what it added, once each", () => {
      const u = recentUpdate([updated({ added: ["net.fetch", "net.fetch", "", "host.pty"] }), updated({ from: "1.1.0", to: "1.2.0" })], APP, [], NOW);
      expect(u).toEqual({ from: "1.2.0", to: "1.3.0", at: NOW - 5 * HOUR, added: ["net.fetch", "host.pty"] });
    });

    it("is on probation when the host lists this copy, however old the line", () => {
      const u = recentUpdate([updated({ at: NOW - 30 * HOUR })], APP, [onTrial()], NOW);
      expect(u?.probation).toMatchObject({ version: "1.3.0" });
      expect(recentUpdate([updated()], APP, [onTrial({ version: "1.2.0" })], NOW)?.probation).toBeUndefined();
      expect(recentUpdate([updated()], APP, [onTrial({ scope: { kind: "workspace", id: "w1" } })], NOW)?.probation).toBeUndefined();
    });

    it("leaves out an update older than a day that is not on probation, a roll back and a failed update", () => {
      expect(recentUpdate([updated({ at: NOW - PROBATION_MS - 1 })], APP, [], NOW)).toBeUndefined();
      expect(recentUpdate([updated({ at: undefined })], APP, [], NOW)).toBeUndefined();
      // 1.3.0 failed and Mini went back to 1.2.0: the newest line ending on 1.2.0 is the roll back, not an update.
      const back = [{ from: "1.3.0", to: "1.2.0", at: NOW - HOUR, result: "rolled-back", added: [] }, updated({ from: "1.1.0", to: "1.2.0", at: NOW - 2 * HOUR })];
      expect(recentUpdate(back, { ...APP, version: "1.2.0" }, [], NOW)).toBeUndefined();
      expect(recentUpdate([{ to: "1.3.0", at: NOW - HOUR, result: "failed", added: ["net.fetch"] }], APP, [], NOW)).toBeUndefined();
      expect(recentUpdate(undefined, APP, [], NOW)).toBeUndefined();
    });
  });

  describe("withUpdateMarks", () => {
    const held = heldLines(caps("host.pty", "net.fetch", "storage.kv") as never, [grant("g1", "host.pty"), grant("g2", "net.fetch")]);

    it("marks only access the app holds, never automatic access, and copies the lines", () => {
      const u = must(recentUpdate([updated({ added: ["net.fetch", "storage.kv", "vault.fill"] })], APP, [], NOW));
      const lines = withUpdateMarks(held, u);
      expect(lines.filter((l) => l.since).map((l) => l.id)).toEqual(["net.fetch"]);
      expect(held.some((l) => l.since)).toBe(false);
      expect(lines.map((l) => l.on)).toEqual(held.map((l) => l.on));
      const tile = must(touchAreas(lines).flatMap((a) => a.tiles).find((t) => t.id === "net.fetch"));
      expect(tile.since).toBe("1.3.0");
      expect(tileStatus(tile, "installed")).toContain("Added by the update to 1.3.0.");
    });

    it("marks nothing without a recent update", () => {
      expect(withUpdateMarks(held, undefined)).toEqual(held);
    });
  });

  describe("updateNote", () => {
    const held = heldLines(caps("host.pty", "net.fetch") as never, [grant("g1", "host.pty"), grant("g2", "net.fetch")]);

    it("says what the update asked for and, on probation, what Mini keeps ready", () => {
      const u = must(recentUpdate([updated()], APP, [onTrial()], NOW));
      const n = updateNote(u, "Terminal Buddy", held, NOW, false);
      expect(n.lead).toBe("5 hours ago, the update to 1.3.0 asked for more access: Network and Terminal. Terminal Buddy holds all of it, marked Added on the map.");
      expect(n.trial).toBe("Mini is trying 1.3.0 out for 19 more hours and keeps 1.2.0 ready. If 1.3.0 fails to start, Mini puts 1.2.0 back with the access it had then, so network and terminal would go.");
    });

    it("says what is no longer allowed, and names Roll back only when it shows in the Library", () => {
      const some = heldLines(caps("host.pty", "net.fetch") as never, [grant("g1", "host.pty"), grant("g2", "net.fetch", "deny")]);
      const u = must(recentUpdate([updated()], APP, [onTrial()], NOW));
      const n = updateNote(u, "Terminal Buddy", some, NOW, true);
      expect(n.lead).toContain("Terminal Buddy holds terminal, marked Added on the map. Network is not allowed.");
      expect(n.trial).toContain("so terminal would go.");
      expect(n.trial).toContain("Roll back in the Library's Installed list does the same, on your press.");
    });

    it("an update that asked for nothing new, and one no longer on probation", () => {
      const u = must(recentUpdate([updated({ added: [], at: NOW - 30 * 60_000 })], APP, [], NOW));
      expect(updateNote(u, "Terminal Buddy", held, NOW, true)).toEqual({ lead: "Terminal Buddy 1.3.0 came in less than an hour ago. It asked for no new access." });
    });
  });

  describe("the Library page", () => {
    const app = (grants: Grant[], history: unknown[], version = APP.version) => ({
      ...APP, version, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
      manifest: { id: APP.id, name: "Terminal Buddy", version, publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }, { id: "net.fetch" }, { id: "storage.kv" }], settings: [] },
      grants, settings: {}, updateHistory: history,
    });
    const mount = async (history: unknown[], version = APP.version) => {
      const read = vi.spyOn(api, "app").mockResolvedValue(app([grant("g1", "host.pty"), grant("g2", "net.fetch")], history, version) as never);
      vi.spyOn(api, "activity").mockResolvedValue([]);
      act(() => render(h(AppSettings, { appId: APP.id, tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), env.root));
      await flush(); await flush();
      return read;
    };

    it("the list that decides how the app updates says what it is for", async () => {
      await mount([]);
      expect(env.root.querySelector('[data-app-section="updates"] select')?.getAttribute("aria-label")).toBe("How this app updates");
    });

    it("names the Host's restored version in history without claiming it is still installed after a later update", async () => {
      // updates.rs records the attempted version in from and the restored version in to, even for a Portal rollback.
      const rollback = { from: "1.3.0", to: "1.2.0", at: NOW, via: "click", result: "rolled-back", added: [],
        error: "the Portal rolled back the rollout" };
      const previousApps = apps.peek();
      const started = vi.spyOn(api, "started");
      const update = vi.spyOn(api, "updateApp");
      const installedHeading = () => env.root.querySelector("h1")?.nextElementSibling?.textContent;
      const history = () => env.root.querySelector('[data-testid="update-history"]')?.textContent;
      const read = await mount([rollback, updated()], "1.2.0");
      try {
        expect(installedHeading()).toContain("1.2.0");
        expect(history()).toContain("Rolled back from 1.3.0 to 1.2.0.");
        expect(history()).not.toMatch(/did not start|is back|the Portal rolled back/);

        read.mockResolvedValue(app([], [updated({ from: "1.2.0", to: "1.4.0", at: NOW + HOUR }), rollback], "1.4.0") as never);
        await act(async () => { apps.value = [...previousApps]; });
        await vi.waitFor(() => expect(installedHeading()).toContain("1.4.0"));
        expect(history()).toContain("1.2.0 to 1.4.0");
        expect(history()).toContain("Rolled back from 1.3.0 to 1.2.0.");
        expect(history()).not.toMatch(/did not start|is back/);
        expect(read).toHaveBeenCalledTimes(2);
        expect(started).not.toHaveBeenCalled();
        expect(update).not.toHaveBeenCalled();
      } finally {
        await act(async () => { render(null, env.root); apps.value = previousApps; });
      }
    });

    it("shows incomplete rollback history without borrowing the current installed version", async () => {
      await mount([{ from: "1.3.0", result: "rolled-back" }], "1.2.0");
      expect(env.root.querySelector('[data-testid="update-history"]')?.textContent).toBe("Update historyRollback recorded.");
    });

    it("with the lab off: no note and no marks", async () => {
      probation.value = [onTrial({ at: Date.now() - HOUR })];
      await mount([updated({ at: Date.now() - HOUR })]);
      expect(env.root.querySelector('[data-testid="touch-update-note"]')).toBeNull();
      expect(env.root.querySelector("[data-since]")).toBeNull();
    });

    it("with the lab on: the note above the map, the added tiles marked, and nothing to press in the note", async () => {
      labTouch.value = true;
      const revoke = vi.spyOn(api, "revokeGrant");
      probation.value = [onTrial({ at: Date.now() - 2 * HOUR })];
      await mount([updated({ at: Date.now() - 2 * HOUR, added: ["net.fetch"] })]);
      const note = must(env.root.querySelector<HTMLElement>('[data-testid="touch-update-note"]'), "update note");
      expect(note.getAttribute("role")).toBe("note");
      expect(note.textContent).toContain("2 hours ago, the update to 1.3.0 asked for more access: Network.");
      expect(must(env.root.querySelector('[data-testid="touch-update-trial"]'), "trial line").textContent).toContain("keeps 1.2.0 ready");
      expect(note.querySelectorAll("button, a, input").length).toBe(0);
      expect(note.compareDocumentPosition(must(env.root.querySelector('[data-testid="capability-map"]'), "map")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      const tile = must(env.root.querySelector<HTMLElement>('.cmap-tile[data-cap="net.fetch"]'), "Network tile");
      expect(tile.getAttribute("data-since")).toBe("1.3.0");
      expect(tile.querySelector(".cmap-tag")?.textContent).toBe("Added");
      expect(tile.textContent).toContain("Added by the update to 1.3.0.");
      expect(env.root.querySelector('.cmap-tile[data-cap="host.pty"]')?.getAttribute("data-since")).toBeNull();
      expect(env.root.querySelector(".cmap-legend")?.textContent).toContain("Added in 1.3.0");
      expect(revoke).not.toHaveBeenCalled();
    });

    it("an old update draws the map plainly", async () => {
      labTouch.value = true;
      await mount([updated({ at: Date.now() - 3 * 24 * HOUR })]);
      expect(env.root.querySelector('[data-testid="touch-update-note"]')).toBeNull();
      expect(env.root.querySelector("[data-since]")).toBeNull();
    });
  });

  describe("an update review's Undo cell", () => {
    const lines = touchLines(reviewLines({
      reviewId: "r", app: { id: APP.id, name: "Terminal Buddy", version: "1.3.0", publisher: "Lantern" }, scope: { kind: "user" },
      capabilities: [{ id: "net.fetch", autoGranted: false }], update: { from: "1.2.0", added: [{ id: "net.fetch", change: "new" }] },
    }));
    const cells = (updating: { from?: string; keptReady?: boolean; rollBack?: boolean }) =>
      reviewCells({ lines, name: "Terminal Buddy", version: "1.3.0", where: "Just me", scopeKind: "user", updating });

    it("says the version before is kept for 24 hours when the host keeps it", () => {
      expect(cells({ from: "1.2.0", keptReady: true }).undo).toEqual({
        state: "partly", text: "Keeps 1.2.0 for 24 hours",
        sub: "If 1.3.0 fails to start, Mini goes back to 1.2.0 with the access it had then. Revoke the new access any time on its Library page",
      });
      expect(cells({ from: "1.2.0", keptReady: true, rollBack: true }).undo.sub).toContain("with the access it had then, or when you press Roll back in the Library.");
      expect(cells({ keptReady: true }).undo.text).toBe("Keeps the version before for 24 hours");
    });

    it("claims nothing kept for a linked dev folder", () => {
      expect(cells({ from: "1.2.0" }).undo).toMatchObject({ state: "partly", text: "Can't go back to 1.2.0" });
    });
  });
});
