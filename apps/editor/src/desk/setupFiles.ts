// What the panel that compares setups (./SetupGrid) knows of the files: each project's folder is listed, and only a file that is in the
// project compared with and in another one as well is read, a few at a time and not again while it stays as it was. Unsaved text in the
// Editor's own tabs comes before what is on disk. Files are only read here; a copy makes a new one (./copyNew).
import type { Text } from "@codemirror/state";
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useReducer, useRef, useState } from "preact/hooks";
import { explain, fsx, isNotText } from "../files";
import { maySecret } from "../gitchanges/secrets";
import { looksBinary, MAX_OPEN_BYTES } from "../paths";
import { copyNew } from "./copyNew";
import { type Cell, type Compared, compareTexts, copiedWords, type Copied, type Listed, setupCells, setupRows, type Skipped } from "./setup";
import { listSetup, type Setup, type SetupFile, type SetupProject } from "./useSetup";

/** The largest file that is compared here, the files read for one look at the grid, and how many are read at the same time. */
export const SETUP_MAX_BYTES = 256 * 1024;
export const READS_MAX = 160;
const AT_ONCE = 4;

interface Read extends SetupFile { text?: string; why?: Skipped }
type Files = Map<string, SetupFile> | "unread";
/** The text of a document, made once. */
const texts = new WeakMap<Text, string>();
const textOf = (doc: Text): string => { let t = texts.get(doc); if (t === undefined) { t = doc.toString(); texts.set(doc, t); } return t; };

