// @vitest-environment happy-dom
// Download a copy says that the file is on its way, or why there is none, by the file's name, also once the sheet is closed.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { validateDraft } from "../src/core/validate";
import { App, type Host } from "../src/ui/App";
import { Ship } from "../src/ui/Ship";
import { downloadSaid } from "../src/ui/useDownload";

vi.mock("../src/core/package", async (real) => ({ ...(await real<typeof import("../src/core/package")>()), installPackage: vi.fn(() => new Uint8Array([1])) }));

const header: AppHeader = { name: "Team tally", description: "", icon: "check", permissions: [] };
const page = '<!doctype html><html lang="en"><head><title>Tally</title></head><body><h1>Tally</h1></body></html>';
const appDraft = async (): Promise<Draft> =>
  ({ ...withApp(draftOf("focus"), await commit(undefined, { html: page, header, ask: "A tally", status: "done", at: 1 })), name: "Team tally" });

let root: HTMLElement;
let files: string[];
beforeEach(() => {
  root = document.createElement("div"); document.body.appendChild(root);
  files = [];
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) { files.push(this.download); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.mocked(installPackage).mockReset().mockReturnValue(new Uint8Array([1])); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const settle = (ms = 30) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const press = async (name: string) => {
  const b = [...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((x) => (x.getAttribute("aria-label") ?? x.textContent?.trim()) === name);
  if (!b) throw new Error(`No ${name}`);
  await act(async () => { b.click(); });
  await settle();
};
const toast = () => root.querySelector(".mini-toast .tt")?.textContent;

async function about() {
  const host: Host = {
    store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
    model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
  };
  const initial = await appDraft();
  await act(async () => { render(h(App, { initial, host }), root); });
  await settle();
  await press("More");
  await press("About this app");
}

describe("Download a copy", () => {
  it("says the file by name and where to look, and goes on saying it once the sheet is closed", async () => {
    await about();
    await press("Download");
    // The file is made by code that is fetched on the first press, which takes as long as it takes.
    await vi.waitFor(() => expect(files).toEqual(["team-tally.minipkg"]), 5000);
    await settle();
    expect(toast()).toBe("Downloaded team-tally.minipkgLook for it in your Downloads folder.");
    await press("Close");
    expect(toast()).toContain("Downloaded team-tally.minipkg");
  });

  it("says which file could not be made and why, and a second try takes the message's place", async () => {
    vi.mocked(installPackage).mockImplementationOnce(() => { throw new Error("The app is too large to save."); });
    await about();
    await press("Download");
    await vi.waitFor(() => expect(toast()).toBeTruthy(), 5000);
    expect(files).toEqual([]);
    expect(toast()).toBe("Couldn't download team-tally.minipkgThe app is too large to save.");
    await press("Download");
    await vi.waitFor(() => expect(toast()).toContain("Downloaded team-tally.minipkg"), 5000);
    expect(root.querySelectorAll(".mini-toast")).toHaveLength(1);
  });

  it("does not come up again after the person has been to Start", async () => {
    await about();
    await press("Download");
    await press("Close");
    await press("Apps");
    await act(async () => { root.querySelector<HTMLElement>(".bd-app-open, .bd-start-continue")?.click(); });
    await settle();
    expect(root.querySelector(".bd-working")).not.toBeNull();
    expect(toast()).toBeUndefined();
  });

  it("Export a copy says the same", async () => {
    const draft = await appDraft();
    await act(async () => { render(h(Ship, { draft, issues: validateDraft(draft), fs: null, fsState: "denied" }), root); });
    await press("Download app");
    expect(files).toEqual(["team-tally.minipkg"]);
    expect(toast()).toContain("Downloaded team-tally.minipkg");
  });

  it("a failure with no words of its own still says what to do", () => {
    expect(downloadSaid("a.zip", "").sub).toBe("The file could not be made. Try again in a moment.");
  });
});
