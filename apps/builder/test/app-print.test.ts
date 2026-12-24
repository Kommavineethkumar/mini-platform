// @vitest-environment node
// `mini.print` (core/app/print.ts), run as it ships: the boot's own text over a page.
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { appBootSource } from "../src/core/app/runtime";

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
    (win as unknown as { print(): void }).print = () => {
      win.dispatchEvent(new win.Event("beforeprint"));
      seen = [win.document.title, ...["header", "nav", "aside", "main", "section", "#invoice"].map((q) => $(q)?.getAttributeNames().filter((a) => a.startsWith("data-mini-print")).join())];
    };
    expect(await mini.print?.($("#invoice"), "INV-1: Harbor/Coffee")).toBe("printed");
    expect(seen).toEqual(["INV-1 Harbor Coffee", "data-mini-print-off", "data-mini-print-off", "data-mini-print-off", "data-mini-print-in", "data-mini-print-in", "data-mini-print"]);
    win.dispatchEvent(new win.Event("afterprint"));
    expect(win.document.documentElement.outerHTML).toBe(before);
  });

  it("where the page cannot print, saves the part as a page of its own", async () => {
    const { win, mini, $ } = await open();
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
  });

  it("says when there is nothing to print, and is there only for an app that uses it", async () => {
    const { mini } = await open();
    await expect(mini.print?.(null)).rejects.toThrow("There is nothing to print.");
    expect((await open(BODY)).mini.print).toBeUndefined();
  });
});
