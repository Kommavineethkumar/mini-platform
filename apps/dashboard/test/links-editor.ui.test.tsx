// @vitest-environment happy-dom
// Quick links: adding one from the tile, putting them in order, and a row that is not finished says so instead of going away.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Store } from "../src/store";
import { modal } from "../src/ui/ctx";
import type { QuickLink } from "../src/core/builtins";
import { ADDRESS_WANTED, finishLinks, linkIcon, moveLink, webAddress } from "../src/core/links";
import { button, key, labHost, mountLab, press, settle } from "./labKit";

describe("links", () => {
  it("reads an address the way people type it, and nothing else", () => {
    expect(webAddress(" example.com/rota ")).toBe("https://example.com/rota");
    expect(webAddress("http://example.com")).toBe("http://example.com/");
    expect(webAddress("localhost:3000")).toBe("http://localhost:3000/");
    expect(webAddress("https://intranet/x")).toBe("https://intranet/x");
    for (const no of ["", "https://", "rota", "two words.com", "javascript:alert(1)", "mailto:a@example.com", "a@example.com", "file:///etc/hosts", "ftp://example.com"]) expect(webAddress(no), no).toBeNull();
  });

  it("names what nobody named, drops only untouched rows, and says which are not finished", () => {
    const r = finishLinks([
      { id: "a", title: "", url: "www.example.com/x" }, { id: "b", title: " ", url: "" }, { id: "c", title: "Rota", url: "" },
      { id: "d", title: "", app: "dev.mini.notes", view: "main" }, { id: "e", title: "Kept", url: "https://example.org", icon: "star" },
    ], () => "Notes");
    expect(r.links).toEqual([
      { id: "a", title: "example.com", url: "https://www.example.com/x", icon: "globe" },
      { id: "d", title: "Notes", app: "dev.mini.notes", view: "main", icon: "note" },
      { id: "e", title: "Kept", url: "https://example.org/", icon: "star" },
    ]);
    expect(r.errors).toEqual({ c: ADDRESS_WANTED });
    expect(linkIcon({ id: "x", title: "", app: "com.example.other" })).toBe("star");
  });

  it("moves a link one place, and not past the ends", () => {
    const l: QuickLink[] = ["a", "b", "c"].map((id) => ({ id, title: id }));
    const order = (x: QuickLink[]) => x.map((i) => i.id).join("");
    expect(order(moveLink(l, "c", -1))).toBe("acb");
    expect(order(moveLink(l, "a", 1))).toBe("bac");
    expect(moveLink(l, "a", -1)).toBe(l);
    expect(moveLink(l, "c", 1)).toBe(l);
  });
});

const root = document.createElement("div");
document.body.append(root);
let store: Store | undefined;
afterEach(() => { render(null, root); store?.dispose(); store = undefined; modal.value = null; });

const LINKS: QuickLink[] = [{ id: "1", title: "Rota", icon: "star", url: "https://example.com/rota" }, { id: "2", title: "Agent", icon: "agent", app: "dev.mini.agent", view: "main" }];
async function mount(links = LINKS) {
  const m = await mountLab(root, { host: labHost([]), items: [{ id: "l", ref: { t: "builtin", id: "links" }, size: "m", input: { links } }] });
  store = m.store;
  return m.store;
}
const saved = (s: Store) => s.doc.value?.items[0]?.input?.links as QuickLink[];
const open = async (label: string) => { await press(label); await vi.waitFor(() => { if (!button("Save")) throw new Error("no dialog yet"); }); await settle(); };
const address = () => [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[aria-label="Web address"]')].at(-1) as HTMLInputElement;
const type = async (el: HTMLInputElement, v: string) => { await act(async () => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); }); };

describe("the Quick links widget", () => {
  it("adds a link from the tile: the address is where the typing goes, Enter saves, and it names itself", async () => {
    const s = await mount();
    await open("Add a link");
    expect(document.activeElement).toBe(address());
    await type(address(), "docs.example.com/plan");
    await key(address(), "Enter");
    expect(button("Save")).toBeUndefined();
    expect(saved(s)).toHaveLength(3);
    expect(saved(s)[2]).toMatchObject({ title: "docs.example.com", url: "https://docs.example.com/plan", icon: "globe" });
    expect(root.querySelector(".links")?.textContent).toContain("docs.example.com");
    await press("Undo");
    expect(saved(s)).toEqual(LINKS);
  });

  it("keeps a link that another window added while the list was open here, and one it changed", async () => {
    const s = await mount();
    await open("Add a link");
    await type(address(), "docs.example.com/plan");
    s.setSettings("l", { links: [{ ...LINKS[0], title: "Rota 2027" }, LINKS[1], { id: "3", title: "Lunch", icon: "globe", url: "https://example.com/lunch" }] });
    await press("Save");
    expect(saved(s).map((l) => l.title)).toEqual(["Rota 2027", "Agent", "docs.example.com", "Lunch"]);
  });

  it("keeps an unfinished link on screen and says what it needs", async () => {
    const s = await mount();
    await open("Add a link");
    const title = [...document.querySelectorAll<HTMLInputElement>('[role="dialog"] input[aria-label="Title"]')].at(-1) as HTMLInputElement;
    await type(title, "Lunch menu");
    await press("Save");
    expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe(ADDRESS_WANTED);
    expect(document.activeElement).toBe(address());
    expect(saved(s)).toEqual(LINKS);
    await type(address(), "example.com/lunch");
    await press("Save");
    expect(saved(s)[2]).toMatchObject({ title: "Lunch menu", url: "https://example.com/lunch" });
  });

  it("asks before Escape drops links that were typed, and not while the new row is empty", async () => {
    const s = await mount();
    const pressEscape = async () => { await key(document.activeElement ?? window, "Escape"); };
    await open("Add a link");
    await pressEscape();
    expect(button("Save")).toBeUndefined();
    await open("Add a link");
    await type(address(), "docs.example.com");
    await pressEscape();
    expect(document.body.textContent).toContain("Leave without saving?");
    await press("Keep editing");
    expect(address().value).toBe("docs.example.com");
    await press("Save");
    expect(saved(s)).toHaveLength(3);
  });

  it("puts links in order with the keyboard staying on the link that moved", async () => {
    const s = await mount();
    await open("Add a link");
    expect(button("Move Rota up")?.disabled).toBe(true);
    await press("Move Agent up");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Move Agent down");
    await press("Save"); // the new row was left empty
    expect(saved(s).map((l) => l.title)).toEqual(["Agent", "Rota"]);
  });

  it("offers nothing to add on a dashboard the organisation fixed", async () => {
    const s = await mount();
    expect(button("Add a link")).toBeDefined();
    await act(async () => { s.fixed.value = true; });
    await act(async () => { render(null, root); });
    const { App } = await import("../src/ui/App");
    await act(async () => { render(<App store={s} />, root); });
    await settle();
    expect(root.textContent).toContain("Rota");
    expect(button("Add a link")).toBeUndefined();
  });
});
