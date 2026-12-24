// @vitest-environment happy-dom
// The studio as a person meets it: it opens alive, every control has a name, and the buttons do what they say.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";
import { CopyButton } from "../src/ui/CopyButton";
import type { FsApi } from "../src/ui/Ship";

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); vi.restoreAllMocks(); });

const settle = async () => { await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };

function host(over: Partial<Host> = {}): Host {
  return { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, ...over };
}

/** Open the studio on one tool of the side nav (Compose is where it lands). */
async function open(over: Partial<Host> = {}, tool = "Set up your app") {
  await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(over) }), root); });
  await vi.waitFor(() => expect(root.querySelector('[role="radiogroup"]')).toBeTruthy());
  if (tool !== "Set up your app") await go(tool);
  await settle();
}
const TOOLS = ["Set up your app", "Edit the page", "Home widget", "Check before sharing", "What it can access", "Export a copy", "Code"];
/** Press a tool in the side nav. */
async function go(tool: string) {
  const b = [...root.querySelectorAll(".bd-side button")].find((x) => x.textContent?.trim().startsWith(tool));
  if (!b) throw new Error(`no ${tool} in the side nav`);
  await act(async () => { (b as HTMLElement).click(); });
  await settle();
}
/** Collect something from every tool in turn: the studio shows one at a time. */
async function sweep<T>(pick: () => T[]): Promise<T[]> {
  const all: T[] = [];
  for (const t of TOOLS) { await go(t); await vi.waitFor(() => expect(root.querySelector(".bd-body")).toBeTruthy()); await settle(); all.push(...pick()); }
  return all;
}

const name = (el: Element): string =>
  (el.getAttribute("aria-label") ?? "").trim() ||
  (el.getAttribute("aria-labelledby") ? (document.getElementById(el.getAttribute("aria-labelledby")!)?.textContent ?? "").trim() : "") ||
  ((el as HTMLElement).id ? (document.querySelector(`label[for="${(el as HTMLElement).id}"]`)?.textContent ?? "").trim() : "") ||
  (el.closest("label")?.textContent ?? "").trim() ||
  (el.textContent ?? "").trim() ||
  (el.getAttribute("title") ?? "").trim() ||
  (el.getAttribute("placeholder") ?? "").trim();

describe("first open", () => {
  it("is alive at once: a blueprint, a live manifest, a preview and no empty state", async () => {
    await open();
    expect(root.querySelectorAll('[aria-label="Template"] [role="radio"]').length).toBe(6);
    expect(root.querySelector('[role="radiogroup"][aria-label="Template"] [aria-checked="true"]')!.textContent).toContain("Focus timer and notes");
    await go("Code");
    await vi.waitFor(() => { expect(root.querySelector("textarea.code")).toBeTruthy(); expect(root.querySelector("iframe")).toBeTruthy(); });
    expect((root.querySelector("textarea.code") as HTMLTextAreaElement).value).toContain("mini.ready()");
    const frame = root.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts"); // opaque origin: the code cannot reach Builder
    expect(frame.getAttribute("srcdoc")).toContain("com.acme.focus");
    expect(root.querySelector(".mini-empty")).toBeNull();
    await go("What it can access");
    expect(root.textContent).toContain("Nothing to fix");
  });
});

