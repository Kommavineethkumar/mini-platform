// @vitest-environment happy-dom
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { Coder } from "../src/ui/Coder";
import { indexedSymbols } from "../src/ui/codeIndex";
import { requestNav } from "../src/ui/nav";
import { makeProps, memoryWorkspace, wait } from "./surface-fixtures";
import { click, key, menuItem, mount, must, settle } from "./ui-helpers";

let current: ReturnType<typeof mount> | undefined;
afterEach(() => current?.unmount());

const FILES = {
  "src/a.ts": 'import { beta } from "./b";\nexport function alpha() {\n  return beta;\n}\n',
  "src/b.ts": "export const beta = 1;\n",
  "README.md": "# Title\n",
  "big.txt": "x".repeat(600 * 1024),
  "node_modules/skip/index.js": "1",
};
const LOG = ["a".repeat(40), "Ada", "1700000000", "First commit"].join("\x1f");

async function open(files: Record<string, string> = FILES, git = { code: 0 as number | null, stdout: LOG, stderr: "" }, show?: Parameters<typeof requestNav>[0], gitAvailable = true) {
  if (show) requestNav(show);
  const ws = memoryWorkspace(files, git, gitAvailable);
  const t = makeProps({ workspace: ws });
  current = mount(<Coder {...t.props} />);
  await settle();
  return { ...t, ws, ui: current };
}
const item = (ui: NonNullable<typeof current>, name: string) => ui.qa('[role="treeitem"]').find((n) => n.textContent === name)!;
const tab = (ui: NonNullable<typeof current>, name: string) => ui.qa('[role="tab"]').find((n) => n.textContent === name)!;
const more = (ui: NonNullable<typeof current>) => ui.q('.sf-toolbar button[aria-label="More"]');

