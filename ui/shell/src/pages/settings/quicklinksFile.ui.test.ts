// @vitest-environment happy-dom
// Quicklinks as a file: out, in again without touching what is here, with Undo; and a few to start with on an empty list.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasQuery, parseQuicklinks, type Quicklink } from "../../state/quicklinks";
import { must } from "../../testSupport";
import { QuicklinksEditor } from "./Quicklinks";
import { QUICKLINKS_FILE_MAX, STARTERS, quicklinksText, readQuicklinks } from "./quicklinksFile";

const DOCS: Quicklink = { title: "Docs", url: "https://docs.example" }, MAIL: Quicklink = { title: "Mail", url: "mailto:a@b.example", icon: "mail" };

describe("the file", () => {
  it("reads back what it wrote, and a plain list too", () => {
    expect(readQuicklinks(quicklinksText([DOCS, MAIL]), [])).toEqual({ add: [DOCS, MAIL], said: "Added 2 quicklinks." });
    expect(readQuicklinks(JSON.stringify([DOCS]), []).add).toEqual([DOCS]);
  });
  it("leaves out names that are taken, addresses Mini does not open and what there is no room for, and says so", () => {
    const got = readQuicklinks(JSON.stringify([{ title: "docs", url: "https://other.example" }, MAIL, { title: "Bad", url: "javascript:alert(1)" }, 7]), [DOCS]);
    expect(got).toEqual({ add: [MAIL], said: "Added 1 quicklink. 1 quicklink has a name you already use. 2 quicklinks have no web address Mini can open." });
    const full = Array.from({ length: 49 }, (_, i) => ({ title: `L${i}`, url: "https://x.example" }));
    const over = readQuicklinks(quicklinksText([DOCS, MAIL]), full);
    expect([over.add, over.said]).toEqual([[DOCS], "Added 1 quicklink. There is no room for 1 more."]);
  });
  it("says when a file is something else", () => {
    for (const t of ["", "hello", "{}", "null", "3"]) expect(readQuicklinks(t, []), t).toEqual({ add: [], said: "This is not a file of quicklinks." });
    expect(readQuicklinks("[]", []).said).toBe("There are no quicklinks in this file.");
  });
  it("starts with a few that Mini would keep, each one a search", () => {
    expect(parseQuicklinks(STARTERS)).toEqual(STARTERS);
    expect(STARTERS.length).toBeLessThanOrEqual(4);
    expect(STARTERS.every((s) => hasQuery(s.url))).toBe(true);
  });
});

