// @vitest-environment happy-dom
// Flow SRC-11: where a picked snippet or symbol goes. Into the field the person was typing in when the palette opened (a
// shell field directly, an app's pane by asking its app), else onto the clipboard, and the toast says which happened.
import { afterEach, describe, expect, it, vi } from "vitest";
import { caretSpot, deliverText, putAtCaret, snippetSaid, spotForAppText, symbolSaid, type DeliverDeps } from "./insert";

function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const add = <T extends HTMLElement>(el: T): T => { document.body.append(el); return el; };
afterEach(() => { document.body.replaceChildren(); });

function deps(over: Partial<DeliverDeps> = {}) {
  const copied: string[] = [];
  const said: { msg: string; icon: string }[] = [];
  const d: DeliverDeps = {
    copy: async (t) => { copied.push(t); },
    toast: (msg, o) => { said.push({ msg, icon: o.icon }); },
    ...over,
  };
  return { d, copied, said };
}

describe("noting where the person was typing", () => {
  it("keeps a text field's caret, since the palette's own field takes the selection away", () => {
    const ta = add(document.createElement("textarea"));
    ta.value = "Hello there";
    ta.setSelectionRange(6, 11);
    const spot = caretSpot(ta);
    expect(spot).toEqual({ kind: "field", el: ta, caret: { start: 6, end: 11 } });
  });

  it("keeps an editable region's range when the caret is inside it", () => {
    const div = add(document.createElement("div"));
    div.setAttribute("contenteditable", "true");
    div.textContent = "abc";
    const r = document.createRange();
    r.setStart(must(div.firstChild), 1); r.collapse(true);
    const sel = must(document.getSelection());
    sel.removeAllRanges(); sel.addRange(r);
    const spot = caretSpot(div);
    expect(spot?.kind).toBe("field");
    expect(spot && spot.kind === "field" && spot.caret && "startOffset" in spot.caret ? spot.caret.startOffset : -1).toBe(1);
  });

  it("notes an app's pane by its frame", () => {
    const f = add(document.createElement("iframe"));
    f.dataset.item = "pane-1";
    expect(caretSpot(f)).toEqual({ kind: "pane", frame: f, itemId: "pane-1" });
  });

  it("notes nothing for a button, a password field, the palette itself, a frame that is not a pane, or nothing", () => {
    expect(caretSpot(add(document.createElement("button")))).toBeNull();
    const pw = add(document.createElement("input")); pw.type = "password";
    expect(caretSpot(pw)).toBeNull();
    const pal = add(document.createElement("div")); pal.className = "palette";
    const inPal = document.createElement("input"); pal.append(inPal);
    expect(caretSpot(inPal)).toBeNull();
    expect(caretSpot(add(document.createElement("iframe")))).toBeNull();
    expect(caretSpot(document.createElement("input"))).toBeNull(); // not on the page
    expect(caretSpot(null)).toBeNull();
  });
});

describe("putting the text there", () => {
  it("types into a shell field at the kept caret", async () => {
    const ta = add(document.createElement("textarea"));
    ta.value = "Hello there";
    ta.setSelectionRange(6, 11);
    const spot = caretSpot(ta);
    ta.setSelectionRange(0, 0); // the palette's field took focus and the caret moved
    expect(await putAtCaret(spot, "world")).toBe(true);
    expect(ta.value).toBe("Hello world");
  });

  it("asks an app's pane, and takes its answer", async () => {
    const f = add(document.createElement("iframe"));
    f.dataset.item = "pane-1";
    const askPane = vi.fn(async () => true);
    expect(await putAtCaret(caretSpot(f), "🚢", { askPane })).toBe(true);
    expect(askPane).toHaveBeenCalledWith("pane-1", f, "🚢");
    expect(await putAtCaret(caretSpot(f), "🚢", { askPane: async () => false })).toBe(false);
    expect(await putAtCaret(caretSpot(f), "🚢", { askPane: async () => { throw new Error("gone"); } })).toBe(false);
  });

  it("inserts into a pane the shell has no frame for as nothing (copy instead)", async () => {
    const f = add(document.createElement("iframe"));
    f.dataset.item = "no-such-pane";
    expect(await putAtCaret(caretSpot(f), "x")).toBe(false);
  });

  it("puts nothing anywhere with no spot or no text", async () => {
    expect(await putAtCaret(null, "x")).toBe(false);
    const ta = add(document.createElement("textarea"));
    expect(await putAtCaret(caretSpot(ta), "")).toBe(false);
  });
});

describe("inserting or copying, and saying which", () => {
  it("says it inserted when the field took it, and copies nothing", async () => {
    const ta = add(document.createElement("textarea"));
    const { d, copied, said } = deps();
    expect(await deliverText(caretSpot(ta), "→", symbolSaid("→"), d)).toBe("inserted");
    expect(ta.value).toBe("→");
    expect(copied).toEqual([]);
    expect(said).toEqual([{ msg: "Inserted → at the cursor.", icon: "check" }]);
  });

  it("copies when there was no field, and says it copied", async () => {
    const { d, copied, said } = deps();
    expect(await deliverText(null, "Hi Marco", snippetSaid("Meeting follow-up"), d)).toBe("copied");
    expect(copied).toEqual(["Hi Marco"]);
    expect(said).toEqual([{ msg: "Copied “Meeting follow-up”.", icon: "copy" }]);
  });

  it("copies when the pane's app would not take it", async () => {
    const f = add(document.createElement("iframe"));
    f.dataset.item = "pane-1";
    const { d, copied, said } = deps({ askPane: async () => false });
    expect(await deliverText(caretSpot(f), "x", symbolSaid("x"), d)).toBe("copied");
    expect(copied).toEqual(["x"]);
    expect(said[0].msg).toBe("Copied x");
  });

  it("says so when the clipboard refuses, and keeps quiet in the floating palette", async () => {
    const refuse = deps({ copy: async () => { throw new Error("denied"); } });
    expect(await deliverText(null, "x", snippetSaid("S"), refuse.d)).toBe("failed");
    expect(refuse.said).toEqual([{ msg: "Mini could not access the clipboard.", icon: "warn" }]);
    const quiet = deps();
    expect(await deliverText(null, "x", snippetSaid("S"), quiet.d, true)).toBe("copied");
    expect(quiet.said).toEqual([]);
  });
});

describe("text an app wrote", () => {
  const spot = { kind: "pane", frame: document.createElement("iframe"), itemId: "t" } as const;
  const app = (id: string) => () => id;
  it("is not typed into a terminal when it has more than one line: each would run", () => {
    expect(spotForAppText(spot, "ls\nrm -rf x\n", app("dev.mini.terminal"))).toBeNull();
    expect(spotForAppText(spot, "ls\r", app("dev.mini.terminal"))).toBeNull();
    expect(spotForAppText(spot, "ls", app("dev.mini.terminal"))).toBe(spot);
    expect(spotForAppText(spot, "a\nb", app("dev.mini.notes"))).toBe(spot);
    expect(spotForAppText(null, "a\nb", app("dev.mini.terminal"))).toBeNull();
  });
});
