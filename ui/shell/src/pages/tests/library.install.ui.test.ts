// @vitest-environment happy-dom
// Consolidated Library UI suite (install flow, install needs, install source, installed cells, open from card, requires, turn on background, uninstall, update all, version notes, works with) using libraryHarness.
import { guardedHostFixture } from "../../../../../tools/e2e/guarded-host-fixture";
import { HostError, api, bootstrap, type InstallReview, type ShellApp } from "../../api/client";
import { Launcher } from "../../frame/Launcher";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { apps, contexts, status, toasts } from "../../state/store";
import { recentUpdates, updateFailures, updateOffers, updateReview, updatingApps } from "../../state/updates";
import type { UpdateOffer } from "../../state/updatesModel";
import { heldLines } from "../common/touchMap";
import { CatalogGrid, LibraryPage } from "../library";
import { AppDetail } from "../library/AppDetail";
import { AppSettings } from "../library/AppSettings";
import { InstallFlow, useReviewConfirmation, type InstallTarget } from "../library/InstallFlow";
import { TurnOnBackground } from "../library/TurnOnBackground";
import { programsOf, type RichEntry } from "../library/logic";
import { installedCells } from "../library/reviewCells";
import type { Grant, RunningList } from "@mini/types";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as launcher from "../../state/launcher";
import { useLibraryEnv, must, flush } from "./library.fixture";

const env = useLibraryEnv();
describe("Library · install flow", () => {
  const mount = (target: InstallTarget) => act(() => render(h(InstallFlow, { target, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), env.root));

  it("asks who a new install is for and names the app in the sub line", () => {
    mount({ source: { catalog: "dev.test.term" }, name: "Terminal Buddy" });
    const text = document.body.textContent ?? "";
    expect(text).toContain("Who is this for?");
    expect(text).toContain("Pick where Terminal Buddy lives.");
    expect(text).not.toContain("Install Terminal Buddy");
  });

  it("offers Continue and Cancel on that screen", () => {
    mount({ source: { catalog: "dev.test.term" }, name: "Terminal Buddy" });
    const labels = [...document.body.querySelectorAll("button")].map((b) => b.textContent);
    expect(labels).toContain("Continue");
    expect(labels).toContain("Cancel");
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
    const open = (id: string) => act(() => render(h(Review, { id, key: id }), env.root));
    const button = () => {
      const found = env.root.querySelector("button");
      if (!found) throw new Error("Missing review action");
      return found;
    };
    await open("old-review");
    const old = button();
    await act(() => { old.click(); old.click(); });
    expect(confirm).toHaveBeenCalledExactlyOnceWith("old-review", []);
    await act(() => render(null, env.root));
    const receipt = { status: "installed", app: { version: "2.0.0" } } as Receipt;
    await act(async () => { resolve(receipt); await pending; });
    expect(onDone).not.toHaveBeenCalled();

    await open("new-review");
    confirm.mockResolvedValue(receipt);
    await act(async () => { button().click(); });
    expect(confirm).toHaveBeenLastCalledWith("new-review", []);
    expect(onDone).toHaveBeenCalledExactlyOnceWith(receipt.app, []);
  });
});

describe("Library · install needs", () => {
  beforeEach(() => { vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });

  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const review: InstallReview = {
    reviewId: "rev_1", app: { id: "dev.test.py", name: "Py Tool", version: "1.0.0", publisher: "Lantern Tools" }, scope: { kind: "user" },
    capabilities: [{ id: "host.process", reason: "Run python3", autoGranted: false }],
  };
  const open = (needs?: string[]) => act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.py" }, name: "Py Tool", needs }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), env.root));
  const note = () => document.body.querySelector<HTMLElement>('[data-testid="install-needs"]');

  it("says which needed programs are missing before the person picks where to install", async () => {
    const check = vi.spyOn(api, "programsOnPath").mockResolvedValue({ programs: { python3: true, npx: false } });
    open(["python3", "npx"]);
    await flush();
    expect(check).toHaveBeenCalledWith(["python3", "npx"]);
    expect(note()?.textContent).toContain("Runs python3, npx on this computer.");
    expect(note()?.textContent).toContain("Not found: npx. Install it first");
    expect([...document.body.querySelectorAll("button")].find((b) => b.textContent === "Continue")?.hasAttribute("disabled")).toBe(false);
  });

  it("says they are found when they all are, and keeps the note into the permission review", async () => {
    vi.spyOn(api, "programsOnPath").mockResolvedValue({ programs: { python3: true } });
    vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
    open(["python3"]);
    await flush();
    expect(note()?.textContent).toContain("Found on this computer.");
    await act(async () => { [...document.body.querySelectorAll("button")].find((b) => b.textContent === "Continue")?.click(); });
    await flush();
    expect(document.body.textContent).toContain("Review install");
    expect(note()?.textContent).toContain("Runs python3 on this computer.");
  });

  it("lists the programs without a verdict when the host cannot check, and shows nothing for an app that needs none", async () => {
    vi.spyOn(api, "programsOnPath").mockRejectedValue(new Error("older host"));
    open(["python3"]);
    await flush();
    expect(note()?.textContent?.trim()).toBe("Runs python3 on this computer.");
    act(() => render(null, env.root));
    const check = vi.spyOn(api, "programsOnPath");
    check.mockClear();
    open(undefined);
    await flush();
    expect(note()).toBeNull();
    expect(check).not.toHaveBeenCalled();
  });

  it("reads only plain program names from a catalogue entry", () => {
    expect(programsOf({ listing: { needs: ["python3", "../sh", 7, "npx", "python3", "Bad Name"] } })).toEqual(["python3", "npx"]);
    expect(programsOf({ listing: { needs: "python3" } })).toEqual([]);
    expect(programsOf({ listing: null })).toEqual([]);
    expect(programsOf({})).toEqual([]);
  });
});

describe("Library · install source", () => {
  beforeEach(() => { vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 })); });

  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const review = (source?: string): InstallReview => ({
    reviewId: "rev_1", app: { id: "dev.test.app", name: "Test App", version: "1.0.0", publisher: "Lantern Tools" }, scope: { kind: "user" },
    capabilities: [], ...(source ? { source } : {}),
  });
  const open = async (r: InstallReview) => {
    vi.spyOn(api, "install").mockResolvedValue({ status: "review", review: r });
    act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.app" }, name: "Test App" }, tree: undefined, onDone: () => {}, onClose: () => {}, toast: () => {} }), env.root));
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
});

