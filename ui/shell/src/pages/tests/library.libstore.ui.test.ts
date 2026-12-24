// @vitest-environment happy-dom
// The Library store flow on by default (LIB-02, LIB-03, LIB-07): an installed app's page opens it; a fresh install
// confirms the app, version and scope before the host is asked, shows an Installing step while the host works and ends
// on the installed screen with what it added; the Updates tab is a list with Update all, which leaves every review in place.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { InstalledApp } from "@mini/types";
import { api, HostError, type InstallReview } from "../../api/client";
import { InstallFlow } from "../library/InstallFlow";
import { AppDetail } from "../library/AppDetail";
import { UpdatesList } from "../library/UpdatesList";
import { UpdateButton } from "../../frame/UpdateButton";
import { offerFromEntry } from "../../state/updatesModel";
import { activeContext, apps } from "../../state/store";
import { contextKey } from "../library/savedCatalog";
import { recentUpdates, updateFailures, updateReview } from "../../state/updates";
import { labTouch, resetLabsForTest } from "../../state/labs";
import type { RichEntry } from "../library/logic";

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root); resetLabsForTest(); recentUpdates.value = {};
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response(null, { status: 404 }));
});
afterEach(() => {
  act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest();
  apps.value = []; updateFailures.value = {}; updateReview.value = null;
});

const flush = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent === label);
const press = async (label: string) => { const b = button(label); expect(b, label).toBeDefined(); await act(async () => { b?.click(); }); await flush(); };

const installed = (o: Partial<InstalledApp> = {}): InstalledApp => ({
  id: "dev.test.term", source: "local", enabled: true, scope: { kind: "user" }, version: "0.9.2", sha256: "a".repeat(64), installedAt: 1, dir: "/x", required: false,
  manifest: { schema: "mini.app/v1", id: "dev.test.term", version: "0.9.2", entry: { ui: "index.html" }, name: "Terminal Buddy", publisher: { id: "p", name: "Lumen" },
    views: [{ id: "main", title: "Terminal", slots: ["main"] }], actions: [{ id: "run", title: "Run" }], capabilities: [{ id: "notify" }] } as never,
  ...o,
} as InstalledApp);

const mountFlow = (asks?: { id: string }[], toast = vi.fn(), onDone = vi.fn()) => {
  act(() => render(h(InstallFlow, { target: { source: { catalog: "dev.test.term" }, name: "Terminal Buddy", version: "0.9.2", asks: asks as never }, tree: undefined, onDone, onClose: () => {}, toast }), root));
  return { toast, onDone };
};

