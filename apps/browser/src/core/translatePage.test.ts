// @vitest-environment happy-dom
// The page side of Translate a page, run for real on small pages (tools/e2e/fixtures/translate): what it reads, how the page's own
// nodes take the new words, and that the original comes back exactly. happy-dom draws nothing, so places are given here.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { callScript, DECLARED_LANG, installScript, newKey, readApplied, readKeptAt, readTaken, type Passage, type Taken } from "./translatePage";

const dir = resolve(import.meta.dirname, "../../../../tools/e2e/fixtures/translate");
const answers = JSON.parse(readFileSync(join(dir, "answers.json"), "utf8")) as Record<string, Record<string, string | null>>;
const run = (src: string): unknown => new Function(`return (${src})`)();
const at = (id: string) => document.getElementById(id) as HTMLElement;
let key = "";

function show(html: string, attrs: Record<string, string> = {}, css = "") {
  for (const a of [...document.documentElement.attributes]) document.documentElement.removeAttribute(a.name);
  for (const [k, v] of Object.entries(attrs)) document.documentElement.setAttribute(k, v);
  document.head.innerHTML = css ? `<style>${css}</style>` : "";
  document.body.innerHTML = html;
}
function fixture(name: string) {
  const src = readFileSync(join(dir, name), "utf8");
  show((/<body>([\s\S]*)<\/body>/.exec(src)?.[1] ?? "").replace(/<script>[\s\S]*?<\/script>/g, ""), { lang: /<html lang="(\w+)"/.exec(src)?.[1] ?? "" }, /<style>([\s\S]*)<\/style>/.exec(src)?.[1]);
}
const install = (lang = "en", dirOf: "ltr" | "rtl" = "ltr") => { key = newKey(); expect(run(installScript(key, { lang, dir: dirOf, maxChars: 4000, holdMs: 50 }))).toBe(true); };
const take = (all = false, n = 40, chars = 9000) => readTaken(run(callScript(key, "take", n, chars, 0.8, all)), 4000) as Taken;
const apply = (items: Passage[]) => readApplied(run(callScript(key, "apply", items)));
/** Take what is near and put in what the pretend model says. */
function translate(to = "en", all = false) {
  const t = take(all);
  const known = answers[to] ?? {};
  const r = apply(t.items.flatMap((p) => { const text = known[p.text]; return text ? [{ id: p.id, text }] : []; }));
  return { texts: t.items.map((p) => p.text), items: t.items, ...r };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

const box = (y: number) => ({ x: 10, y, left: 10, top: y, right: 210, bottom: y + 20, width: 200, height: 20, toJSON() {} }) as DOMRect;
beforeEach(() => {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const far = this.closest(".far") ? 5000 : 0, all = [...document.querySelectorAll("*")].indexOf(this);
    return box(far + all);
  });
  Range.prototype.getBoundingClientRect = function (this: Range) { return (this.startContainer as Element).getBoundingClientRect(); };
  // happy-dom draws cells and body groups as if they sat in the line.
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el) => {
    const s = real(el), d = { TD: "table-cell", TH: "table-cell", TBODY: "table-row-group", THEAD: "table-header-group" }[el.tagName];
    return d ? new Proxy(s, { get: (t, k) => (k === "display" ? d : Reflect.get(t, k)) }) : s;
  });
});
afterEach(() => { if (key) run(callScript(key, "clear")); key = ""; document.body.innerHTML = ""; vi.restoreAllMocks(); vi.useRealTimers(); });

