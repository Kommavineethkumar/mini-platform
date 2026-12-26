// The file in which readers write down the sites a person follows (OPML), so they can move from one reader to another: reading one, and
// writing ours. A file is a stranger's text as much as a site's answer is. It is read once, with a cap on its size, and what comes out is
// plain strings and checked http(s) addresses. Pure.
import { escapeHtml, fold, titleText } from "./text";
import { absolute, addressKey, siteOf, typedAddress, withoutHash } from "./url";
import { elements, parseXml, type XmlNode } from "./xml";

export interface ListedSite {
  /** The address of its posts. */
  feed: string;
  /** What the file calls it. Absent when it gives no name; the site's own is used then. */
  title?: string;
  home?: string;
  /** The folder it was in, the innermost one. */
  folder?: string;
  /** The other folders it is in, when the file has it more than once. */
  also?: string[];
}
export interface SiteList {
  sites: ListedSite[];
  /** Entries whose address is not one of the public web, so nothing can be followed there. */
  unusable: number;
  /** The file goes on past what is read of it. */
  cut?: true;
}
/** `problem`: why this is no list of sites, in words. */
export type ReadList = SiteList | { problem: string };

export const LIST = {
  /** Bytes. A list of a thousand sites is about 0.2 MB. */
  bytes: 5_000_000,
  /** Sites read from one file: five times what Articles can follow, so there is a choice. */
  sites: 1000,
  nodes: 60_000,
} as const;

export const TOO_BIG = "This file is too big to be a list of sites.";
export const NOT_A_LIST = "This is not a list of sites. In your other reader, look for “Export” in its settings, and choose the file it gives you.";

/** Letters of a file as text: by its first bytes, as UTF-8, or by the alphabet its first line names. */
export function textOfFile(bytes: Uint8Array): string {
  const read = (label: string, fatal = false): string | undefined => { try { return new TextDecoder(label, { fatal }).decode(bytes); } catch { return undefined; } };
  const [a, b] = bytes;
  if (a === 0xff && b === 0xfe) return read("utf-16le") ?? "";
  if (a === 0xfe && b === 0xff) return read("utf-16be") ?? "";
  // "<" in two bytes, without the mark that should come before it.
  if (a === 0x3c && b === 0) return read("utf-16le") ?? "";
  if (a === 0 && b === 0x3c) return read("utf-16be") ?? "";
  const named = /^[^>]{0,200}?encoding\s*=\s*["']([\w-]{1,40})/i.exec(String.fromCharCode(...bytes.subarray(0, 300)))?.[1];
  return read("utf-8", true) ?? (named ? read(named) : undefined) ?? read("windows-1252") ?? "";
}

const name = (s: string | undefined): string => titleText(s ?? "").slice(0, 120).trim();

/** Why a text that holds no list is not one: the usual mix-ups get their own words. */
function notAList(text: string, root: XmlNode | undefined): string {
  if (text.startsWith("PK\u0003")) return "This is a packed file. Open it on your computer first, and choose the list of sites inside it.";
  if (root && (root.name === "rss" || root.name === "feed" || root.name === "rdf")) return "This file holds the posts of one site, not a list of sites. To follow that site, press Add and write its address.";
  if (root?.name === "html") return "This is a web page, not a list of sites. In your other reader, look for “Export” in its settings.";
  return NOT_A_LIST;
}

/** Reads a list of sites. Never throws. Each address comes once, by its first name, in the file's order. */
export function readSiteList(text: string): ReadList {
  if (text.length > LIST.bytes) return { problem: TOO_BIG };
  if (!text.trim()) return { problem: "There is nothing in this file." };
  const doc = parseXml(text, { nodes: LIST.nodes });
  const root = elements(doc)[0];
  const sites = new Map<string, ListedSite>();
  let unusable = 0, entries = 0, cut = false;
  const see = (node: XmlNode, folder: string): void => {
    for (const it of elements(node)) {
      if (it.name !== "outline") { see(it, folder); continue; }
      entries++;
      const { attrs } = it, title = name(attrs.title) || name(attrs.text);
      // Some readers write the address in "url", which other files use for links that are not sites to follow.
      // `mini="page"`: a site Mini follows by looking at its page (writeSiteList).
      const raw = attrs.xmlurl ?? (/^(?:rss|atom|feed)$/i.test(attrs.type ?? "") || attrs.mini === "page" ? attrs.url : undefined);
      if (raw !== undefined) {
        const feed = typedAddress(raw)?.url;
        if (!feed) unusable++;
        else {
          const key = addressKey(withoutHash(feed)), home = absolute(attrs.htmlurl), known = sites.get(key);
          if (known) { if (!known.title && title) known.title = title; if (folder && !known.folder) known.folder = folder; else if (folder && folder !== known.folder && !known.also?.includes(folder)) known.also = [...(known.also ?? []), folder]; }
          else if (sites.size >= LIST.sites) cut = true;
          else sites.set(key, { feed: withoutHash(feed), ...(title ? { title } : {}), ...(home ? { home } : {}), ...(folder ? { folder } : {}) });
        }
      }
      see(it, raw === undefined ? title || folder : folder);
    }
  };
  see(doc, "");
  if (!entries && root?.name !== "opml") return { problem: notAList(text, root) };
  if (!sites.size) return { problem: unusable ? "None of the sites in this file has an address on the public web, so there is nothing to follow." : "There are no sites in this file." };
  return { sites: [...sites.values()], unusable, ...(cut ? { cut: true as const } : {}) };
}

/** What a listed site is called on screen. */
export const listedName = (s: ListedSite): string => s.title ?? siteOf(s.feed);

export const LIST_FILE = "my-sites.opml";

/** Characters no XML file may hold, and halves of pairs. */
const NOT_XML = /[^\t\n\r\u{20}-\u{d7ff}\u{e000}-\u{fffd}\u{10000}-\u{10ffff}]/gu;
const attr = (s: string): string => escapeHtml(fold(s.replace(NOT_XML, " ")));

/** The followed sites as the file other readers open. Names and addresses only: nothing of what was read or saved. A site that Mini
 *  follows by its page stands there as a plain link, which other readers pass over, with a mark so that Mini can take it back. */
export function writeSiteList(sites: readonly { title: string; feed: string; home: string; via?: "page"; /** The folders it goes into; without any it stands by itself. */ folders?: readonly string[] }[], now = Date.now()): string {
  type S = (typeof sites)[number];
  const line = (s: S, pad: string) => `${pad}<outline type="${s.via ? "link" : "rss"}" text="${attr(s.title)}" title="${attr(s.title)}" ${s.via ? 'mini="page" url' : "xmlUrl"}="${attr(s.feed)}"${s.home ? ` htmlUrl="${attr(s.home)}"` : ""}/>`;
  const all = [...sites].sort((a, b) => a.title.localeCompare(b.title)), folders = [...new Set(all.flatMap((s) => s.folders ?? []))].sort((a, b) => a.localeCompare(b));
  const lines = [
    ...folders.flatMap((f) => [`    <outline text="${attr(f)}" title="${attr(f)}">`, ...all.filter((s) => s.folders?.includes(f)).map((s) => line(s, "      ")), "    </outline>"]),
    ...all.filter((s) => !s.folders?.length).map((s) => line(s, "    ")),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>Sites I follow</title>
    <dateCreated>${new Date(now).toUTCString()}</dateCreated>
  </head>
  <body>
${lines.join("\n")}
  </body>
</opml>
`;
}
