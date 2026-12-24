import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COVERS_SCRIPT, listenScript, pollScript, quietScript, readCovers, readPoll } from "./listen";

// The scripts themselves, run in a page. Events made by a test are never "trusted", so that one check is taken out; there is no layout here,
// so each thing says where it is.
const run = (script: string): unknown => new Function(`return ${script.replaceAll("!e.isTrusted", "false")}`)();
const ID = "g1";
const poll = (got: string[] = []) => { const raw = run(pollScript(ID, got)); return readPoll(raw ?? run(listenScript(ID, got))); };
const must = <T,>(v: T | null | undefined): T => { if (v === null || v === undefined) throw new Error("It is not there"); return v; };
const el = (css: string) => must(document.querySelector<HTMLElement>(css));
const down = (e: Element) => e.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, composed: true, button: 0, isPrimary: true, clientX: 5, clientY: 5 }));
const up = (e: Element) => e.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, composed: true, button: 0, isPrimary: true, clientX: 6, clientY: 5 }));
const press = (css: string) => { const e = el(css); down(e); up(e); };
const type = (css: string, value: string) => { const e = el(css) as HTMLInputElement; press(css); e.focus(); for (const c of value) { e.value += c; e.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true })); } };
const heard = () => must(poll()).presses;
const said = () => heard().map((p) => ({ kind: p.kind, name: p.name, ...(p.near ? { near: p.near } : {}), ...(p.field ? { field: p.field } : {}), ...(p.picked ? { picked: p.picked } : {}), ...(p.on === null ? {} : { on: p.on }) }));

beforeEach(() => {
  let n = 0;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) { const y = Number(this.getAttribute("data-y") ?? ++n % 500); return new DOMRect(10, y, 80, 20); });
});
afterEach(() => { run(quietScript(ID)); vi.restoreAllMocks(); vi.useRealTimers(); document.body.innerHTML = ""; });