describe("Library · installed cells", () => {
  beforeEach(() => {
    resetLabsForTest();
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
  });

  const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
  const grant = (id: string, capability: string, grantedBy: string, decision: Grant["decision"] = "allow"): Grant =>
    ({ id, appId: "dev.test.term", capability, constraints: {}, scope: { kind: "user" }, decision, grantedBy, createdAt: 1, expiresAt: 9e15 }) as Grant;
  const caps = (...ids: string[]) => ids.map((id) => ({ id }));
  const cells = (asked: string[], grants: Grant[], o: { pending?: string[]; where?: string; kind?: string } = {}) =>
    installedCells({ lines: heldLines(caps(...asked) as never, grants), grants, where: o.where ?? "Just me", scopeKind: o.kind ?? "user", pending: o.pending });

  describe("installedCells", () => {
    it("says a press revokes an area, where, and an Undo for 10 minutes when every grant came from a request", () => {
      const c = cells(["host.pty", "net.fetch", "storage.kv"], [grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "request")]);
      expect(c.what).toEqual({ text: "Revoke an area", sub: "Press a lit tile. Now it reaches 3 areas, 2 sensitive." });
      expect(c.where).toEqual({ text: "Library · just you", sub: "A revoke takes effect at once" });
      expect(c.cost).toEqual({ text: "Free" });
      expect(c.undo).toMatchObject({ state: "undoable", text: "Undo for 10 minutes" });
    });

    it("says a grant from the install review can be allowed again here, and names it", () => {
      const c = cells(["host.pty"], [grant("g1", "host.pty", "user")]);
      expect(c.undo).toEqual({ state: "undoable", text: "Allow it again any time", sub: "Terminal stays here as Not allowed, with Allow beside it" });
    });

    it("says which come back by themselves and which are allowed again", () => {
      const c = cells(["host.pty", "net.fetch"], [grant("g1", "host.pty", "user"), grant("g2", "net.fetch", "request")]);
      expect(c.undo).toEqual({ state: "undoable", text: "Undo for 10 minutes", sub: "Network comes back from its tile. Terminal stays here as Not allowed, with Allow beside it" });
    });

    it("a tile mixing a request yes with a dev folder grant is allowed again, in plain words", () => {
      const c = cells(["host.pty"], [grant("g1", "host.pty", "request"), grant("g2", "host.pty", "dev")]);
      expect(c.undo).toMatchObject({ state: "undoable", text: "Allow it again any time" });
    });

    it("only automatic access: nothing to revoke and nothing to undo", () => {
      const c = cells(["storage.kv"], []);
      expect(c.what).toEqual({ text: "Nothing to revoke", sub: "It holds only the access every app gets" });
      expect(c.where.sub).toBeUndefined();
      expect(c.undo).toMatchObject({ state: "readonly", text: "Nothing to undo", sub: "Automatic access goes only when you uninstall it" });
      expect(cells([], []).what.sub).toBe("It holds no access");
    });

    it("a denial is not something to revoke", () => {
      expect(cells(["host.pty"], [grant("g1", "host.pty", "user", "deny")]).what.text).toBe("Nothing to revoke");
    });

    it("names a revoke whose Undo is still offered, even once its tile is no longer lit", () => {
      const c = cells([], [], { pending: ["host.pty"] });
      expect(c.undo).toMatchObject({ state: "undoable", text: "Undo for 10 minutes", sub: "Terminal can still come back: press its tile again" });
    });

    it("names AI token use and a shared scope", () => {
      const c = cells(["model"], [grant("g1", "model", "request")], { where: "Atlas Platform", kind: "workspace" });
      expect(c.cost).toEqual({ text: "Free", sub: "Using AI models may cost tokens" });
      expect(c.where.text).toBe("Library · everyone in Atlas Platform");
    });
  });

  describe("the Library page", () => {
    const app = (grants: Grant[]) => ({
      id: "dev.test.term", version: "1.0.0", scope: { kind: "user" }, enabled: true, required: false, source: "local", sha256: "x", installedAt: 1, dir: "/x",
      manifest: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: { name: "Lantern" }, views: [], actions: [], capabilities: [{ id: "host.pty" }, { id: "net.fetch" }], settings: [] },
      grants, settings: {},
    });
    const mount = async (grants: Grant[]) => {
      const load = vi.spyOn(api, "app").mockResolvedValue(app(grants) as never);
      vi.spyOn(api, "activity").mockResolvedValue([]);
      act(() => render(h(AppSettings, { appId: "dev.test.term", tree: undefined, onBack: () => {}, openApp: () => {}, toast: () => {}, onGone: () => {} }), env.root));
      await flush(); await flush();
      return load;
    };
    const cell = (name: string) => env.root.querySelector<HTMLElement>(`[data-testid="installed-cells"] [data-cell="${name}"]`)?.textContent ?? "";

    it("with the lab off: no cells", async () => {
      await mount([grant("g1", "host.pty", "request")]);
      expect(env.root.querySelector('[data-testid="installed-cells"]')).toBeNull();
    });

    it("with the lab on: the four cells under the map, with nothing to press", async () => {
      labTouch.value = true;
      await mount([grant("g1", "host.pty", "request"), grant("g2", "net.fetch", "user")]);
      const dl = must(env.root.querySelector<HTMLElement>('[data-testid="installed-cells"]'), "installed cells");
      expect(dl.tagName).toBe("DL");
      expect(dl.getAttribute("aria-label")).toBe("Revoking here, in four cells");
      expect(must(dl.closest(".card"), "map card").querySelector('[data-testid="capability-map"]')).not.toBeNull();
      expect([...dl.querySelectorAll("dt")].map((d) => d.textContent)).toEqual(["What", "Where", "Cost", "Undo"]);
      expect(dl.querySelectorAll("button, a, input, [tabindex]").length).toBe(0);
      expect(cell("what")).toContain("Revoke an area");
      expect(cell("where")).toContain("Library · just you");
      expect(cell("undo")).toContain("Undo for 10 minutes");
      expect(cell("undo")).toContain("Network stays here as Not allowed, with Allow beside it");
    });

    it("follows a revoke from the map: the Undo cell names what can still come back, and nothing is granted", async () => {
      labTouch.value = true;
      const revokeTrust = vi.spyOn(api, "revokeTrust").mockResolvedValue({ line: {} } as never);
      const revokeGrant = vi.spyOn(api, "revokeGrant");
      const load = await mount([grant("g1", "host.pty", "request")]);
      load.mockResolvedValue(app([]) as never);
      await act(async () => { must(env.root.querySelector<HTMLElement>('.cmap-tile[data-cap="host.pty"]'), "Terminal tile").click(); });
      await flush(); await flush();
      expect(revokeTrust).toHaveBeenCalledWith("grant:g1");
      expect(revokeGrant).not.toHaveBeenCalled();
      expect(cell("what")).toContain("Nothing to revoke");
      expect(cell("undo")).toContain("Terminal can still come back: press its tile again");
    });
  });
});

