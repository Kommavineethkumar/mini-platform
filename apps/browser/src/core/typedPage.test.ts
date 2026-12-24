// Keep what you type, the page's side (core/typedPage.page.js) on the made-up pages of test-pages/typed: only a person's typing counts,
// the words come out only after a yes, what became of them, and putting them back.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { area, byPerson, eraseAll, inPage, layOutBoxes, openTypedPage, typeIn } from "../test-support/typedPages";
import { sumOf } from "./typed";
import { boxesScript, callScript, installScript, readBoxes, readPut, readTick, type Told } from "./typedPage";

const KEY = "_typed", LONG = "We walked from hut to hut, and the last one was still open in October.";
let undo = () => {}, told: Told[] = [];
beforeEach(() => { vi.useFakeTimers(); undo = layOutBoxes(); told = []; });
afterEach(() => { inPage(callScript(KEY, "stop")); undo(); vi.useRealTimers(); document.body.replaceChildren(); });
const open = (name: string) => { openTypedPage(name); expect(inPage(installScript(KEY, "d1"))).toBe(true); };
const tick = () => { const t = readTick(inPage(callScript(KEY, "tick", told))); if (!t) throw new Error("no answer"); return t.boxes; };
/** One look that says yes to every box, as the Browser does with a comment. */
const words = () => { for (const b of tick()) if (b.marks) told = [...told.filter((x) => x[0] !== b.n), [b.n, b.sig, true]]; return tick(); };
const boxes = (sums: number[] = []) => { const f = readBoxes(inPage(boxesScript(KEY, sums))); if (!f) throw new Error("no answer"); return f; };
const editor = () => document.querySelector(".ed") as HTMLElement;

describe("what counts as typed", () => {
  it("says how a box is marked first, and its words only after a yes", () => {
    open("comment");
    typeIn(area("comment"), LONG);
    const [first] = tick();
    expect(first?.marks).toMatchObject({ tag: "textarea", name: "comment", label: "Add a comment", hint: "Be kind", nth: 0, peers: [] });
    expect(JSON.stringify(first)).not.toContain("hut");
    told = [[first?.n ?? 0, first?.sig ?? 0, true]];
    expect(tick()[0]).toMatchObject({ text: LONG, end: "" });
    expect(tick()).toEqual([]);
  });
  it("after a no the words stay in the page, also when more is typed", () => {
    open("comment"); typeIn(area("comment"), LONG);
    const [b] = tick(); told = [[b?.n ?? 0, b?.sig ?? 0, false]];
    expect(tick()).toEqual([]); typeIn(area("comment"), "More."); expect(tick()).toEqual([]);
  });
  it("not a few words, not what a script puts there, and not what stood there before", () => {
    open("comment");
    typeIn(area("comment"), "Nice route."); expect(tick()).toEqual([]);
    area("reply").value = LONG; area("reply").dispatchEvent(new Event("input", { bubbles: true })); expect(tick()).toEqual([]);
    typeIn(area("reply"), "Hi."); expect(tick()).toEqual([]);
    // Enough of the person's own by now: the whole box, since that is what they were writing in.
    typeIn(area("reply"), " And this is what I think of it."); expect(words()[0]?.text).toBe(`${LONG}Hi. And this is what I think of it.`);
  });
  it("never a password box, a number or a list, and a form's password and card are told with the box", () => {
    open("signin"); typeIn(area("pw"), LONG); expect(tick()).toEqual([]);
    typeIn(area("message"), LONG); expect(tick()[0]?.marks?.peers.map((p) => p.type)).toEqual(["text", "password"]);
    open("pay"); typeIn(area("note"), LONG); expect(tick().find((b) => b.marks?.name === "note")?.marks?.peers.map((p) => p.auto)).toEqual(["cc-number", ""]);
  });
  it("asks again when the form around the box has become another", () => {
    open("comment"); typeIn(area("comment"), LONG); words();
    const pw = document.createElement("input"); pw.type = "password"; area("comment").form?.append(pw);
    typeIn(area("comment"), " More."); expect(tick()[0]).toMatchObject({ marks: { peers: [{ type: "password" }] } }); expect(tick()[0]).not.toHaveProperty("text");
  });
});