describe("reading the page", () => {
  it("reads by block, with links and bold words as markers, and never what must be left alone", () => {
    fixture("fr.html"); install();
    const texts = take().items.map((p) => p.text);
    expect(texts).toContain("Le ⟦1⟧port rouge⟦/1⟧ ouvre à ⟦2⟧sept heures⟦/2⟧ tous les matins.");
    expect(texts).toContain("Tapez ⟦1/⟧ puis attendez ⟦2⟧un instant⟦/2⟧.");
    // A list item's own words, without the list inside it; a link that is the whole item is read without a marker.
    for (const t of ["Marée haute à midi", "Prévoir des bottes", "Marée basse", "Bar de ligne", "Capitainerie du port", "Votre nom"]) expect(texts).toContain(t);
    for (const no of ["ls -la", "Maison Le Goff", "Liberté", "Texte caché", "Bonjour", "Écrivez", "bonjour", "port@example.org", "4,50"]) expect(texts.join("\n")).not.toContain(no);
    expect(texts).not.toContain("Plus bas, la plage dort sous la brume.");
  });
  it("brings what is in view first and the rest only as it comes near, or when all is asked for", () => {
    show(`<p class="far">Très loin</p><p>Tout près</p>`); install();
    expect(take().items.map((p) => p.text)).toEqual(["Tout près"]);
    expect(take().items).toEqual([]);
    expect(take(true).items.map((p) => p.text)).toEqual(["Très loin"]);
  });
  it("keeps to the number and size of passages it was asked for", () => {
    show(Array.from({ length: 9 }, (_, i) => `<p>Phrase ${"abc"[i % 3]} ${i}</p>`).join("")); install();
    const a = take(false, 4);
    expect([a.items.length, a.more]).toEqual([4, true]);
    expect(take(false, 40, 20).items).toHaveLength(2);
    expect(take().items).toHaveLength(3);
  });
  it("skips icon fonts, private letters, addresses and a page that says no", () => {
    show(`<p style="font-family: 'Material Icons'">home</p><p><i style="font-family: FontAwesome">x</i> Accueil</p><p>https://example.org/a</p><p>42</p>`); install();
    expect(take().items.map((p) => p.text)).toEqual(["Accueil"]);
    run(callScript(key, "clear"));
    show("<p>Bonjour</p>", { translate: "no" }); install();
    expect(take()).toMatchObject({ items: [], state: { noTranslate: true, found: 0 } });
  });
  it("reads an open shadow root", () => {
    show(`<div id="h"></div>`); at("h").attachShadow({ mode: "open" }).innerHTML = "<p>Bonjour ombre</p>"; install();
    const [p] = take().items as [Passage];
    expect(p.text).toBe("Bonjour ombre");
    apply([{ id: p.id, text: "Hello shadow" }]);
    expect(at("h").shadowRoot?.textContent).toBe("Hello shadow");
  });
  it("leaves no name on the page that shows up in a loop, and takes nothing with it when it goes", () => {
    fixture("fr.html"); const before = document.body.innerHTML; install();
    expect(Object.keys(window)).not.toContain(key);
    translate();
    run(callScript(key, "clear"));
    expect(document.body.innerHTML).toBe(before);
    expect(run(callScript(key, "take", 1, 1, 1, false))).toBeNull();
    expect(run(DECLARED_LANG)).toBe("fr");
    key = "";
  });
});

