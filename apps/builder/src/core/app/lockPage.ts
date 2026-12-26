// A preview page that holds the person's own data (realPreview.ts) must have no way to send it on. The preview's sandbox and
// its content policy already stop every request (fetch, sockets, beacons, pictures, styles, fonts, forms, windows). A browser has
// a few ways out that no content policy covers, so this page is also locked:
//
//   - only the scripts Builder put in it run: the policy names each by its hash in place of 'unsafe-inline', so a note whose text
//     is markup, a nested page or an address made by the app can never start another script;
//   - before the app's script runs, `bootLocked` takes away what reaches the network without a request (WebRTC, spoken text that
//     an online voice reads) and keeps `<link>` and nested frames out of the page, since `<link rel="preconnect">` alone tells a
//     website's name server whatever its address says;
//   - addresses in links are not looked up ahead of a press;
//   - Builder's own page lets no frame of its go to another address (`keepFramesHere`).
//
// Pure apart from `keepFramesHere`, which adds one element to the head it is given.
import { scriptType } from "./sanitize";
import { sha256Base64 } from "./sha256";

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const RUNS = /^(?:|module|text\/javascript|application\/javascript|text\/ecmascript|application\/ecmascript)$/;
/** Elements that open a connection, or a page of their own, by being in the document. `bootLocked` has the same list. */
const LOCKED_TAG_RE = /<(?:[^\s/>]*:)?(?:link|iframe|frame|object|embed|fencedframe|portal)[\s/>]/i;

/** The preview frame of a locked page. Unlike preview.ts `previewSandbox` it saves no file: the person's data stays in the frame. */
export const LOCKED_SANDBOX = "allow-scripts allow-forms allow-modals";

/** Whether an app's page can be locked: none of the elements above in its markup, and a script that reads the same to everyone. */
export function lockable(html: string): boolean {
  if (LOCKED_TAG_RE.test(html.replace(SCRIPT_RE, ""))) return false;
  // `<!--` in a script changes where a browser thinks the script ends, so what it runs could differ from what was hashed.
  for (const m of html.matchAll(SCRIPT_RE)) if ((m[2] ?? "").includes("<!--")) return false;
  return true;
}

/** `doc` (preview.ts `buildAppDoc`) with its policy, `open`, made strict and `bootLocked` as its first script. */
export function lockPage(doc: string, open: string): string {
  // A browser reads line ends this way before it looks at a script, so the hashes are of the same text.
  const page = doc.replace(/\r\n?/g, "\n").replace(/\0/g, "");
  const first = `<script>(${bootLocked.toString().replace(/<!--/g, "<\\!--").replace(/<\/(script)/gi, "<\\/$1")})(window);</script>`;
  const sources = new Set<string>();
  for (const m of `${first}${page}`.matchAll(SCRIPT_RE)) if (RUNS.test(scriptType(m[1] ?? ""))) sources.add(`'sha256-${sha256Base64(m[2] ?? "")}'`);
  const strict = open.replace("script-src 'unsafe-inline'", `script-src ${[...sources].join(" ")}`);
  if (strict === open || !page.includes(open)) throw new Error("The preview could not be locked.");
  return page.replace(open, () => `${strict}\n<meta http-equiv="x-dns-prefetch-control" content="off">\n${first}`);
}

/**
 * From now on no frame inside `doc` may go to another address. Every frame Builder makes is written out in place (`srcdoc`), so none
 * needs to; without this, a page may still send its own frame to a `data:` address, whose markup this module never sees.
 */
export function keepFramesHere(doc: Document): void {
  if (doc.head.querySelector("meta[data-mini-frames]")) return;
  const meta = doc.createElement("meta");
  meta.setAttribute("http-equiv", "Content-Security-Policy");
  meta.setAttribute("content", "frame-src 'none'");
  meta.setAttribute("data-mini-frames", "");
  doc.head.append(meta);
}

/**
 * Serialised into the locked page, before every other script. What it needs is taken now, and what it changes cannot be changed
 * back, so the app's script cannot undo it.
 */
