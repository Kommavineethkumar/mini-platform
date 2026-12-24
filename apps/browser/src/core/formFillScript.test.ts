// @vitest-environment happy-dom
// The page scripts behind "Fill in with my details", run in a page. happy-dom lays nothing out, so each field says where it is
// (`data-at="x,y,w,h"`, else it is in sight) and nothing lies over it unless `data-over` says what does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanSet, type DetailSet } from "./formDetails";
import { hasDetailFields, planFill, readPageForm, type PageForm } from "./formFields";
import { emptyFormScript, fillFormScript, readEmptied, readFilled, readFormScript } from "./formFillScript";

const ann = cleanSet({ id: "a", label: "Home", given: "Ann", family: "Lee", email: "ann@example.com", phone: "+44 7700 900123", line1: "1 High St", city: "Leeds", region: "Kent", postcode: "LS1 1AA", country: "GB" }) as DetailSet;
const run = (script: string): unknown => new Function(`return ${script}`)();
const page = (html: string): PageForm => { document.body.innerHTML = html; return read(); };
const read = () => { const f = readPageForm(run(readFormScript())); if (!f) throw new Error("not read"); return f; };
const el = <T extends HTMLElement = HTMLInputElement>(sel: string) => document.querySelector<T>(sel) as T;
const fill = (form = read(), only: (label: string) => boolean = () => true) => {
  const rows = planFill(form, ann).rows.filter((r) => only(r.label));
  return readFilled(run(fillFormScript(location.href, rows.map((r) => ({ key: r.key, texts: r.texts, ...(r.option !== undefined ? { option: { at: r.option, text: r.shown } } : {}) })))));
};
const labels = (form: PageForm) => planFill(form, ann).rows.map((r) => r.label);

beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const [x = 10, y = 10, w = 200, h = 30] = (this.getAttribute("data-at") ?? "").split(",").filter(Boolean).map(Number);
    return { x, y, left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, toJSON: () => ({}) } as DOMRect;
  });
  // Nothing at a spot counts as nothing over it.
  document.elementFromPoint = () => document.querySelector("[data-over]");
});
afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = ""; });

const shop = `<form id="f"><label for="n">Full name *</label><input id="n"><label>Email <input name="email" type="email"></label><label for="t">Phone</label><input id="t" type="tel">
  <label for="c">Country</label><select id="c"><option value="">Choose</option><option value="FR">France</option><option value="GB">United Kingdom</option></select>
  <label for="p">Password</label><input id="p" type="password"><input type="hidden" name="city"><input type="checkbox" name="phone"><button>Send</button></form>`;

describe("reading", () => {
  it("answers what each field asks for, never what is typed in it", () => {
    const raw = (() => { document.body.innerHTML = shop; el("#n").value = "SECRET NAME"; el("#p").value = "SECRET PASS"; return run(readFormScript()); })();
    expect(JSON.stringify(raw)).not.toContain("SECRET");
    const f = readPageForm(raw) as PageForm;
    expect(f.fields.map((x) => [x.label, x.type, x.filled])).toEqual([["Full name *", "text", true], ["Email", "email", false], ["Phone", "tel", false], ["Country", "select-one", false], ["Password", "password", true]]);
    expect(hasDetailFields(f)).toBe(true);
    expect(planFill(f, ann)).toMatchObject({ kept: ["Full name"], never: ["Password"] });
  });
  it("finds fields in a web component", () => {
    document.body.innerHTML = `<x-box></x-box>`;
    const box = el<HTMLElement>("x-box").attachShadow({ mode: "open" });
    box.innerHTML = `<label for="a">City</label><input id="a">`;
    expect(labels(read())).toContain("City");
  });
  it("leaves alone a read-only or switched-off field", () => {
    expect(labels(page(`<label>City <input readonly></label><label>Email <input disabled></label><label>Postcode <input></label>`))).toEqual(["Postcode"]);
  });
  it("knows which form the person was in", () => {
    document.body.innerHTML = `<form><input name="email"></form><form><input name="city" id="here"><input name="zip"></form>`;
    el("#here").focus();
    const f = read();
    expect(f.at).toBe(f.fields.find((x) => x.name === "city")?.form);
  });
});