describe("putting the words in", () => {
  it("moves the page's own link and bold word, keeps them working, and brings the original back exactly", () => {
    fixture("fr.html");
    const before = document.body.innerHTML, link = at("lien"), own = [...at("intro").childNodes]; let pressed = 0;
    link.addEventListener("click", (e) => { e.preventDefault(); pressed++; });
    install();
    const r = translate();
    expect(r.bad).toEqual([]);
    expect(at("intro").textContent).toBe("Every morning at seven o'clock the red harbour opens.");
    expect(at("lien")).toBe(link);
    expect(link.getAttribute("href")).toBe("https://example.org/horaires");
    link.click(); expect(pressed).toBe(1);
    expect(own.every((n) => n.parentNode === at("intro"))).toBe(true);
    expect(at("commande").innerHTML).toContain("<code>ls -la quai</code>");
    expect(at("commande").textContent).toBe("Type ls -la quai and wait a moment.");
    expect(at("adresse").querySelectorAll("br")).toHaveLength(2);
    expect(at("intro").getAttribute("lang")).toBe("en");
    run(callScript(key, "show", false));
    expect(document.body.innerHTML).toBe(before);
    run(callScript(key, "show", true));
    expect(at("intro").textContent).toContain("red harbour");
    run(callScript(key, "show", false));
    expect(document.body.innerHTML).toBe(before);
  });
  it("puts words between two links that had none, and takes them out again", () => {
    show(`<p id="p">Voir <a>ici</a><b>là</b></p>`); const before = document.body.innerHTML; install();
    const [p] = take().items as [Passage];
    expect(p.text).toBe("Voir ⟦1⟧ici⟦/1⟧⟦2⟧là⟦/2⟧");
    apply([{ id: p.id, text: "See ⟦1⟧here⟦/1⟧ and ⟦2⟧there⟦/2⟧ too" }]);
    expect(at("p").innerHTML).toBe("See <a>here</a> and <b>there</b> too");
    run(callScript(key, "show", false));
    expect(document.body.innerHTML).toBe(before);
  });
  it("keeps the original when a marker is missing, doubled, crossed or somewhere else", () => {
    const html = `<p id="p">Un <a>lien <b>gras</b></a> et <i>un mot</i></p>`;
    for (const bad of [
      "A link", "A ⟦1⟧link⟦/1⟧ and ⟦3⟧a word⟦/3⟧", "A ⟦1⟧link ⟦2⟧bold⟦/2⟧⟦/1⟧ and ⟦3⟧a⟦/3⟧ ⟦3⟧word⟦/3⟧", "A ⟦1⟧link ⟦2⟧bold⟦/1⟧⟦/2⟧ ⟦3⟧a word⟦/3⟧",
      "A ⟦1⟧link⟦/1⟧ ⟦2⟧bold⟦/2⟧ ⟦3⟧a word⟦/3⟧", "A ⟦1⟧link ⟦2/⟧⟦/1⟧ ⟦3⟧a word⟦/3⟧", "A ⟦1⟧link ⟦2⟧bold⟦/2⟧⟦/1⟧ ⟦3⟧a word⟦/3⟧ ⟦4/⟧", "A ⟦1⟧link ⟦2⟧bold⟦/2⟧⟦/1⟧ ⟦3⟧a word", "A ⟧⟦1⟧link ⟦2⟧bold⟦/2⟧⟦/1⟧ ⟦3⟧a word⟦/3⟧",
    ]) {
      show(html); const before = document.body.innerHTML; install();
      const [p] = take().items as [Passage];
      expect(apply([{ id: p.id, text: bad }]), bad).toEqual({ done: [], bad: [p.id], gone: [] });
      expect(document.body.innerHTML).toBe(before);
      run(callScript(key, "clear"));
    }
  });
  it("shows an answer's tags as words, never as a page", () => {
    show("<p id=p>Bonjour monde</p>"); install();
    const [p] = take().items as [Passage];
    apply([{ id: p.id, text: `<img src=x onerror="alert(1)"></script>` }]);
    expect(at("p").children).toHaveLength(0);
    expect(at("p").textContent).toContain("<img src=x");
  });
  it("turns a block round for a language read from the right, and back again", () => {
    fixture("en.html"); const before = document.body.innerHTML; install("ar", "rtl");
    translate("ar");
    expect([at("open").getAttribute("dir"), at("open").getAttribute("lang")]).toEqual(["rtl", "ar"]);
    expect([at("kept").getAttribute("dir"), at("kept").getAttribute("lang")]).toEqual(["rtl", "ar"]);
    run(callScript(key, "show", false));
    expect(document.body.innerHTML).toBe(before);
  });
  it("turns a list as a whole with its items, and turns it back with the last of them", () => {
    show(`<ul id="list"><li id="one">High tide</li><li id="two">Low tide</li></ul>`); install("ar", "rtl");
    const before = document.body.innerHTML;
    apply(take().items.map((p) => ({ id: p.id, text: "المد" })));
    expect([at("list").getAttribute("dir"), at("one").getAttribute("dir")]).toEqual(["rtl", "rtl"]);
    run(callScript(key, "show", false));
    expect(document.body.innerHTML).toBe(before);
  });
  it("keeps a row of links in its order", () => {
    show(`<p id="row"><a>Marées</a> | <a>Prix</a></p>`); install("ar", "rtl");
    expect(take().items.map((p) => p.text)).toEqual(["Marées", "Prix"]);
    apply([{ id: 1, text: "المد" }]);
    expect([at("row").hasAttribute("dir"), at("row").querySelector("a")?.getAttribute("dir")]).toEqual([false, "rtl"]);
  });
  it("counts what stayed in its own language and rings it on the page", () => {
    fixture("fr.html"); install();
    const t = take(), id = (s: string) => t.items.find((p) => p.text.startsWith(s))?.id;
    run(callScript(key, "keep", [id("Le phare")], "number")); run(callScript(key, "keep", [id("Les mouettes")], "lost"));
    expect(take().state.kept).toEqual({ number: 1, lost: 1, long: 0 });
    expect(readKeptAt(run(callScript(key, "kept", 0)))).toEqual({ at: 1, of: 2 });
    expect(at("faux").style.outlineStyle).toBe("solid");
    run(callScript(key, "kept", 1));
    expect([at("faux").hasAttribute("style"), at("perdu").style.outlineStyle === "solid"]).toEqual([false, true]);
  });
  it("gives a passage back to be asked for again", () => {
    show("<p>Bonjour monde</p>"); install();
    const [p] = take().items as [Passage];
    run(callScript(key, "release", [p.id]));
    expect(take().items).toEqual([p]);
  });
});

