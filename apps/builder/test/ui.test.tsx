// @vitest-environment happy-dom
// The studio as a person meets it: it opens alive, every control has a name, and the buttons do what they say.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

async function open(over: Partial<Host> = {}) {
  await act(async () => { render(h(App, { initial: draftOf("focus"), host: host(over) }), root); });
  const codeBtn = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Code / Advanced");
  if (codeBtn) await act(async () => { codeBtn.click(); });
  await vi.waitFor(() => {
    expect(root.querySelector("textarea.code")).toBeTruthy();
    expect(root.querySelector("iframe")).toBeTruthy();
    expect(root.querySelector(".ship")).toBeTruthy();
    expect(root.querySelector('[role="radiogroup"]')).toBeTruthy();
  });
  await settle();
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
    expect(root.querySelector('[role="radiogroup"]')).toBeTruthy();
    expect(root.querySelectorAll('[role="radio"]').length).toBe(6);
    expect(root.querySelector('[role="radio"][aria-checked="true"]')!.textContent).toContain("Focus timer and notes");
    expect((root.querySelector("textarea.code") as HTMLTextAreaElement).value).toContain("mini.ready()");
    const frame = root.querySelector("iframe")!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts"); // opaque origin: the code cannot reach Builder
    expect(frame.getAttribute("srcdoc")).toContain("com.acme.focus");
    expect(root.textContent).toContain("Valid manifest");
    expect(root.querySelector(".mini-empty")).toBeNull();
  });
});

describe("accessibility", () => {
  it("every button, field, switch, frame and meter has a name", async () => {
    await open();
    const controls = root.querySelectorAll("button, input, textarea, select, iframe, progress, [role='switch'], [role='tab'], [role='radio']");
    expect(controls.length).toBeGreaterThan(30);
    const unnamed = [...controls].filter((el) => !name(el) && !(el.tagName === "IFRAME" && el.getAttribute("title"))).map((el) => el.outerHTML.slice(0, 120));
    expect(unnamed).toEqual([]);
  });
  it("an icon-only button always says what it does", async () => {
    await open();
    const iconOnly = [...root.querySelectorAll("button")].filter((b) => !(b.textContent ?? "").trim());
    expect(iconOnly.length).toBeGreaterThan(0);
    for (const b of iconOnly) expect(b.getAttribute("aria-label"), b.outerHTML.slice(0, 100)).toBeTruthy();
  });
  it("the problems and copy results are announced politely", async () => {
    await open();
    expect(root.querySelector('.pb-sum[aria-live="polite"]')).toBeTruthy();
    expect(root.querySelector('.sr[role="status"][aria-live="polite"]')).toBeTruthy();
  });
  it("switches and radios are real controls with a state", async () => {
    await open();
    for (const s of root.querySelectorAll('[role="switch"]')) expect(["true", "false"]).toContain(s.getAttribute("aria-checked"));
    for (const r of root.querySelectorAll('[role="radio"]')) expect(["true", "false"]).toContain(r.getAttribute("aria-checked"));
  });
  it("arrow keys move between blueprints", async () => {
    await open();
    const group = root.querySelector('[role="radiogroup"]')!;
    await act(async () => { group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await settle();
    expect(root.querySelector('[role="radio"][aria-checked="true"]')!.textContent).toContain("Quick command");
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
    const sw = [...root.querySelectorAll('[role="switch"]')].find((s) => s.getAttribute("aria-label") === "Ask for host.fs")!;
    await act(async () => { (sw as HTMLElement).click(); });
    await settle();
    expect(root.querySelector(".review")!.textContent).toContain("Read files in ${workspace}");
    // and the problems list notices the new request is unused
    expect(root.querySelector(".problems")!.textContent).toContain("host.fs is asked for but the code never uses it");
  });

  it("blocks export on an error and offers the fix", async () => {
    await open();
    const sw = [...root.querySelectorAll('[role="switch"]')].find((s) => s.getAttribute("aria-label") === "Ask for notify")!;
    await act(async () => { (sw as HTMLElement).click(); });
    await settle();
    expect(root.querySelector(".pb-sum")!.textContent).toContain("to fix");
    const dl = [...root.querySelectorAll(".ship button")].find((b) => b.textContent?.includes("Download .zip"))!;
    expect((dl as HTMLButtonElement).disabled).toBe(true);
    const fix = [...root.querySelectorAll(".issue button")].find((b) => b.getAttribute("aria-label") === "Fix: Ask for notify")!;
    await act(async () => { (fix as HTMLElement).click(); });
    await settle();
    expect((dl as HTMLButtonElement).disabled).toBe(false);
  });

  it("keeps the person's edits in the draft and resets a file in two presses", async () => {
    await open();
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
    await open({ fs: api, fsState: Promise.resolve("ready") });
    expect(root.querySelector("#folder")).toBeTruthy();
    await press("Write to workspace");
    expect([...written.keys()].sort()).toEqual(["exports/focus/README.md", "exports/focus/icon.svg", "exports/focus/index.html", "exports/focus/manifest.json", "exports/focus/package.json", "exports/focus/src/main.tsx", "exports/focus/src/styles.css", "exports/focus/src/worker.ts", "exports/focus/tsconfig.json", "exports/focus/vite.config.ts"]);
    expect(JSON.parse(written.get("exports/focus/manifest.json")!).id).toBe("com.acme.focus");
    expect(root.querySelector(".ship [data-tone=\"ok\"]")!.textContent).toContain("Wrote 10 files to exports/focus/");
  });

  it("asks before it replaces a folder that already has an app", async () => {
    const { api, written } = fakeFs(true);
    await open({ fs: api, fsState: Promise.resolve("ready") });
    await press("Write to workspace");
    expect(written.size).toBe(0);
    expect(root.querySelector('.ship [data-tone="warn"]')!.textContent).toContain("already has a manifest.json");
    await press("Replace the files");
    expect(written.size).toBe(10);
  });

  it("offers a download and a copy of every file when files are not granted", async () => {
    await open({ fsState: Promise.resolve("denied") });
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

describe("in Mini's shell", () => {
  it("drops the Builder brand the shell already shows and reports the app being built as the title", async () => {
    const setTitle = vi.fn();
    await open({ embedded: true, setTitle });
    expect(root.querySelector(".brand")).toBeNull();
    expect(root.querySelector(".bd.embedded")).toBeTruthy();
    expect(setTitle).toHaveBeenLastCalledWith(draftOf("focus").name || expect.any(String), "Builder");
  });
  it("keeps the brand in a standalone tab", async () => {
    await open();
    expect(root.querySelector(".brand h1")?.textContent).toBe("Builder");
  });
});