describe("Coder", () => {
  it("says so when there is no workspace folder", async () => {
    current = mount(<Coder {...makeProps().props} />);
    await settle();
    expect(current.host.textContent).toContain("No workspace folder available.");
  });

  it("shows a lazy tree that skips build folders, with tree roles and levels", async () => {
    const t = await open();
    const names = t.ui.qa('[role="treeitem"]').map((n) => n.textContent);
    expect(names).toEqual(["src", "big.txt", "README.md"]);
    expect(t.ws.reads).toEqual([]);
    expect(item(t.ui, "src").getAttribute("aria-expanded")).toBe("false");
    await click(item(t.ui, "src"));
    await settle();
    expect(item(t.ui, "src").getAttribute("aria-expanded")).toBe("true");
    expect(item(t.ui, "a.ts").getAttribute("aria-level")).toBe("2");
  });

  it("moves with arrows (roving tabindex) and opens with Enter", async () => {
    const t = await open();
    expect(t.ui.qa('[role="treeitem"]').map((n) => n.tabIndex)).toEqual([0, -1, -1]);
    const src = item(t.ui, "src");
    src.focus();
    await key(src, "ArrowRight");
    await settle();
    expect(item(t.ui, "src").getAttribute("aria-expanded")).toBe("true");
    await key(src, "ArrowDown");
    expect(document.activeElement).toBe(item(t.ui, "a.ts"));
    await key(item(t.ui, "a.ts"), "Enter");
    await settle();
    expect(t.ui.q(".mo-code")?.textContent ?? t.ui.host.textContent).toContain("export function alpha");
  });

  it("reads a file, shows its source and fills the symbol index", async () => {
    const t = await open(FILES, undefined, { surface: "code", path: "src/a.ts", line: 2 });
    expect(t.ws.reads).toContain("src/a.ts");
    expect(t.ui.host.textContent).toContain("export function alpha");
    expect(indexedSymbols().some((s) => s.path === "src/a.ts" && s.sym.name === "alpha")).toBe(true);
    expect(item(t.ui, "a.ts").getAttribute("aria-selected")).toBe("true");
  });

  it("cuts a file over 512 KB and says so", async () => {
    const t = await open();
    await click(item(t.ui, "big.txt"));
    await settle();
    expect(t.ui.host.textContent).toContain("Showing the first 512 KB of this file.");
  });

  it("explains an unreadable file", async () => {
    const t = await open({ "gone.ts": "x" });
    t.ws.read = async () => { throw new Error("denied"); };
    await click(item(t.ui, "gone.ts"));
    await settle();
    expect(t.ui.q('[role="alert"]')!.textContent).toContain("Could not read gone.ts.");
  });

  it("lists the outline and marks the chosen line", async () => {
    const t = await open();
    await click(item(t.ui, "README.md"));
    await settle();
    await click(item(t.ui, "src"));
    await settle();
    await click(item(t.ui, "a.ts"));
    await settle();
    await click(tab(t.ui, "Outline"));
    const options = t.ui.qa('[aria-label="Outline"] [role="option"]');
    expect(options.map((o) => o.textContent).join(" ")).toContain("function alpha");
    await click(options[0]);
    expect(t.ui.q('[aria-label="Outline"] [aria-current="true"]')).not.toBeNull();
  });

  it("builds the import graph with progress, reading at most six files at once", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 20; i++) files[`m${i}.ts`] = i ? `import "./m${i - 1}";` : "export {}";
    const t = await open(files);
    let live = 0, peak = 0;
    const read = t.ws.read;
    t.ws.read = async (p) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 2)); live--; return read(p); };
    await click(tab(t.ui, "Imports"));
    await click(t.ui.byText("button", "Scan imports"));
    await wait(80);
    expect(peak).toBeLessThanOrEqual(6);
    expect(peak).toBeGreaterThan(1);
    expect(t.ui.host.textContent).toContain("20 files, 19 imports.");
    expect(t.ui.q('[aria-label="Imports"] [role="tab"]')).not.toBeNull();
  });

  it("can cancel a scan", async () => {
    const files: Record<string, string> = {};
    for (let i = 0; i < 30; i++) files[`m${i}.ts`] = "export {}";
    const t = await open(files);
    const read = t.ws.read;
    t.ws.read = async (p) => { await new Promise((r) => setTimeout(r, 5)); return read(p); };
    await click(tab(t.ui, "Imports"));
    await click(t.ui.byText("button", "Scan imports"));
    await wait(10);
    await click(t.ui.byText("button", "Cancel"));
    await wait(60);
    expect(t.ui.byText("button", "Scan imports")).toBeDefined();
    expect(t.ui.host.textContent).not.toContain("30 files");
  });

  it("shows git history as a table, and git's own message when it fails", async () => {
    const t = await open();
    await click(tab(t.ui, "History"));
    await settle();
    expect(t.ui.q('[aria-label="History"] table')!.textContent).toContain("First commit");
    t.ui.unmount();
    const failing = await open(FILES, { code: 128, stdout: "", stderr: "fatal: not a git repository" });
    await click(tab(failing.ui, "History"));
    await settle();
    expect(failing.ui.q('[aria-label="History"] [role="alert"]')!.textContent).toContain("fatal: not a git repository");
  });

  it("hides the History tab while the host cannot read git safely", async () => {
    const t = await open(FILES, undefined, undefined, false);
    expect(t.ui.qa('[role="tab"]').map((n) => n.textContent)).not.toContain("History");
    expect(t.ui.q('[aria-label="History"]')).toBeNull();
  });

  it("finds symbols in the files already read", async () => {
    const t = await open(FILES, undefined, { surface: "code", path: "src/b.ts" });
    const input = t.ui.q('input[placeholder="Find a symbol"]') as HTMLInputElement;
    act(() => { input.value = "beta"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await wait(200);
    expect(t.ui.q('section[aria-label="Symbols found"]')!.textContent).toContain("src/b.ts:1");
  });

  it("inspects the file, copies its path and opens it in Play", async () => {
    const t = await open(FILES, undefined, { surface: "code", path: "src/a.ts" });
    await click(t.ui.byText("button", "Inspect file"));
    expect(t.inspect).toHaveBeenCalledWith(expect.objectContaining({ path: "src/a.ts", language: "typescript", lines: 4 }), "src/a.ts");
    await click(more(t.ui));
    await click(menuItem("Copy path"));
    expect(t.services.copy).toHaveBeenCalledWith("src/a.ts");
    await click(more(t.ui));
    await click(menuItem("Open in Play"));
    expect(t.openInPlay).toHaveBeenCalledWith('await fs.read("src/a.ts")');
  });

  it("draws a size map of the files", async () => {
    const t = await open();
    await click(more(t.ui));
    await click(menuItem("Size map"));
    await settle();
    expect(t.ui.q('[aria-label="Files"][role="tabpanel"] svg')).not.toBeNull();
  });

  it("picking a file turns the size map off", async () => {
    const t = await open();
    await click(more(t.ui));
    await click(menuItem("Size map"));
    await settle();
    expect(t.ui.q(".sf-viewer svg")).not.toBeNull();
    await click(item(t.ui, "README.md"));
    await settle();
    expect(t.ui.q(".sf-viewer svg")).toBeNull();
    expect(must(t.ui.q(".sf-viewer")).textContent).toContain("# Title");
  });

  it("the toolbar shows no file actions until a file is open", async () => {
    const t = await open();
    const toolbar = () => must(t.ui.q(".sf-toolbar"));
    expect(t.ui.byText("button", "Inspect file")).toBeUndefined();
    expect(toolbar().querySelectorAll("button:disabled")).toHaveLength(0);
    await click(more(t.ui));
    expect(menuItem("Size map")).not.toBeUndefined();
    expect(menuItem("Copy path")).toBeUndefined();
    await click(tab(t.ui, "Imports"));
    expect(t.ui.byText("button", "Inspect file")).toBeUndefined();
    expect(more(t.ui)).toBeNull();
    expect(t.ui.qa(".btn.primary").map((b) => b.textContent)).toEqual(["Scan imports"]);
  });
});