describe("accessibility", () => {
  it("every button, field, switch, frame and meter has a name", async () => {
    await open();
    const seen = { n: 0 };
    const unnamed = await sweep(() => {
      const controls = [...root.querySelectorAll("button, input, textarea, select, iframe, progress, [role='switch'], [role='tab'], [role='radio']")];
      seen.n += controls.length;
      return controls.filter((el) => !name(el) && !(el.tagName === "IFRAME" && el.getAttribute("title"))).map((el) => el.outerHTML.slice(0, 120));
    });
    expect(seen.n).toBeGreaterThan(30);
    expect(unnamed).toEqual([]);
  });
  it("an icon-only button always says what it does", async () => {
    await open();
    const found = await sweep(() => [...root.querySelectorAll("button")].filter((b) => !(b.textContent ?? "").trim()).map((b) => b.getAttribute("aria-label") ?? `UNNAMED ${b.outerHTML.slice(0, 100)}`));
    expect(found.length).toBeGreaterThan(0);
    for (const label of found) expect(label).not.toMatch(/^UNNAMED/);
  });
  it("the problems and copy results are announced politely", async () => {
    await open(undefined, "What it can access");
    expect(root.querySelector('.pb-sum[aria-live="polite"]')).toBeTruthy();
    const copies = await sweep(() => [...root.querySelectorAll('.sr[role="status"][aria-live="polite"]')]);
    expect(copies.length).toBeGreaterThan(0);
  });
  it("switches and radios are real controls with a state", async () => {
    await open();
    const states = await sweep(() => [...root.querySelectorAll('[role="switch"], [role="radio"]')].map((c) => c.getAttribute("aria-checked")));
    expect(states.length).toBeGreaterThan(6);
    for (const st of states) expect(["true", "false"]).toContain(st);
  });
  it("arrow keys move between blueprints", async () => {
    await open();
    const group = root.querySelector('[role="radiogroup"]')!;
    await act(async () => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await settle();
    expect(root.querySelector('[role="radio"][aria-checked="true"]')!.textContent).toContain("Saved snippets");
    await go("Code");
    await vi.waitFor(() => expect(root.querySelector("textarea.code")).toBeTruthy());
    expect((root.querySelector("textarea.code") as HTMLTextAreaElement).value).toContain("quick.copy.v1");
  });
});

describe("the studio at work", () => {
  it("warns live about dev.mini.* and fixes it in one click", async () => {
    await open();
    const field = [...root.querySelectorAll("input")].find((i) => i.value === "com.acme.focus")!;
    expect(field).toBeTruthy();
    await act(async () => { field.value = "dev.mini.focus"; field.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    expect(root.querySelector('[data-tone="warn"]')!.textContent).toContain("dev.mini.* belongs to Mini");
    expect(root.textContent).toContain("Reserved");
    const use = [...root.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === "Use com.acme.focus as the app id")!;
    await act(async () => { use.click(); });
    await settle();
    expect(root.querySelector('[data-tone="warn"]')).toBeNull();
    expect([...root.querySelectorAll("input")].some((i) => i.value === "com.acme.focus")).toBe(true);
  });

  it("shows the install review sentence for what is ticked", async () => {
    await open();
    expect(root.querySelector(".review")!.textContent).toContain("Granted without a prompt");
    const sw = [...root.querySelectorAll('[role="switch"]')].find((s) => s.getAttribute("aria-label") === "Ask for Files (read)")!;
    // The row leads with the plain name; the id is small and muted after it.
    const row = sw.closest("li.bd-cap")!;
    expect(row.querySelector("b")!.textContent).toBe("Files (read)");
    expect(row.querySelector(".bd-cap-title .muted.mono")!.textContent).toBe("host.fs");
    await act(async () => { (sw as HTMLElement).click(); });
    await settle();
    expect(root.querySelector(".review")!.textContent).toContain("Read files in this workspace’s folder");
    // and the problems list notices the new request is unused
    await go("What it can access");
    expect(root.querySelector(".problems")!.textContent).toContain("Files (read) is asked for but the code never uses it");
  });

  it("blocks export on an error and offers the fix", async () => {
    await open();
    const sw = [...root.querySelectorAll('[role="switch"]')].find((s) => s.getAttribute("aria-label") === "Ask for Notifications")!;
    await act(async () => { (sw as HTMLElement).click(); });
    await settle();
    await go("Export a copy");
    const dl = () => [...root.querySelectorAll(".ship button")].find((b) => b.textContent?.includes("Download .zip")) as HTMLButtonElement;
    await vi.waitFor(() => expect(dl()).toBeTruthy());
    expect(dl().disabled).toBe(true);
    await go("What it can access");
    expect(root.querySelector(".pb-sum")!.textContent).toContain("to fix");
    const fix = [...root.querySelectorAll(".issue button")].find((b) => b.getAttribute("aria-label") === "Fix: Ask for Notifications")!;
    await act(async () => { (fix as HTMLElement).click(); });
    await settle();
    await go("Export a copy");
    await vi.waitFor(() => expect(dl()).toBeTruthy());
    expect(dl().disabled).toBe(false);
  });

  it("keeps the person's edits in the draft and resets a file in two presses", async () => {
    await open(undefined, "Code");
    await vi.waitFor(() => expect(root.querySelector("textarea.code")).toBeTruthy());
    const ta = root.querySelector("textarea.code") as HTMLTextAreaElement;
    await act(async () => { ta.value = "// changed"; ta.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    const reset = () => [...root.querySelectorAll(".ed-bar button")].find((b) => /reset/i.test(b.getAttribute("aria-label") ?? ""))! as HTMLButtonElement;
    expect(reset().disabled).toBe(false);
    await act(async () => { reset().click(); });
    expect(reset().textContent).toContain("Press again");
    expect((root.querySelector("textarea.code") as HTMLTextAreaElement).value).toBe("// changed");
    await act(async () => { reset().click(); });
    await settle();
    expect((root.querySelector("textarea.code") as HTMLTextAreaElement).value).toContain("mini.ready()");
  });
});

describe("export", () => {
  const fakeFs = (existing = false) => {
    const written = new Map<string, string>();
    const api: FsApi = {
      // The real host resolves a missing path with { exists: false }; it does not reject.
      stat: async (p) => ({ exists: existing && p.endsWith("manifest.json") }),
      mkdir: async () => {},
      write: async (p, c) => { written.set(p, c); },
    };
    return { api, written };
  };
  const press = async (label: string) => {
    const b = [...root.querySelectorAll(".ship button")].find((x) => x.textContent?.includes(label))!;
    await act(async () => { (b as HTMLElement).click(); });
    await settle();
  };

  it("writes the whole folder with host.fs when it is granted", async () => {
    const { api, written } = fakeFs();
    await open({ fs: api, fsState: Promise.resolve("ready") }, "Export a copy");
    expect(root.querySelector("#folder")).toBeTruthy();
    await press("Write to workspace");
    expect([...written.keys()].sort()).toEqual(["exports/focus/README.md", "exports/focus/icon.svg", "exports/focus/index.html", "exports/focus/manifest.json", "exports/focus/package.json", "exports/focus/src/main.tsx", "exports/focus/src/styles.css", "exports/focus/src/worker.ts", "exports/focus/tsconfig.json", "exports/focus/vite.config.ts"]);
    expect(JSON.parse(written.get("exports/focus/manifest.json")!).id).toBe("com.acme.focus");
    expect(root.querySelector(".ship [data-tone=\"ok\"]")!.textContent).toContain("Wrote 10 files to exports/focus/");
  });

  it("asks before it replaces a folder that already has an app", async () => {
    const { api, written } = fakeFs(true);
    await open({ fs: api, fsState: Promise.resolve("ready") }, "Export a copy");
    await press("Write to workspace");
    expect(written.size).toBe(0);
    expect(root.querySelector('.ship [data-tone="warn"]')!.textContent).toContain("already has a manifest.json");
    await press("Replace the files");
    expect(written.size).toBe(10);
  });

  it("offers a download and a copy of every file when files are not granted", async () => {
    await open({ fsState: Promise.resolve("denied") }, "Export a copy");
    expect(root.querySelector("#folder")).toBeNull();
    expect(root.querySelector(".ship")!.textContent).toContain("not given access to your files");
    const create = vi.fn(() => "blob:x");
    (URL as any).createObjectURL = create; (URL as any).revokeObjectURL = () => {};
    await press("Download .zip");
    expect(create).toHaveBeenCalledOnce();
    const blob = (create.mock.calls[0] as unknown as [Blob])[0];
    expect(blob.type).toBe("application/zip");
    expect(blob.size).toBeGreaterThan(5000);
  });
});

describe("Copy and Copied", () => {
  it("swaps in place: same button, both labels always laid out, one announcement", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await act(async () => { render(h(CopyButton, { text: () => "hello", label: "Copy greeting" }), root); });
    const btn = root.querySelector("button")!;
    const state = () => [...btn.querySelectorAll(".swap")].map((s) => s.getAttribute("data-on"));
    expect(state()).toEqual(["true", "false", "false"]);
    expect(btn.getAttribute("aria-label")).toBe("Copy greeting");
    const before = btn.outerHTML.length;
    await act(async () => { btn.click(); });
    await settle();
    expect(writeText).toHaveBeenCalledWith("hello");
    expect(state()).toEqual(["false", "true", "false"]);
    expect(btn.querySelectorAll(".swap").length).toBe(3); // nothing was added or removed: no layout shift
    expect(root.querySelector(".sr")!.textContent).toBe("Copied");
    expect(btn.outerHTML.length).toBe(before);
  });
  it("says so when the clipboard refuses", async () => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => { throw new Error("no"); } }, configurable: true });
    (document as any).execCommand = () => false;
    await act(async () => { render(h(CopyButton, { text: () => "x", label: "Copy x" }), root); });
    await act(async () => { root.querySelector("button")!.click(); });
    await settle();
    expect(root.querySelector(".sr")!.textContent).toBe("Could not copy");
  });
});