describe("Library · open from card", () => {
  const entry = (name: string, installed: boolean): RichEntry => ({
    packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
    scopeKind: "public", availability: "available", installed, updateAvailable: false, source: "local",
  } as RichEntry);
  const app = (name: string, o: object = {}): ShellApp => ({
    id: `dev.test.${name.toLowerCase()}`, enabled: true, source: "local", manifest: { name, views: [{ id: "main" }] }, ...o,
  } as unknown as ShellApp);

  const root = document.body.appendChild(document.createElement("div"));
  const labels = () => [...root.querySelectorAll(".lib-top button:not(.lib-open)")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
  const show = (apps: ShellApp[]) => act(() => render(h(CatalogGrid, {
    entries: [entry("Notes", true), entry("Timer", false)], apps, tree: undefined, engines: undefined, selected: undefined,
    onOpen: vi.fn(), onGet: vi.fn(), onUpdate: vi.fn(),
  } as never), root));

  it("opens an installed app from its card, and offers Install for the rest", () => {
    const opened = vi.spyOn(launcher, "openApp").mockImplementation(() => {});
    const notes = app("Notes");
    show([notes]);
    expect(labels()).toEqual(["Open Notes", "Install Timer"]);
    act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Open Notes"]')?.click(); });
    expect(opened).toHaveBeenCalledWith(notes);
  });

  it("just says Installed when there is nothing to open: no screen, or switched off", () => {
    for (const o of [{ enabled: false }, { manifest: { name: "Notes", views: [] } }]) {
      show([app("Notes", o)]);
      expect(labels()).toEqual(["Install Timer"]);
      expect(root.textContent).toContain("Installed");
    }
  });
});

describe("Library · requires", () => {
  const lathe = {
    packageId: "fixture.shell", version: "1.0.0", name: "Lathe", publisher: "Fixture", description: "", icon: "", category: "developer",
    scopeKind: "public", availability: "available", source: "local", kind: "app", installed: false, updateAvailable: false,
    manifest: { requires: ["host.pty"], capabilities: [{ id: "host.pty", reason: "Run shells" }], views: [], actions: [] },
  } as unknown as RichEntry;

  describe("an app that needs what this computer lacks", () => {
    let root: HTMLElement;
    const onGet = vi.fn();
    const open = async (available: boolean) => {
      status.value = { capabilityAvailability: { "host.pty": available ? { available } : { available, reason: "desktop_only" } } } as never;
      await act(async () => render(h(AppDetail, { entry: lathe, all: [], tree: undefined, onGet, onSettings: vi.fn(), onUpdate: vi.fn(), onClose: vi.fn() }), root));
    };
    const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent === text);
    beforeEach(() => { apps.value = []; root = document.createElement("div"); document.body.append(root); onGet.mockClear(); });
    afterEach(() => { act(() => render(null, root)); root.remove(); status.value = null; });

    it("says what is needed and why, and still lets the person install it", async () => {
      await open(false);
      expect(document.querySelector('[data-testid="app-missing"]')?.textContent).toContain("Needs a terminal. That works only in Mini on a computer.");
      expect(document.querySelector('[data-tag="missing"]')?.textContent?.trim()).toBe("Not on this computer");
      expect(button("Install")).toBeUndefined();
      await act(async () => button("Install anyway")?.click());
      expect(onGet).toHaveBeenCalledTimes(1);
    });

    it("says nothing where the computer offers it, only that the app uses the computer", async () => {
      await open(true);
      expect(document.querySelector('[data-testid="app-missing"]')).toBeNull();
      expect(document.querySelector('[data-tag="computer"]')?.textContent?.trim()).toBe("Uses this computer");
      expect(button("Install")).toBeDefined();
    });
  });
});

describe("Library · turn on background", () => {
  const list = (o: object = {}) => ({ items: [{ appId: "dev.acme.svc", name: "Svc", state: "off", enabled: false, blocked: false, appOff: false, triggers: [{ describe: "When Mini starts" }], ...o }], pausedUntil: null, policy: { allowThirdParty: true } }) as unknown as RunningList;
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const show = async () => { await act(async () => { render(h(TurnOnBackground, { appId: "dev.acme.svc" }), env.root); }); await flush(); };

  it("says it is off, turns it on with one press, and says where to change it", async () => {
    vi.spyOn(api, "running").mockResolvedValue(list());
    const turn = vi.spyOn(api, "runningAct").mockResolvedValue({ name: "Svc" } as never);
    await show();
    expect(env.root.textContent).toContain("off until you turn it on");
    expect(env.root.textContent).toContain("When Mini starts");
    await act(async () => { env.root.querySelector("button")?.click(); }); await flush();
    expect(turn).toHaveBeenCalledWith("dev.acme.svc", "enable");
    expect(env.root.querySelector('[role="status"]')?.textContent).toContain("Svc is on.");
  });

  it("keeps the offer and says why when the host refuses", async () => {
    vi.spyOn(api, "running").mockResolvedValue(list());
    vi.spyOn(api, "runningAct").mockRejectedValue(new Error("Your organisation does not allow it."));
    await show();
    await act(async () => { env.root.querySelector("button")?.click(); }); await flush();
    expect(env.root.textContent).toContain("does not allow it");
    expect(env.root.querySelector("button")?.textContent).toBe("Turn on");
  });

  it.each([{ enabled: true, state: "enabled" }, { blocked: true }, { appId: "dev.other" }])("shows nothing for %o", async (o) => {
    vi.spyOn(api, "running").mockResolvedValue(list(o));
    await show();
    expect(env.root.textContent).toBe("");
  });
});