describe("in Settings", () => {
  let root: HTMLElement;
  const save = vi.fn(async (_key: string, _value: unknown) => {});
  const mount = (value: unknown) => act(() => render(h(QuicklinksEditor, { value, save }), root));
  const button = (name: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`);
  const said = () => root.querySelector('[role="status"]')?.textContent;
  const names = () => [...root.querySelectorAll<HTMLInputElement>(".ql-t")].map((i) => i.value);
  const give = async (text: string, size = text.length) => {
    const input = must(root.querySelector<HTMLInputElement>('[data-testid="ql-file"]'));
    Object.defineProperty(input, "files", { configurable: true, value: [{ size, text: async () => text }] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  };
  beforeEach(() => { save.mockReset(); save.mockResolvedValue(undefined); root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); });

  it("offers a few on an empty list, adds only the pressed one, and keeps offering the others", async () => {
    mount([]);
    expect(button("Export quicklinks to a file")).toBeNull();
    expect(save).not.toHaveBeenCalled();
    const wiki = must(button("Add Wikipedia"));
    wiki.focus();
    await act(async () => { wiki.click(); });
    expect(save).toHaveBeenCalledExactlyOnceWith("palette.quicklinks", [STARTERS[0]]);
    expect(names()).toEqual(["Wikipedia"]);
    expect(said()).toMatch(/^Wikipedia is added\. Type its name in /);
    expect(button("Add Wikipedia")).toBeNull();
    expect(document.activeElement).toBe(button("Add Maps"));
  });
  it("keeps what another window added and took out since this one read the list", async () => {
    const NEWS: Quicklink = { title: "News", url: "https://news.example" }, WIKI = STARTERS[0], MAPS = STARTERS[1];
    let there: unknown = [DOCS, MAIL];
    save.mockImplementation(async (_key, v) => { there = v; });
    act(() => render(h(QuicklinksEditor, { value: there, save, current: async () => there }), root));
    // The other window adds News and takes Mail out.
    there = [DOCS, NEWS];
    await give(quicklinksText([WIKI]));
    await vi.waitFor(() => expect(there).toEqual([DOCS, WIKI, NEWS]));
    await act(async () => {});
    expect(names()).toEqual(["Docs", "Wikipedia", "News"]);
    await give(quicklinksText([MAPS]));
    await vi.waitFor(() => expect(there).toEqual([DOCS, WIKI, NEWS, MAPS]));
    await act(async () => { must(button("Remove Docs")).click(); });
    await vi.waitFor(() => expect(there).toEqual([WIKI, NEWS, MAPS]));
  });
  it("offers nothing where there are some already", () => {
    mount([DOCS]);
    expect(root.querySelector(".ql-start")).toBeNull();
  });
  it("adds what a file holds after what is here, and Undo takes only that out", async () => {
    mount([DOCS]);
    await give(quicklinksText([DOCS, MAIL]));
    await vi.waitFor(() => expect(save).toHaveBeenLastCalledWith("palette.quicklinks", [DOCS, MAIL]));
    expect(said()).toBe("Added 1 quicklink. 1 quicklink has a name you already use.");
    await vi.waitFor(() => must(button("Undo the import")));
    await act(async () => { must(button("Undo the import")).click(); });
    expect(save).toHaveBeenLastCalledWith("palette.quicklinks", [DOCS]);
    expect(names()).toEqual(["Docs"]);
    expect(button("Undo the import")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Add quicklink");
  });
  it("changes nothing for a file that is something else or far too large", async () => {
    mount([DOCS]);
    await give("not json");
    expect(said()).toBe("This is not a file of quicklinks.");
    await give(quicklinksText([MAIL]), QUICKLINKS_FILE_MAX + 1);
    expect(said()).toBe("This is not a file of quicklinks.");
    expect(save).not.toHaveBeenCalled();
    expect(names()).toEqual(["Docs"]);
  });
  it("says so, and offers no Undo, when it could not be saved", async () => {
    save.mockRejectedValue(new Error("no"));
    mount([DOCS]);
    await give(quicklinksText([MAIL]));
    await vi.waitFor(() => expect(said()).toBe("Mini could not save quicklinks."));
    expect(button("Undo the import")).toBeNull();
  });
  it("exports what is here as one file", async () => {
    const blobs: Blob[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((b) => { blobs.push(b as Blob); return "blob:x"; });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    mount([DOCS, MAIL]);
    act(() => must(button("Export quicklinks to a file")).click());
    expect(click).toHaveBeenCalledOnce();
    expect(JSON.parse(await must(blobs[0]).text())).toEqual({ quicklinks: [DOCS, MAIL] });
    expect(said()).toBe("Your 2 quicklinks are in mini-quicklinks.json.");
  });

  it("follows a list changed somewhere else, so the next edit does not save the old one over it", async () => {
    mount([DOCS]);
    // Settings brought back from a file, or the agent: the page reads the host again and hands the new list on.
    mount([DOCS, MAIL]);
    expect(names()).toEqual(["Docs", "Mail"]);
    await act(async () => { must(button("Remove Docs")).click(); });
    expect(save).toHaveBeenLastCalledWith("palette.quicklinks", [MAIL]);
  });
  it("keeps a row that is not finished when the list changes under it", async () => {
    mount([DOCS]);
    await act(async () => { must([...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Add quicklink"))).click(); });
    const input = must([...root.querySelectorAll<HTMLInputElement>(".ql-t")].at(-1));
    act(() => { input.value = "Half"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    mount([DOCS, MAIL]);
    expect(names()).toEqual(["Docs", "Mail", "Half"]);
  });
});
