// @vitest-environment happy-dom
// What it can touch, as a person meets it in Builder's Ship: the workspace folder taken back on Mini's map gives one banner with
// Open in Library and the download in place of Write to workspace, a write under way stops at the next file, the draft stays,
// and access put back offers the folder again with nothing written until the person presses it.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { AccessWord } from "../src/core/accessTaken";
import { App, type Host } from "../src/ui/App";
import { SentenceApp } from "../src/ui/SentenceApp";
import type { FsApi, FsState } from "../src/ui/Ship";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); for (const n of document.querySelectorAll(".mini-sheet, .mini-sheet-scrim")) n.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

/** A host whose access word, probe and visibility the test drives. */
function rig(over: Partial<Host> = {}) {
  let tell: (c: AccessWord) => void = () => {};
  let shown: () => void = () => {};
  const probe = vi.fn(async (): Promise<FsState> => "ready");
  const opened: unknown[] = [];
  const written: string[] = [];
  let gate: (() => void) | null = null;
  let hold = false;
  const fs: FsApi = {
    stat: async () => ({ exists: false }),
    mkdir: async () => {},
    write: async (p) => {
      // With `hold` on, the third file waits until the test lets it go, so a word can arrive mid-write.
      if (hold && written.length === 2) await new Promise<void>((r) => { gate = r; });
      written.push(p);
    },
  };
  const host: Host = {
    store: new Store(null), fs, fsState: Promise.resolve("ready"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    onAccess: (f) => { tell = f; return () => { tell = () => {}; }; },
    probeFs: probe,
    onShown: (f) => { shown = f; return () => { shown = () => {}; }; },
    openView: (t) => { opened.push(t); },
    ...over,
  };
  return {
    host, probe, opened, written,
    word: async (c: AccessWord) => { await act(async () => { tell(c); }); await settle(); },
    show: async () => { await act(async () => { shown(); }); await settle(); },
    holdThird: () => { hold = true; },
    release: async () => { await act(async () => { gate?.(); }); await settle(); },
  };
}

async function openShip(host: Host) {
  await act(async () => { render(h(App, { initial: draftOf("focus"), host }), root); });
  // The parts load their code when first shown, which on a busy computer takes more than waitFor's own second.
  await vi.waitFor(() => expect(root.querySelector('[role="radiogroup"]')).toBeTruthy(), { timeout: 10_000 });
  const b = [...root.querySelectorAll(".bd-side button")].find((x) => x.textContent?.trim().startsWith("Export a copy"));
  await act(async () => { (b as HTMLElement).click(); });
  await vi.waitFor(() => expect(root.querySelector(".ship")).toBeTruthy(), { timeout: 10_000 });
  await settle();
}
const shipButton = (label: string) => [...root.querySelectorAll(".ship button")].find((x) => x.textContent?.includes(label)) as HTMLButtonElement | undefined;
const press = async (label: string) => { await act(async () => { shipButton(label)?.click(); }); await settle(); };
const banners = () => root.querySelectorAll('.ship [data-access-taken="folder"]');

describe("Builder when its workspace folder is taken back", () => {
  it("shows one banner with Open in Library and offers the download in place of writing", async () => {
    const r = rig();
    await openShip(r.host);
    expect(shipButton("Write to workspace")).toBeTruthy();
    await r.word({ lost: ["host.fs"], back: [] });
    expect(banners()).toHaveLength(1);
    expect(banners()[0]?.textContent).toContain("Builder can no longer write to your workspace folder.");
    expect(banners()[0]?.textContent).toContain("Your app stays here.");
    expect(root.querySelector("#folder")).toBeNull();
    expect(shipButton("Write to workspace")).toBeUndefined();
    expect(shipButton("Download .zip")?.disabled).toBe(false);
    // The muted reason line is not shown beside the banner.
    expect(root.querySelector(".ship")?.textContent).not.toContain("not given access to your files");
    await press("Open in Library");
    expect(r.opened).toHaveLength(1);
    expect(r.opened[0]).toMatchObject({ app: "core", view: "library", params: { appId: "dev.mini.builder", section: "granted" } });
  });

  it("stops a write under way at the next file and says what the folder holds", async () => {
    const r = rig();
    r.holdThird();
    await openShip(r.host);
    const pressed = act(async () => { shipButton("Write to workspace")?.click(); });
    await vi.waitFor(() => expect(r.written).toHaveLength(2));
    await r.word({ lost: ["host.fs"], back: [] });
    await r.release();
    await pressed;
    await settle();
    // The file in flight lands; nothing after it is written.
    expect(r.written).toHaveLength(3);
    expect(banners()).toHaveLength(1);
    expect(banners()[0]?.textContent).toContain("exports/focus/ has only 3 of the app's 10 files. Nothing more was written there.");
    expect(root.querySelector('.ship [data-tone="ok"]')).toBeNull();
    expect(root.querySelector(".ship .error, .ship [data-tone=\"danger\"]")).toBeNull();
  });

  it("reads a write the host refused for want of access the same way, with no raw error", async () => {
    const r = rig();
    const fs: FsApi = { stat: async () => ({ exists: false }), mkdir: async () => {}, write: async () => { throw Object.assign(new Error("Not granted: host.fs for dev.mini.builder"), { code: "capability_not_granted" }); } };
    await openShip({ ...r.host, fs });
    await press("Write to workspace");
    expect(banners()).toHaveLength(1);
    expect(banners()[0]?.textContent).toContain("Nothing was written to exports/focus/");
    expect(root.querySelector(".ship")?.textContent).not.toContain("Not granted");
  });

  it("offers the folder again once access is put back, and writes nothing until the press", async () => {
    const r = rig();
    await openShip(r.host);
    await r.word({ lost: ["host.fs"], back: [] });
    expect(banners()).toHaveLength(1);
    await r.word({ lost: [], back: ["host.fs"] });
    expect(r.probe).toHaveBeenCalledTimes(1);
    expect(banners()).toHaveLength(0);
    expect(r.written).toEqual([]);
    await press("Write to workspace");
    expect(r.written).toHaveLength(10);
    expect(root.querySelector('.ship [data-tone="ok"]')?.textContent).toContain("Wrote 10 files to exports/focus/");
  });

  it("after a stopped write, says the folder is not finished until a write completes", async () => {
    const r = rig();
    r.holdThird();
    await openShip(r.host);
    const pressed = act(async () => { shipButton("Write to workspace")?.click(); });
    await vi.waitFor(() => expect(r.written).toHaveLength(2));
    await r.word({ lost: ["host.fs"], back: [] });
    await r.release();
    await pressed;
    await r.word({ lost: [], back: ["host.fs"] });
    expect(root.querySelector(".ship [data-access-stopped]")?.textContent).toContain("Write to workspace again to finish it.");
    await press("Write to workspace");
    expect(root.querySelector(".ship [data-access-stopped]")).toBeNull();
  });

  it("looks again when shown while taken, and comes back only if the folder can be written", async () => {
    const r = rig();
    await openShip(r.host);
    await r.word({ lost: ["host.fs"], back: [] });
    r.probe.mockResolvedValueOnce("denied");
    await r.show();
    expect(banners()).toHaveLength(1);
    await r.show();
    expect(banners()).toHaveLength(0);
    expect(shipButton("Write to workspace")).toBeTruthy();
    // Shown while nothing is taken: no check at all.
    const calls = r.probe.mock.calls.length;
    await r.show();
    expect(r.probe).toHaveBeenCalledTimes(calls);
  });

  it("ignores a word about another area", async () => {
    const r = rig();
    await openShip(r.host);
    await r.word({ lost: ["portal.api", "actions.invoke"], back: [] });
    expect(banners()).toHaveLength(0);
    expect(shipButton("Write to workspace")).toBeTruthy();
  });

  it("keeps the word when the first check answers after it", async () => {
    let answer: (s: FsState) => void = () => {};
    const r = rig({ fsState: new Promise<FsState>((res) => { answer = res; }) });
    await openShip(r.host);
    await r.word({ lost: ["host.fs"], back: [] });
    await act(async () => { answer("ready"); });
    await settle();
    expect(banners()).toHaveLength(1);
  });

  it("stops a Submit from a sentence too, opens nothing, and says the next Submit saves a .zip", async () => {
    const onApply = vi.fn(async () => true);
    const onPublished = vi.fn();
    const onTaken = vi.fn();
    const fs: FsApi = { stat: async () => ({ exists: false }), mkdir: async () => {}, write: async () => { throw Object.assign(new Error("Not granted: host.fs"), { code: "capability_not_granted" }); } };
    await act(async () => {
      render(h(SentenceApp, { draft: draftOf("focus"), ask: null, fs, fsState: "ready", onApply, onPublished, onClose: () => {}, save: vi.fn(), onTaken }), root);
    });
    const pressAny = async (label: string) => {
      const b = [...document.querySelectorAll("button")].find((x) => (x.textContent ?? "").trim() === label) as HTMLButtonElement | undefined;
      if (!b) throw new Error(`no button ${label}`);
      await act(async () => { b.click(); });
      await settle();
    };
    await pressAny("Snippets");
    await vi.waitFor(() => expect(([...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Publish…") as HTMLButtonElement | undefined)?.disabled).toBe(false));
    await pressAny("Publish…");
    await pressAny("Submit");
    const note = document.querySelector('[role="dialog"] [data-access-stopped]');
    expect(note?.textContent).toContain("Nothing was written to exports/");
    expect(note?.textContent).toContain("Nothing was opened in Builder. Submit again to save it as a .zip instead.");
    expect(onTaken).toHaveBeenCalledTimes(1);
    expect(onApply).not.toHaveBeenCalled();
    expect(onPublished).not.toHaveBeenCalled();
  });
});
