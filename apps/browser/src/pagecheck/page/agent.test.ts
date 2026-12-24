// @vitest-environment happy-dom
// The page script against a DOM: what it notes, what it never reads, how it finds things again. Sizes come from a stand-in (this
// DOM has no layout); the same script in a real Chrome page is tools/e2e/labs-pagecheck.e2e.mjs.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanTarget, pickMatch } from "../core/locate";
import type { LookReply, Target } from "../core/wire";
import { AGENT_SOURCE, askPage, callScript } from "./script";

// biome-ignore lint/security/noGlobalEval: what the engine does with the script
const inPage: (script: string) => unknown = globalThis.eval;
const page = (script: string): Promise<unknown> => Promise.resolve(inPage(script));
const ask = async <T = Record<string, unknown>>(op: Parameters<typeof callScript>[0], args?: unknown) => (await askPage<T>(page, op, args)).out;
/** The value, or a failed test that says what was not there. */
const sure = <T>(v: T | null | undefined, what = "a value"): T => { if (v === null || v === undefined) throw new Error(`expected ${what}`); return v; };
const q = <T extends HTMLElement = HTMLElement>(css: string) => sure(document.querySelector<T>(css), css);
interface Noted { k: string; n: string; v?: unknown; on?: boolean; what?: string; key?: string; t: { name: string; locators: { by: string; row?: string }[] } }
/** What was noted since the last time, as the app reads it: it says what it has, and the page lets go of that. */
const events = async () => { const { events: got } = await ask<{ events: Noted[] }>("drain"); await ask("drain", { had: got.map((e) => e.n) }); return got; };
const nth = (css: string, i: number) => sure(document.querySelectorAll<HTMLElement>(css)[i], `${css} ${i}`);
/** The document goes, as a browser tells it, and with it the script. */
const forgetScript = () => { window.dispatchEvent(new Event("pagehide")); Reflect.deleteProperty(window, "__miniPageCheck"); };
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => { el.focus(); el.value = v; el.dispatchEvent(new Event("input", { bubbles: true, composed: true })); };
const start = () => ask("record", { id: "r1", trustAll: true });

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) { return (this.hidden || this.closest("[hidden]") ? { left: 0, top: 0, width: 0, height: 0 } : { left: 10, top: 10, width: 80, height: 20 }) as DOMRect; });
  sessionStorage.clear();
});
afterEach(async () => { await ask("stop"); await ask("done"); forgetScript(); document.body.innerHTML = ""; vi.restoreAllMocks(); });

