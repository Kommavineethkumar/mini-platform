// A web page as the few things core/extract.ts and core/blocks.ts ask of a document, for the worker, which has no DOM. So a copy the
// worker keeps (core/copies.ts) is the same article the view would have saved. Scripts, styles and comments are left out before the
// page is read, so nothing of them can be taken for text.
import { withoutSilent } from "./pageTree";
import { parseXml, type XmlNode } from "./xml";

/** Pieces read of one page: as in core/pageTree.ts, what fits in the worker's memory. */
const PIECES_MAX = 40_000;

class Words {
  readonly nodeType = 3;
  readonly childNodes: PageNode[] = [];
  readonly nodeValue: string;
  readonly textContent: string;
  constructor(text: string) { this.nodeValue = text; this.textContent = text; }
}

class PageElement {
  readonly nodeType = 1;
  readonly nodeValue = null;
  readonly childNodes: PageNode[] = [];
  readonly localName: string;
  readonly parentElement: PageElement | null;
  readonly #attrs: Record<string, string>;
  constructor(name: string, attrs: Record<string, string>, parent: PageElement | null) { this.localName = name; this.#attrs = attrs; this.parentElement = parent; }
  getAttribute(name: string): string | null { return Object.hasOwn(this.#attrs, name) ? this.#attrs[name] ?? "" : null; }
  hasAttribute(name: string): boolean { return Object.hasOwn(this.#attrs, name); }
  get textContent(): string {
    const parts: string[] = [];
    const read = (el: PageElement) => { for (const k of el.childNodes) if (k instanceof PageElement) read(k); else parts.push(k.nodeValue); };
    read(this);
    return parts.join("");
  }
}
type PageNode = Words | PageElement;

/** The document. It has only what the two readers use, so it is typed as theirs here and nowhere else. */
export function pageDocument(html: string): Document {
  const root = new PageElement("html", {}, null);
  let body: PageElement | null = null;
  const fill = (from: XmlNode, el: PageElement) => {
    for (const kid of from.kids) {
      if (typeof kid === "string") { el.childNodes.push(new Words(kid)); continue; }
      // One `html` holds everything, whatever the page wrote around or beside it.
      if (kid.name === "html" && el === root) { fill(kid, root); continue; }
      const made = new PageElement(kid.name, kid.attrs, el);
      if (kid.name === "body") body ??= made;
      el.childNodes.push(made);
      fill(kid, made); // as deep as parseXml goes, which has a cap
    }
    from.kids.length = 0; // read, and no longer needed: a large page fits in memory once, not twice
  };
  fill(parseXml(withoutSilent(html), { html: true, nodes: PIECES_MAX }), root);
  return { documentElement: root, body: body ?? root } as unknown as Document;
}