describe("Library · uninstall", () => {
  const fixture = (id: string, name: string, version = "1.0.0", workspace = "test-a", reviewed = true) => ({
    id, version, scope: { kind: "workspace", id: workspace }, source: "local", sha256: version,
    installedAt: 1, enabled: true, required: false, settings: {}, grants: [],
    ...(reviewed ? { uninstallReview: { keep: `keep-${id}`, purge: `purge-${id}` } } : {}),
    manifest: { id, name, version, publisher: { name: "Fixture" }, actions: [], views: [], capabilities: [] },
  }) as unknown as Awaited<ReturnType<typeof api.app>>;

  const removalReceipt = (app: ReturnType<typeof fixture>, purged = false) => ({ removed: app.id, scope: app.scope, purged, stillRunning: 0 });

  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    });

  const dialog = () => document.body.querySelector('[role="dialog"]');
  const button = (label: string, within: ParentNode = env.root) =>
    [...within.querySelectorAll("button")].find(btn => btn.textContent?.trim() === label);
  const theDialog = () => must(dialog(), "the dialog");
  const press = (label: string, within: ParentNode = env.root) => must(button(label, within), `the ${label} button`);
  const mount = (id: string, onGone = vi.fn(), toast = vi.fn()) => act(async () => {
    render(h(AppSettings, { appId: id, tree: undefined, onBack() {}, openApp() {}, toast, onGone }), env.root);
  });
  const openReview = async () => {
    await vi.waitFor(() => expect(button("Uninstall")).toBeDefined());
    await act(() => press("Uninstall").click());
    expect(dialog()).not.toBeNull();
  };

  it("does not carry an uninstall confirmation over to a different app", async () => {
    const first = fixture("dev.fixture.first", "First fixture");
    const second = fixture("dev.fixture.second", "Second fixture", "1.0.0", "test-b");
    vi.spyOn(api, "app").mockImplementation(async id => id === first.id ? first : second);
    const uninstall = vi.spyOn(api, "uninstallReviewed").mockResolvedValue(removalReceipt(second));
    await mount(first.id);
    await openReview();
    expect(dialog()?.textContent).toContain("Uninstall First fixture?");
    await mount(second.id);
    await vi.waitFor(() => expect(env.root.querySelector("h1")?.textContent).toBe("Second fixture"));
    expect(dialog()).toBeNull();
    expect(uninstall).not.toHaveBeenCalled();
    await openReview();
    await act(() => press("Uninstall", theDialog()).click());
    expect(uninstall).toHaveBeenCalledExactlyOnceWith(second.id, "workspace:test-b", `keep-${second.id}`, false);
  });

  it("sends only one uninstall when Confirm is pressed twice before repaint", async () => {
    const app = fixture("dev.fixture.first", "First fixture");
    vi.spyOn(api, "app").mockResolvedValue(app);
    let finish!: (v: ReturnType<typeof removalReceipt>) => void;
    const pending = new Promise<ReturnType<typeof removalReceipt>>(resolve => { finish = resolve; });
    const uninstall = vi.spyOn(api, "uninstallReviewed").mockReturnValue(pending);
    const gone = vi.fn();
    await mount(app.id, gone);
    await openReview();
    const confirm = press("Uninstall", theDialog());
    await act(() => { confirm.click(); confirm.click(); });
    expect(uninstall).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", `keep-${app.id}`, false);
    await act(async () => { finish(removalReceipt(app)); await pending; });
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it("does not navigate away from a replacement app when the original removal finishes", async () => {
    const first = fixture("dev.fixture.first", "First fixture");
    const second = fixture("dev.fixture.second", "Second fixture", "1.0.0", "test-b");
    vi.spyOn(api, "app").mockImplementation(async id => id === first.id ? first : second);
    let finish!: (v: ReturnType<typeof removalReceipt>) => void;
    const pending = new Promise<ReturnType<typeof removalReceipt>>(resolve => { finish = resolve; });
    const uninstall = vi.spyOn(api, "uninstallReviewed").mockReturnValue(pending);
    const gone = vi.fn();
    await mount(first.id, gone);
    await openReview();
    await act(() => press("Uninstall", theDialog()).click());
    expect(uninstall).toHaveBeenCalledExactlyOnceWith(first.id, "workspace:test-a", `keep-${first.id}`, false);
    await mount(second.id, gone);
    await vi.waitFor(() => expect(env.root.querySelector("h1")?.textContent).toBe("Second fixture"));
    await act(async () => { finish(removalReceipt(first)); await pending; });
    expect(dialog()).toBeNull();
    expect(gone).not.toHaveBeenCalled();
    expect(env.root.querySelector("h1")?.textContent).toBe("Second fixture");
  });

  it("never sends removal from a Host that does not offer reviewed removal", async () => {
    const app = fixture("dev.fixture.legacy", "Legacy fixture", "1.0.0", "test-a", false);
    vi.spyOn(api, "app").mockResolvedValue(app);
    const legacy = vi.spyOn(api, "uninstall");
    await mount(app.id);
    await vi.waitFor(() => expect(env.root.querySelector("h1")?.textContent).toBe("Legacy fixture"));
    expect(button("Uninstall")?.disabled).toBe(true);
    expect(env.root.textContent).toContain("This Host did not provide a removal review");
    await act(() => press("Uninstall").click());
    expect(dialog()).toBeNull();
    expect(legacy).not.toHaveBeenCalled();
  });

  it.each([409, 404])("uses the exact Delete data proof and requires a read after Host status %s", async (status) => {
    const app = fixture("dev.fixture.first", "First fixture");
    const read = vi.spyOn(api, "app").mockResolvedValue(app);
    const legacy = vi.spyOn(api, "uninstall");
    const guarded = vi.spyOn(api, "uninstallReviewed").mockRejectedValue(new HostError(status, { code: status === 409 ? "conflict" : "not_found", message: "Removal was not confirmed." }));
    await mount(app.id);
    await openReview();
    await act(() => theDialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());
    await act(() => press("Uninstall and delete data", theDialog()).click());
    expect(guarded).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", `purge-${app.id}`, true);
    await vi.waitFor(() => expect(button("Check installation", theDialog())).toBeDefined());
    expect(button("Uninstall and delete data", theDialog())?.disabled).toBe(true);
    expect(legacy).not.toHaveBeenCalled();
    await act(() => press("Check installation", theDialog()).click());
    expect(dialog()).toBeNull();
    expect(read).toHaveBeenCalledTimes(2);
    expect(guarded).toHaveBeenCalledTimes(1);
  });

  it.each(["empty response", "generic success", "other app", "other workspace", "other scope kind", "other data choice"])(
    "checks the installation without claiming success from %s",
    async outcome => {
      const app = fixture("dev.fixture.first", "First fixture");
      const exact = removalReceipt(app, true);
      const response = outcome === "empty response" ? undefined
        : outcome === "generic success" ? { ok: true }
        : outcome === "other app" ? { ...exact, removed: "dev.fixture.other" }
        : outcome === "other workspace" ? { ...exact, scope: { kind: "workspace", id: "test-b" } }
        : outcome === "other scope kind" ? { ...exact, scope: { kind: "project", id: app.scope.id } }
        : { ...exact, purged: false };
      const read = vi.spyOn(api, "app").mockResolvedValue(app);
      const legacy = vi.spyOn(api, "uninstall");
      const guarded = vi.spyOn(api, "uninstallReviewed").mockResolvedValue(response);
      const gone = vi.fn(), toast = vi.fn();
      await mount(app.id, gone, toast);
      await openReview();
      await act(() => theDialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());
      const confirm = press("Uninstall and delete data", theDialog());
      await act(() => confirm.click());
      expect(guarded).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", `purge-${app.id}`, true);
      await vi.waitFor(() => expect(gone.mock.calls.length > 0 || !!button("Check installation", dialog() ?? env.root)).toBe(true));
      expect(gone).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
      expect(dialog()?.textContent).toContain("Mini could not confirm this removal.");
      expect(confirm.disabled).toBe(true);
      await act(() => confirm.click());
      await act(() => press("Check installation", theDialog()).click());
      expect(read).toHaveBeenCalledTimes(2);
      expect(guarded).toHaveBeenCalledTimes(1);
      expect(legacy).not.toHaveBeenCalled();
      expect(gone).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    },
  );

  it("confirms the exact reviewed Delete data receipt", async () => {
    const app = fixture("dev.fixture.first", "First fixture");
    vi.spyOn(api, "app").mockResolvedValue(app);
    const guarded = vi.spyOn(api, "uninstallReviewed").mockResolvedValue(removalReceipt(app, true));
    const gone = vi.fn(), toast = vi.fn();
    await mount(app.id, gone, toast);
    await openReview();
    await act(() => theDialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());
    await act(() => press("Uninstall and delete data", theDialog()).click());
    expect(guarded).toHaveBeenCalledExactlyOnceWith(app.id, "workspace:test-a", `purge-${app.id}`, true);
    await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
    expect(toast).toHaveBeenCalledExactlyOnceWith("First fixture and its data were removed");
    expect(dialog()).toBeNull();
  });

  it.skipIf(!process.env.MINI_P380_BASE)("keeps replacement data when the real Host refuses an old Library review", async () => {
    const base = new URL(process.env.MINI_P380_BASE!);
    expect(base.protocol).toBe("http:");
    expect(base.hostname).toBe("127.0.0.1");
    expect(base.port).not.toBe("");
    const auth = process.env.MINI_P380_TOKEN!, id = process.env.MINI_P380_APP!, pkg = process.env.MINI_P380_PACKAGE!;
    expect(id).toMatch(/^dev\.test\.shell-removal-[a-z0-9]+$/);
    const appPath = `/api/v1/apps/${id}`;
    const guardedPath = `${appPath}/uninstall-reviewed`;
    const call = (method: string, path: string, body?: string, token = auth): Promise<Response> =>
      new Promise((resolve, reject) => {
        const req = httpRequest(new URL(path, base), {
          method, headers: { Authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }) },
        }, res => {
          let raw = "";
          res.setEncoding("utf8");
          res.on("data", piece => { raw += piece; });
          res.on("end", () => resolve(new Response(raw, { status: res.statusCode })));
        });
        req.setTimeout(3000, () => req.destroy(new Error("Disposable Host did not reply.")));
        req.on("error", reject);
        req.end(body);
      });
    const writes: { path: string; purge: boolean; status: number }[] = [];
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      expect(url.origin).toBe(base.origin);
      const method = init?.method ?? "GET";
      if (method === "GET" && (url.pathname === appPath || url.pathname === "/api/v1/surfaces")) return call(method, url.pathname);
      if (method !== "POST" || url.pathname !== guardedPath) throw new Error("Unexpected request in reviewed removal fixture.");
      const body = String(init?.body);
      const response = await call(method, url.pathname, body);
      writes.push({ path: url.pathname, purge: JSON.parse(body).purge, status: response.status });
      return response;
    });
    const install = async () => {
      const r = await call("POST", "/api/v1/apps/install", JSON.stringify({ source: { kind: "file", path: pkg }, scope: { kind: "user" } }));
      expect(r.status).toBe(200);
      const state = await r.json();
      if (state.status !== "review") return;
      expect((await call("POST", "/api/v1/apps/install/confirm", JSON.stringify({ reviewId: state.review.id, grants: [] }))).status).toBe(200);
    };
    const storage = async (op: "set" | "get", value?: string) => {
      const token = await call("POST", `${appPath}/token`, JSON.stringify({ instance: "fixture" })).then(r => r.json());
      const result = await call("POST", `/api/v1/cap/storage.kv/${op}`, JSON.stringify({ key: "fixture-copy", value }), token.token);
      expect(result.status).toBe(200);
      return result.json();
    };
    const initial = await call("GET", appPath).then(r => r.json());
    expect(initial.id).toBe(id);
    expect(initial.source).toBe("file");
    vi.stubGlobal("__MINI__", { hostUrl: base.origin, token: auth });
    await bootstrap();
    const gone = vi.fn();
    await mount(id, gone);
    await openReview();
    await act(() => theDialog().querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click());

    // The fixture owner replaces the reviewed package with its identical archive while the dialog stays open.
    expect((await call("DELETE", `${appPath}?scope=user`)).status).toBe(200);
    await install();
    const replacement = await call("GET", appPath).then(r => r.json());
    expect(replacement.sha256).toBe(initial.sha256);
    await storage("set", "a replacement fixture note");

    await act(() => press("Uninstall and delete data", theDialog()).click());
    await vi.waitFor(() => expect(button("Check installation", theDialog())).toBeDefined());
    expect(writes).toEqual([{ path: guardedPath, purge: true, status: 409 }]);
    expect((await storage("get")).value).toBe("a replacement fixture note");
    expect(gone).not.toHaveBeenCalled();
    await act(() => press("Check installation", theDialog()).click());
    await vi.waitFor(() => expect(button("Uninstall")?.disabled).toBe(false));
    expect(writes).toHaveLength(1);
    await openReview();
    await act(() => press("Uninstall", theDialog()).click());
    await vi.waitFor(() => expect(gone).toHaveBeenCalledTimes(1));
    expect(writes).toEqual([{ path: guardedPath, purge: true, status: 409 }, { path: guardedPath, purge: false, status: 200 }]);
    expect((await call("GET", appPath)).status).toBe(404);
    await install();
    expect((await storage("get")).value).toBe("a replacement fixture note");
  }, 12000);

  it.skipIf(!process.env.MINI_P381_OLDER_HOST)("keeps a real older Host's installed fixture usable without unguarded removal", async () => {
    const binary = process.env.MINI_P381_OLDER_HOST!;
    const pkg = process.env.MINI_P381_FIXTURE!;
    for (const [file, sha] of [[binary, process.env.MINI_P381_HOST_SHA], [pkg, process.env.MINI_P381_FIXTURE_SHA]] as const) {
      expect(sha).toMatch(/^[a-f0-9]{64}$/);
      expect(createHash("sha256").update(await readFile(file)).digest("hex")).toBe(sha);
    }
    vi.unstubAllGlobals();
    const id = "dev.test.legacy-removal";
    const fixture = await guardedHostFixture(binary, id, (code, message, status) =>
      new HostError(status, { code, message } as ConstructorParameters<typeof HostError>[1]));
    try {
      const host = await fixture.open();
      expect(await host.shell("GET", "/models/providers")).toEqual([]);
      const installed = await host.shell("POST", "/apps/install", { source: { kind: "file", path: pkg }, scope: { kind: "user" } });
      if (installed.status === "review") await host.shell("POST", "/apps/install/confirm", { reviewId: installed.review.id, grants: [] });
      const before = await host.shell("GET", `/apps/${id}`);
      expect(before.id).toBe(id);
      expect(before.uninstallReview).toBeUndefined();
      vi.spyOn(api, "app").mockImplementation(() => host.shell("GET", `/apps/${id}`));
      vi.spyOn(api, "surfaces").mockImplementation(() => host.shell("GET", "/surfaces"));
      const fetchFixture = globalThis.fetch;
      vi.stubGlobal("fetch", (input: string, init?: RequestInit) => {
        if (input === `/api/v1/apps/${id}/icon`) return Promise.resolve(new Response("", { status: 404 }));
        const url = new URL(input);
        if (url.hostname !== "127.0.0.1" || ![`/api/v1/apps/${id}`, "/api/v1/surfaces"].includes(url.pathname)) {
          throw new Error("Unexpected read outside the disposable older Host fixture.");
        }
        return fetchFixture(input, init);
      });
      const legacy = vi.spyOn(api, "uninstall").mockRejectedValue(new Error("No removal allowed in the older Host fixture."));
      const guarded = vi.spyOn(api, "uninstallReviewed").mockRejectedValue(new Error("No removal allowed in the older Host fixture."));
      await mount(id);
      await vi.waitFor(() => expect(env.root.querySelector("h1")?.textContent).toBe("Legacy fixture"));
      expect(env.root.textContent).toContain("This Host did not provide a removal review");
      await act(() => press("Uninstall").click());
      expect(dialog()).toBeNull();
      expect(legacy).not.toHaveBeenCalled();
      expect(guarded).not.toHaveBeenCalled();
      const after = await host.shell("GET", `/apps/${id}`);
      expect(after.sha256).toBe(before.sha256);
      expect(after.enabled).toBe(true);
    } finally { await fixture.close(); }
  }, 12000);
});

