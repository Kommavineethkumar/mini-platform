// @vitest-environment happy-dom
// "What it can touch" when publishing: with the lab on, "Who must approve" draws the package's access as the same map an
// install review shows, lit for everything it asks for and with nothing to press, marked against an older copy of the
// same app installed here; the confirm step names what it can reach. Off, the plain list stays as it was.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { PublishDialog } from "../library/PublishDialog";
import { api, type ShellApp } from "../../api/client";
import { labTouch, resetLabsForTest } from "../../state/labs";
import { apps } from "../../state";
import { comparable, publishDiff, publishLines, publishNote, publishReach } from "../library/publishTouch";
import { hereWords } from "../common/hereWords";

const org = { id: "org1", name: "Acme", role: "member", workspaces: [] };
const tree = { active: {}, local: [], accounts: [{ id: "acc1", portalUrl: "https://portal.example", user: { id: "u1", email: "me@x.test" }, orgs: [org] }] } as never;
const CAPS = [
  { id: "storage.kv", label: "Keep its own data", autoGranted: true },
  { id: "host.pty", reason: "Run your build", autoGranted: false },
  { id: "net.fetch", autoGranted: false },
];
const INFO = { appId: "dev.test.term", name: "Terminal Buddy", version: "1.3.0", publisher: "Lantern Tools", sha256: "x", capabilities: CAPS };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  resetLabsForTest();
  vi.spyOn(api, "inspectPackage").mockResolvedValue(INFO as never);
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); resetLabsForTest(); apps.value = []; });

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
  await act(async () => { render(h(PublishDialog, { tree, onClose: () => {}, goAccounts: () => {} }), root); });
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
