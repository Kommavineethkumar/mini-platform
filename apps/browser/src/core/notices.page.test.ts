// @vitest-environment happy-dom
// The page side of Say no to cookie notices, run for real on the pages in tools/e2e/fixtures/notices: what is pressed, and above all what
// never is. happy-dom draws nothing, so places are given here.
import { readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newNoticeKey, noticeCall, noticeInstall, readNotice, type NoticeAnswer } from "./notices";

const dir = resolve(import.meta.dirname, "../../../../tools/e2e/fixtures/notices");
const file = (n: string) => readFileSync(join(dir, n), "utf8");
const css = file("page.css"), behaviour = file("page.js").replace("root.append(css, ", "root.append(");
const run = (src: string): unknown => new Function(`return (${src})`)();
const heard = () => (window as unknown as { answers: string[] }).answers;
const at = (id: string) => document.getElementById(id) as HTMLElement;
let key = "", cover: Element | null = null;

function show(name: string) {
  const src = file(`${name}.html`);
  document.documentElement.lang = /<html lang="(\w+)"/.exec(src)?.[1] ?? "en";
  document.head.innerHTML = `<style>${css}</style>`;
  document.body.innerHTML = (/<body[^>]*>([\s\S]*)<\/body>/.exec(src)?.[1] ?? "").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<iframe[\s\S]*?<\/iframe>/g, "");
  if (/data-lock/.test(src)) document.body.dataset.lock = "1"; else delete document.body.dataset.lock;
  new Function(behaviour)();
}
const say = (fresh = false): NoticeAnswer => { const a = readNotice(run(noticeCall(key, "say", fresh))); if (!a) throw new Error("no answer"); return a; };
const install = () => { key = newNoticeKey(); expect(run(noticeInstall(key))).toBe(true); };
/** Open a page of tools/e2e/fixtures/notices with the script in it, and let time pass. */
async function visit(name: string, ms = 1500) { show(name); install(); await vi.advanceTimersByTimeAsync(ms); return say(); }

beforeEach(() => {
  vi.useFakeTimers();
  cover = null;
  const gone = (e: Element): boolean => { for (let n: Element | null = e; n; n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null)) if (n.hasAttribute("hidden") || n.tagName === "TEMPLATE") return true; return !e.isConnected; };
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const none = gone(this), y = this.closest(".far") ? 4000 : 300;
    return { x: 40, y, left: 40, top: y, right: none ? 40 : 240, bottom: none ? y : y + 40, width: none ? 0 : 200, height: none ? 0 : 40, toJSON() {} } as DOMRect;
  });
  document.elementFromPoint = () => cover;
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
    const s = real(el), box = el.classList.contains("box") || el.matches("[data-testid=uc-default-wall]");
    const given: Record<string, string> = { visibility: (el as HTMLElement).style?.visibility || "visible", opacity: (el as HTMLElement).style?.opacity || "1", ...(box ? { position: "fixed" } : {}) };
    return new Proxy(s, { get: (t, k) => (typeof k === "string" && k in given ? given[k] : Reflect.get(t, k)) });
  });
});
afterEach(() => { if (key) run(noticeCall(key, "stop")); key = ""; document.body.innerHTML = ""; vi.useRealTimers(); vi.restoreAllMocks(); });

describe("the common consent tools", () => {
  const other = /^(?:index|lang-|after-|sourcepoint|google|plain|only|pay|age|newsletter|terms|bakery|comes|stays|shadow|two|opt|links|password|covered|late|article|opens)/;
  const tools = readdirSync(dir).filter((f) => f.endsWith(".html") && !other.test(f)).map((f) => f.replace(".html", ""));
  it("has a page for each of them", () => expect(tools.length).toBeGreaterThanOrEqual(18));
  it.each(tools)("%s: its own no, once", async (name) => {
    const a = await visit(name);
    expect(heard()).toEqual(["no"]);
    expect(a).toMatchObject({ state: "done", how: "no" });
    await vi.advanceTimersByTimeAsync(12_000);
    expect(heard()).toEqual(["no"]);
    expect(say().over).toBe(true);
  });
  it("a consent page of its own: says that it is about to leave before it presses", async () => {
    show("google");
    const sent = vi.fn((e: Event) => e.preventDefault());
    for (const f of document.querySelectorAll("form")) f.addEventListener("submit", sent);
    install();
    await vi.advanceTimersByTimeAsync(400);
    expect(say().state).toBe("leaving");
    expect(sent).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(sent).toHaveBeenCalledOnce();
    const form = sent.mock.lastCall?.[0].target as HTMLElement;
    expect(form.innerHTML).toContain('value="true"');
  });
  it("a tool set up to ask for money in its \"no\" button is left", async () => {
    show("didomi");
    (document.querySelector(".didomi-continue-without-agreeing") as HTMLElement).textContent = "Subscribe to refuse";
    install(); await vi.advanceTimersByTimeAsync(12_000);
    expect(heard()).toEqual([]);
    expect(say()).toMatchObject({ state: "left", why: "nochoice" });
  });
  it("a \"no\" button that was renamed to a yes is left", async () => {
    show("onetrust");
    at("onetrust-reject-all-handler").textContent = "Accept"; at("onetrust-pc-btn-handler").remove();
    install(); await vi.advanceTimersByTimeAsync(12_000);
    expect(heard()).toEqual([]);
  });
});