describe("a page that changes", () => {
  beforeEach(() => { fixture("redraws.html"); install(); translate(); });
  it("leaves words the page puts back, and never fights over them", async () => {
    expect(at("own").textContent).toBe("The page keeps its words.");
    for (let i = 0; i < 3; i++) {
      (at("own").firstChild as Text).data = "La page garde ses mots."; await settle();
      expect(take().items).toEqual([]);
      expect(at("own").textContent).toBe("La page garde ses mots.");
    }
    expect(at("own").hasAttribute("lang")).toBe(false);
  });
  it("lets a count in a translated sentence move on, and shows the page's own count in the original", async () => {
    (at("n").firstChild as Text).data = "4"; await settle();
    expect(take().items).toEqual([]);
    expect(at("count").textContent).toBe("Boats in the harbour: 4");
    run(callScript(key, "show", false));
    expect(at("count").textContent).toBe("Bateaux au port : 4");
  });
  it("translates what the page adds, and only that", async () => {
    const p = document.createElement("p"); p.textContent = "Nouvelle numéro 2"; at("feed").append(p); await settle();
    expect(translate().texts).toEqual(["Nouvelle numéro 2"]);
    expect(p.textContent).toBe("News item 2");
  });
  it("gives up on a block the page keeps making anew", async () => {
    for (let i = 0; i < 6; i++) {
      const w = document.createElement("p"); w.id = "whole"; w.textContent = "Tout est redessiné."; at("whole").replaceWith(w); await settle();
      translate();
    }
    expect(at("whole").textContent).toBe("Tout est redessiné.");
    expect(take().items).toEqual([]);
  });
  it("translates a menu each time it is opened, however often, when that is now and then", async () => {
    let t = Date.now(); vi.spyOn(Date, "now").mockImplementation(() => t);
    for (let i = 0; i < 6; i++) {
      t += 20_000;
      const m = document.createElement("div"); m.textContent = "Première nouvelle"; document.body.append(m); await settle();
      translate();
      expect(m.textContent).toBe("First piece of news");
      m.remove(); await settle(); take();
    }
  });
  it("never throws when the page removes its own nodes, as React does", async () => {
    const p = at("count"), text = p.firstChild as Text;
    expect(() => p.removeChild(text)).not.toThrow(); await settle();
    expect(() => take()).not.toThrow();
    expect(() => run(callScript(key, "show", false))).not.toThrow();
  });
  it("does not ask again and again for a clock", async () => {
    const c = document.createElement("p"); at("feed").append(c); let asked = 0;
    for (let i = 0; i < 12; i++) { c.textContent = `Il est midi et ${i} secondes`; await settle(); asked += take().items.length; }
    expect(asked).toBeLessThan(6);
  });
});

describe("the original, one gesture away", () => {
  const press = (type: string, k: string) => window.dispatchEvent(new KeyboardEvent(type, { key: k }));
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const point = (el: Element, ctrlKey = false) => {
    document.elementFromPoint = () => el;
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 20 + Math.random(), clientY: el.getBoundingClientRect().top + 5, ctrlKey } as PointerEventInit));
  };
  beforeEach(() => { fixture("fr.html"); install(); translate(); });
  it("shows a passage's own words while Control is held over it, and only that passage", async () => {
    point(at("intro")); press("keydown", "Control"); await wait(80);
    expect(at("intro").textContent).toContain("port rouge");
    expect(at("titre").textContent).toBe("The harbour in winter");
    expect(take().state.peeked).toBe(true);
    press("keyup", "Control");
    expect(at("intro").textContent).toContain("red harbour");
  });
  it("does the same for the passage with keyboard focus", async () => {
    at("lien").focus(); window.dispatchEvent(new Event("focusin")); press("keydown", "Control"); await wait(80);
    expect(at("intro").textContent).toContain("port rouge");
    window.dispatchEvent(new Event("blur"));
    expect(at("intro").textContent).toContain("red harbour");
  });
  it("works from the pointer alone, when the keyboard is still in Mini's own bar", async () => {
    point(at("intro"), true); await wait(80);
    expect(at("intro").textContent).toContain("port rouge");
    point(at("intro"), false);
    expect(at("intro").textContent).toContain("red harbour");
  });
  it("stays out of the way of Copy and other shortcuts", async () => {
    point(at("intro")); press("keydown", "Control"); press("keydown", "c"); await wait(80);
    expect(at("intro").textContent).toContain("red harbour");
  });
});

it("reads the page's answers strictly", () => {
  expect(readTaken(null, 10)).toBe("gone");
  expect(readTaken({ failed: true }, 10)).toBeNull();
  const t = readTaken({ items: [{ id: 1, text: "a" }, { id: 1, text: "b" }, { id: -1, text: "c" }, { id: 2, text: "x".repeat(11) }, { id: 3, text: 4 }, null], more: "yes", state: { found: 1e9, kept: { number: "2" }, frame: 3 } }, 10);
  expect(t).toEqual({ items: [{ id: 1, text: "a" }], more: false, state: { found: 100_000, done: 0, kept: { number: 0, lost: 0, long: 0 }, noTranslate: false, peeked: false, frame: null } });
  expect(callScript("k", "apply", [{ id: 1, text: "</script>\u2028" }])).not.toMatch(/<|\u2028/);
});
