// RIS as Zotero, Mendeley, EndNote and most journals write it: a tag of two letters, "  - ", and a value on each line, from `TY` to
// `ER`. A line without a tag goes on from the one before. Pure; every value is untrusted and goes through `parseCiteDetails`.
import { arxivOf, idsOfUrl, parseCiteDetails, type CiteDetails } from "@mini/sdk/cite";
import { filesOf, type RefsRead } from "./bibtex";

const TAG = /^([A-Z][A-Z0-9]) {1,2}- ?(.*)$/;

export function readRis(raw: string): RefsRead {
  const out: RefsRead = { refs: [], left: [] };
  let now: { line: number; f: Map<string, string[]> } | null = null, last: string[] | null = null;
  const close = (): void => {
    if (!now) return;
    const { line, f } = now, details = detailsOf(f);
    if (details.title || details.doi || details.arxiv) out.refs.push({ line, details, files: (f.get("L1") ?? []).flatMap(filesOf) });
    else out.left.push({ line, text: [...f.values()].flat().filter(Boolean).slice(0, 3).join(" "), reason: "untitled" });
    now = null; last = null;
  };
  for (const [i, l] of raw.replace(/^\ufeff/, "").split(/\r\n?|\n/).entries()) {
    const m = TAG.exec(l.trimEnd()), tag = m?.[1] ?? "", value = (m?.[2] ?? "").trim();
    if (tag === "TY") { close(); now = { line: i + 1, f: new Map([["TY", [value]]]) }; last = null; }
    else if (tag === "ER") { if (!now) out.left.push({ line: i + 1, text: l, reason: "broken" }); close(); }
    else if (m && now) { last = now.f.get(tag) ?? []; last.push(value); now.f.set(tag, last); }
    else if (m) { if (out.left.at(-1)?.reason !== "broken" || (out.left.at(-1)?.line ?? 0) < i) out.left.push({ line: i + 1, text: l, reason: "broken" }); }
    else if (last?.length && l.trim()) last[last.length - 1] += ` ${l.trim()}`;
  }
  close();
  return out;
}

function detailsOf(f: ReadonlyMap<string, string[]>): CiteDetails {
  const get = (...tags: string[]): string => { for (const t of tags) { const v = f.get(t)?.find(Boolean); if (v) return v; } return ""; };
  const book = /^(?:BOOK|WHOLE|EDBOOK)$/.test(get("TY")), url = get("UR", "L2"), ids = url ? idsOfUrl(url) : {}, journal = get("JF", "JO", "T2", "JA", "J2", ...(book ? [] : ["BT"]));
  const people = [["AU", "A1"], ["A2", "ED"], ["A3"]].map((tags) => tags.flatMap((t) => f.get(t) ?? []).filter(Boolean)).find((p) => p.length) ?? [];
  return parseCiteDetails({
    title: get("TI", "T1", ...(book ? ["BT"] : []), "CT"), authors: people, year: /\d{4}/.exec(get("PY", "Y1", "DA"))?.[0], publisher: (/^arxiv\b/i.test(journal) ? "" : journal) || get("PB"),
    doi: [get("DO"), get("M3")].map((v) => /10\.\d{4}.*/.exec(v)?.[0]).find(Boolean) ?? ids.doi, arxiv: arxivOf(/arxiv:\s*(\S+)/i.exec([journal, ...(f.get("M1") ?? []), get("AN")].join(" "))?.[1]) ?? ids.arxiv, url,
  });
}
