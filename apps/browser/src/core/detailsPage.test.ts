// Fill in your details, the page's side (core/detailsPage.page.js) on the made-up pages of test-pages/details: what is seen, that
// hidden fields are neither described nor filled, that a page's own framework notices, and Undo.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { box, filled, inPage, layOut, openPage } from "../test-support/detailsPages";
import { emptySet, planFor, setFromTyped, scopeOf, type DetailSet } from "./details";
import { callScript, fillOps, focusScript, installScript, readCheck, readField, readLook, readTyped, readUndo, readWent, type Look } from "./detailsPage";

const KEY = "_test";
let undoLayout = () => {};
beforeEach(() => { undoLayout = layOut(); });
afterEach(() => { undoLayout(); vi.useRealTimers(); inPage(callScript(KEY, "clear")); document.body.replaceChildren(); });
const look = (): Look => { expect(inPage(installScript(KEY))).toBe(true); const l = readLook(inPage(callScript(KEY, "look"))); if (!l) throw new Error("no answer"); return l; };
const fill = (set: DetailSet) => {
  const l = look(), plan = planFor(l.fields, set, l.lang), t = plan.rows.flatMap((r) => r.targets).filter((x) => !x.waits);
  const went = readWent(inPage(callScript(KEY, "fill", fillOps(t), false)), t.length);
  return { l, plan, t, went };
};
const ada: DetailSet = { ...emptySet("a", "Home", "DE"), given: "Ada", family: "Lovelace", email: "ada@example.com", phone: "+49 151 2345678", street: "Musterstraße 12a", more: "3. Stock", postcode: "10115", city: "Berlin", region: "Berlin", company: "Analytical Engines" };
const sam: DetailSet = { ...emptySet("s", "Work", "US"), given: "Sam", family: "Reyes", email: "sam@harbour.example", phone: "(555) 123-4567", street: "742 Evergreen Terrace", more: "Apt 4", postcode: "97403", city: "Springfield", region: "Oregon", company: "Harbour" };
const hanako: DetailSet = { ...emptySet("h", "自宅", "JP"), given: "花子", family: "山田", givenReading: "ハナコ", familyReading: "ヤマダ", email: "hanako@example.jp", phone: "090-1234-5678", street: "1-2-3", more: "みどりマンション 405", postcode: "150-0002", city: "渋谷区渋谷", region: "東京都" };

describe("the pages people meet", () => {
  it("fills a sign-up with split names and phones, and none of what it must not", () => {
    openPage("signup");
    fill(sam);
    expect(filled()).toEqual({ fname: "Sam", lname: "Reyes", org_nm: "Harbour", contact_mail: "sam@harbour.example", contact_mail2: "sam@harbour.example", phone1: "555", phone2: "123", phone3: "4567", addr: "742 Evergreen Terrace", apt: "Apt 4", town: "Springfield", st: "OR", zip: "97403" });
  });
  it("fills a German address, the salutation and the birth date left to the person", () => {
    openPage("german");
    const { plan } = fill(ada);
    expect(filled()).toEqual({ firma: "Analytical Engines", vorname: "Ada", nachname: "Lovelace", strasse: "Musterstraße", hausnr: "12a", zusatz: "3. Stock", plz: "10115", ort: "Berlin", land: "DEU", cc: "+49", tel: "151 2345678", mail: "ada@example.com" });
    expect(plan.yours).toBe(true);
  });
  it("fills a Japanese address: names and their readings, the postcode in two, the phone in three", () => {
    openPage("japan");
    fill(hanako);
    expect(filled()).toEqual({ sei: "山田", mei: "花子", sei_kana: "ヤマダ", mei_kana: "ハナコ", zip1: "150", zip2: "0002", pref: "13", city: "渋谷区渋谷", addr: "1-2-3", bldg: "みどりマンション 405", tel1: "090", tel2: "1234", tel3: "5678", mail: "hanako@example.jp" });
  });
  it("fills one address of a checkout, with the state that comes after the country, and never the card", async () => {
    vi.useFakeTimers();
    openPage("shop");
    box("s_city").focus();
    const { plan } = fill(sam), state = plan.rows.find((r) => r.targets.some((t) => t.waits));
    expect(plan.part).toBe("ship");
    expect(filled()).toEqual({ email: "sam@harbour.example", s_first: "Sam", s_last: "Reyes", s_country: "US", s_addr1: "742 Evergreen Terrace", s_addr2: "Apt 4", s_city: "Springfield", s_zip: "97403", s_phone: "(555) 123-4567" });
    vi.advanceTimersByTime(300);
    const i = state?.targets[0]?.i ?? -1, late = readCheck(inPage(callScript(KEY, "check", [], [i])), 0, 1)?.lists[0];
    expect(late?.options?.map((o) => o.text)).toEqual(["Choose…", "California", "New York", "Oregon"]);
    expect(inPage(callScript(KEY, "fill", [{ i, option: { value: "OR", text: "Oregon" } }], true))).toEqual(["ok"]);
    expect(box("s_state").value).toBe("OR");
  });
});

