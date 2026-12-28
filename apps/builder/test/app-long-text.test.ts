// @vitest-environment node
// Long text in a made app (core/app/longText.ts): how a notes field is read and shown, the buttons for typing it, and where it goes in:
// the app's own form, Mini's window for one record, and the page that is printed.
import { Window } from "happy-dom";
import { describe, expect, it, vi } from "vitest";
import { longBootSource } from "../src/core/app/longText";
import { appBootSource } from "../src/core/app/runtime";
import { surfacesOf } from "../src/core/app/surfaces";

const TABLE = { name: "leads", one: "lead", many: "leads", title: "name", fields: [{ name: "name", type: "text" }, { name: "notes", type: "long" }] } as never;
const TEAM = ["Ana", "Ana Costa", "Bo Lind", "José Prado"];

/** The page's `mini.long` with teammates and a Mini that opens websites. */
function page(team: string[] = TEAM, answer = "") {
  const win = new Window({ url: "https://app.test/" });
  const open = vi.fn(async (_url: string) => answer);
  let api: any = null;
  (win as any).__mb = { plug: (fn: any) => { api = fn(null, null, null, () => ({ people: () => team.map((name) => ({ name, me: false })), open })); } };
  new Function("window", longBootSource([TABLE]))(win);
  const doc = win.document as unknown as Document;
  const long = api.long as (what: unknown, words?: unknown) => HTMLElement;
  const html = (text: unknown) => long(text).innerHTML.replace(/ (?:role="link"|tabindex="0"|title="[^"]*")/g, "");
  const typing = (value: string, from = value.length, to = from) => {
    const field = doc.createElement("textarea");
    field.value = value;
    const bar = long(field);
    doc.body.append(bar, field);
    field.focus();
    field.setSelectionRange(from, to);
    const heard = vi.fn();
    field.addEventListener("input", heard);
    const key = (name: string, more = {}) => {
      const e = new (win as any).KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...more });
      ((doc.activeElement as Element | null) ?? field).dispatchEvent(e);
      return e as KeyboardEvent;
    };
    const press = (name: string) => {
      const b = [...bar.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === name || x.textContent === name);
      if (!b) throw new Error(`no button ${name}`);
      b.click();
    };
    const type = (text: string) => {
      const at = field.selectionStart;
      field.value = field.value.slice(0, at) + text + field.value.slice(at);
      field.setSelectionRange(at + text.length, at + text.length);
      field.dispatchEvent(new (win as any).Event("input", { bubbles: true }));
    };
    return { field, bar, heard, key, press, type, names: () => [...bar.querySelectorAll('[role="option"]')].map((b) => b.textContent) };
  };
  return { win, doc, long, html, typing, open };
}