describe("a site's own notice", () => {
  it.each(["plain", "shadow", "lang-de", "lang-fr", "lang-es", "lang-hi", "lang-ja"])("%s: no, and the page scrolls again because the site let it", async (name) => {
    expect((await visit(name)).state).toBe("done");
    expect(heard()).toEqual(["no"]);
    expect(document.body.style.overflow).toBe("");
  });
  it("one that comes late", async () => {
    show("late"); install();
    setTimeout(() => { at("n").hidden = false; }, 2000);
    await vi.advanceTimersByTimeAsync(4500);
    expect(heard()).toEqual(["no"]);
  });
  it("in two steps: the optional switches off, never one on, and saved", async () => {
    const a = await visit("two-steps", 3000);
    expect(heard()).toEqual(["save, 0 optional on"]);
    expect(a).toMatchObject({ state: "done", how: "choices" });
    expect([...document.querySelectorAll<HTMLInputElement>("#p input")].map((i) => i.checked)).toEqual([true, false, false, false]);
  });
  it("a switch that protects the person is not turned off, and nothing is saved", async () => {
    const a = await visit("opt-out", 4000);
    expect(heard()).toEqual([]);
    expect(a).toMatchObject({ state: "left", why: "unsure" });
    expect([...document.querySelectorAll<HTMLInputElement>("#p input")].map((i) => i.checked)).toEqual([true, true, false, true]);
  });
  it("a switch that springs back is not pressed again, and nothing is saved", async () => {
    show("two-steps");
    const s = document.querySelectorAll<HTMLInputElement>("#p input")[1] as HTMLInputElement, press = vi.fn(() => setTimeout(() => { s.checked = true; }, 10));
    s.addEventListener("click", press);
    install(); await vi.advanceTimersByTimeAsync(4000);
    expect(press).toHaveBeenCalledOnce();
    expect(heard()).toEqual([]);
    expect(say()).toMatchObject({ state: "left", why: "unsure" });
  });
});

describe("what is never pressed", () => {
  it.each(["only-accept", "pay-or-accept", "age", "newsletter", "terms", "bakery", "links-away", "article"])("%s", async (name) => {
    show(name);
    const clicks = vi.fn(); document.addEventListener("click", clicks, true);
    install(); await vi.advanceTimersByTimeAsync(12_000);
    document.removeEventListener("click", clicks, true);
    expect(clicks).not.toHaveBeenCalled();
    expect(heard()).toEqual([]);
    expect(say().over).toBe(true);
  });
  it("a button that something else lies over", async () => {
    show("covered"); cover = document.querySelector("[role=dialog]"); install();
    await vi.advanceTimersByTimeAsync(3000);
    expect(heard()).toEqual([]);
  });
  it("a button nobody can see", async () => {
    show("plain"); at("n").style.opacity = "0"; install();
    await vi.advanceTimersByTimeAsync(3000);
    expect(heard()).toEqual([]);
  });
  it("a button whose spoken name says the opposite", async () => {
    show("plain"); [...document.querySelectorAll("button")].find((b) => b.textContent === "Reject all")?.setAttribute("aria-label", "Accept and subscribe"); install();
    await vi.advanceTimersByTimeAsync(3000);
    expect(heard()).toEqual([]);
  });
  it("a form that goes to another site, or has something to fill in", async () => {
    for (const form of ['<form action="https://elsewhere.example/x">', "<form><input type=\"text\">"]) {
      show("plain"); at("n").innerHTML = `<p>We use cookies for analytics.</p>${form}<button>Reject all</button></form>`;
      const sent = vi.fn((e: Event) => e.preventDefault()); at("n").addEventListener("submit", sent);
      install(); await vi.advanceTimersByTimeAsync(3000);
      expect(sent).not.toHaveBeenCalled();
      run(noticeCall(key, "stop"));
    }
  });
  it("anything while a password or a card number is typed; it goes on after", async () => {
    show("password");
    const field = document.querySelector("input") as HTMLInputElement;
    field.focus(); install(); await vi.advanceTimersByTimeAsync(3000);
    expect(heard()).toEqual([]);
    field.type = "text"; field.setAttribute("autocomplete", "section-pay cc-number"); await vi.advanceTimersByTimeAsync(2000);
    expect(heard()).toEqual([]);
    field.blur(); await vi.advanceTimersByTimeAsync(2500);
    expect(heard()).toEqual(["no"]);
  });
});