describe("a rich text editor", () => {
  const write = (s: string) => { typeIn(editor().lastElementChild as HTMLElement, s); vi.advanceTimersByTime(300); };
  it("is read line by line, though it draws itself anew with each change", () => {
    open("editor");
    write("The first line of my review."); write(" It goes on.");
    expect(words()[0]).toMatchObject({ text: "The first line of my review. It goes on." });
    const [b] = boxes().boxes; expect(b).toMatchObject({ tag: "rich", label: "Your review", len: 40 });
  });
  it("keeps empty lines and drops the editor's own marks", () => {
    open("comment");
    const ed = document.createElement("div"); ed.setAttribute("contenteditable", "true"); ed.innerHTML = "<p>One<br></p>\n<p><br></p><ul><li>two <b>bold</b></li><li>three\u200b</li></ul><div>four<br>five</div><span aria-hidden=\"true\">hint</span>";
    document.body.append(ed); byPerson(ed, "keydown", { key: "x" }); ed.append(" and thirty letters more, typed here."); byPerson(ed, "input"); vi.advanceTimersByTime(300);
    expect(words()[0]?.text).toBe("One\n\ntwo bold\nthree\nfour\nfive\nand thirty letters more, typed here.");
  });
});

describe("what became of it", () => {
  const end = (name: string, act: () => void) => { open(name); const el = area(name === "timeout" ? "report" : "comment"); typeIn(el, LONG); words(); act(); vi.advanceTimersByTime(100); return tick(); };
  it("lost: the page emptied the box, or took it away and came back blank", () => {
    expect(end("comment", () => { area("comment").value = ""; })[0]).toMatchObject({ end: "lost" });
    const gone = end("timeout", () => { (document.getElementById("here") as HTMLElement).textContent = "Your session has ended."; });
    expect(gone).toEqual([]); expect(tick()[0]).toMatchObject({ end: "gone" });
  });
  it("sent: the page emptied it right after the person pressed its button", () => {
    open("comment"); typeIn(area("reply"), LONG); words();
    byPerson(document.querySelector("#quick button") as Element, "click"); byPerson(document.getElementById("quick") as Element, "submit");
    expect(area("reply").value).toBe(""); expect(tick()[0]).toMatchObject({ end: "sent", sent: true });
  });
  it("on its way: the form went off with the page", () => { expect(end("comment", () => { byPerson(area("comment").form as Element, "submit"); })[0]).toMatchObject({ end: "", sent: true, text: LONG }); });
  it("cleared: the person took it out themselves", () => { expect(end("comment", () => eraseAll(area("comment")))[0]).toMatchObject({ end: "cleared", text: LONG }); });
  it("another draft in the same box is another text", () => {
    open("comment"); const el = area("comment"); typeIn(el, LONG); words();
    el.value = "A draft for somebody else, put here by the page."; typeIn(el, " And thirty letters of mine, too.");
    const all = words(); expect(all).toHaveLength(1); expect(all[0]?.text).toContain("somebody else"); expect(all[0]?.n).not.toBe(1);
  });
});