describe("a field nobody can see is not filled in", () => {
  it.each([
    ["display none", `<div style="display:none"><input name="city"></div>`],
    ["invisible", `<input name="city" style="visibility:hidden">`],
    ["see-through", `<div style="opacity:0.05"><input name="city"></div>`],
    ["off the left edge", `<input name="city" data-at="-5000,10,200,30">`],
    ["above the page", `<input name="city" data-at="10,-900,200,30">`],
    ["far off to the right", `<input name="city" data-at="9000,10,200,30">`],
    ["one pixel large", `<input name="city" data-at="10,10,1,1">`],
    ["cut off by its box", `<div style="overflow-x:hidden;overflow-y:hidden" data-at="10,10,300,1"><input name="city"></div>`],
    ["slid out of its box", `<div style="overflow-x:hidden;overflow-y:hidden" data-at="10,10,300,100"><input name="city" data-at="400,10,200,30"></div>`],
    ["clipped away", `<input name="city" style="clip-path:inset(50%)">`],
    ["hidden from screen readers", `<div aria-hidden="true"><input name="city"></div>`],
    ["switched off with its part", `<div inert><input name="city"></div>`],
    ["text too small to read", `<input name="city" style="font-size:1px">`],
    ["under something", `<input name="city"><div data-over style="position:fixed">Hello</div>`],
  ])("%s", (_, html) => {
    const f = page(`<label for="e">Email</label>${html}`);
    expect(planFill(f, ann)).toMatchObject({ rows: [], unseen: 1 });
    // Not even when it is asked for by name.
    const done = readFilled(run(fillFormScript(location.href, [{ key: f.fields[0]?.key ?? "", texts: ["Leeds"] }])));
    expect(done?.done).toEqual([]);
    expect(el('[name="city"]').value).toBe("");
  });
  it("but one further down, or in a box that scrolls, is", () => {
    expect(labels(page(`<label>City <input data-at="10,4000,200,30"></label>`))).toEqual(["City"]);
    expect(labels(page(`<div style="overflow-x:hidden;overflow-y:hidden" data-at="0,0,500,500"><div style="overflow-y:auto" data-at="0,0,500,500"><label>City <input data-at="10,900,200,30"></label></div></div>`))).toEqual(["City"]);
  });
});

describe("filling in", () => {
  it("fills what was ticked, tells the page, and does not send the form", () => {
    page(shop);
    const seen: string[] = [];
    document.body.addEventListener("input", (e) => seen.push(`input ${(e.target as HTMLElement).id}`));
    document.body.addEventListener("change", (e) => seen.push(`change ${(e.target as HTMLElement).id}`));
    const sent = vi.fn((e: Event) => e.preventDefault());
    el<HTMLFormElement>("#f").addEventListener("submit", sent);
    const done = fill(undefined, (l) => l !== "Phone");
    expect(done).toMatchObject({ held: false });
    expect([el("#n").value, el('[name="email"]').value, el("#t").value, el("#c").value, el("#p").value]).toEqual(["Ann Lee", "ann@example.com", "", "GB", ""]);
    expect(seen).toContain("input n");
    expect(seen).toContain("change c");
    expect(sent).not.toHaveBeenCalled();
  });
  it("stops a page that sends the form as soon as a field changes, and lets it send again afterwards", () => {
    page(shop);
    const f = el<HTMLFormElement>("#f"), sent = vi.fn((e: Event) => e.preventDefault());
    f.addEventListener("submit", sent);
    el("#c").addEventListener("change", () => { f.requestSubmit(); f.submit(); f.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(fill()?.held).toBe(true);
    expect(sent).not.toHaveBeenCalled();
    expect(Object.hasOwn(f, "submit")).toBe(false);
    f.dispatchEvent(new Event("submit", { cancelable: true }));
    expect(sent).toHaveBeenCalledTimes(1);
  });
  it("goes through the page's own setter, so a framework sees the change", () => {
    page(`<label>City <input id="x"></label>`);
    const own = vi.fn();
    Object.defineProperty(el("#x"), "value", { configurable: true, get: () => "", set: own });
    fill();
    expect(own).not.toHaveBeenCalled();
  });
  it("writes a detail another way when the page would not take the first", () => {
    page(`<label>Phone <input id="t" pattern="\\+[0-9]+"></label>`);
    fill();
    expect(el("#t").value).toBe("+447700900123");
  });
  it("leaves a field alone that was filled in, or turned into another list, since it was read", () => {
    const f = page(shop);
    el("#n").value = "Bo";
    el<HTMLSelectElement>("#c").innerHTML = `<option value="">Choose</option><option>Alpha</option><option>Beta</option>`;
    fill(f);
    expect(el("#n").value).toBe("Bo");
    expect(el("#c").value).toBe("");
  });
  it("does nothing on another page", () => {
    page(shop);
    expect(run(fillFormScript("https://other.example/", [{ key: "x", texts: ["y"] }]))).toBeNull();
    expect(run(emptyFormScript("https://other.example/", []))).toBeNull();
  });
  it("keeps a value with quotes and tags a value", () => {
    const f = page(`<label>City <input id="x"></label>`);
    run(fillFormScript(location.href, [{ key: f.fields[0]?.key ?? "", texts: [`"</script>\u2028'\\`] }]));
    expect(el("#x").value).toContain(`"</script>`);
  });
});

describe("undo", () => {
  it("empties what was filled in, puts a list back, and keeps what the person changed", () => {
    page(shop);
    const done = fill();
    el("#n").value = "Ann B. Lee";
    el("#t").value = "+44 (7700) 900-123";
    expect(readEmptied(run(emptyFormScript(location.href, done?.done ?? [])))).toEqual({ emptied: 3, left: 1 });
    expect([el("#n").value, el('[name="email"]').value, el("#t").value, el("#c").value]).toEqual(["Ann B. Lee", "", "", ""]);
  });
});

it("reads only an answer of the right shape", () => {
  for (const bad of [null, 1, {}, { done: 1 }]) expect(readFilled(bad)).toBeNull();
  expect(readFilled({ done: [null, { key: 1 }, { key: "a", now: "b", was: "c" }] })).toEqual({ held: false, done: [{ key: "a", now: "b", was: -1 }] });
  for (const bad of [null, {}, { emptied: "1", left: 0 }]) expect(readEmptied(bad)).toBeNull();
});
