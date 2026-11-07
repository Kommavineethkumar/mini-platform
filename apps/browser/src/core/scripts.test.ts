import { beforeEach, describe, expect, it } from "vitest";
import { clickScript, findCountScript, readScript, typeScript } from "./scripts";

const run = <T = any>(script: string): T => (0, eval)(script) as T;

beforeEach(() => {
  // happy-dom has no layout: give every element a size so "visible" checks pass.
  (Element.prototype as any).getBoundingClientRect = () => ({ left: 0, top: 0, width: 80, height: 20, right: 80, bottom: 20 });
  (Element.prototype as any).scrollIntoView = () => {};
  document.title = "Fixture";
  document.body.innerHTML = `
    <a id="more" href="https://example.com/more">Read more</a>
    <a href="javascript:void(0)">Skip me</a>
    <button id="ok">Save changes</button>
    <button id="cancel">Cancel</button>
    <form id="f"><input id="q" name="q"><textarea id="t"></textarea><input id="pw" type="password" name="pw"><input id="cc" name="card_number"><input id="cc2" autocomplete="cc-number"><div id="ce" contenteditable="true"></div><span id="nope">x</span></form>
    <p>Hello <b>world</b> and world again</p>`;
  document.getElementById("ok")!.addEventListener("click", () => document.body.setAttribute("data-clicked", "ok"));
});

describe("clickScript", () => {
  it("clicks by selector", () => {
    const r = run(clickScript({ selector: "#ok" }));
    expect(r).toMatchObject({ ok: true, tag: "button", text: "Save changes" });
    expect(document.body.getAttribute("data-clicked")).toBe("ok");
  });
  it("clicks by visible text, exact first then closest partial", () => {
    expect(run(clickScript({ text: "cancel" }))).toMatchObject({ ok: true, text: "Cancel" });
    expect(run(clickScript({ text: "save" }))).toMatchObject({ ok: true, tag: "button" });
  });
  it("reports not_found for unknown selector, bad selector and unknown text", () => {
    expect(run(clickScript({ selector: "#missing" }))).toEqual({ ok: false, reason: "not_found" });
    expect(run(clickScript({ selector: "###" }))).toEqual({ ok: false, reason: "not_found" });
    expect(run(clickScript({ text: "no such control" }))).toEqual({ ok: false, reason: "not_found" });
  });
  it("refuses password fields", () => {
    expect(run(clickScript({ selector: "#pw" }))).toMatchObject({ ok: false, reason: "guard" });
  });
  it("embeds user input safely (quotes, backticks, script tags, line separators)", () => {
    const nasty = `"); document.body.setAttribute('pwned','1'); ("\`</script> `;
    expect(run(clickScript({ text: nasty }))).toEqual({ ok: false, reason: "not_found" });
    expect(document.body.getAttribute("pwned")).toBeNull();
  });
});

describe("typeScript", () => {
  it("types into an input and fires input/change", () => {
    const seen: string[] = [];
    const q = document.getElementById("q") as HTMLInputElement;
    q.addEventListener("input", () => seen.push("input:" + q.value));
    q.addEventListener("change", () => seen.push("change"));
    expect(run(typeScript({ selector: "#q", text: "tauri v2" }))).toEqual({ ok: true, submitted: false });
    expect(q.value).toBe("tauri v2");
    expect(seen).toEqual(["input:tauri v2", "change"]);
  });
  it("types into textareas and contenteditable", () => {
    run(typeScript({ selector: "#t", text: "line one\nline two" }));
    expect((document.getElementById("t") as HTMLTextAreaElement).value).toBe("line one\nline two");
    run(typeScript({ selector: "#ce", text: "rich" }));
    expect(document.getElementById("ce")!.textContent).toBe("rich");
  });
  it("submits with Enter and the form", () => {
    let submitted = false, enter = false;
    const f = document.getElementById("f") as HTMLFormElement;
    (f as any).requestSubmit = () => { submitted = true; };
    document.getElementById("q")!.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Enter") enter = true; });
    expect(run(typeScript({ selector: "#q", text: "x", submit: true }))).toEqual({ ok: true, submitted: true });
    expect(submitted && enter).toBe(true);
  });
  it("Guard: refuses password and payment fields", () => {
    for (const sel of ["#pw", "#cc", "#cc2"]) {
      expect(run(typeScript({ selector: sel, text: "secret" })), sel).toMatchObject({ ok: false, reason: "guard" });
    }
    expect((document.getElementById("pw") as HTMLInputElement).value).toBe("");
  });
  it("rejects non-editable and missing elements", () => {
    expect(run(typeScript({ selector: "#nope", text: "x" }))).toMatchObject({ ok: false, reason: "not_editable" });
    expect(run(typeScript({ selector: "#zzz", text: "x" }))).toMatchObject({ ok: false, reason: "not_found" });
  });
});

describe("readScript / findCountScript", () => {
  it("returns title, text and web links only", () => {
    const r = run(readScript());
    expect(r.title).toBe("Fixture");
    expect(r.links).toEqual([{ text: "Read more", href: "https://example.com/more" }]);
  });
  it("bounds links to 100 and text to the cap", () => {
    document.body.innerHTML = Array.from({ length: 150 }, (_, i) => `<a href="https://x.dev/${i}">link ${i}</a>`).join("") + "x".repeat(500);
    const r = run(readScript(100));
    expect(r.links).toHaveLength(100);
    expect(r.text.length).toBeLessThanOrEqual(100);
  });
  it("counts case-insensitive matches", () => {
    (document.body as any).innerText = document.body.textContent;
    expect(run(findCountScript("WORLD"))).toEqual({ count: 2 });
    expect(run(findCountScript(""))).toEqual({ count: 0 });
  });
});
