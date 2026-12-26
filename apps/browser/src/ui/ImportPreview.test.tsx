// @vitest-environment happy-dom
// ONB-18: the folder tree of a bookmarks file before anything is stored, and the import of only the folders left ticked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("../shell", () => ({ occlude: vi.fn(() => () => {}) }));

const { ImportPreviewDialog, ImportTabsDialog, importChoiceLine, importPreviewLine, matchFolderRows } = await import("./ImportPreview");
const { parseTabFile } = await import("../core/tabImport");
const { LOOSE_KEY, flattenImportTree, importFolderTree, parseBookmarkHtml, selectImport } = await import("../core/bookmarkImport");

const FILE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<DL><p>
  <DT><H3 PERSONAL_TOOLBAR_FOLDER="true">Bookmarks bar</H3>
  <DL><p>
    <DT><A HREF="https://github.com/">GitHub</A>
    <DT><H3>Work</H3>
    <DL><p>
      <DT><A HREF="https://linear.app/team">Linear</A>
      <DT><H3>Deep</H3>
      <DL><p>
        <DT><A HREF="https://deep.example/a">Deep A</A>
        <DT><A HREF="https://deep.example/b">Deep B</A>
      </DL><p>
    </DL><p>
  </DL><p>
  <DT><H3>Recipes</H3>
  <DL><p>
    <DT><A HREF="https://cooking.example/bread">Bread</A>
    <DT><A HREF="javascript:void(0)">Bookmarklet</A>
  </DL><p>
  <DT><A HREF="https://loose.example/">Loose</A>
</DL><p>`;
const all = (existing: string[] = []) => parseBookmarkHtml(FILE, { existing, max: Number.POSITIVE_INFINITY });
const SEP = "\u001f";
/** `v`, or a failed test when it is missing. */
const must = <T,>(v: T | undefined | null, what = "value"): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

describe("bookmark files with quoted delimiters", () => {
  it("keeps the URL, title, folder and following link when quoted attributes contain >", () => {
    const file = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
      <DL><p>
        <DT><H3 DESCRIPTION="score > 5">Reports</H3>
        <DL><p>
          <DT><A HREF="https://example.test/?score=>5">Matching reports</A>
          <DT><A INFO='score > 10' HREF="https://example.test/daily">Daily reports</A>
        </DL><p>
        <DT><A HREF=https://example.test/other>Other reports</A>
      </DL><p>`;
    const parsed = parseBookmarkHtml(file);
    expect(parsed.items.map(({ title, url, folder }) => [title, url, folder])).toEqual([
      ["Matching reports", "https://example.test/?score=%3E5", "Reports"],
      ["Daily reports", "https://example.test/daily", "Reports"],
      ["Other reports", "https://example.test/other", null],
    ]);
    expect(parsed.folders).toEqual(["Reports"]);
    expect(parsed.skipped.unsafe).toBe(0);
  });
});

describe("importFolderTree", () => {
  it("is the file's folders in order, containers included, with new bookmarks counted here and below", () => {
    const t = importFolderTree(all());
    const rows = flattenImportTree(t.folders).map((r) => [r.name, r.depth, r.count, r.total]);
    expect(rows).toEqual([["Bookmarks bar", 0, 1, 4], ["Work", 1, 1, 3], ["Deep", 2, 2, 2], ["Recipes", 0, 1, 1]]);
    expect(t.loose).toBe(1);
  });

  it("counts only bookmarks not already stored, and drops folders left with none", () => {
    const t = importFolderTree(all(["https://cooking.example/bread", "https://deep.example/a"]));
    expect(flattenImportTree(t.folders).map((r) => [r.name, r.total])).toEqual([["Bookmarks bar", 3], ["Work", 2], ["Deep", 1]]);
  });
});