describe("the side nav", () => {
  it("says the version the person knows for an app made in the chat, not the package's own", async () => {
    const page = (n: string) => `<!doctype html><html lang="en"><head><title>T</title></head><body><h1>${n}</h1></body></html>`;
    let app = await commit(undefined, { html: page("One"), header: { name: "Tally", description: "", icon: "check", permissions: [] }, ask: "A tally", status: "done", at: 1 });
    app = await commit(app, { html: page("Two"), ask: "Call it two", status: "done", at: 2 });
    await act(async () => { render(h(App, { initial: { ...withApp(draftOf("focus"), app) }, host: host(), forceOpen: "code" }), root); });
    await settle();
    expect(root.querySelector(".bd-me")?.textContent).toBe("DraftVersion 2");
  });

  it("names the app and its package, and lists every tool as a button that says which one is open", async () => {
    await open();
    const nav = root.querySelector('nav[aria-label="Builder tools"]')!;
    expect(nav).toBeTruthy();
    expect(nav.querySelector(".bd-org")!.textContent).toContain(draftOf("focus").name);
    expect(nav.querySelector(".bd-me")!.textContent).toBe(`DraftVersion ${draftOf("focus").version}`);
    expect(nav.querySelector(".bd-me")?.getAttribute("title")).toContain(draftOf("focus").id);
    const items = [...nav.querySelectorAll("button")].map((b) => b.textContent?.trim().replace(/\d+$/, ""));
    expect(items).toEqual(TOOLS);
    expect(nav.querySelector(".bd-side-cap")?.textContent).toBe("For developers");
    expect([...nav.querySelectorAll("[aria-current]")].map((b) => b.textContent?.trim())).toEqual(["Set up your app"]);
    expect(root.querySelector(".bd-title")!.textContent).toBe("Set up your app");
    await go("Export a copy");
    expect([...nav.querySelectorAll("[aria-current]")].map((b) => b.textContent?.trim())).toEqual(["Export a copy"]);
    expect(root.querySelector(".bd-title")!.textContent).toBe("Export a copy");
  });
  it("shows the number of problems on What it can access and says it to a screen reader", async () => {
    await open();
    const sw = [...root.querySelectorAll('[role="switch"]')].find((s) => s.getAttribute("aria-label") === "Ask for Notifications")!;
    await act(async () => { (sw as HTMLElement).click(); });
    await settle();
    const problems = [...root.querySelectorAll(".bd-side button")].find((b) => b.textContent?.startsWith("What it can access"))!;
    expect(problems.querySelector(".badge-n")!.textContent).toMatch(/^\d+$/);
    expect(problems.getAttribute("aria-label")).toMatch(/^What it can access, \d+ problems?$/);
  });
  it("shows the bot page once the app has a bot, and folds what only a published package needs", async () => {
    await act(async () => { render(h(App, { initial: draftOf("botpack"), host: host() }), root); });
    await settle();
    expect([...root.querySelectorAll(".bd-side button")].map((b) => b.textContent?.trim())).toContain("Try the bot");
    const technical = [...root.querySelectorAll("details")].find((d) => d.querySelector("summary")?.textContent === "Technical details")!;
    expect(technical.open).toBe(false);
    expect([...technical.querySelectorAll("label")].map((l) => l.textContent)).toEqual(expect.arrayContaining(["App id", "Version", "Publisher id", "Publisher name"]));
  });
  it("has no top section switcher and no columns any more", async () => {
    await open();
    expect(root.querySelector(".panes, .bd-top, .cols")).toBeNull();
  });
  it("puts the code beside its preview on the Code tool", async () => {
    await open(undefined, "Code");
    await vi.waitFor(() => { expect(root.querySelector(".bd-split textarea.code")).toBeTruthy(); expect(root.querySelector(".bd-split iframe")).toBeTruthy(); });
  });
});