describe("the ear in the page", () => {
  it("says what was pressed by its name, and what tells it from others of that name", () => {
    document.body.innerHTML = `<h1>Rooms</h1><div class="card"><h2>Garden room</h2><p>Up to 40</p><a id="a" href="/book?1">Book</a></div><div class="card"><h2>Main hall</h2><a id="b" href="/book?2"><span>Book</span></a></div>
      <button id="c" aria-label="Close"><svg></svg></button><button id="d" aria-label="More tables">+</button><a id="e" href="https://maps.example/x" target="_blank">Map</a><input id="f" type="submit" value="Send it"><button id="g" disabled>No</button><p id="h">Text</p>`;
    expect(must(poll()).head).toBe("Rooms");
    for (const c of ["#a", "#b span", "#c", "#d", "#e", "#f", "#g", "#h"]) press(c);
    expect(said()).toEqual([
      { kind: "press", name: "Book", near: "Garden room" }, { kind: "press", name: "Book", near: "Main hall" }, { kind: "press", name: "Close" }, { kind: "press", name: "More tables" }, { kind: "press", name: "Map" }, { kind: "press", name: "Send it" },
    ]);
    expect(heard()[4]).toMatchObject({ host: "maps.example", newTab: true, role: "link" });
  });

  it("never holds what was typed: only which field it was", () => {
    document.body.innerHTML = `<label>Your name <input id="n" autocomplete="name"></label><label for="m">Email</label><input id="m" type="email"><input id="p" type="password" aria-label="Password"><label>Card number <input id="k"></label>
      <textarea id="t" placeholder="Message"></textarea><input id="o" autocomplete="one-time-code" placeholder="Code">`;
    poll();
    const secrets = ["Rosa Marsh", "rosa@marsh.example", "hunter2hunter2", "4111111111111111", "Dear all", "481516"];
    ["#n", "#m", "#p", "#k", "#t", "#o"].forEach((c, i) => { type(c, secrets[i] ?? ""); });
    expect(said()).toEqual([
      { kind: "type", name: "Your name", field: "name" }, { kind: "type", name: "Email", field: "email" }, { kind: "type", name: "Password", field: "password" }, { kind: "type", name: "Card number", field: "card" }, { kind: "type", name: "Message", field: "long" }, { kind: "type", name: "Code", field: "code" },
    ]);
    const all = `${run(pollScript(ID, []))}${JSON.stringify(sessionStorage)}${run(COVERS_SCRIPT)}`;
    for (const s of secrets) expect(all).not.toContain(s);
  });

  it("says which choice was made in a list, but not of a card or a birthday", () => {
    document.body.innerHTML = `<label>City <select id="c"><option>Porto<option>Lisbon</select></label><select id="m" autocomplete="cc-exp-month" aria-label="Month"><option>01<option>02</select>
      <fieldset><legend>Time of day</legend><label><input id="r" type="radio" name="t"> Morning</label></fieldset><label><input id="k" type="checkbox"> I agree</label>`;
    poll();
    for (const c of ["#c", "#m"]) { press(c); (el(c) as HTMLSelectElement).selectedIndex = 1; el(c).dispatchEvent(new Event("change", { bubbles: true })); }
    for (const c of ["#r", "#k"]) { press(c); (el(c) as HTMLInputElement).checked = true; el(c).dispatchEvent(new Event("change", { bubbles: true })); }
    expect(said()).toEqual([{ kind: "pick", name: "City", picked: "Lisbon" }, { kind: "pick", name: "Month", field: "card" }, { kind: "check", name: "Morning", near: "Time of day", on: true }, { kind: "check", name: "I agree", on: true }]);
  });

  it("says what link or button the pointer is on, until it leaves", () => {
    document.body.innerHTML = `<a id="a" href="https://maps.example/">Map</a><p id="p">Text</p>`;
    poll();
    const move = (css: string) => el(css).dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true }));
    move("#a"); expect(must(poll()).over).toMatchObject({ name: "Map", host: "maps.example" });
    move("#p"); expect(must(poll()).over).toBeNull(); expect(heard()).toEqual([]);
    move("#a"); document.dispatchEvent(new PointerEvent("pointerout", { bubbles: true })); expect(must(poll()).over).toBeNull();
  });

  it("does not take a drag, a scroll or another button for a press", () => {
    document.body.innerHTML = `<button id="a">Go</button>`;
    poll();
    down(el("#a")); el("#a").dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0, clientX: 90, clientY: 5 }));
    el("#a").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 2, isPrimary: true })); up(el("#a"));
    window.dispatchEvent(new Event("scroll"));
    expect(heard()).toEqual([]);
  });

  it("holds a press until it is known to have arrived, also over to the site's next page", () => {
    document.body.innerHTML = `<a id="a" href="/next">Next page</a>`;
    const first = must(poll());
    press("#a");
    // The page goes: its script with it, the site's storage not.
    const w = window as unknown as Record<string, { off(): void } | undefined>, old = w.__miniGuide;
    delete w.__miniGuide;
    const next = must(poll());
    expect(next.doc).not.toBe(first.doc);
    expect(next.presses).toMatchObject([{ name: "Next page", doc: first.doc }]);
    expect(must(poll()).presses).toHaveLength(1);
    expect(must(poll(next.presses.map((p) => p.id))).presses).toEqual([]);
    expect(sessionStorage.length).toBe(0);
    for (const g of [w.__miniGuide, old]) g?.off();
  });

  it("leaves nothing behind when it is taken away", () => {
    document.body.innerHTML = `<button id="a">Go</button>`;
    poll(); press("#a");
    run(quietScript(ID));
    expect("__miniGuide" in window).toBe(false); expect(sessionStorage.length).toBe(0);
    press("#a");
    expect(sessionStorage.length).toBe(0);
  });

  it("finds the fields and parts to cover by what they are, not by what is in them", () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // frames load nothing here, and say so
    document.body.innerHTML = `<input type="password" data-y="1"><input name="cvc" data-y="2"><input id="pin-code" data-y="3"><input aria-label="Security code" data-y="4"><input name="company" data-y="5"><input type="search" value="flu jab" data-y="6"><iframe src="https://js.stripe.example/v3" data-y="7"></iframe><iframe title="Map" data-y="8"></iframe><input type="checkbox" value="x" data-y="9">`;
    poll();
    const c = must(readCovers(run(COVERS_SCRIPT)));
    expect(c.always.map((r) => r.y)).toEqual([1, 2, 3, 4, 7]); expect(c.filled.map((r) => r.y)).toEqual([6]); expect(c.frames.map((r) => r.y)).toEqual([8]);
  });
});

describe("the page's answer", () => {
  const good = { d: "d1", u: "https://a.example/", l: "A", h: "", t: 5, o: 1, n: 0, a: 0, k: true, z: false, g: [0, 0, 1000, 600], q: [] as unknown[] };
  it("is read as text and numbers, and nothing else is taken from it", () => {
    expect(readPoll(null)).toBeNull(); expect(readPoll("{")).toBeNull(); expect(readPoll({ ...good, g: [0, 0, "x", 1] })).toBeNull(); expect(readPoll({ ...good, t: Number.NaN })).toBeNull();
    const e = { i: "d1:1", k: "press", t: 5, n: "x".repeat(900), r: "button", f: "evil", b: [0, 0, 10, 10], sx: 0, sy: 0, vw: 1000, vh: 600, m: 0, d: "d1", u: "" };
    const p = must(readPoll(JSON.stringify({ ...good, q: [e, { ...e, k: "run" }, { ...e, b: [0, 0, -1, 5] }, null, "x", { ...e, i: "');alert(1)//" }] })));
    expect(p.presses.map((x) => [x.id, x.name.length, x.field])).toEqual([["d1:1", 200, ""], ["alert1", 200, ""]]);
    expect(must(readPoll({ ...good, q: Array.from({ length: 500 }, (_, i) => ({ ...e, i: `d1:${i}` })) })).presses).toHaveLength(60);
  });
  it("cannot get code into what is run next", () => { expect(pollScript(`x"});alert(1)//`, [`"]);alert(2)//`])).not.toMatch(/alert\(/); });
});