describe("fields nobody can see", () => {
  it("neither describes nor fills them, however they are hidden", () => {
    openPage("traps");
    document.elementsFromPoint = (_x: number, y: number) => { const el = [...document.querySelectorAll("input")][Math.floor(y / 40)]; return el?.name === "t9" ? [document.querySelector("i") as Element, el, document.body] : el ? [el, document.body] : []; };
    try {
      const { l } = fill({ ...sam });
      expect(l.fields.map((f) => f.name)).toEqual(["name", "email"]);
      expect(filled()).toEqual({ name: "Sam Reyes", email: "sam@harbour.example" });
    } finally { delete (document as { elementsFromPoint?: unknown }).elementsFromPoint; }
  });
  it("won't fill a field the page hides between the look and the press", () => {
    openPage("signup");
    const l = look(), town = l.fields.find((f) => f.name === "town");
    (box("town").parentElement as HTMLElement).style.display = "none";
    expect(inPage(callScript(KEY, "fill", [{ i: town?.i, text: "Springfield" }], false))).toEqual(["hidden"]);
    expect(box("town").value).toBe("");
  });
  it("won't fill one that became a password box, or a different field", () => {
    openPage("signup");
    const l = look(), of = (n: string) => l.fields.find((f) => f.name === n)?.i;
    box("town").type = "password"; box("addr").name = "card";
    expect(inPage(callScript(KEY, "fill", [{ i: of("town"), text: "x" }, { i: of("addr"), text: "y" }], false))).toEqual(["gone", "gone"]);
  });
});

describe("a page with a mind of its own", () => {
  it("is told the way typing would tell it, so what it keeps is what was filled", () => {
    vi.useFakeTimers();
    openPage("strict");
    const { t } = fill(sam);
    vi.advanceTimersByTime(100);
    expect(filled()).toEqual({ name: "Sam Reyes", email: "sam@harbour.example", city: "Springfield", phone: "555 123 456 7" });
    // It draws itself anew and forgets the city: seen, and put in once more.
    vi.advanceTimersByTime(200);
    const ids = t.map((x) => x.i), city = t.find((x) => x.text === "Springfield");
    const check = readCheck(inPage(callScript(KEY, "check", ids, [])), ids.length, 0);
    expect(check?.held).toEqual(ids.map((i) => (i === city?.i ? "lost" : "ok")));
    inPage(callScript(KEY, "fill", fillOps(city ? [city] : []), true));
    vi.advanceTimersByTime(300);
    expect(box("city").value).toBe("Springfield");
  });
  it("finds a field again after the page put a new one in its place", () => {
    openPage("signup");
    const l = look(), town = l.fields.find((f) => f.name === "town"), old = box("town");
    old.replaceWith(old.cloneNode());
    expect(inPage(callScript(KEY, "fill", [{ i: town?.i, text: "Springfield" }], false))).toEqual(["ok"]);
    expect(box("town").value).toBe("Springfield");
  });
  it("never sends the form, presses anything or moves focus", () => {
    openPage("shop");
    const sent = vi.fn((e: Event) => e.preventDefault()), pressed = vi.fn();
    document.addEventListener("submit", sent); document.addEventListener("click", pressed); document.addEventListener("keydown", pressed);
    box("s_first").focus();
    fill(sam);
    document.removeEventListener("submit", sent); document.removeEventListener("click", pressed); document.removeEventListener("keydown", pressed);
    expect(sent).not.toHaveBeenCalled(); expect(pressed).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box("s_first"));
  });
});

