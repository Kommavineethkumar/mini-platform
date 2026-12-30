// @vitest-environment happy-dom
// What a burst of typing costs in the wide Code layout (editor, preview and Check side by side): how often the draft is validated,
// built into a manifest and scaffold, checked for readiness, and how often the preview document is rebuilt. Also: the settled
// result is the same as working it out from the final draft, and an edit to a file the preview does not use leaves it alone.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";

const count = vi.hoisted(() => ({ validate: 0, manifest: 0, scaffold: 0, readiness: 0, previewDoc: 0 }));

vi.mock("../src/core/validate", async (orig) => {
  const real = await orig<typeof import("../src/core/validate")>();
  return { ...real, validateDraft: (d: Draft) => { count.validate += 1; return real.validateDraft(d); } };
});
vi.mock("../src/core/generate", async (orig) => {
  const real = await orig<typeof import("../src/core/generate")>();
  return {
    ...real,
    draftToManifest: (d: Draft) => { count.manifest += 1; return real.draftToManifest(d); },
    scaffoldFiles: (d: Draft) => { count.scaffold += 1; return real.scaffoldFiles(d); },
  };
});
vi.mock("../src/core/readiness", async (orig) => {
  const real = await orig<typeof import("../src/core/readiness")>();
  return { ...real, readiness: (d: Draft) => { count.readiness += 1; return real.readiness(d); } };
});
vi.mock("../src/core/preview", async (orig) => {
  const real = await orig<typeof import("../src/core/preview")>();
  return { ...real, buildPreviewDoc: (...a: Parameters<typeof real.buildPreviewDoc>) => { count.previewDoc += 1; return real.buildPreviewDoc(...a); } };
});

const reset = () => { for (const k of Object.keys(count) as (keyof typeof count)[]) count[k] = 0; };
const snapshot = () => ({ ...count });

let root: HTMLElement | undefined;
beforeEach(reset);
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } vi.restoreAllMocks(); });

const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });
const type = (el: HTMLTextAreaElement, text: string) => act(async () => { el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });
const button = (label: string): HTMLElement => {
  const found = Array.from(root?.querySelectorAll("button") ?? []).find((b) => b.textContent?.trim() === label || b.getAttribute("aria-label") === label || b.getAttribute("role") === "tab" && b.textContent?.trim() === label);
  if (!found) throw new Error(`no button ${label}`);
  return found;
};
const click = (label: string) => act(async () => { button(label).click(); });
const editor = (): HTMLTextAreaElement => {
  const el = root?.querySelector("textarea.code");
  if (!(el instanceof HTMLTextAreaElement)) throw new Error("no editor");
  return el;
};
const frame = (): HTMLIFrameElement => {
  const el = root?.querySelector("iframe");
  if (!(el instanceof HTMLIFrameElement)) throw new Error("no preview");
  return el;
};

/** The mounted root, read through a call so a test that unmounts and remounts is not narrowed to `undefined`. */
function mounted(): HTMLElement {
  if (!root) throw new Error("nothing mounted");
  return root;
}

async function mount(draft: Draft, over: Partial<Host> = {}) {
  const el = document.createElement("div");
  root = el;
  document.body.append(el);
  const host: Host = { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over };
  await act(async () => { render(h(App, { initial: draft, host }), el); });
  return el;
}

async function open(draft: Draft, over: Partial<Host> = {}) {
  await mount(draft, over);
  await click("Code");
  await vi.waitFor(() => { editor(); frame(); }, { timeout: 10_000 }); // the panes load on first use, slowly on a busy machine
  await wait(400); // let the first preview build and every lazy pane settle
  reset();
}

/** Ten keys, `gap` ms apart, then the pause after typing. */
async function typeTen(gap: number) {
  for (let k = 0; k < 10; k++) {
    await type(editor(), `${editor().value}${k}`);
    if (gap) await wait(gap);
  }
  const burst = snapshot();
  await wait(450);
  return { burst, settled: snapshot() };
}

