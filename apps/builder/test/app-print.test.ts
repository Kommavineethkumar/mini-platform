// @vitest-environment node
// `mini.print` (core/app/print.ts), run as it ships: the boot's own text over a page.
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appBootSource } from "../src/core/app/runtime";
import { BRIDGE_ATTR, BRIDGE_CSS } from "../src/core/app/sanitize";

const BODY = `<header><h1>Invoices</h1></header><main class="page"><nav>All</nav><section class="card"><div id="invoice"><h2>INV-1</h2><button>Edit</button><p>Total $10</p></div><aside>History</aside></section></main>`;
type Mini = { print?(part: unknown, title?: string): Promise<string> };

async function open(html = `${BODY}<script>mini.print(x)</script>`) {
  const win = new Window();
  Object.defineProperty(win, "parent", { value: { postMessage: () => undefined } });
  win.document.body.innerHTML = BODY;
  win.document.title = "Invoices";
  new Function("window", "document", appBootSource(undefined, html))(win, win.document);
  const mb = (win as unknown as { __mb: { kv(h: unknown): void; start(fn: (l: unknown, s: unknown, m: Mini) => void): Promise<void> } }).__mb;
  mb.kv({ cap: async () => null });
  let mini: Mini = {};
  await mb.start((_l, _s, m) => { mini = m; });
  const $ = (q: string) => win.document.querySelector(q);
  return { win, mini, $ };
}
afterEach(() => vi.unstubAllGlobals());