describe("selectImport", () => {
  it("leaves out an unticked folder with everything inside it, and rebuilds the folder list", () => {
    const imp = all();
    const r = selectImport(imp, new Set([`Bookmarks bar${SEP}Work`]));
    expect(r.items.map((x) => x.title)).toEqual(["GitHub", "Bread", "Loose"]);
    expect(r.folders).toEqual(["Recipes"]);
  });

  it("leaves out bookmarks in no folder when that row is unticked", () => {
    expect(selectImport(all(), new Set([LOOSE_KEY])).items.map((x) => x.title)).not.toContain("Loose");
  });

  it("caps what is left, so unticking a big folder makes room for the rest", () => {
    const imp = all();
    const capped = selectImport(imp, new Set(), 3);
    expect(capped.items.length).toBe(3);
    expect(capped.skipped.overCap).toBe(3);
    const room = selectImport(imp, new Set(["Bookmarks bar"]), 3);
    expect(room.items.map((x) => x.title)).toEqual(["Bread", "Loose"]);
    expect(room.skipped.overCap).toBe(0);
  });
});

describe("the preview's words", () => {
  it("says what is new, what is here already and what is left out", () => {
    expect(importPreviewLine(all(["https://github.com"]))).toBe("5 new bookmarks · 1 already here · 1 not web addresses, left out");
    expect(importChoiceLine(selectImport(all(), new Set()))).toBe("Imports 6 bookmarks");
    expect(importChoiceLine(selectImport(all(), new Set(), 2))).toBe("Imports 2 bookmarks (the first 1,000; untick folders to choose which)");
    expect(importChoiceLine(selectImport(all(), new Set(["Bookmarks bar", "Recipes", LOOSE_KEY])))).toBe("Nothing ticked");
  });
});