export function useSetupFiles(setup: Setup) {
  const { columns, pick, here, stamp, parts } = setup;
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const listed = useRef(new Map<string, Files>()).current, reads = useRef(new Map<string, Read>()).current;
  const turn = useRef(0), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; turn.current++; }; }, []);
  /** The project compared with: the one chosen, else the one the person is in, which stands first, else the first. */
  const base = Math.max(0, columns.findIndex((c) => c.project.id === pick.base));

  const now = useRef({ columns, base }); now.current = { columns, base };

  const look = useCallback(async (cols: readonly SetupProject[], from: number) => {
    const mine = ++turn.current, live = () => mine === turn.current && !parts.current.taken;
    if (!live()) return;
    const all = await Promise.all(cols.map((c): Promise<Files> => listSetup(c.folder).catch(() => "unread" as const)));
    if (!live()) return;
    cols.forEach((c, i) => { listed.set(c.folder, all[i] ?? "unread"); });
    const first = all[from], want: { path: string; file: SetupFile }[] = [];
    if (first && first !== "unread") for (const rel of setupRows([first])) {
      const holders = cols.flatMap((c, i) => { const files = all[i], file = files && files !== "unread" ? files.get(rel) : undefined; return file ? [{ path: `${c.folder}/${rel}`, file }] : []; });
      if (holders.length > 1) want.push(...holders);
    }
    let asked = 0;
    const next = want.filter(({ path, file }) => {
      const was = reads.get(path);
      if (was && was.size === file.size && was.mtime === file.mtime && was.why !== "many" && was.why !== "unread") return false;
      const why = file.size > SETUP_MAX_BYTES ? "large" as const : ++asked > READS_MAX ? "many" as const : undefined;
      if (why) reads.set(path, { ...file, why });
      return !why;
    });
    redraw(undefined);
    await Promise.all(Array.from({ length: Math.min(AT_ONCE, next.length) }, async () => {
      for (let one = next.shift(); one && live(); one = next.shift()) {
        const { path, file } = one;
        let got: Read;
        try { const text = await fsx.read(path); got = { ...file, ...(looksBinary(text) ? { why: "text" as const } : { text }) }; } catch (e) { got = { ...file, why: isNotText(e) ? "text" : "unread" }; }
        if (live()) reads.set(path, got);
      }
    }));
    if (live()) redraw(undefined);
  }, [listed, reads, parts]);
  useEffect(() => { void look(columns, base); }, [look, columns, base, stamp]);

  /** The comparisons made, kept while both texts are the same ones. */
  const made = useRef(new Map<string, { ours: string; theirs: string; is: Compared }>()).current;
  const textAt = (path: string): Pick<Read, "text" | "why"> | undefined => {
    const doc = parts.current.edited(path) ? parts.current.docOf(path) : undefined;
    return !doc ? reads.get(path) : doc.length > SETUP_MAX_BYTES ? { why: "large" } : { text: textOf(doc) };
  };
  const lists = columns.map((c): Listed => listed.get(c.folder) ?? null), rows = setupRows(lists);
  /** Which of two projects' files a press on "Differs" opens: the one of the project the person is in, else the one compared with. */
  const opens = (column: number): [open: number, other: number] => (columns[column]?.project.id === here ? [column, base] : [base, column]);
  const cells = rows.map((rel): Cell[] => setupCells(rel, lists, base, (column) => {
    const at = (i: number) => `${columns[i]?.folder}/${rel}`, [open, other] = opens(column);
    // Signs count as in the Diff view that a press opens: + is the file that comes to the front.
    const ours = textAt(at(open)), theirs = textAt(at(other)), why = ours?.why ?? theirs?.why, a = ours?.text, b = theirs?.text;
    if (why) return { kind: "skipped", why };
    if (a === undefined || b === undefined) return { kind: "reading" };
    const key = `${at(open)}\n${at(other)}`, was = made.get(key);
    if (was?.ours === a && was.theirs === b) return was.is;
    const is = compareTexts(rel, a, b);
    made.set(key, { ours: a, theirs: b, is });
    return is;
  }));

  // ---------------------------------------------------------------- copies
  const [busy, setBusy] = useState(false), [said, setSaid] = useState(""), copying = useRef(false);
  /** Copies files that `to` lacks, one after the other, and never over one that is there. `who`: what `to` is called in a sentence. */
  const copy = async (to: SetupProject, files: readonly { rel: string; from: SetupProject }[], who: string): Promise<void> => {
    if (copying.current || !files.length) return;
    copying.current = true;
    setBusy(true); setSaid("");
    parts.current.takeIn();
    const did: Copied = { done: [], there: [], failed: [] };
    for (const { rel, from } of files) {
      const p = parts.current, src = `${from.folder}/${rel}`, path = `${to.folder}/${rel}`;
      if (p.taken) { did.failed.push({ rel, why: "The Editor may not open this folder now." }); continue; }
      if (maySecret(src) || maySecret(path)) continue;
      try {
        // As it is on screen, like a copy of the file in front.
        const doc = p.edited(src) ? p.docOf(src) : undefined, file = listed.get(from.folder), size = file && file !== "unread" ? file.get(rel)?.size ?? 0 : 0;
        if (!doc && size > MAX_OPEN_BYTES) throw new Error("It is too large.");
        const text = doc ? (p.crlf(src) ? doc.toString().replace(/\n/g, "\r\n") : doc.toString()) : await fsx.read(src);
        const what = await copyNew(path, text, !!p.docOf(path));
        if (what === "made") did.done.push(rel); else if (what === "there") did.there.push(rel); else did.failed.push({ rel, why: "It is still open in the Editor." });
      } catch (e) { did.failed.push({ rel, why: isNotText(e) ? "It is not a text file." : explain(e) }); }
    }
    copying.current = false;
    if (did.done.length) parts.current.made(did.done.map((rel) => `${to.folder}/${rel}`));
    const words = copiedWords(did, who);
    // Closed meanwhile: what came of it is still said.
    if (!alive.current) { if (did.failed.length) mini.ui.toastError(words); else if (words) mini.ui.toast(words); return; }
    // The cells follow at once; the look finds what is really there, before the keyboard goes on.
    const has = listed.get(to.folder);
    if (has && has !== "unread") for (const rel of [...did.done, ...did.there]) has.set(rel, { size: -1, mtime: 0 });
    await look(now.current.columns, now.current.base);
    if (alive.current) { setBusy(false); setSaid(words); }
  };

  return { base, lists, rows, cells, opens, copy, busy, said, /** Every folder was asked. */ ready: lists.every((l) => l !== null) };
}
export type SetupFiles = ReturnType<typeof useSetupFiles>;