describe("the page script", () => {
  it("is one expression that leaves one hidden global, and installs once", async () => {
    expect(AGENT_SOURCE.startsWith("(() => {")).toBe(true);
    expect(AGENT_SOURCE.endsWith("})()")).toBe(true);
    const before = Object.keys(window);
    const a = await askPage(page, "hello"), b = await askPage(page, "hello");
    expect(a.doc).toBe(b.doc);
    expect(Object.keys(window)).toEqual(before);
    expect(callScript("has", { text: '"});alert(1)//\u2028' })).not.toContain("\u2028");
  });

  it("notes a field's last value once, a press on what was meant, a tick and a choice", async () => {
    document.body.innerHTML = `<form><label for="e">Email</label><input id="e"><label><input type="checkbox" id="c"> I agree</label>
      <label for="s">Country</label><select id="s"><option>Sweden</option><option>Norway</option></select><button type="button"><span id="in">Create <b>account</b></span></button></form>`;
    await start();
    type(q("#e"), "a"); type(q("#e"), "ad"); type(q("#e"), "ada@example.com");
    expect((await ask("drain")).typing).toBe("Email");
    q("#c").click();
    q<HTMLSelectElement>("#s").value = "Norway"; q("#s").dispatchEvent(new Event("change", { bubbles: true }));
    q("#in").click();
    const got = await events();
    expect(got.map((e) => [e.k, e.v ?? e.on ?? null, e.t.name])).toEqual([["type", "ada@example.com", "Email"], ["tick", true, "I agree"], ["choose", ["Norway"], "Country"], ["click", null, "Create account"]]);
    expect(await events()).toEqual([]);
  });

  it("never reads a password, card, code or secret field, even one shown as text after it was hidden", async () => {
    document.body.innerHTML = `<form><input type="password" id="p" aria-label="Password"><input id="cc" autocomplete="cc-number" aria-label="Number"><input id="otp" name="one_time_code"><input id="k" placeholder="API key"><input id="cvc" name="cardCvc"></form>`;
    await start();
    q<HTMLInputElement>("#p").type = "text";
    for (const id of ["p", "cc", "otp", "k", "cvc"]) type(q(`#${id}`), `private-${id}`);
    q("#cvc").dispatchEvent(new Event("change", { bubbles: true }));
    const raw = sessionStorage.getItem("__mini_page_check") ?? "";
    const got = await events();
    expect(got.map((e) => [e.k, e.what])).toEqual([["secret", "password"], ["secret", "card"], ["secret", "code"], ["secret", "secret"], ["secret", "card"]]);
    expect(raw + JSON.stringify(got)).not.toContain("private-");
    q<HTMLInputElement>("#p").type = "password";
    expect(await ask<LookReply>("look", { locators: [{ by: "id", value: "p", of: 1, n: 0 }] }).then((l) => ask("on", { do: "value", key: sure(l.hits[0]?.at).key }))).toEqual({ secret: true, filled: true });
  });

  it("only the person's own events count", async () => {
    document.body.innerHTML = `<button>Go</button>`;
    await ask("record", { id: "r1" });
    q("button").click();
    expect(await events()).toEqual([]);
  });

  it("keeps what was noted for the page that comes next, and drops another recording's leftovers", async () => {
    document.body.innerHTML = `<button>Next</button>`;
    await start();
    q("button").click();
    expect(JSON.parse(sessionStorage.getItem("__mini_page_check") ?? "null").events).toHaveLength(1);
    forgetScript(); // the document went; the storage of the site did not
    expect((await ask("drain")).recording).toBeNull();
    await start();
    expect((await events()).map((e) => e.t.name)).toEqual(["Next"]);
    expect(sessionStorage.getItem("__mini_page_check")).toBeNull();
    sessionStorage.setItem("__mini_page_check", JSON.stringify({ id: "old", events: [{ k: "click" }] }));
    forgetScript();
    await start();
    expect(await events()).toEqual([]);
    expect(sessionStorage.getItem("__mini_page_check")).toBeNull();
  });

  it("Enter in a field is the step, not the press on the form's button it causes; Escape too", async () => {
    document.body.innerHTML = `<form onsubmit="return false"><input id="q" aria-label="Search"><button>Find</button></form>`;
    await start();
    type(q("#q"), "tea");
    q("#q").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, composed: true }));
    q("button").dispatchEvent(new MouseEvent("click", { bubbles: true, composed: true, detail: 0 }));
    q("#q").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, composed: true }));
    expect((await events()).map((e) => [e.k, e.v ?? e.key])).toEqual([["type", "tea"], ["press", "Enter"], ["press", "Escape"]]);
  });

  it("sees into open shadow roots, and finds the same element there again", async () => {
    document.body.innerHTML = `<x-card></x-card>`;
    const root = q("x-card").attachShadow({ mode: "open" });
    root.innerHTML = `<div><button>Buy</button><button>Save</button></div>`;
    await start();
    sure(root.querySelectorAll("button")[1]).click();
    const [e] = await events();
    const t = sure(cleanTarget(e?.t));
    expect(t.name).toBe("Save");
    expect(t.locators.at(-1)).toMatchObject({ by: "css", value: expect.stringContaining(" >>> ") });
    const l = await ask<LookReply>("look", { locators: t.locators });
    expect(l.hits.map((h) => h.at?.name)).toEqual(t.locators.map(() => "Save"));
  });

  it("tells alike buttons apart by their row, and skips ids a framework made up", async () => {
    document.body.innerHTML = `<table><tbody>${["Ada", "Bob", "Cy"].map((n, i) => `<tr><td>${n}</td><td>Member</td><td><button id="react-4711${i}">Delete</button></td></tr>`).join("")}</tbody></table>`;
    await start();
    nth("button", 1).click();
    const t: Target = sure(cleanTarget((await events())[0]?.t));
    expect(t.locators.map((l) => l.by)).toEqual(["row", "role", "text", "css"]);
    expect(t.locators[0]).toMatchObject({ by: "row", row: "Bob", value: "Delete", of: 1 });
    q("tr").remove(); // Ada is gone: Bob's button is the first now
    const l = await ask<LookReply>("look", { locators: t.locators });
    const m = pickMatch(t, l.hits, false);
    expect(m.state).toBe("found");
    await ask("on", { do: "click", key: m.state === "found" ? m.at.key : 0 });
    expect((await events())[0]?.t.locators.find((x) => x.by === "row")?.row).toBe("Bob");
  });

  it("answers the page's own questions through, and notes how they were answered", async () => {
    window.confirm = () => true;
    const own = window.confirm;
    await start();
    expect(window.confirm("Delete “Ada”?")).toBe(true);
    expect(await events()).toEqual([expect.objectContaining({ k: "answer", ask: "confirm", says: "Delete “Ada”?", yes: true })]);
    await ask("stop");
    expect(window.confirm).toBe(own);
  });

  it("points at a part: the press is swallowed, and it says what could be checked, not a secret", async () => {
    document.body.innerHTML = `<ul><li>One</li><li id="two">Two</li><li>Three</li></ul><input type="password" value="hunter2">`;
    const pressed = vi.fn();
    q("#two").addEventListener("click", pressed);
    await start();
    document.elementFromPoint = () => q("#two");
    await ask("pick", { tip: "Click the part" });
    expect(await ask("picked")).toEqual({ state: "picking" });
    q("#two").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    const { out } = await ask<{ out: unknown }>("picked");
    expect(pressed).not.toHaveBeenCalled();
    expect(out).toMatchObject({ text: "Two", rows: { tag: "li", n: 3 } });
    expect(await events()).toEqual([]);
    document.elementFromPoint = () => q("input");
    await ask("pick", {});
    q("input").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true }));
    expect(JSON.stringify(await ask("picked"))).not.toContain("hunter2");
    expect(document.documentElement.querySelector("[aria-hidden=true]")).toBeNull(); // nothing of the picker is left
  });

  it("fills a field so the page hears it, chooses by the words shown, and says which options there are", async () => {
    document.body.innerHTML = `<input id="n" aria-label="Name"><select id="s" aria-label="Size"><option value="s">Small</option><option value="l">Large</option></select>`;
    const heard: string[] = [];
    for (const t of ["input", "change"]) document.addEventListener(t, (e) => heard.push(`${(e.target as HTMLElement).id} ${t}`));
    const key = async (id: string) => (await ask<LookReply>("look", { locators: [{ by: "id", value: id, of: 1, n: 0 }] })).hits[0]?.at?.key;
    await ask("on", { do: "fill", key: await key("n"), v: "Ada" });
    expect(q<HTMLInputElement>("#n").value).toBe("Ada");
    expect(await ask("on", { do: "choose", key: await key("s"), v: ["Large"] })).toEqual({ ok: true });
    expect(q<HTMLSelectElement>("#s").value).toBe("l");
    expect(heard).toEqual(["n input", "n change", "s input", "s change"]);
    expect(await ask("on", { do: "choose", key: await key("s"), v: ["Huge"] })).toEqual({ missing: "Huge", have: ["Small", "Large"] });
    expect(await ask("on", { do: "nothing", key: 1 })).toEqual({ lost: true });
  });

  it("lists the private fields and parts from other pages to cover in a picture", async () => {
    document.body.innerHTML = `<input value="ok" aria-label="Name"><input type="password" value="x"><input type="password"><object></object>`;
    expect((await ask("masks")).boxes).toHaveLength(2);
  });

  it("takes a row of one-letter boxes, a short field for digits called Code, and a typed card number for private", async () => {
    const boxes = Array.from({ length: 6 }, (_, i) => `<input maxlength="1" class="o" aria-label="Digit ${i + 1}">`).join("");
    document.body.innerHTML = `<div>${boxes}</div><label>Code <input id="c" inputmode="numeric" maxlength="6"></label><label>6-digit code <input id="six"></label><label>Number <input id="n"></label><label>Voucher code <input id="v" inputmode="numeric" maxlength="6"></label>`;
    await start();
    document.querySelectorAll<HTMLInputElement>(".o").forEach((x, i) => { type(x, String(i)); });
    type(q("#c"), "482913"); type(q("#six"), "482914"); type(q("#n"), "4242 4242 4242 4242"); type(q("#v"), "123456");
    q("#v").dispatchEvent(new Event("change", { bubbles: true }));
    const kept = sessionStorage.getItem("__mini_page_check") ?? "", got = await events();
    expect(got.map((e) => e.what ?? e.v)).toEqual([...Array(6).fill("code"), "code", "code", "card", "123456"]);
    expect(kept + JSON.stringify(got)).not.toMatch(/48291|4242/);
  });

  it("covers a field the check calls private, and says only whether something is in it", async () => {
    document.body.innerHTML = `<input id="n" aria-label="Number"><div id="d" contenteditable="true" aria-label="Recovery phrase">apple bread</div>`;
    q<HTMLInputElement>("#n").value = "hunter2";
    expect((await ask<{ boxes: unknown[] }>("masks")).boxes).toHaveLength(1);
    const key = sure((await ask<LookReply>("look", { locators: [{ by: "id", value: "n", of: 1, n: 0 }] })).hits[0]?.at).key;
    await ask("on", { do: "private", key });
    expect(await ask("on", { do: "filled", key })).toEqual({ on: true });
    expect(await ask("on", { do: "value", key })).toEqual({ secret: true, filled: true });
    expect((await ask<{ boxes: unknown[] }>("masks")).boxes).toHaveLength(2);
  });

  it("leaves nothing on the page when it is done, and ends by itself when nobody asks any more", async () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `<button>Go</button>`;
      await ask("look", { locators: [] });
      await ask("mark", { key: null, label: "" });
      await ask("done");
      expect("__miniPageCheck" in window).toBe(false);
      await start();
      q("button").click();
      expect(sessionStorage.getItem("__mini_page_check")).not.toBeNull();
      vi.advanceTimersByTime(6 * 60_000);
      expect("__miniPageCheck" in window).toBe(false);
      expect(sessionStorage.getItem("__mini_page_check")).toBeNull();
      q("button").click();
      expect(sessionStorage.getItem("__mini_page_check")).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it("ends only the recording it is asked to, and leaves a question the page has replaced since", async () => {
    window.confirm = () => true;
    await start();
    expect(await ask("stop", { id: "another" })).toBe(false);
    expect((await ask("drain")).recording).toBe("r1");
    const theirs = () => false;
    window.confirm = theirs;
    await ask("stop", { id: "r1" });
    expect(window.confirm).toBe(theirs);
  });

  it("draws its layer without markup or a style sheet, which a page's own policy may refuse", async () => {
    document.body.innerHTML = `<button id="b">Go</button>`;
    const set = vi.spyOn(ShadowRoot.prototype, "innerHTML", "set");
    const key = sure((await ask<LookReply>("look", { locators: [{ by: "id", value: "b", of: 1, n: 0 }] })).hits[0]?.at).key;
    await ask("mark", { key, label: "<img src=x>" });
    expect(set).not.toHaveBeenCalled();
    expect(document.querySelector("img")).toBeNull();
  });
});