describe("Library · update all", () => {
  const app = (id: string) => ({ id, version: "1.0.0", enabled: true, scope: { kind: "user" }, manifest: { id, name: id.toUpperCase(), version: "1.0.0", entry: { ui: "ui/index.html" }, publisher: { id: "x", name: "X" }, views: [{ id: "main", title: id, slots: ["pane"] }], capabilities: [] } }) as never;
  const more = [{ id: "net.fetch", change: "new" as const }];
  const offer = (appId: string, o: Partial<UpdateOffer> = {}): UpdateOffer => ({ appId, name: appId.toUpperCase(), from: "1.0.0", to: "1.1.0", added: [], policy: "click", locked: false, ...o });
  const entry = (id: string, added: unknown[] = []) => ({ packageId: id, name: id.toUpperCase(), version: "1.1.0", source: "portal:p", scopeKind: "user", availability: "available", installed: true, installedVersion: "1.0.0", updateAvailable: true, permissionsAdded: added, updatePolicy: { value: "click", source: "default", locked: false }, summary: "", manifest: { id, name: id, capabilities: [] } });
  const done = { status: "updated" as const, app: {} as never };
  const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const icon = (id: string) => document.querySelector(`.upd-btn[data-app="${id}"]`);
  const all = () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => /^(Update all \d|Update [A-Z]$|Updating \d)/.test(b.textContent ?? ""));
  const offers = (...xs: UpdateOffer[]) => { apps.value = xs.map((x) => app(x.appId)); updateOffers.value = Object.fromEntries(xs.map((x) => [x.appId, x])); };
  /** `updateApp`, each call answered by hand. */
  const held = () => {
    const calls: { id: string; ok: () => Promise<void>; no: () => Promise<void> }[] = [];
    vi.spyOn(api, "updateApp").mockImplementation((id) => new Promise((ok, no) => { calls.push({ id, ok: () => act(async () => { ok(done); await new Promise((r) => setTimeout(r, 0)); }), no: () => act(async () => { no(new Error("The server is busy.")); await new Promise((r) => setTimeout(r, 0)); }) }); }));
    return calls;
  };

  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    updateFailures.value = {}; updateReview.value = null; updatingApps.value = new Set(); recentUpdates.value = {}; toasts.value = [];
    vi.spyOn(api, "updates").mockReturnValue(new Promise(() => {}));
    vi.spyOn(api, "apps").mockResolvedValue([]);
  });
  afterEach(() => {
    act(() => { render(null, env.root); }); document.getElementById("mini-overlay-root")?.remove();
    vi.restoreAllMocks(); vi.unstubAllGlobals(); apps.value = []; updateOffers.value = {}; recentUpdates.value = {}; toasts.value = [];
  });

  describe("in the launcher", () => {
    it("is there only when an update can go in without a review", () => {
      offers();
      act(() => { render(h(Launcher, {}), env.root); });
      expect(all()).toBeUndefined();
      act(() => { offers(offer("a", { added: more }), offer("b", { policy: "off" })); });
      expect(all()).toBeUndefined();
      act(() => { offers(offer("a", { added: more }), offer("b")); });
      expect(all()?.textContent).toBe("Update B");
      act(() => { offers(offer("a", { added: more }), offer("b"), offer("c")); });
      expect(all()?.textContent).toBe("Update all 2");
      expect(all()?.title).toBe("Updates one app after the other. A asks for more access, so it waits for your review.");
    });

    it("clears each icon as its own update is in, goes on after a failed one, and leaves the review for the person", async () => {
      offers(offer("a"), offer("b"), offer("c"), offer("d", { added: more }));
      const calls = held();
      act(() => { render(h(Launcher, {}), env.root); });
      const button = must(all());
      act(() => { button.focus(); button.click(); button.click(); });
      expect(calls.map((c) => c.id)).toEqual(["a"]);
      expect(all()?.textContent).toBe("Updating 1 of 3…");
      expect(document.activeElement).toBe(button);
      await must(calls[0]).ok();
      expect(icon("a")).toBeNull();
      expect(icon("b")).not.toBeNull();
      await must(calls[1]).no();
      expect(icon("b")?.getAttribute("data-state")).toBe("error");
      await must(calls[2]).ok();
      expect(calls.map((c) => c.id)).toEqual(["a", "b", "c"]);
      expect(icon("c")).toBeNull();
      expect(icon("d")?.getAttribute("data-needs")).toBe("review");
      expect(updateReview.value).toBeNull();
      expect(toasts.value.map((t) => t.text)).toEqual(["Couldn’t update B. Updated A and C. D needs your review."]);
      expect(all()?.textContent).toBe("Update B"); // to try again
    });

    it("gives the search field the keyboard when the last update takes the button away", async () => {
      offers(offer("a"));
      vi.spyOn(api, "updateApp").mockResolvedValue(done);
      act(() => { render(h(Launcher, {}), env.root); });
      act(() => { must(all()).focus(); must(all()).click(); });
      await flush();
      expect(all()).toBeUndefined();
      expect(document.activeElement).toBe(env.root.querySelector('input[role="combobox"]'));
    });
  });

  describe("in the Library", () => {
    it("sits on the line of updates, and the line, the cards and the count follow each update", async () => {
      vi.spyOn(api, "catalogWithStatus").mockResolvedValueOnce({ entries: [entry("a"), entry("b"), entry("d", more)], uncheckedUpdates: [] } as never).mockReturnValue(new Promise(() => {}));
      apps.value = [app("a"), app("b"), app("d")];
      const calls = held();
      await act(async () => { render(h(LibraryPage, { params: { tab: "apps" }, navigate: vi.fn(), openApp: vi.fn(), toast: vi.fn() }), env.root); });
      await flush();
      expect(all()?.textContent).toBe("Update all 2");
      act(() => { must(all()).click(); });
      await must(calls[0]).ok();
      expect(env.root.textContent).toContain("2 updates ready:");
      expect(document.querySelector('button[aria-label="Update A"]')).toBeNull();
      expect(all()?.textContent).toBe("Updating 2 of 2…");
      await must(calls[1]).ok();
      expect(calls.map((c) => c.id)).toEqual(["a", "b"]);
      expect(env.root.textContent).toContain("1 update ready:");
      expect(document.querySelector('button[aria-label="Update D"]')).not.toBeNull();
      expect(all()).toBeUndefined();
    });
  });
});