describe("mini.print", () => {
  it("prints one part, with everything around it out of the way, and leaves the page as it was", async () => {
    const { win, mini, $ } = await open();
    const before = win.document.documentElement.outerHTML;
    let seen: unknown[] = [];
    let answer = "";
    (win as unknown as { print(): void }).print = () => {
      win.dispatchEvent(new win.Event("beforeprint"));
      seen = [win.document.title, ...["header", "nav", "aside", "main", "section", "#invoice"].map((q) => $(q)?.getAttributeNames().filter((a) => a.startsWith("data-mini-print")).join())];
    };
    const printing = mini.print?.($("#invoice"), "INV-1: Harbor/Coffee").then((a) => { answer = a; });
    await new Promise((r) => setTimeout(r, 200));
    expect(seen).toEqual(["INV-1 Harbor Coffee", "data-mini-print-off", "data-mini-print-off", "data-mini-print-off", "data-mini-print-in", "data-mini-print-in", "data-mini-print"]);
    // The window is still open: an app that draws its page again now would print that page.
    expect(answer).toBe("");
    win.dispatchEvent(new win.Event("afterprint"));
    expect(win.document.documentElement.outerHTML).toBe(before);
    await printing;
    expect(answer).toBe("printed");
  });

  it("leaves the paper's margin to the print window in WebKit on Linux, which would cut rows in two at the foot of a page", async () => {
    const css = async (computer: string) => {
      const { win, mini, $ } = await open();
      Object.defineProperty(win.navigator, "userAgent", { value: computer });
      let seen = "";
      (win as unknown as { print(): void }).print = () => {
        win.dispatchEvent(new win.Event("beforeprint"));
        seen = Array.from(win.document.querySelectorAll("style")).map((s) => s.textContent).join("");
        win.dispatchEvent(new win.Event("afterprint"));
      };
      await mini.print?.($("#invoice"));
      expect(seen).toContain("@media print{");
      return seen.includes("@page{margin");
    };
    expect(await css("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")).toBe(false);
    expect(await css("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36")).toBe(true);
    expect(await css("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15")).toBe(true);
  });

  // Every row is 40 high and the names 30, from 100 down: nothing lays a page out here.
  const list = async (computer: string, { rows = 60, width = 600, turns = false, extra = "", spec = "" } = {}) => {
    const { win, mini, $ } = await open();
    Object.defineProperty(win.navigator, "userAgent", { value: computer });
    const part = $("#invoice") as unknown as HTMLElement;
    part.innerHTML = `<h2>Clients</h2><input type="radio" name="pick" aria-label="Pick" checked><table id="t"><thead><tr><th>Name</th><th>City</th></tr></thead><tbody>${Array.from({ length: rows }, (_, i) => `<tr><td${i === 3 ? spec : ""}>Client ${i + 1}</td><td>Oslo</td></tr>`).join("")}</tbody><tfoot><tr><td>Sum</td><td>${rows}</td></tr></tfoot></table>${extra}`;
    const at = (top: number, height: number, w = width) => ({ top, height, bottom: top + height, width: w });
    (win.Element.prototype as unknown as { getBoundingClientRect(this: Element): unknown }).getBoundingClientRect = function () {
      if (this.tagName === "TR" && this.parentElement?.tagName === "TBODY") return at(130 + 40 * (Number(/\d+/.exec(this.textContent ?? "")?.[0]) - 1), 40);
      if (this.tagName === "THEAD") return at(100, 30);
      if (this.tagName === "TFOOT") return at(0, 40);
      return this.tagName === "TABLE" ? at(100, 70 + 40 * rows) : this.tagName === "H2" ? at(60, 30) : at(0, 170 + 40 * rows);
    };
    // happy-dom's parts of a table know no rows, and its rows are given in the order of the page.
    const proto = Object.getPrototypeOf(part.querySelector("tbody")) as object;
    Object.defineProperty(proto, "rows", { configurable: true, get(this: Element) { return Array.from(this.children); } });
    const said: string[] = [];
    if (turns) (win as unknown as { webkit: unknown }).webkit = { messageHandlers: { miniPaper: { postMessage: (s: string) => said.push(s) } } };
    const before = part.outerHTML;
    let pages: string[][] = [];
    let css = "";
    let first: Element | null = null;
    (win as unknown as { print(): void }).print = () => {
      win.dispatchEvent(new win.Event("beforeprint"));
      const sheet = $("[data-mini-print]") as unknown as HTMLElement;
      first = sheet.querySelector("table");
      pages = Array.from(sheet.querySelectorAll("table")).map((t) => Array.from(t.rows).map((r) => r.cells[0]?.textContent ?? ""));
      for (const t of Array.from(sheet.querySelectorAll("table")).slice(1)) expect(t.getAttribute("style")).toContain("break-before: page");
      css = Array.from(win.document.querySelectorAll("style")).map((s) => s.textContent).join("");
      win.dispatchEvent(new win.Event("afterprint"));
    };
    expect(await mini.print?.(part)).toBe("printed");
    expect(part.outerHTML).toBe(before);
    expect($("[data-mini-print-copy]")).toBeNull();
    return { pages, said, first: first as Element | null, sideways: css.includes("size:landscape") };
  };
  const GTK = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  const CHROME = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

  it("names the columns on every page in WebKit on Linux, with every row whole and once, and never touches the app's own list", async () => {
    const { pages, sideways } = await list(GTK);
    expect(pages.length).toBe(3);
    for (const p of pages) expect(p[0]).toBe("Name");
    // 900 high: the first page has the heading too, and the last row keeps the sum with it.
    expect(pages.map((p) => p.length - 1)).toEqual([19, 21, 21]);
    expect(pages.flatMap((p) => p.slice(1))).toEqual([...Array.from({ length: 60 }, (_, i) => `Client ${i + 1}`), "Sum"]);
    expect(sideways).toBe(false);
  });
  it("leaves a short list, a list with cells over several rows, and other browsers' lists in one piece", async () => {
    expect((await list(GTK, { rows: 5 })).pages.length).toBe(1);
    expect((await list(GTK, { spec: " rowspan=2" })).pages.length).toBe(1);
    expect((await list(CHROME)).pages.length).toBe(1);
  });
  it("turns the paper for a list that is too wide for it, and asks Mini's window for that where WebKit does not", async () => {
    expect((await list(CHROME, { width: 1100 })).sideways).toBe(true);
    const turned = await list(GTK, { width: 1100, turns: true });
    expect(turned.said).toEqual(["landscape"]);
    expect(turned.pages.length).toBe(5);
    const upright = await list(GTK, { turns: true });
    expect(upright.said).toEqual([]);
  });

  it("answers at the next press or key where the browser never says that its window closed", async () => {
    const { win, mini, $ } = await open();
    (win as unknown as { print(): void }).print = () => void win.dispatchEvent(new win.Event("beforeprint"));
    for (const back of ["pointerdown", "keydown"]) {
      const printing = mini.print?.($("#invoice"));
      setTimeout(() => $("h1")?.dispatchEvent(new win.Event(back, { bubbles: true })), 150);
      expect(await printing).toBe("printed");
    }
  });

  it("on Linux, waits for the print window though the page hears of it only once Print is pressed", async () => {
    const go = async (computer: string, then: string[]) => {
      vi.unstubAllGlobals();
      const { win, mini, $ } = await open();
      vi.stubGlobal("URL", { createObjectURL: () => "blob:x", revokeObjectURL: () => undefined });
      const before = win.document.documentElement.outerHTML;
      Object.defineProperty(win.navigator, "userAgent", { value: computer });
      win.HTMLAnchorElement.prototype.click = () => undefined;
      (win as unknown as { print(): void }).print = () => { setTimeout(() => win.dispatchEvent(new win.Event("blur")), 20); };
      const printing = mini.print?.($("#invoice"), "INV-1");
      await new Promise((r) => setTimeout(r, 1700));
      const ready = $("#invoice")?.hasAttribute("data-mini-print");
      for (const what of then) win.dispatchEvent(new win.Event(what));
      const answer = await printing;
      expect(win.document.documentElement.outerHTML).toBe(before);
      return [ready, answer];
    };
    const linux = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15";
    expect(await go(linux, ["focus", "beforeprint", "afterprint"])).toEqual([true, "printed"]);
    // Cancelled: nothing is said, so the page is put back a while after the person is in it again.
    expect(await go(linux, ["focus"])).toEqual([true, "printed"]);
    expect(await go("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15", [])).toEqual([false, "saved"]);
  }, 20_000);

  it("where the page cannot print, saves the part as a page of its own", async () => {
    const { win, mini, $ } = await open();
    win.document.documentElement.className = "dark";
    win.document.head.innerHTML = `<style>.card{border:1px solid var(--border)}</style><style ${BRIDGE_ATTR}>${BRIDGE_CSS}</style>`;
    let made: Blob | null = null;
    let name = "";
    vi.stubGlobal("URL", { createObjectURL: (b: Blob) => { made = b; return "blob:x"; }, revokeObjectURL: () => undefined });
    win.HTMLAnchorElement.prototype.click = function () { name = this.download; };
    (win as unknown as { print(): void }).print = () => undefined;
    expect(await mini.print?.($("#invoice"), "INV-1")).toBe("saved");
    expect(name).toBe("INV-1.html");
    const text = await (made as unknown as Blob).text();
    expect(text).toContain("<title>INV-1</title>");
    expect(text).toContain("Total $10");
    expect(text).not.toContain("<button");
    expect(text).not.toContain("History");
    // It looks right outside Mini: the app's own styles, none that ask for Mini's variables, light on any computer.
    expect(text).toContain(".card{border:1px solid var(--border)}");
    expect(text).not.toContain("var(--hair)");
    expect(text).not.toContain("var(--font)");
    expect(text).toContain('class="light" data-theme="light"');
    expect(text).toMatch(/:root\.light\{--page:#fff;.*--accent:#[^}]*\}body\{[^}]*font-family:[^;}]+;/);
  });

  it("says when there is nothing to print, and is there only for an app that uses it", async () => {
    const { mini } = await open();
    await expect(mini.print?.(null)).rejects.toThrow("There is nothing to print.");
    expect((await open(BODY)).mini.print).toBeUndefined();
  });
});