export function bootLocked(win: Window) {
  const g = win as unknown as Record<string, { prototype?: object } | undefined>;
  const { apply } = Reflect;
  const define = Object.defineProperty;
  const find = Object.getOwnPropertyDescriptor;
  const names = Object.getOwnPropertyNames;
  const lower = String.prototype.toLowerCase;
  const at = String.prototype.indexOf;
  const cut = String.prototype.slice;
  const code = String.prototype.charCodeAt;
  const TAGS = ["link", "iframe", "frame", "object", "embed", "fencedframe", "portal"];
  const no = (what: string): never => { throw new Error(`${what} is not available while your own data is shown.`); };

  /** The part of an element's name after its last colon, lower case, is one of `TAGS`. */
  const locked = (name: string) => {
    let from = 0;
    for (let i = 0; i < name.length; i += 1) if (apply(code, name, [i]) === 58) from = i + 1;
    const own = apply(lower, apply(cut, name, [from]), []);
    for (let i = 0; i < TAGS.length; i += 1) if (TAGS[i] === own) return true;
    return false;
  };
  /** Markup with the tags of those elements turned into plain text. */
  const plain = (value: unknown): unknown => {
    if (value === null || value === undefined) return value;
    const text = `${value}`;
    let out = "";
    let from = 0;
    for (let i = apply(at, text, ["<"]); i >= 0; i = apply(at, text, ["<", i + 1])) {
      let end = i + 1;
      for (; end < text.length; end += 1) {
        const c = apply(code, text, [end]);
        if (c <= 32 || c === 47 || c === 62) break;
      }
      if (!locked(apply(cut, text, [i + 1, end]))) continue;
      out += `${apply(cut, text, [from, i])}&lt;`;
      from = i + 1;
    }
    return out + apply(cut, text, [from]);
  };

  /** Replaces a method; `change` gets its arguments, may change them, and may refuse by throwing. */
  const method = (owner: object | undefined, name: string, change: (args: unknown[]) => void) => {
    const was = owner && find(owner, name);
    if (!was || typeof was.value !== "function") return;
    const run = was.value;
    define(owner, name, {
      value: function (this: unknown, ...args: unknown[]) { change(args); return apply(run, this, args); },
      configurable: false, enumerable: was.enumerable ?? false, writable: false,
    });
  };
  const setter = (owner: object | undefined, name: string) => {
    const was = owner && find(owner, name);
    if (!was?.set) return;
    const { get, set } = was;
    define(owner, name, {
      ...(get ? { get(this: unknown) { return apply(get, this, []); } } : {}),
      set(this: unknown, value: unknown) { apply(set, this, [plain(value)]); },
      configurable: false, enumerable: was.enumerable ?? false,
    });
  };

  for (const owner of [g.Element, g.HTMLElement, g.ShadowRoot, g.HTMLTemplateElement, g.HTMLIFrameElement]) {
    const proto = owner?.prototype;
    if (!proto) continue;
    for (const name of names(proto)) {
      if (name === "innerHTML" || name === "outerHTML" || name === "srcdoc") setter(proto, name);
      else if (name === "insertAdjacentHTML") method(proto, name, (args) => { args[1] = plain(args[1]); });
      else if (name === "setHTML" || name === "setHTMLUnsafe") method(proto, name, (args) => { args[0] = plain(args[0]); });
      // Markup given in pieces, or in a way that came after this was written.
      else if (/HTML/.test(name) && name !== "getHTML") method(proto, name, () => no("That"));
    }
  }
  const named = (at: number) => (args: unknown[]) => { const name = `${args[at]}`; if (locked(name)) no("That element"); args[at] = name; };
  const doc = g.Document;
  method(doc?.prototype, "createElement", named(0));
  method(doc?.prototype, "createElementNS", named(1));
  for (const owner of [doc?.prototype, g.HTMLDocument?.prototype]) {
    for (const name of ["write", "writeln", "open"]) method(owner, name, () => no("That"));
    method(owner, "execCommand", (args) => { const name = `${args[0]}`; if (apply(lower, name, []) === "inserthtml") no("That"); args[0] = name; });
  }
  if (doc) for (const name of names(doc)) if (/HTML/.test(name)) method(doc, name, () => no("That"));
  method(g.DOMImplementation?.prototype, "createDocument", () => no("That"));
  method(g.Range?.prototype, "createContextualFragment", (args) => { args[0] = plain(args[0]); });
  method(g.DOMParser?.prototype, "parseFromString", (args) => {
    args[1] = `${args[1]}`;
    if (args[1] !== "text/html") no("That");
    args[0] = plain(args[0]);
  });
  // An element of the app's own that is really a `<link>`.
  method(g.CustomElementRegistry?.prototype, "define", (args) => { args.length = 2; });

  for (const name of names(win)) {
    if (/^(?:webkit|moz)?(?:RTC|Speech|speech|WebTransport|Presentation|XSLT)/.test(name)) {
      define(win, name, { value: undefined, configurable: false, writable: false });
    }
  }
  const nav = g.Navigator?.prototype;
  if (nav && find(nav, "share")) define(nav, "share", { value: undefined, configurable: false, writable: false });
}