describe("Install: Confirm, Installing, installed (LIB-03)", () => {
  it("confirms app, version and scope before the host is asked, then shows Installing and the installed screen", async () => {
    labTouch.value = true;
    let resolve!: (v: { status: "installed"; app: InstalledApp }) => void;
    const install = vi.spyOn(api, "install").mockImplementation(() => new Promise((r) => { resolve = r; }));
    const { toast } = mountFlow([{ id: "notify" }]);
    await press("Continue");
    expect(install).not.toHaveBeenCalled();
    expect(document.body.querySelector('[data-testid="install-confirm"]')?.textContent).toBe("Install Terminal Buddy 0.9.2 for just me.");
    await act(async () => { button("Install for just me")?.click(); });
    expect(install).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("Installing Terminal Buddy");
    expect(document.body.querySelector('[data-testid="install-progress"] [role="progressbar"]')).not.toBeNull();
    apps.value = [installed() as never];
    await act(async () => { resolve({ status: "installed", app: installed() }); });
    await flush();
    expect(toast).toHaveBeenCalledWith("Terminal Buddy installed");
    expect(document.body.textContent).toContain("Terminal Buddy is ready");
    const added = document.body.querySelector<HTMLDetailsElement>('[data-testid="install-added"]');
    expect(added?.textContent).toContain("1 screen: Terminal");
    expect(added?.open).toBe(false); // counts are for whoever asks
    expect(button("Open Terminal Buddy")).toBeDefined();
  });

  it("goes Back to the scope without asking the host", async () => {
    const install = vi.spyOn(api, "install");
    mountFlow([]);
    await press("Continue");
    await press("Back");
    expect(document.body.textContent).toContain("Who is this for?");
    expect(install).not.toHaveBeenCalled();
  });

  it("keeps the permission review when it asks for more, and shows Installing only after its Install", async () => {
    labTouch.value = true;
    const review: InstallReview = { reviewId: "r1", app: { id: "dev.test.term", name: "Terminal Buddy", version: "0.9.2", publisher: "Lumen" }, scope: { kind: "user" },
      capabilities: [{ id: "host.pty", autoGranted: false }] } as InstallReview;
    vi.spyOn(api, "install").mockResolvedValue({ status: "review", review });
    let resolve!: (v: { status: "installed"; app: InstalledApp }) => void;
    const confirm = vi.spyOn(api, "confirmInstall").mockImplementation(() => new Promise((r) => { resolve = r; }));
    mountFlow([{ id: "host.pty" }]);
    await press("Continue");
    expect(document.body.textContent).toContain("Next you see what it can reach");
    await press("Continue");
    expect(document.body.textContent).toContain("Review install");
    expect(document.body.textContent).not.toContain("Installing Terminal Buddy");
    await act(async () => { button("Install for just me")?.click(); });
    expect(confirm).toHaveBeenCalledWith("r1", ["host.pty"]);
    expect(document.body.textContent).toContain("Installing Terminal Buddy");
    await act(async () => { resolve({ status: "installed", app: installed() }); });
    await flush();
    expect(document.body.textContent).toContain("Terminal Buddy is ready");
  });

  it("returns to the Confirm step with the error when the install fails", async () => {
    vi.spyOn(api, "install").mockRejectedValue(new HostError(500, { code: "internal", message: "The package could not be read." }));
    mountFlow([]);
    await press("Continue");
    await press("Install for just me");
    expect(document.body.querySelector('[data-testid="install-confirm"]')).not.toBeNull();
    expect(document.body.textContent).toContain("could not be read");
  });
});

const entry = (o: Partial<RichEntry> = {}): RichEntry => ({
  packageId: "dev.test.term", version: "1.0.0", name: "Terminal Buddy", publisher: "Lumen", description: "A terminal", category: "developer",
  scopeKind: "public", availability: "available", installed: false, updateAvailable: false, source: "local", ...o,
} as RichEntry);

describe("App page (LIB-02)", () => {
  const open = async (e: RichEntry) => { await act(async () => { render(h(AppDetail, { entry: e, tree: undefined, onClose: () => {}, onGet: () => {}, onUpdate: () => {}, onSettings: () => {} }), root); }); await flush(); };

  it("reads Install before it is installed", async () => {
    await open(entry());
    expect(button("Install")).toBeDefined();
    expect(button("Open")).toBeUndefined();
  });
  it("reads Open once installed, and Update first while an update waits", async () => {
    apps.value = [installed() as never];
    await open(entry({ installed: true, version: "0.9.2" }));
    expect(button("Open")?.className).toContain("primary");
    expect(button("Install")).toBeUndefined();
    await open(entry({ installed: true, installedVersion: "0.9.2", updateAvailable: true }));
    expect(button("Open")).toBeUndefined();
    expect(button("Update to 1.0.0")).toBeDefined();
  });
  it("offers no Open for an app that is off", async () => {
    apps.value = [installed({ enabled: false }) as never];
    await open(entry({ installed: true, version: "0.9.2" }));
    expect(button("Open")).toBeUndefined();
  });
});

