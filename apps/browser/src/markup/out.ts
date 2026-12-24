// Mark up a page (Labs, `labsMarkup`): what leaves the editor, for each place it can go. Pure: no DOM, no SDK. The rule that matters: page
// words come only from `shownWords` (words.ts), and the address only from `safeAddress`, so nothing under a cover is in any of them.
import { BOARD_NOTES_MAX, BOARD_TITLE_MAX } from "../core/boardTask";
import { covers, keptArea, meet, numbered, within, type Doc, type NotedMark, type Rect } from "./model";
import { coveredWords, safeAddress, safeTitle, shownWords, textOf, touches, type Filled, type Word } from "./words";

export interface Picture { mediaType: "image/png" | "image/jpeg"; data: string }
/** The page a picture is of, and what was read from it. */
export interface Source { url: string; title: string; picture: Rect; words: readonly Word[]; fields: readonly Filled[] }

/** The sender's view of a marked page: the kept part, the remarks, and only what may travel of the page's words and address. */
export interface Outgoing {
  area: Rect;
  title: string;
  /** Cut back when it holds something covered. */
  address: string;
  /** True when it was. */
  addressCut: boolean;
  host: string;
  remarks: { n: number; note: string; at: string }[];
  words: string;
}

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** Cut at the end of a word, when one ends near enough. */
export const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S{0,20}$/, "").slice(0, n - 1)}…` : s);

export function outgoing(doc: Doc, s: Source): Outgoing {
  const area = keptArea(s.picture, doc.cut), rects = covers(doc).map((c) => c.rect);
  const shown = shownWords(s.words, area, rects);
  const hidden = coveredWords(s.words, rects);
  const address = safeAddress(s.url, hidden, s.fields, rects);
  let full = "", host = "";
  try { const u = new URL(s.url); full = u.href; host = u.host.replace(/^www\./, ""); } catch { /* no address */ }
  return {
    area, address, host, addressCut: address !== full,
    title: clip(safeTitle(s.title, hidden) || host || "Web page", 200),
    remarks: numbered(doc, area).map(({ n, mark }) => ({ n, note: oneLine(mark.note), at: pointsAt(mark, shown) })),
    words: textOf(shown),
  };
}

/** The words a mark is about: those inside a box, or the line an arrow's point is on. Only words that may travel are asked. */
export function pointsAt(mark: NotedMark, shown: readonly Word[], max = 90): string {
  if (mark.kind === "box") return clip(oneLine(textOf(shown.filter((w) => within({ x: w.r.x + w.r.w / 2, y: w.r.y + w.r.h / 2 }, mark.rect)))), max);
  const { x, y } = mark.to;
  let best: Word | undefined, far = 22;
  for (const w of shown) {
    const d = Math.hypot(Math.max(w.r.x - x, 0, x - w.r.x - w.r.w), Math.max(w.r.y - y, 0, y - w.r.y - w.r.h));
    if (d < far) { best = w; far = d; }
  }
  if (!best) return "";
  const b = best, mid = b.r.y + b.r.h / 2;
  return clip(oneLine(textOf(shown.filter((w) => w.block === b.block && Math.abs(w.r.y + w.r.h / 2 - mid) < b.r.h / 2))), max);
}

/** "1. The price is wrong": the remarks that say something. `at`: with the page's words the mark points at. */
export function remarkLines(o: Outgoing, at: boolean): string {
  return o.remarks.map((r) => {
    const near = at && r.at ? `“${r.at}”` : "";
    return r.note ? `${r.n}. ${r.note}${near ? ` (at ${near})` : ""}` : near ? `${r.n}. ${near}` : `${r.n}. (marked on the picture)`;
  }).join("\n");
}

// ---------------------------------------------------------------- the Agent

/** An intent may carry 3 MB of JSON (crates/mini-host/src/intents.rs): what is left for pictures, as base64, beside the words. */
export const AGENT_PICTURES_B64 = 2_700_000;
/** The Agent takes six attachments: two are words. */
export const MAX_PIECES = 4;
/** The longest side of an ordinary picture for the Agent, in pixels. */
export const AGENT_SIDE = 1800;
/** A long page is cut into pieces about this tall (page pixels), so its text can still be read. */
const PIECE = 2200;

/**
 * The parts a picture is sent to the Agent in: one, unless it is a long page. The cuts go where they cross no mark and as few words as
 * possible.
 */
export function pieces(area: Rect, words: readonly Word[], doc: Doc): Rect[] {
  if (area.h <= Math.max(AGENT_SIDE, area.w * 1.6)) return [area];
  const n = Math.min(MAX_PIECES, Math.ceil(area.h / PIECE)), step = area.h / n;
  if (n < 2) return [area];
  const solid = [
    ...words.map((w) => ({ from: w.r.y - 1, to: w.r.y + w.r.h + 1, cost: 1 })),
    ...doc.marks.map((m) => (m.kind === "arrow" ? { from: Math.min(m.from.y, m.to.y) - 16, to: Math.max(m.from.y, m.to.y) + 16, cost: 1000 } : { from: m.rect.y - 16, to: m.rect.y + m.rect.h + 4, cost: 1000 })),
  ];
  const out: Rect[] = [];
  let from = area.y;
  for (let i = 1; i < n; i++) {
    const want = area.y + step * i, reach = step * .2;
    let best = want, least = Number.POSITIVE_INFINITY;
    for (let d = 0; d <= reach; d += 4) for (const y of d ? [want - d, want + d] : [want]) {
      const cost = solid.reduce((sum, s) => sum + (y > s.from && y < s.to ? s.cost : 0), 0);
      if (cost < least) { least = cost; best = y; }
    }
    const to = Math.round(best);
    out.push({ ...area, y: from, h: to - from });
    from = to;
  }
  return [...out, { ...area, y: from, h: area.y + area.h - from }];
}
/** How much larger or smaller than the page a piece is drawn for the Agent. `dense`: picture pixels per page pixel. */
export const agentScale = (piece: Rect, count: number, dense: number): number =>
  Math.min(dense, count > 1 ? Math.min(1400 / piece.w, 4000 / piece.h) : AGENT_SIDE / Math.max(piece.w, piece.h));

/** The hand-off: the picture (in pieces when the page is long), the remarks, and the words shown. It arrives in the Agent as a draft. */
export function agentAsk(o: Outgoing, pictures: readonly Picture[], parts: readonly Rect[], doc: Doc) {
  const noted = o.remarks.filter((r) => r.note), many = pictures.length > 1, list = numbered(doc, o.area);
  // A mark is on the piece its number or its point is on.
  const on = (part: Rect) => list.filter(({ mark }) => (mark.kind === "arrow" ? within(mark.to, part) : !!meet(mark.rect, part))).map((x) => x.n);
  const url = o.address;
  return {
    // The Agent asks for a prompt that is not empty (crates/mini-host/src/intents.rs), so a picture with no remarks brings a start of one.
    prompt: noted.length ? noted.map((r) => `${r.n}. ${r.note}`).join("\n") : `About this picture of ${o.host || "the page"}: `,
    attachments: [
      ...pictures.map((p, i) => {
        const nums = many ? on(parts[i] ?? o.area) : [];
        return { kind: "image" as const, title: `Picture${many ? ` ${i + 1} of ${pictures.length}` : ""} · ${o.host || "page"}${nums.length ? ` · ${nums.length > 1 ? "marks" : "mark"} ${nums.join(", ")}` : ""}`.slice(0, 80), mediaType: p.mediaType, data: p.data };
      }),
      {
        kind: "text" as const, title: (o.remarks.length ? `Remarks · ${o.host || "page"}` : `Page · ${o.host || "page"}`).slice(0, 80), url,
        text: [
          `A picture of “${o.title}”, marked up by the person.${many ? ` The page is long, so the picture is in ${pictures.length} pieces from top to bottom.` : ""}`,
          o.remarks.length ? `Their remarks, numbered as on the picture:\n${remarkLines(o, true)}` : "",
          doc.marks.some((m) => m.kind === "cover") ? "Some of the page is covered on purpose. What is under a cover was not sent." : "",
        ].filter(Boolean).join("\n\n"),
      },
      ...(o.words ? [{ kind: "text" as const, title: `Words in the picture · ${o.host || "page"}`.slice(0, 80), url, text: o.words }] : []),
    ],
  };
}

// ---------------------------------------------------------------- Notes, a task, Files

/** The most base64 a picture kept in Files may be: 6 MB of file, under the 10 MB Files takes. */
export const KEEP_B64 = 8_000_000;
export interface KeptPicture { path: string; name: string; bytes: number }
/** The Files action's answer, read defensively. */
export function readKept(v: unknown): KeptPicture | null {
  const r = v as Partial<KeptPicture> | null;
  return r && typeof r === "object" && typeof r.path === "string" && r.path ? { path: r.path, name: typeof r.name === "string" && r.name ? r.name : r.path.split("/").pop() || r.path, bytes: typeof r.bytes === "number" ? r.bytes : 0 } : null;
}

const two = (n: number) => String(n).padStart(2, "0");
/** "Harbour Roastery prices, marked up 2026-12-24 14.05.png" */
export function pictureName(o: Pick<Outgoing, "title" | "remarks">, mediaType: Picture["mediaType"], now: Date): string {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: characters a file name cannot hold
  const base = oneLine(o.title.replace(/[\\/:*?"<>|#%\u0000-\u001f]/g, " ")).replace(/^\.+/, "").slice(0, 60).trim() || "Page";
  return `${base}${o.remarks.length ? ", marked up" : ""} ${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())} ${two(now.getHours())}.${two(now.getMinutes())}.${mediaType === "image/png" ? "png" : "jpg"}`;
}

/** Notes' capture sheet: the remarks as they are, the page's words as the longer choice, and where the picture is. */
export function noteCapture(o: Outgoing, kept: KeptPicture | null) {
  const remarks = o.remarks.length ? remarkLines(o, true) : "";
  return {
    ...(o.address ? { url: o.address } : {}), title: o.title, app: "Browser",
    ...(remarks ? { selection: remarks, quoted: true as const, prefer: "clip" as const } : {}),
    ...(o.words ? { text: o.words } : {}),
    ...(remarks ? {} : { prefer: "bookmark" as const }),
    ...(kept ? { picture: { path: kept.path, title: o.title } } : {}),
  };
}

/** A task: the first remark, the rest under it. The page's own words stay out: a board can have many readers. */
export function taskData(o: Outgoing, kept: KeptPicture | null) {
  const first = o.remarks.find((r) => r.note)?.note, remarks = o.remarks.filter((r) => r.note).map((r) => `${r.n}. ${r.note}`).join("\n");
  // The page and the picture stand after the remarks and always fit: only very long remarks are cut.
  const after = [[`Page: ${o.title}`, o.address].filter(Boolean).join("\n"), kept ? `Picture: ${kept.path} in Files` : ""].filter(Boolean).join("\n\n");
  return {
    title: clip(first || `Look at ${o.title}`, BOARD_TITLE_MAX),
    notes: [clip(remarks, Math.max(0, BOARD_NOTES_MAX - after.length - 2)), after].filter(Boolean).join("\n\n").slice(0, BOARD_NOTES_MAX),
  };
}

/** How many things are covered in the picture: a detail that runs over two lines is one. */
export const coveredCount = (doc: Doc, area: Rect): number => new Set(covers(doc).filter((c) => touches(c.rect, area)).map((c) => c.found ?? c.id)).size;