describe("ImportPreviewDialog", () => {
  let root: HTMLElement;
  const onImport = vi.fn();
  const onClose = vi.fn();
  const dialog = () => root.querySelector<HTMLElement>('[role="dialog"]');
  const box = (name: string) => must([...root.querySelectorAll<HTMLLabelElement>("label.mini-check")].find((l) => l.textContent?.startsWith(`${name} `))?.querySelector("input"), name);
  const button = (text: string) => must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text), text);
  const untick = async (name: string) => { await act(async () => { box(name).click(); }); };
  beforeEach(async () => {
    onImport.mockReset(); onClose.mockReset();
    root = document.createElement("div"); document.body.appendChild(root);
    await act(async () => { render(h(ImportPreviewDialog, { file: "bookmarks.html", imp: all(), onImport, onClose }), root); });
  });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  it("shows every folder ticked with its count, and the file's name", () => {
    expect(dialog()?.getAttribute("aria-label")).toBe("Import from “bookmarks.html”");
    const rows = [...root.querySelectorAll(".imp-tree label")].map((l) => l.textContent);
    expect(rows).toEqual(["Bookmarks bar 4", "Work 3", "Deep 2", "Recipes 1", "Not in a folder 1"]);
    expect([...root.querySelectorAll<HTMLInputElement>(".imp-tree input")].every((i) => i.checked)).toBe(true);
    expect(root.querySelector(".imp-choice")?.textContent).toBe("Imports 6 bookmarks");
  });

  it("one press unticks every folder, and the next ticks them again", async () => {
    await act(async () => { button("Untick all").click(); });
    expect(root.querySelector(".imp-choice")?.textContent).toBe("Nothing ticked");
    await act(async () => { button("Tick all").click(); });
    expect(root.querySelector(".imp-choice")?.textContent).toBe("Imports 6 bookmarks");
  });

  it("unticking a folder leaves out its subfolders too, and Import brings in only what is ticked", async () => {
    await untick("Work");
    expect(box("Deep").checked).toBe(false);
    expect(box("Deep").disabled).toBe(true);
    expect(root.querySelector(".imp-choice")?.textContent).toBe("Imports 3 bookmarks");
    await act(async () => { button("Import").click(); });
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onImport.mock.calls[0]?.[0].items.map((x: { title: string }) => x.title)).toEqual(["GitHub", "Bread", "Loose"]);
  });

  it("shows which checked parent folders contain excluded bookmarks", async () => {
    const row = (name: string) => box(name).closest("label")?.textContent;
    await untick("Deep");
    expect(box("Work").checked).toBe(true);
    expect(row("Work")).toBe("Work 1 of 3 selected");
    expect(row("Bookmarks bar")).toBe("Bookmarks bar 2 of 4 selected");
    expect(row("Recipes")).toBe("Recipes 1");
    expect(root.querySelector(".imp-choice")?.textContent).toBe("Imports 4 bookmarks");

    await untick("Work");
    expect(row("Bookmarks bar")).toBe("Bookmarks bar 1 of 4 selected");
    expect(box("Deep").disabled).toBe(true);
    await untick("Work");
    expect(row("Work")).toBe("Work 1 of 3 selected");
    expect(box("Deep").checked).toBe(false);

    await untick("Deep");
    expect(row("Work")).toBe("Work 3");
    expect(row("Bookmarks bar")).toBe("Bookmarks bar 4");
    expect(root.querySelector(".imp-choice")?.textContent).toBe("Imports 6 bookmarks");
    expect(onImport).not.toHaveBeenCalled();
  });

  it.each([true, false])("does not change a subfolder’s existing choice after its parent was unticked before repaint (included=%s)", async included => {
    if (!included) await untick("Deep");
    const work = box("Work"), deep = box("Deep");
    expect(deep.checked).toBe(included);
    await act(() => {
      work.click();
      expect(deep.disabled).toBe(false); // The child is still rendered with its previous props.
      deep.click();
    });
    expect(box("Deep").disabled).toBe(true);
    expect(box("Deep").checked).toBe(false);
    await untick("Work");
    expect(box("Deep").checked).toBe(included);
    await act(() => { button("Import").click(); });
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onImport.mock.calls[0]?.[0].items.map((x: { title: string }) => x.title)).toEqual(
      included ? ["GitHub", "Linear", "Deep A", "Deep B", "Bread", "Loose"] : ["GitHub", "Linear", "Bread", "Loose"]);
  });

  it("uses the exact included folders even when Import is pressed before the checkbox repaints", async () => {
    await act(() => { box("Work").click(); button("Import").click(); });
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onImport.mock.calls[0]?.[0].items.map((x: { title: string }) => x.title)).toEqual(["GitHub", "Bread", "Loose"]);
  });

  it("names same-titled folders by their displayed ancestry and keeps that name when filtering", async () => {
    const imp = parseBookmarkHtml(`<DL><p>
      <DT><H3>Research</H3><DL><p><DT><H3>Review</H3><DL><p>
        <DT><H3>Reports</H3><DL><p><DT><A HREF="https://fixture.invalid/research">Research report</A></DL><p>
      </DL><p></DL><p>
      <DT><H3>Operations</H3><DL><p><DT><H3>Review</H3><DL><p>
        <DT><H3>Reports</H3><DL><p><DT><A HREF="https://fixture.invalid/ops">Operations report</A></DL><p>
      </DL><p></DL><p>
      <DT><H3>Recipes</H3><DL><p><DT><A HREF="https://fixture.invalid/recipes">Recipe</A></DL><p>
    </DL><p>`);
    await act(async () => { render(h(ImportPreviewDialog, { file: "fixture.html", imp, onImport, onClose }), root); });
    const labels = () => [...root.querySelectorAll<HTMLLabelElement>(".imp-tree label")];
    const input = (label: string) => must(labels().find((l) => l.textContent === label)?.querySelector("input"), label);
    const research = "Reports 1, in Review in Research";
    const operations = "Reports 1, in Review in Operations";
    expect(input(research).checked).toBe(true);
    expect(input(operations).checked).toBe(true);
    expect(input("Recipes 1").checked).toBe(true);
    expect(labels().find((l) => l.textContent === "Recipes 1")?.querySelector(".sr-only")).toBeNull();

    const search = must(root.querySelector<HTMLInputElement>('input[role="searchbox"]'));
    await act(() => { search.value = "Operations"; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(input(operations).checked).toBe(true);
    expect(labels().some((l) => l.textContent === research)).toBe(false);
    await act(() => { input(operations).click(); });
    await act(() => { search.value = ""; search.dispatchEvent(new Event("input", { bubbles: true })); });
    expect(input(operations).checked).toBe(false);
    expect(input(research).checked).toBe(true);
    expect(onImport).not.toHaveBeenCalled();
    await act(async () => { button("Import").click(); });
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(onImport.mock.calls[0]?.[0].items.map((x: { title: string }) => x.title)).toEqual(["Research report", "Recipe"]);
  });

  it("distinguishes a named folder from unfiled bookmarks and still combines same-name siblings", async () => {
    const imp = parseBookmarkHtml(`<DL><p>
      <DT><H3>Not in a folder</H3><DL><p><DT><A HREF="https://fixture.invalid/named">Named</A></DL><p>
      <DT><A HREF="https://fixture.invalid/loose">Loose</A>
      <DT><H3>Reports</H3><DL><p><DT><A HREF="https://fixture.invalid/first">First</A></DL><p>
      <DT><H3>Reports</H3><DL><p><DT><A HREF="https://fixture.invalid/second">Second</A></DL><p>
    </DL><p>`);
    await act(async () => { render(h(ImportPreviewDialog, { file: "fixture.html", imp, onImport, onClose }), root); });
    expect([...root.querySelectorAll(".imp-tree label")].map((l) => l.textContent)).toEqual([
      "Not in a folder 1, top-level folder", "Reports 2", "Not in a folder 1",
    ]);
    expect(onImport).not.toHaveBeenCalled();
  });

  it("Cancel retires the old Import action before repaint", async () => {
    await act(() => { button("Cancel").click(); button("Import").click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onImport).not.toHaveBeenCalled();
  });

  it("keeps keyboard focus on the reviewed Import action while confirmation is pending and after refusal", async () => {
    let refuse!: (reason: Error) => void;
    onImport.mockImplementationOnce(() => new Promise<void>((_, reject) => { refuse = reject; }));
    await untick("Work");
    const reviewed = button("Import");
    reviewed.focus();
    await act(() => { reviewed.click(); });
    expect(button("Importing…")).toBe(reviewed);
    expect(reviewed.disabled).toBe(false);
    expect(reviewed.getAttribute("aria-busy")).toBe("true");
    expect(document.activeElement).toBe(reviewed);
    await act(() => { reviewed.click(); reviewed.click(); });
    expect(onImport).toHaveBeenCalledTimes(1);

    await act(async () => { refuse(new Error("Fixture did not confirm the import")); });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("Your folder selection is still here");
    expect(button("Import")).toBe(reviewed);
    expect(reviewed.getAttribute("aria-busy")).toBeNull();
    expect(document.activeElement).toBe(reviewed);
    expect(box("Work").checked).toBe(false);
    expect(onImport).toHaveBeenCalledTimes(1);
    await act(() => { reviewed.click(); });
    expect(onImport).toHaveBeenCalledTimes(2);
    expect(onImport.mock.calls[1]?.[0]).toEqual(onImport.mock.calls[0]?.[0]);
  });

  it("Import is off with nothing ticked; Cancel and Escape import nothing", async () => {
    for (const f of ["Bookmarks bar", "Recipes", "Not in a folder"]) await untick(f);
    expect(button("Import").disabled).toBe(true);
    await act(async () => { button("Cancel").click(); });
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => { must(dialog(), "the dialog").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onImport).not.toHaveBeenCalled();
  });
});

describe("ImportTabsDialog", () => {
  let root: HTMLElement;
  const onImport = vi.fn();
  const onClose = vi.fn();
  const list = (pinned: number, other: number) => parseTabFile(JSON.stringify([
    ...Array.from({ length: pinned }, (_, i) => ({ url: `https://p${i}.example/`, title: `P${i}`, pinned: true })),
    ...Array.from({ length: other }, (_, i) => ({ url: `https://o${i}.example/`, title: `O${i}` })),
  ]));
  const box = (name: string) => must([...root.querySelectorAll<HTMLLabelElement>("label.mini-check")].find((l) => l.textContent?.startsWith(`${name} `))?.querySelector("input"), name);
  const labels = () => [...root.querySelectorAll(".imp-tree label")].map((l) => l.textContent);
  const button = (text: string) => must([...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === text), text);
  const show = async (imp = list(2, 3)) => { await act(async () => { render(h(ImportTabsDialog, { file: "tabs.json", imp, onImport, onClose }), root); }); };
  beforeEach(() => { onImport.mockReset(); onClose.mockReset(); root = document.createElement("div"); document.body.appendChild(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });

  it("ImportTabsDialog starts with pinned ticked and other tabs unticked", async () => {
    await show();
    expect(labels()).toEqual(["Pinned tabs (2)", "Other open tabs (3)"]);
    expect(box("Pinned tabs").checked).toBe(true);
    expect(box("Other open tabs").checked).toBe(false);
    expect(root.querySelector(".imp-choice")?.textContent).toBe("Opens 2 tabs · 2 pinned");
    await act(async () => { button("Import").click(); });
    expect(onImport).toHaveBeenCalledWith({ pinned: true, other: false });
  });

  it("ImportTabsDialog disables Import when nothing is ticked and says so", async () => {
    await show();
    await act(async () => { box("Pinned tabs").click(); });
    expect(button("Import").disabled).toBe(true);
    expect(root.querySelector(".imp-choice")?.textContent).toBe("Nothing ticked");
    await act(async () => { box("Other open tabs").click(); });
    expect(button("Import").disabled).toBe(false);
    expect(root.querySelector(".imp-choice")?.textContent).toBe("Opens 3 tabs");
  });

  it("ImportTabsDialog hides a row with no tabs", async () => {
    await show(list(0, 3));
    expect(labels()).toEqual(["Other open tabs (3)"]);
    expect(box("Other open tabs").checked).toBe(true);
    await act(async () => { render(null, root); });
    await show(list(2, 0));
    expect(labels()).toEqual(["Pinned tabs (2)"]);
  });

  it("ImportTabsDialog blocks a second press while importing and re-enables after a failure", async () => {
    let fail!: (e: Error) => void;
    onImport.mockImplementationOnce(() => new Promise<void>((_, rej) => { fail = rej; }));
    await show();
    const go = button("Import");
    await act(async () => { go.click(); go.click(); });
    expect(onImport).toHaveBeenCalledTimes(1);
    expect(button("Importing…").getAttribute("aria-busy")).toBe("true");
    await act(async () => { fail(new Error("no")); });
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    expect(button("Import").disabled).toBe(false);
    onImport.mockResolvedValueOnce(undefined);
    await act(async () => { button("Import").click(); });
    expect(onImport).toHaveBeenCalledTimes(2);
  });
});

describe("matchFolderRows", () => {
  it("shows a matching folder with the folders around it and inside it, and every folder for no words", () => {
    const rows = flattenImportTree(importFolderTree(all()).folders);
    const names = (q: string) => rows.filter((r) => matchFolderRows(rows, q).has(r.key)).map((r) => r.name);
    expect(names("")).toEqual(["Bookmarks bar", "Work", "Deep", "Recipes"]);
    expect(names(" work ")).toEqual(["Bookmarks bar", "Work", "Deep"]);
    expect(names("RECIPE")).toEqual(["Recipes"]);
    expect(names("nothing")).toEqual([]);
  });
});