describe("Library · version notes", () => {
  const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
    packageId: "dev.acme.notes", version: "1.2.0", name: "Notes", publisher: "Acme", description: "Notes for the team", category: "productivity",
    scopeKind: "org", availability: "available", installed: false, updateAvailable: false, source: "portal:prt_1", ...o,
  } as RichEntry);

  beforeEach(() => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
    });

  const show = (e: RichEntry, onClose = () => {}) => act(async () => {
    render(h(AppDetail, { entry: e, tree: undefined, onClose, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), env.root);
  });

  async function open(e: RichEntry) {
    vi.spyOn(api, "portal").mockImplementation((async () => [{ version: "1.2.0", createdAt: 1 }, { version: "1.1.0", createdAt: 0 }]) as typeof api.portal);
    await show(e);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  }
  const notes = () => [...document.body.querySelectorAll("[data-testid=version-notes]")];

  it("distinguishes a failed Portal history read from the listed version", async () => {
    let refuse!: (error: Error) => void;
    let confirm!: (data: { versions: { version: string }[] }) => void;
    const previous = new Promise<never>((_, reject) => { refuse = reject; });
    const current = new Promise<{ versions: { version: string }[] }>((resolve) => { confirm = resolve; });
    const portal = vi.spyOn(api, "portal").mockReturnValueOnce(previous).mockReturnValueOnce(current);
    const unavailable = "Version history couldn’t be loaded. Showing the listed version only.";
    const releaseRow = () => [...(notes()[0]?.previousElementSibling?.children ?? [])].map((node) => node.textContent);

    await show(entry({ whatsNew: "First listing notes." }));
    expect(document.body.textContent).toContain("Loading…");
    expect(document.body.textContent).not.toContain(unavailable);
    await act(async () => { refuse(new Error("Synthetic temporary read failure")); });
    await vi.waitFor(() => expect(document.body.textContent).toContain(unavailable));
    expect(document.body.textContent).not.toContain("Synthetic temporary read failure");
    expect(releaseRow()).toEqual(["1.2.0", "listed"]);
    expect(notes()[0]?.textContent).toBe("First listing notes.");

    await show(entry({ source: "portal:prt_2", version: "2.0.0", whatsNew: "Second listing notes." }));
    expect(document.body.textContent).toContain("Loading…");
    expect(document.body.textContent).not.toContain(unavailable);
    expect(notes()).toHaveLength(0);
    await act(async () => { confirm({ versions: [{ version: "2.0.0" }, { version: "1.9.0" }] }); });
    await vi.waitFor(() => expect(releaseRow()).toEqual(["2.0.0", "latest"]));
    expect(document.body.textContent).toContain("1.9.0");
    expect(document.body.textContent).not.toContain(unavailable);
    expect(notes()[0]?.textContent).toBe("Second listing notes.");
    expect(portal.mock.calls).toEqual([
      ["prt_1", "GET", "/packages/dev.acme.notes/versions"],
      ["prt_2", "GET", "/packages/dev.acme.notes/versions"],
    ]);
  });

  const versionsPath = "/packages/dev.acme.notes/versions";
  const retryHistory = () => [...document.body.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Retry version history");
  const settledRetryHistory = async () => {
    await vi.waitFor(() => expect(document.body.textContent).toContain("Version history couldn’t be loaded"));
    return retryHistory();
  };
  const activeWorkspace = (workspace: "a" | "b") => {
    contexts.value = {
      local: [{ id: "local:fixture-a", name: "Fixture A" }, { id: "local:fixture-b", name: "Fixture B" }],
      accounts: [],
      active: { workspace: `local:fixture-${workspace}` },
    };
  };
  const deferredHistory = () => {
    let finish!: (value: { versions: { version: string }[] }) => void;
    const pending = new Promise<{ versions: { version: string }[] }>(resolve => { finish = resolve; });
    return { pending, finish };
  };

  it("retries only once in the same Library details sheet and retains the listed version and notes while checking", async () => {
    const next = deferredHistory();
    const recovered = { versions: [{ version: "1.2.0" }, { version: "1.1.3" }] };
    const portal = vi.spyOn(api, "portal").mockRejectedValueOnce(new Error("Fixture unavailable")).mockReturnValueOnce(next.pending);
    try {
      await show(entry({ whatsNew: "Still the listed notes." }));
      const action = await settledRetryHistory();
      expect(action).toBeDefined();
      await act(() => { action?.click(); action?.click(); });
      expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath], ["prt_1", "GET", versionsPath]]);
      expect(document.body.querySelector('[role="status"]')?.textContent).toBe("Checking version history…");
      expect(notes()[0]?.textContent).toBe("Still the listed notes.");
      expect(notes()[0]?.previousElementSibling?.textContent).toContain("listed");
      await act(async () => { next.finish(recovered); await next.pending; });
      expect(notes()[0]?.previousElementSibling?.textContent).toContain("latest");
      expect(document.body.textContent).toContain("1.1.3");
      expect(document.body.textContent).not.toContain("Checking version history…");
      expect(retryHistory()).toBeUndefined();
      expect(portal).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => { next.finish(recovered); await next.pending; });
    }
  });

  it("ignores a held retry from the previous Library version-history source", async () => {
    const next = deferredHistory();
    const prior = contexts.peek();
    const originalHistory = { versions: [{ version: "1.2.0" }, { version: "1.1.3" }] };
    const portal = vi.spyOn(api, "portal").mockRejectedValueOnce(new Error("Source A unavailable"))
      .mockReturnValueOnce(next.pending).mockResolvedValueOnce({ versions: [{ version: "2.0.0" }, { version: "1.9.5" }] });
    try {
      activeWorkspace("a");
      await show(entry({ whatsNew: "A notes" }));
      const action = await settledRetryHistory();
      expect(action).toBeDefined();
      await act(() => action?.click());
      await act(() => activeWorkspace("b"));
      await show(entry({ source: "portal:prt_2", version: "2.0.0", whatsNew: "B notes" }));
      await vi.waitFor(() => expect(notes()[0]?.textContent).toBe("B notes"));
      await act(async () => { next.finish(originalHistory); await next.pending; action?.click(); });
      expect(notes()[0]?.textContent).toBe("B notes");
      expect(document.body.textContent).toContain("1.9.5");
      expect(document.body.textContent).not.toContain("1.1.3");
      expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath], ["prt_1", "GET", versionsPath], ["prt_2", "GET", versionsPath]]);
    } finally {
      await act(async () => { next.finish(originalHistory); await next.pending; render(null, env.root); contexts.value = prior; });
    }
  });

  it("does not let an old Library history button retry after leaving and returning to the same context", async () => {
    const prior = contexts.peek();
    const portal = vi.spyOn(api, "portal").mockRejectedValue(new Error("Fixture unavailable"));
    try {
      activeWorkspace("a");
      await show(entry({ whatsNew: "Original notes" }));
      const old = await settledRetryHistory();
      expect(old).toBeDefined();
      await act(() => { activeWorkspace("b"); activeWorkspace("a"); old?.click(); });
      expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath]]);
      expect(retryHistory()).toBeUndefined();
      expect(notes()[0]?.textContent).toBe("Original notes");
    } finally {
      await act(() => { render(null, env.root); contexts.value = prior; });
    }
  });

  it("retires a failed history button synchronously when its detail sheet is dismissed", async () => {
    const portal = vi.spyOn(api, "portal").mockRejectedValue(new Error("Fixture unavailable"));
    const close = vi.fn();
    await show(entry(), close);
    const old = await settledRetryHistory();
    const dismiss = document.body.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    expect(old).toBeDefined();
    if (!dismiss) throw new Error("Missing detail close button");
    await act(() => { dismiss.click(); old?.click(); });
    expect(close).toHaveBeenCalledTimes(1);
    expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath]]);
  });

  it("does not need Portal history to show the bundled version and its notes", async () => {
    const portal = vi.spyOn(api, "portal");
    await show(entry({ source: "local", whatsNew: "Bundled notes." }));
    await vi.waitFor(() => expect(notes()[0]?.textContent).toBe("Bundled notes."));
    expect(document.body.textContent).not.toContain("Version history couldn’t be loaded");
    expect(retryHistory()).toBeUndefined();
    expect(portal).not.toHaveBeenCalled();
  });

  it.each([
    { name: "newer release", result: { versions: [{ version: "1.3.0" }, { version: "1.2.0" }] }, allowed: true },
    { name: "newer blocked release", result: { versions: [{ version: "1.3.0", blockedAt: 1 }, { version: "1.2.0" }] }, allowed: true },
    { name: "listed release blocked", result: { versions: [{ version: "1.2.0", blockedAt: 1 }] }, allowed: false },
    { name: "empty version history", result: { versions: [] }, allowed: true },
    { name: "empty legacy version history", result: [], allowed: true },
    { name: "unrecognized history", result: { versions: {} }, allowed: true },
  ])("keeps the listing note truthful without a confirmed latest version ($name)", async ({ result, allowed }) => {
    const portal = vi.spyOn(api, "portal").mockResolvedValueOnce(result);
    await show(entry({ whatsNew: "Notes from the listed package." }));
    await vi.waitFor(() => expect(notes()[0]?.textContent).toBe("Notes from the listed package."));
    const row = notes()[0]?.previousElementSibling;
    expect(row?.textContent).toContain("listed");
    expect(row?.textContent).not.toContain("latest");
    expect([...document.body.querySelectorAll("button")].some(button => button.textContent === "Install")).toBe(allowed);
    expect(retryHistory()).toBeUndefined();
    expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath]]);
  });

  it("keeps cached listing notes when the visit changes without reusing latest-history evidence", async () => {
    const prior = contexts.peek();
    const portal = vi.spyOn(api, "portal").mockResolvedValueOnce({ versions: [{ version: "1.2.0" }] });
    try {
      activeWorkspace("a");
      await show(entry({ whatsNew: "Listed package notes." }));
      await vi.waitFor(() => expect(notes()[0]?.previousElementSibling?.textContent).toContain("latest"));
      await act(() => { activeWorkspace("b"); activeWorkspace("a"); });
      expect(notes()[0]?.textContent).toBe("Listed package notes.");
      expect(notes()[0]?.previousElementSibling?.textContent).toContain("listed");
      expect(portal.mock.calls).toEqual([["prt_1", "GET", versionsPath]]);
    } finally {
      await act(() => { render(null, env.root); contexts.value = prior; });
    }
  });

  describe("release notes in the versions list", () => {
    it("shows the current version's notes under that row only", async () => {
      await open(entry({ whatsNew: "Faster cards." }));
      expect(notes()).toHaveLength(1);
      expect(notes()[0].textContent).toBe("Faster cards.");
      expect(notes()[0].previousElementSibling?.textContent).toContain("1.2.0");
    });

    it("shows nothing when there are no notes", async () => {
      await open(entry({ whatsNew: null }));
      expect(notes()).toHaveLength(0);
    });

    it("does not repeat the notes the update block already shows", async () => {
      await open(entry({ whatsNew: "Faster cards.", installed: true, installedVersion: "1.1.0", updateAvailable: true }));
      expect(document.body.querySelector("[data-testid=whats-new]")?.textContent).toContain("Faster cards.");
      expect(notes()).toHaveLength(0);
    });

    it("names new permissions by their label, not the capability id", async () => {
      await open(entry({ whatsNew: "Sync.", installed: true, installedVersion: "1.1.0", updateAvailable: true,
        permissionsAdded: [{ id: "net", label: "Use the network", change: "new" }, { id: "fs", label: "Read your files", change: "wider" }] }));
      const text = document.body.querySelector("[data-testid=whats-new]")?.textContent ?? "";
      expect(text).toContain("Asks for more: Use the network, Read your files (wider).");
      expect(text).not.toContain("net,");
    });
  });
});