describe("what a press can do", () => {
  it("opens no window, follows no link that leaves and starts no download, and gives the page its own window.open back", async () => {
    const opened = vi.fn(() => window), left = vi.fn(), before = window.open;
    Object.defineProperty(window, "open", { value: opened, configurable: true, writable: true });
    show("plain");
    const a = document.body.appendChild(document.createElement("a")); a.href = "https://elsewhere.example/ad"; a.target = "_blank";
    const no = [...document.querySelectorAll("button")].find((b) => b.textContent === "Reject all") as HTMLElement;
    let got: unknown = "none";
    a.addEventListener("click", (e) => { left(e.defaultPrevented); e.preventDefault(); });
    no.addEventListener("click", () => { got = window.open("https://elsewhere.example/ad"); a.click(); });
    install(); await vi.advanceTimersByTimeAsync(1500);
    expect(heard()).toEqual(["no"]);
    expect(got).toBeNull(); expect(opened).not.toHaveBeenCalled(); expect(left).toHaveBeenCalledWith(true);
    expect(window.open).toBe(opened);
    Object.defineProperty(window, "open", { value: before, configurable: true, writable: true });
  });
});

describe("when it stops", () => {
  it.each(["stays", "comes-back"])("%s: two tries, then it is the person's", async (name) => {
    const a = await visit(name, 9000);
    expect(heard()).toEqual(["no", "no"]);
    expect(a).toMatchObject({ state: "left", why: "stuck", over: true });
    expect(at("n").hidden).toBe(false);
  });
  it("after ten seconds it no longer looks, and looks again when the page is opened again", async () => {
    show("plain"); at("n").hidden = true; install();
    await vi.advanceTimersByTimeAsync(12_000);
    expect(say()).toMatchObject({ state: "none", over: true });
    expect(vi.getTimerCount()).toBe(0);
    at("n").hidden = false; await vi.advanceTimersByTimeAsync(3000);
    expect(heard()).toEqual([]);
    say(true); await vi.advanceTimersByTimeAsync(1000);
    expect(heard()).toEqual(["no"]);
  });
  it("at once when told to", async () => {
    show("plain"); install(); run(noticeCall(key, "stop"));
    await vi.advanceTimersByTimeAsync(3000);
    expect(heard()).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("removes and hides nothing itself", async () => {
    show("stays"); const before = document.body.innerHTML.replace(/The site heard[^<]*/, "");
    install(); await vi.advanceTimersByTimeAsync(9000);
    expect(document.body.innerHTML.replace(/The site heard[^<]*/, "")).toBe(before);
  });
});

describe("show the notice again", () => {
  it("presses the site's own way to it, and leaves the notice alone", async () => {
    await visit("onetrust");
    expect(run(noticeCall(key, "open"))).toBe(false);
    expect(run(noticeCall(key, "bringBack"))).toBe(true);
    await vi.advanceTimersByTimeAsync(4000);
    expect(at("onetrust-pc-sdk").hidden).toBe(false);
    expect(run(noticeCall(key, "open"))).toBe(true);
    expect(heard()).toEqual(["no"]);
  });
  it("finds a plain \"Cookie settings\" too, and says so when there is none", async () => {
    await visit("plain");
    expect(run(noticeCall(key, "bringBack"))).toBe(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(at("n").hidden).toBe(false);
    expect(run(noticeCall(key, "open"))).toBe(true); // a box with no name that gives it away
    run(noticeCall(key, "stop"));
    await visit("lang-de");
    expect(run(noticeCall(key, "bringBack"))).toBe(false);
  });
});