describe("ten keys typed quickly in the wide Code layout", () => {
  it("validates, builds the manifest and scaffold, and checks readiness a bounded number of times", async () => {
    await open(draftOf("focus"));
    const { burst, settled } = await typeTen(30);
    console.info("[measure] 10 keys, 30 ms apart:", JSON.stringify({ burst, settled }));
    expect(settled.validate).toBeLessThanOrEqual(3);
    expect(settled.readiness).toBeLessThanOrEqual(3);
    expect(settled.scaffold).toBeLessThanOrEqual(6);
    expect(settled.manifest).toBeLessThanOrEqual(6);
    expect(settled.previewDoc).toBe(1);
  });

  it("settles on the same problems, readiness, export list and preview as the final draft shows when opened fresh", async () => {
    await open(draftOf("focus"));
    await click("Styles");
    await type(editor(), `.x {\n  color: #ff0000;\n}\n${editor().value}`);
    await typeTen(10);
    const typed = editor().value;
    const shown = { issues: root?.querySelector(".ed-issues")?.textContent, ship: root?.querySelector(".ship")?.textContent, pane: root?.textContent };
    const doc = frame().getAttribute("srcdoc") ?? "";
    // The final draft opened from scratch, on the same file.
    const final: Draft = { ...draftOf("focus"), files: { ...draftOf("focus").files, styles: typed } };
    render(null, root as HTMLElement); root?.remove(); root = undefined;
    await open(final);
    await click("Styles");
    expect(editor().value).toBe(typed);
    const reopened = mounted();
    expect(reopened.querySelector(".ed-issues")?.textContent).toBe(shown.issues);
    expect(shown.issues).toContain("#ff0000");
    expect(reopened.querySelector(".ship")?.textContent).toBe(shown.ship);
    expect(reopened.textContent).toBe(shown.pane);
    // Each document gets its own channel id, and style edits reach the open preview by message instead of a rebuild, so its
    // stylesheet block still holds the first styles. Apart from those two, the same document.
    const fresh = frame().getAttribute("srcdoc") ?? "";
    const strip = (s: string) => s.replace(/\d+-\d+-\d+-\d+/g, "#").replace(/(<style>[\s\S]*?<\/style>\n)<style>[\s\S]*?<\/style>/, "$1<style></style>");
    expect(strip(fresh)).toBe(strip(doc));
    expect(fresh).toContain("#ff0000");
  });
});

describe("an edit to a file the preview does not use", () => {
  it("does not rebuild the preview document", async () => {
    await open(draftOf("triage"));
    const before = frame().getAttribute("srcdoc");
    await click("Skill");
    await type(editor(), `${editor().value}\nMore guidance.`);
    await wait(450);
    console.info("[measure] skill edit, preview rebuilds:", count.previewDoc);
    expect(count.previewDoc).toBe(0);
    expect(frame().getAttribute("srcdoc")).toBe(before);
    // A file it does use still rebuilds it once, after the pause.
    await click("View");
    await type(editor(), `${editor().value}\n// more`);
    await wait(450);
    expect(count.previewDoc).toBe(1);
    expect(frame().getAttribute("srcdoc")).toContain("// more");
  });
});

describe("export in the middle of a burst of typing", () => {
  it("writes the draft as it is now, not the one the file list last caught up with", async () => {
    const written = new Map<string, string>();
    const fs = {
      stat: async () => ({ exists: false }),
      mkdir: async () => {},
      write: async (path: string, text: string) => { written.set(path, text); },
    };
    await open(draftOf("focus"), { fs, fsState: Promise.resolve("ready") });
    await type(editor(), `${editor().value}\n// first`);
    await type(editor(), `${editor().value}\n// second`); // inside the burst: the list has not caught up yet
    await click("Export a copy");
    await vi.waitFor(() => expect(root?.querySelector(".ship")).toBeTruthy(), { timeout: 5000 }); // loaded when first opened
    const write = Array.from(root?.querySelectorAll(".ship button") ?? []).find((b) => b.textContent?.includes("Write to workspace"));
    if (!(write instanceof HTMLElement)) throw new Error("no write button");
    await act(async () => { write.click(); });
    await vi.waitFor(() => expect(written.size).toBeGreaterThan(0));
    expect(written.get("exports/focus/src/main.tsx")).toContain("// second");
    await wait(200);
    expect(root?.querySelector(".ship [data-tone=\"ok\"]")?.textContent).toContain(`Wrote ${written.size} files`);
  });
});

describe("typing the project name", () => {
  const nameInput = (): HTMLInputElement => {
    const el = root?.querySelector('input[aria-label="Project name"]');
    if (!(el instanceof HTMLInputElement)) throw new Error("no name field");
    return el;
  };
  const typeName = (text: string) => act(async () => { const el = nameInput(); el.value = text; el.dispatchEvent(new Event("input", { bubbles: true })); });

  it("does not read the project list or post the title on every key, and ends on the typed name", async () => {
    const store = new Store(null);
    const setTitle = vi.fn();
    await mount({ ...draftOf("focus"), projectId: "p1" }, { store, setTitle });
    await click("Edit the page");
    await vi.waitFor(() => nameInput());
    await wait(350);
    const projects = vi.spyOn(store, "projects");
    setTitle.mockClear();
    for (let k = 0; k < 10; k++) { await typeName(`Release tracker ${k}`); await wait(30); }
    await wait(700);
    console.info("[measure] 10 name keys:", JSON.stringify({ projectReads: projects.mock.calls.length, titlePosts: setTitle.mock.calls.length }));
    expect(projects.mock.calls.length).toBeLessThanOrEqual(1);
    await vi.waitFor(() => expect(root?.querySelector('select[aria-label="Project"]')?.textContent).toContain("Release tracker 9"));
    expect(setTitle.mock.calls.length).toBeLessThanOrEqual(3);
    expect(setTitle).toHaveBeenLastCalledWith("Release tracker 9", "Builder");
  });

  it("posts a single rename at once", async () => {
    const setTitle = vi.fn();
    await mount(draftOf("focus"), { setTitle });
    await click("Edit the page");
    await vi.waitFor(() => nameInput());
    await wait(350);
    await typeName("Standup notes");
    expect(setTitle).toHaveBeenLastCalledWith("Standup notes", "Builder");
  });
});