describe("bringing it back", () => {
  it("knows the boxes and how full they are, not their words, and whether the page shows the words already", () => {
    open("comment"); area("comment").value = "abc";
    const sum = sumOf(LONG) as number;
    expect(boxes([sum]).shown).toEqual([]); expect(boxes().boxes.map((b) => [b.name, b.len])).toEqual([["comment", 3], ["reply", 0]]);
    expect(JSON.stringify(boxes())).not.toContain("abc");
    const said = document.createElement("div"); said.innerHTML = `<b>We walked</b> from hut to hut, and the last one was still open in October.`; document.body.append(said);
    expect(boxes([sum]).shown).toEqual([sum]);
  });
  const put = (i: number, text: string, way: "paste" | "type" = "type") => readPut(inPage(callScript(KEY, "put", i, text, way)));
  it("puts the words in as typing would arrive, and what is added after is kept with them", () => {
    open("comment"); const heard = vi.fn(); area("comment").addEventListener("input", heard); boxes();
    expect(put(0, LONG).went).toBe("ok"); expect(area("comment").value).toBe(LONG); expect(heard).toHaveBeenCalledOnce(); expect(document.activeElement).toBe(area("comment"));
    const kept = readPut(inPage(callScript(KEY, "kept", 0, LONG))); expect(kept).toMatchObject({ went: "ok" }); expect(kept.n).toBeGreaterThan(0);
    expect(tick()).toEqual([]); typeIn(area("comment"), " Yes."); expect(words()[0]).toMatchObject({ n: kept.n, text: `${LONG} Yes.` });
  });
  it("goes after other words, and replaces only a piece of its own", () => {
    open("comment"); area("comment").value = "Dear Marta,"; boxes(); put(0, LONG); expect(area("comment").value).toBe(`Dear Marta,\n\n${LONG}`);
    area("comment").value = "We walked from hut"; boxes(); put(0, LONG); expect(area("comment").value).toBe(LONG);
    open("job"); area("headline").value = "Sam"; boxes(); expect(put(boxes().boxes.find((b) => b.name === "headline")?.i ?? -1, LONG).went).toBe("busy"); expect(area("headline").value).toBe("Sam");
  });
  it("tells an editor only what is missing after what it holds, line by line", () => {
    document.body.innerHTML = '<div contenteditable="true" aria-label="Note"><b>Packing</b><div>Rope</div></div>'; inPage(installScript(KEY, "d1")); boxes();
    const did: unknown[] = [], doc = document as unknown as { execCommand?: unknown }; doc.execCommand = (c: string, _u: unknown, v?: string) => { did.push(v ?? c); return true; };
    try { put(0, "Packing\nRope\nTwo hats\nTea"); expect(did).toEqual(["insertParagraph", "Two hats", "insertParagraph", "Tea"]); did.length = 0; put(0, "All other words\nhere"); expect(did).toEqual(["insertParagraph", "All other words", "insertParagraph", "here"]); } finally { delete doc.execCommand; }
    expect(document.querySelector("b")?.textContent).toBe("Packing");
  });
  it("says so when the page didn't keep them, or the box is gone", () => {
    open("comment"); boxes(); put(0, LONG); area("comment").value = ""; expect(readPut(inPage(callScript(KEY, "kept", 0, LONG)))).toMatchObject({ went: "lost" });
    area("comment").remove(); expect(put(0, LONG).went).toBe("gone"); expect(put(9, LONG).went).toBe("gone");
  });
  it("lets go of everything when it is told to stop", () => { open("comment"); typeIn(area("comment"), LONG); inPage(callScript(KEY, "stop")); expect(inPage(callScript(KEY, "tick", []))).toBeNull(); expect(() => typeIn(area("comment"), "x")).not.toThrow(); });
});

describe("answers of a page that isn't honest", () => {
  it("are bounded and dropped", () => {
    expect(readTick(null)).toBeNull(); expect(readTick({ doc: 1, boxes: [] })).toBeNull(); expect(readBoxes({ doc: "d", boxes: "x" })).toBeNull();
    const t = readTick({ doc: "d", boxes: [{ n: 1, sig: 1, end: "", text: "x".repeat(60_000) }, { n: 1, sig: 1, end: "", text: "twice" }, { n: 2, sig: 1, end: "won", text: "a" }, { n: -1, sig: 1, end: "", text: "a" }, { n: 3, sig: 1, end: "" }, { n: 4, sig: 1, end: "", marks: { tag: "select" } }] });
    expect(t?.boxes).toHaveLength(1); expect(t?.boxes[0]?.text).toHaveLength(50_000);
    // What it doesn't say about a mask counts as masked.
    expect(readTick({ doc: "d", boxes: [{ n: 1, sig: 1, end: "", marks: { tag: "textarea" } }] })?.boxes[0]?.marks?.masked).toBe(true);
    expect(callScript(KEY, "put", 0, "</script>\u2028", "type")).not.toMatch(/<\/script>|\u2028/);
  });
});