describe("Library · works with", () => {
  const exactHost = "fixture.writing-desk";
  const addon: RichEntry = {
    packageId: "fixture.markup", version: "1.0.0", name: "Markup Preview", publisher: "Fixture",
    description: "", icon: "", category: "writing", scopeKind: "public", availability: "available",
    source: "local", kind: "plugin", installed: false, updateAvailable: false,
    extends: [{ app: exactHost, point: "markup.preview", range: "*" }],
  };
  const installed = (id: string, name: string): ShellApp => ({
    id, version: "1.0.0", enabled: true, required: false, source: "fixture", sha256: "0".repeat(64),
    scope: { kind: "user" }, installedAt: 1, dir: "/fixture/app",
    manifest: { id, name, version: "1.0.0", publisher: { id: "fixture", name: "Fixture" }, entry: {}, actions: [], capabilities: [], views: [] },
  });

  describe("Library add-on dependency disclosure", () => {
    let root: HTMLElement;
    const fetch = vi.fn(async () => { throw new Error("Unexpected direct request"); });
    const onGet = vi.fn();
    const onSettings = vi.fn();
    const onUpdate = vi.fn();
    const onClose = vi.fn();
    const details = async (all: RichEntry[]) => {
      await act(async () => render(h(AppDetail, { entry: addon, all, tree: undefined, onGet, onSettings, onUpdate, onClose }), root));
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    };
    const dependency = () => document.querySelector('[data-testid="works-with"] li')?.textContent;
    const diagram = () => document.querySelector('[data-testid="addon-diagram"] figcaption')?.textContent;

    beforeEach(() => {
      apps.value = [];
      root = document.createElement("div");
      document.body.append(root);
      fetch.mockClear();
      onGet.mockClear();
      onSettings.mockClear();
      onUpdate.mockClear();
      onClose.mockClear();
      vi.stubGlobal("fetch", fetch);
      vi.spyOn(api, "portal");
      vi.spyOn(api, "shellApps");
    });
    afterEach(() => {
      act(() => render(null, root));
      root.remove();
      apps.value = [];
      expect(api.portal).not.toHaveBeenCalled();
      expect(api.shellApps).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
      expect(onGet).not.toHaveBeenCalled();
      expect(onSettings).not.toHaveBeenCalled();
      expect(onUpdate).not.toHaveBeenCalled();
      expect(onClose).not.toHaveBeenCalled();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("uses the exact installed host's name even when that host has no catalog listing", async () => {
      apps.value = [installed("fixture.neighbour", "Writing Desk (other app)"), installed(exactHost, "Writing Desk")];
      await details([addon, { ...addon, packageId: "fixture.neighbour", kind: "app", name: "Writing Desk (other app)", extends: [] }]);
      expect(diagram()).toBe("Markup Preview adds to Writing Desk");
      expect(dependency()).toBe("Needs Writing Desk · markup.preview");
    });

    it("keeps a catalog host's name and part without turning that dependency into an installation check", async () => {
      await details([addon, { ...addon, packageId: exactHost, kind: "app", name: "Listed Desk", extends: [] }]);
      expect(diagram()).toContain("Markup Preview adds to Listed Desk");
      expect(dependency()).toBe("Needs Listed Desk · markup.preview");
    });

    it("shows the exact declared host ID when no name for it has been loaded", async () => {
      apps.value = [installed("fixture.neighbour", "Writing Desk")];
      await details([addon]);
      expect(dependency()).toBe("Needs fixture.writing-desk · markup.preview");
    });
  });
});