describe("Updates tab (LIB-07)", () => {
  const safe = entry({ installed: true, updateAvailable: true, installedVersion: "0.9.2", permissionsAdded: [], whatsNew: "Tabs." });
  const more = entry({ packageId: "dev.test.notes", name: "Meeting Notes", installed: true, updateAvailable: true, installedVersion: "1.1.0", version: "1.2.0",
    permissionsAdded: [{ id: "ai.models", label: "AI models", change: "new" }] });
  const mount = (entries: RichEntry[], o: { onUpdate?: (e: RichEntry) => void; toast?: ReturnType<typeof vi.fn> } = {}) => {
    const toast = o.toast ?? vi.fn();
    act(() => render(h(UpdatesList, { entries, tree: undefined, batchContext: contextKey(activeContext.peek()), onUpdate: o.onUpdate ?? (() => {}), onDetails: () => {}, onDone: () => {}, toast }), root));
    return toast;
  };

  it("lists each update with its versions, what it adds, its notes and Update or Review", () => {
    const onUpdate = vi.fn();
    mount([safe, more], { onUpdate });
    const rows = [...document.body.querySelectorAll("[data-update-row]")];
    expect(rows.map((r) => r.querySelector('[data-testid="update-versions"]')?.textContent)).toEqual(["0.9.2 → 1.0.0", "1.1.0 → 1.2.0"]);
    expect(rows[0]?.textContent).toContain("No new access");
    expect(rows[0]?.querySelector('[data-testid="update-notes"]')?.textContent).toBe("Tabs.");
    expect(rows[1]?.textContent).toContain("+ AI models");
    expect(document.body.querySelector('[aria-label="Review Meeting Notes"]')).not.toBeNull();
    act(() => document.body.querySelector<HTMLButtonElement>('[aria-label="Review Meeting Notes"]')?.click());
    expect(onUpdate).toHaveBeenCalledWith(more);
    expect(document.body.querySelector('[data-testid="update-all-note"]')?.textContent).toContain("Meeting Notes asks for more access");
  });

  it("a long access label shortens in its row instead of widening the page", () => {
    mount([entry({ ...more, permissionsAdded: [{ id: "x.long", label: "Read your team chats, mentions and mail as you, and send them for you", change: "wider" }] })]);
    const words = [...document.body.querySelectorAll<HTMLElement>(".lib-upd-adds span")].find((x) => !x.children.length);
    expect(words?.textContent).toBe("+ Read your team chats, mentions and mail as you, and send them for you (wider)");
    expect(words?.style.textOverflow).toBe("ellipsis");
  });

  it("one update has one button, its own; two bring Update all", () => {
    const names = () => [...document.body.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    mount([safe]);
    expect(names()).toEqual(["Terminal Buddy", "Update Terminal Buddy"]);
    expect(document.body.querySelector('[aria-label="Update Terminal Buddy"]')?.className).toContain("primary");
    mount([safe, more]);
    expect(names()).toContain("Update all");
    expect(document.body.querySelector('[aria-label="Update Terminal Buddy"]')?.className).not.toContain("primary");
  });

  it("Update all updates only what adds no access, one at a time, and says so", async () => {
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    const update = vi.spyOn(api, "updateApp").mockResolvedValue({ status: "updated", app: installed() });
    const toast = mount([safe, more]);
    await press("Update all");
    expect(update.mock.calls.map((c) => c[0])).toEqual(["dev.test.term"]);
    expect(toast).toHaveBeenCalledWith("Updated Terminal Buddy.");
  });

  it("reports an independently pending Browser update separately from a batch success", async () => {
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    const browser = entry({ ...safe, packageId: "dev.test.browser", name: "Browser", installedVersion: "1.6.0", version: "1.6.1", sha256: "a".repeat(64) });
    const notes = entry({ ...safe, packageId: "dev.test.notes", name: "Notes", installedVersion: "1.3.0", version: "1.4.0", sha256: "b".repeat(64) });
    let refuse!: (error: Error) => void;
    const pending = new Promise<Awaited<ReturnType<typeof api.updateApp>>>((_, reject) => { refuse = reject; });
    const update = vi.spyOn(api, "updateApp").mockReturnValueOnce(pending).mockResolvedValueOnce({
      status: "updated", app: installed({ id: notes.packageId, version: notes.version, sha256: notes.sha256 }),
    });
    const toast = vi.fn();
    act(() => render(h("div", {},
      h("section", { "aria-label": "App launcher" }, h(UpdateButton, { appId: browser.packageId, offer: offerFromEntry(browser) })),
      h(UpdatesList, { entries: [browser, notes], tree: undefined, batchContext: contextKey(activeContext.peek()), onUpdate: () => {}, onDetails: () => {}, onDone: () => {}, toast })), root));
    const individual = root.querySelector<HTMLButtonElement>('section[aria-label="App launcher"] button');
    if (!individual) throw new Error("Missing Browser update button");
    try {
      await act(() => { individual.click(); });
      expect(individual.getAttribute("aria-busy")).toBe("true");
      await press("Update all");
      expect(update.mock.calls).toEqual([
        [browser.packageId, { version: browser.version, expectedSource: browser.source, expectedSha256: browser.sha256 }],
        [notes.packageId, { version: notes.version, expectedSource: notes.source, expectedSha256: notes.sha256 }],
      ]);
      expect(individual.getAttribute("aria-busy")).toBe("true");
      expect(toast).toHaveBeenCalledExactlyOnceWith("Updated Notes. Browser already had an update in progress.");
    } finally {
      await act(async () => {
        refuse(new HostError(500, { code: "internal", message: "The independent download stopped." }));
        await pending.catch(() => {});
      });
      await flush();
    }
    expect(individual.getAttribute("aria-label")).toContain("The independent download stopped.");
    expect(update).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("does not report an update the Host did not confirm", async () => {
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    vi.spyOn(api, "updateApp").mockResolvedValue({ status: "unknown" } as unknown as Awaited<ReturnType<typeof api.updateApp>>);
    const toast = mount([safe, more]);
    await press("Update all");
    expect(toast).toHaveBeenCalledExactlyOnceWith("Couldn’t confirm whether Terminal Buddy updated.", undefined, "error");
  });

  it("does not skip a pending first app when Update all gets two clicks before repaint", async () => {
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    const second = entry({ packageId: "dev.test.focus", name: "Focus", installed: true, updateAvailable: true, installedVersion: "1.3.0", version: "1.4.0" });
    const review = { reviewId: "first-review", app: { id: "dev.test.term", name: "Terminal Buddy", version: "1.0.0", publisher: "fixture" },
      scope: { kind: "user" }, capabilities: [] } as unknown as InstallReview;
    type Update = Awaited<ReturnType<typeof api.updateApp>>;
    let finish = (_result: Update): void => {};
    const pending = new Promise<Update>(resolve => { finish = resolve; });
    const update = vi.spyOn(api, "updateApp").mockReturnValueOnce(pending)
      .mockResolvedValue({ status: "updated", app: installed() });
    const toast = mount([safe, second]);
    const all = button("Update all");
    if (!all) throw new Error("Missing Update all button");
    try {
      await act(async () => { all.click(); all.click(); });
      expect(update.mock.calls.map(c => c[0])).toEqual(["dev.test.term"]);
    } finally {
      await act(async () => { finish({ status: "review", review }); await pending; });
    }
    expect(update.mock.calls.map(c => c[0])).toEqual(["dev.test.term"]);
    expect(updateReview.value?.appId).toBe("dev.test.term");
    expect(toast).toHaveBeenCalledExactlyOnceWith("Terminal Buddy asks for more access: its review is open.");
  });

  it("stops at the first review the host opens, and raises a failure as a failure", async () => {
    vi.spyOn(api, "updates").mockResolvedValue({ updates: [] });
    const other = entry({ packageId: "dev.test.focus", name: "Focus", installed: true, updateAvailable: true, installedVersion: "1.3.0", version: "1.4.0" });
    const third = entry({ packageId: "dev.test.cal", name: "Calendar", installed: true, updateAvailable: true, installedVersion: "1.0.0", version: "1.1.0" });
    const review = { reviewId: "r9", app: { id: "dev.test.cal", name: "Calendar", version: "1.1.0", publisher: "x" }, scope: { kind: "user" }, capabilities: [] } as unknown as InstallReview;
    const update = vi.spyOn(api, "updateApp")
      .mockRejectedValueOnce(new HostError(500, { code: "internal", message: "The download stopped." }))
      .mockResolvedValueOnce({ status: "review", review })
      .mockResolvedValue({ status: "updated", app: installed() });
    const toast = mount([other, third, safe]);
    await press("Update all");
    expect(update).toHaveBeenCalledTimes(2);
    expect(updateReview.value?.appId).toBe("dev.test.cal");
    expect(toast).toHaveBeenCalledWith("Couldn’t update Focus. Calendar asks for more access: its review is open.", undefined, "error");
  });
});
