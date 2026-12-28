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