describe("in Mini's shell", () => {
  it("reports the app being built as the title and marks the window as embedded", async () => {
    const setTitle = vi.fn();
    await open({ embedded: true, setTitle });
    expect(root.querySelector(".bd.embedded")).toBeTruthy();
    expect(setTitle).toHaveBeenLastCalledWith(draftOf("focus").name || expect.any(String), "Builder");
  });
});


describe("Compose layout (screens/38-builder.html)", () => {
  it("is three columns: choices, the live preview, what it can access, then Export a copy…", async () => {
    await open();
    const cols = [...root.querySelectorAll('section[aria-label="Set up your app"] > .bd-col')];
    expect(cols).toHaveLength(3);
    const caps = (c: Element) => [...c.querySelectorAll(":scope > .panel > h2.cap-t, :scope > .panel > .ph > h2.cap-t")].map((x) => x.textContent);
    expect(caps(cols[0]!)).toEqual(["Template", "App", "Where it shows up"]);
    expect(caps(cols[1]!)).toEqual(["Preview"]);
    expect(caps(cols[2]!)).toEqual(["What it can access"]);
    await vi.waitFor(() => expect(cols[1]!.querySelector("iframe, .pv, [role=tablist]")).toBeTruthy());
    expect(cols[1]!.querySelector(".bd-ver")!.textContent).toBe(`${draftOf("focus").version} · draft`);
  });
  it("Export a copy… leads to its page", async () => {
    await open();
    const pub = [...root.querySelectorAll('section[aria-label="Set up your app"] .bd-col:last-child button')].find((b) => b.textContent === "Export a copy…") as HTMLElement;
    expect(pub).toBeTruthy();
    await act(async () => { pub.click(); });
    await settle();
    expect(root.querySelector(".bd-title")!.textContent).toBe("Export a copy");
  });
});