describe("undo and starting from what was typed", () => {
  it("puts back what stood there, and keeps what the person changed since", () => {
    openPage("german");
    box("vorname").value = "Before";
    const { t } = fill({ ...ada });
    expect(box("vorname").value).toBe("Ada");
    inPage(callScript(KEY, "check", t.map((x) => x.i), []));
    box("ort").value = "Potsdam";
    expect(readUndo(inPage(callScript(KEY, "undo")))).toEqual({ back: t.length - 1, left: 1 });
    expect(filled()).toEqual({ vorname: "Before", ort: "Potsdam", land: "DEU" });
  });
  it("says only that something was typed until the person asks to start from it, and then reads details alone", () => {
    openPage("signup");
    for (const [k, v] of Object.entries({ fname: "Sam", lname: "Reyes", ssn: "123-45-6789", dob: "01/02/1990", pw: "hunter2", town: "Springfield", st: "OR", phone1: "555", phone2: "123", phone3: "4567" })) box(k).value = v;
    const l = look();
    expect(JSON.stringify(l)).not.toMatch(/Sam|Reyes|6789|1990|hunter2|Springfield/);
    expect(l.fields.find((f) => f.name === "fname")?.has).toBe(true);
    const ids = scopeOf(l.fields).known.map((k) => k.f.i), typed = readTyped(inPage(callScript(KEY, "read", ids)), ids);
    expect(JSON.stringify([...typed])).not.toMatch(/6789|1990|hunter2/);
    expect(setFromTyped(l.fields, typed, "n", "Home", "en")).toMatchObject({ given: "Sam", family: "Reyes", city: "Springfield", region: "OR", phone: "555 123 4567" });
  });
  it("answers the offer with how the field in hand is marked, leaves nothing in the page, and ignores a frame", () => {
    openPage("signup");
    expect(inPage(focusScript())).toBeNull();
    box("town").value = "Springfield"; box("town").focus();
    const before = Object.getOwnPropertyNames(window).length, f = inPage(focusScript());
    expect(readField(f)).toMatchObject({ name: "town", label: "City / Town" });
    expect(JSON.stringify(f)).not.toContain("Springfield");
    expect(Object.getOwnPropertyNames(window).length).toBe(before);
    box("pw").focus();
    expect(inPage(focusScript())).toBeNull();
    const frame = document.createElement("iframe"); document.body.append(frame); frame.focus();
    expect(inPage(focusScript())).toBeNull();
  });
  it("tells a form that would send over plain http", () => {
    openPage("signup");
    expect(look().plain).toEqual([]);
  });
});

describe("answers from a page that lies", () => {
  it("keeps only fields that make sense, and bounds them", () => {
    expect(readLook(null)).toBeNull(); expect(readLook({ fields: "all" })).toBeNull();
    const l = readLook({ fields: [{ i: 0, tag: "input", label: "x".repeat(5000) }, { i: 0, tag: "input" }, { i: 1, tag: "script" }, { i: 1e9, tag: "input" }, { i: 2, tag: "select", options: Array(9999).fill({ value: {}, text: 4 }) }], lang: "<b>" });
    expect(l?.fields.map((f) => f.i)).toEqual([0, 2]);
    expect(l?.fields[0]?.label.length).toBe(100); expect(l?.fields[1]?.options?.length).toBe(400); expect(l?.lang).toBe("");
    expect(readWent(["ok", { evil: 1 }], 2)).toEqual(["ok", "gone"]); expect(readWent(["ok"], 2)).toBeNull();
    expect(readUndo({ back: "9" })).toEqual({ back: 0, left: 0 });
  });
  it("sends text that can't end the script it travels in", () => {
    expect(callScript(KEY, "fill", [{ i: 0, text: "</script>\u2028" }])).not.toMatch(/<\/script>|\u2028/);
  });
});