describe("a long text that is shown", () => {
  it("stays as it was typed when nothing in it asks for more", () => {
    const { html } = page();
    expect(html("One.\nTwo,  with room.")).toBe("<p>One.\nTwo,  with room.</p>");
    expect(html("One.\n\n\nTwo.")).toBe("<p>One.</p><p>Two.</p>");
    expect(html("")).toBe("");
    expect(html(null)).toBe("");
    for (const plain of ["#1 on the list", "-5 degrees", "2.5 kg", "a - b", "3 * 4 * 5", "bo@example.com", "[not a link]", "2026. was good"]) expect(html(plain)).toBe(`<p>${plain}</p>`);
  });

  it("has headings of two sizes", () => {
    const { html } = page();
    expect(html("# Visit\nAll well.\n## Next ##\nCall back.")).toBe("<h3>Visit</h3><p>All well.</p><h4>Next</h4><p>Call back.</p>");
  });

  it("has lists, in lists, with the numbers that were typed", () => {
    const { html } = page();
    expect(html("Bring:\n- cups\n* plates\n• forks\nThanks")).toBe("<p>Bring:</p><ul><li>cups</li><li>plates</li><li>forks</li></ul><p>Thanks</p>");
    expect(html("3. third\n5) fifth")).toBe('<ol><li value="3">third</li><li value="5">fifth</li></ol>');
    expect(html("- a\n  - b\n  - c\n- d")).toBe("<ul><li>a<ul><li>b</li><li>c</li></ul></li><li>d</li></ul>");
    expect(html("1. a\n   - b\n2. c")).toBe('<ol><li value="1">a<ul><li>b</li></ul></li><li value="2">c</li></ol>');
    expect(html("- a\n\n- b\n\nEnd")).toBe("<ul><li>a</li><li>b</li></ul><p>End</p>");
    expect(html("- a\n  more of a\n- b")).toBe("<ul><li>a\nmore of a</li><li>b</li></ul>");
    expect(html("- a\n1. b")).toBe('<ul><li>a</li></ul><ol><li value="1">b</li></ol>');
  });

  it("makes links of addresses, and leaves the sentence's own marks out", () => {
    const { html, long } = page();
    const at = (text: string) => [...long(text).querySelectorAll("a")].map((a) => [a.textContent, a.title]);
    expect(at("See https://example.com/menu.")).toEqual([["https://example.com/menu", "https://example.com/menu"]]);
    expect(at("(www.example.com/a_(b))")).toEqual([["www.example.com/a_(b)", "https://www.example.com/a_(b)"]]);
    // Typed by hand, without the start of the address.
    expect(at("[the menu](example.com/menu) and [shop](shop.example.com)")).toEqual([["the menu", "https://example.com/menu"], ["shop", "https://shop.example.com/"]]);
    expect(at("[a](b) [note](see below) [x](javascript:a.com/) [y](me@example.com)")).toEqual([]);
    expect(at("[the menu](https://example.com/menu?a=1) and http://wiki/x")).toEqual([["the menu", "https://example.com/menu?a=1"], ["http://wiki/x", "http://wiki/x"]]);
    expect(html("[the menu](https://example.com/menu)")).toBe('<p><span><a data-at="https://example.com/menu">the menu</a></span></p>');
    expect(html("https://example.com/menu")).not.toContain("data-at");
  });

  it("makes no link of what is not a plain web address, and shows where one goes when its words say another", () => {
    const { long } = page();
    for (const text of ["javascript:alert(1)", "[x](javascript:alert(1))", "https://bo:secret@example.com/", "[x](https://bo:secret@example.com/)", "file:///etc/x", "https://", "[x](data:text/html,1)", `https://example.com/${"a".repeat(2100)}`]) {
      const el = long(text);
      expect(el.querySelector("a")).toBeNull();
      expect(el.textContent).toBe(text);
    }
    expect(long("[https://bank.example](https://other.example/in)").textContent).toBe("https://other.example/in");
    expect(long("[bank.example](https://other.example/in)").textContent).toBe("https://other.example/in");
    expect(long("[bank.example](https://bank.example/)").textContent).toBe("bank.example");
  });

  it("never reads a person's words as markup", () => {
    const { long } = page(["<img src=x>"]);
    const el = long('# <img src=x onerror=alert(1)>\n- <script>1</script>\n@<img src=x> https://example.com/"><b>');
    expect(el.querySelector("img,script,b")).toBeNull();
    expect(el.querySelector("h3")?.textContent).toBe("<img src=x onerror=alert(1)>");
  });

  it("marks the teammates who use the app, by the longest name, and nobody else", () => {
    const { long } = page();
    const at = (text: string) => [...long(text).querySelectorAll(".mini-at")].map((a) => a.textContent);
    expect(at("@Ana Costa asked @bo lind, not @Anabel or @Mo. mail@Ana @José Prado's")).toEqual(["@Ana Costa", "@Bo Lind", "@José Prado"]);
    expect(at("(@Ana)")).toEqual(["@Ana"]);
    expect(page([]).long("@Ana").querySelector(".mini-at")).toBeNull();
  });

  it("opens a link through Mini, says why when it does not, and presses nothing around it", async () => {
    const { win, doc, long, open } = page(TEAM, "Websites open once the app is added to Mini.");
    const row = doc.createElement("div");
    const pressed = vi.fn();
    row.addEventListener("click", pressed);
    row.append(long("https://example.com/a"));
    doc.body.append(row);
    const a = row.querySelector("a") as HTMLAnchorElement;
    expect(a.hasAttribute("href")).toBe(false);
    a.click();
    a.dispatchEvent(new (win as any).KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
    expect(open.mock.calls).toEqual([["https://example.com/a"], ["https://example.com/a"]]);
    expect(pressed).not.toHaveBeenCalled();
    expect(row.querySelector('[role="status"]')?.textContent).toBe("Websites open once the app is added to Mini.");
  });

  it("reads the longest text a field keeps in a moment", () => {
    const { long } = page();
    for (const one of ["[", "[a](", "@", "https://a.b/(", "- a\n", "# ", "(((", "www.", " - ", "@Ana "]) {
      const began = performance.now();
      long(one.repeat(Math.floor(20000 / one.length)));
      expect(performance.now() - began, one).toBeLessThan(1500);
    }
  });
});

describe("a long text that is typed", () => {
  it("turns lines into a heading or a list and back, and the form hears of it", () => {
    const { typing } = page();
    const one = typing("Visit");
    one.press("Heading");
    expect(one.field.value).toBe("# Visit");
    expect(one.heard).toHaveBeenCalled();
    one.press("Heading");
    expect(one.field.value).toBe("Visit");
    const some = typing("before\na\n\nb\nafter", 7, 11);
    some.press("List");
    expect(some.field.value).toBe("before\n- a\n\n- b\nafter");
    some.press("Numbered list");
    expect(some.field.value).toBe("before\n1. a\n\n2. b\nafter");
    some.press("Numbered list");
    expect(some.field.value).toBe("before\na\n\nb\nafter");
    const empty = typing("");
    empty.press("List");
    expect([empty.field.value, empty.field.selectionStart]).toEqual(["- ", 2]);
  });

  it("goes on with a list at Enter, and ends it on an empty one", () => {
    const { typing } = page();
    const t = typing("1. cups");
    expect(t.key("Enter").defaultPrevented).toBe(true);
    expect(t.field.value).toBe("1. cups\n2. ");
    t.key("Enter");
    expect(t.field.value).toBe("1. cups\n");
    expect(t.key("Enter").defaultPrevented).toBe(false);
    expect(typing("  - a").key("Enter", { shiftKey: true }).defaultPrevented).toBe(false);
    expect(typing("- a", 0).key("Enter").defaultPrevented).toBe(false);
  });

  it("asks for a link's address in the row of buttons, and names the link by the chosen words", () => {
    const { doc, typing, long } = page();
    const t = typing("See the menu today", 4, 12);
    t.press("Link");
    const input = t.bar.querySelector("input") as HTMLInputElement;
    expect(doc.activeElement).toBe(input);
    input.value = "nothing";
    t.press("Add");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    input.value = "example.com/menu_(new)";
    t.key("Enter");
    expect(t.field.value).toBe("See [the menu](https://example.com/menu_%28new%29) today");
    expect(long(t.field.value).textContent).toBe("See the menu today");
    expect(t.bar.querySelector("input")).toBeNull();
    const bare = typing("See");
    bare.press("Link");
    (bare.bar.querySelector("input") as HTMLInputElement).value = "https://example.com/a";
    bare.press("Add");
    expect(bare.field.value).toBe("See https://example.com/a");
    const none = typing("See");
    none.press("Link");
    expect(none.key("Escape").defaultPrevented).toBe(true);
    expect([none.field.value, doc.activeElement === none.field]).toEqual(["See", true]);
  });

  it("makes a link of the words an address is pasted over", () => {
    const { win, typing } = page();
    const t = typing("the menu", 0, 8);
    const e = new (win as any).Event("paste", { bubbles: true, cancelable: true });
    e.clipboardData = { getData: () => "https://example.com/menu" };
    t.field.dispatchEvent(e);
    expect(t.field.value).toBe("[the menu](https://example.com/menu)");
  });

  it("offers the teammates after an @, by any part of the name and without its accents", () => {
    const { typing } = page();
    const t = typing("Ask ");
    t.type("@");
    expect(t.names()).toEqual(["Ana", "Ana Costa", "Bo Lind", "José Prado"]);
    t.type("jo");
    expect(t.names()).toEqual(["José Prado"]);
    t.key("Enter");
    expect(t.field.value).toBe("Ask @José Prado ");
    expect(t.names()).toEqual([]);
    t.type("@co");
    t.key("Tab");
    expect(t.field.value).toBe("Ask @José Prado @Ana Costa ");
    t.type("@");
    t.key("ArrowDown");
    t.key("ArrowDown");
    expect(t.bar.querySelector('[aria-selected="true"]')?.textContent).toBe("Bo Lind");
    expect(t.key("Escape").defaultPrevented).toBe(true);
    expect(t.names()).toEqual([]);
    t.type("b");
    expect(t.names()).toEqual([]);
    const mail = typing("bo");
    mail.type("@");
    expect(mail.names()).toEqual([]);
  });

  it("has no button for names where nobody else is there, one row for one field, and the app's own words", () => {
    const { doc, long, typing } = page([]);
    expect([...typing("").bar.querySelectorAll("button")].map((b) => b.title)).toEqual(["Heading", "List", "Numbered list", "Link"]);
    const field = doc.createElement("textarea");
    const bar = long(field, ["Überschrift", "Liste"]);
    expect(long(field)).toBe(bar);
    expect([...bar.querySelectorAll("button")].map((b) => b.title).slice(0, 3)).toEqual(["Überschrift", "Liste", "Numbered list"]);
    expect([...bar.querySelectorAll("button")].map((b) => b.tabIndex)).toEqual([0, -1, -1, -1]);
  });
});

describe("where it is", () => {
  const html = (fields: string) => `<!doctype html><html><head><title>x</title></head><body><main></main><script type="application/json" data-mini-tables>{"leads":{"one":"lead","title":"name","fields":{${fields}}}}</script><script>mini.table("leads").all()</script></body></html>`;
  it("goes only into an app that keeps long text, which can then open websites", () => {
    const has = html('"name":"text!","notes":"long"'), none = html('"name":"text!"');
    expect(appBootSource(surfacesOf(has), has)).toContain("mini-long");
    expect(surfacesOf(has).links).toBe(true);
    expect(appBootSource(surfacesOf(none), none)).not.toContain("mini-long");
    expect(surfacesOf(none).links).toBeUndefined();
  });
});
