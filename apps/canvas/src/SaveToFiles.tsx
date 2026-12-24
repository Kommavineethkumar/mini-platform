// The Save to Files dialog (Labs; saveFiles.ts, useSaveToFiles.tsx): the board's picture on a sheet of paper, tilted a little behind
// a bar that says what will be saved and has the one button. Slides show up to three sheets, one per frame. Once a file is kept, the
// same bar says how it stands: up to date, behind the board, or not Canvas's to change any more, and its button is what follows from
// that. After "vibrant.design, Document Merge Interaction". It asks and saves through the functions it is given.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { ago, Button, Dialog, ErrorNote, Field, Icon, Segmented, Spinner } from "@mini/kit";
import { fileName, NAME_MAX, savedWords, slidesWord, standingWords, type FileKind, type Standing } from "./saveFiles";
import "./saveFiles.css";

/** What became of a press: kept, not kept with the reason, or the file is not the one it was (how it stands now). */
export type Saved = { is: "kept"; standing: Standing; name: string } | { is: "refused"; why: string } | { is: "stale"; standing: Standing };
export type Looked = { is: "standing"; standing: Standing } | { is: "refused"; why: string };

export interface SaveToFilesProps {
  /** The name to start from: the frame's, or the board's. */
  name: string;
  of: "board" | "frame" | "selection";
  /** How many slides there are to make; none and only a picture is offered. */
  slides: number;
  first: FileKind;
  /** The files already kept, by name, as the book has them: known before Files is asked whether they are still there. */
  known: Partial<Record<FileKind, string>>;
  /** Small pictures of what will be saved, the first on top; none when they cannot be drawn here. */
  sheets(kind: FileKind): string[];
  look(kind: FileKind): Promise<Looked>;
  /** `over`: the kept file to bring up to date in its place. */
  save(kind: FileKind, name: string, over: Standing | null): Promise<Saved>;
  show(standing: Standing): void;
  onClose(): void;
}

export function SaveToFilesDialog(p: SaveToFilesProps) {
  const [kind, setKind] = useState<FileKind>(p.first), [name, setName] = useState(p.name);
  /** How each kind stands; none while Files is asked. */
  const [looked, setLooked] = useState<Partial<Record<FileKind, Looked>>>({});
  /** The person asked for a new file beside the one that is kept. */
  const [afresh, setAfresh] = useState(false);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null), [said, setSaid] = useState<string | null>(null);
  const [sheets, setSheets] = useState<Partial<Record<FileKind, string[]>>>({});
  const alive = useRef(true), saving = useRef(false), body = useRef<HTMLDivElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const ask = (k: FileKind) => {
    setLooked((l) => ({ ...l, [k]: undefined }));
    void p.look(k).then((r) => { if (alive.current) setLooked((l) => ({ ...l, [k]: r })); });
  };
  useEffect(() => {
    if (!looked[kind]) ask(kind);
    if (sheets[kind]) return;
    // After the dialog is on screen: painting a large board takes a moment.
    const t = setTimeout(() => { const drawn = p.sheets(kind); if (alive.current) setSheets((s) => ({ ...s, [kind]: drawn })); }, 30);
    return () => clearTimeout(t);
  }, [kind]);

  const now = looked[kind], standing = now?.is === "standing" ? now.standing : null, no = now?.is === "refused" ? now.why : null;
  const kept = standing && standing.is !== "new" ? standing : null;
  const fresh = !!standing && (standing.is === "new" || standing.is === "theirs" || standing.is === "gone" || afresh);
  // Until Files answers, what the book says is shown, so nothing on screen changes its place.
  const naming = fresh || (!kept && !p.known[kind]);
  const title = naming ? fileName(name.trim() || p.name, kind) : kept?.copy.title ?? p.known[kind] ?? "";
  const about = kind === "slides" ? slidesWord(p.slides) : "Picture";
  const words = busy ? "Saving…" : no ?? (!standing ? "Checking Files…" : said ?? (afresh || standing.is === "new" ? about : standingWords(standing, p.of, ago)));

  // A field or a button that leaves takes the keyboard with it, so the bar's own button has it next.
  const primary = () => body.current?.querySelector<HTMLElement>(".files-go");
  const had = useRef(false);
  useLayoutEffect(() => {
    const el = document.activeElement;
    if (had.current && (!el || el === document.body)) primary()?.focus();
    had.current = !!body.current?.contains(document.activeElement);
  });

  const save = async () => {
    if (saving.current || !standing || (fresh && !name.trim())) return;
    saving.current = true;
    setBusy(true); setProblem(null); setSaid(null);
    const out = await p.save(kind, name.trim(), fresh ? null : standing);
    saving.current = false;
    if (!alive.current) return;
    setBusy(false);
    if (out.is === "refused") { setProblem(out.why); return; }
    setAfresh(false);
    setLooked((l) => ({ ...l, [kind]: { is: "standing", standing: out.standing } }));
    if (out.is === "kept") setSaid(savedWords(out.name, !fresh));
  };
  // A selection is not remembered, so its file is up to date only for as long as this is open.
  const done = said !== null, upToDate = !!kept && !afresh && kept.is === "same";
  const act: { label: string; run(): void } = no ? { label: "Try again", run: () => ask(kind) }
    : upToDate ? { label: "Show in Files", run: () => p.show(kept) }
    : { label: naming ? (kept ? "Save as a new file" : "Save to Files") : "Update the file", run: () => void save() };
  const drawn = sheets[kind], cards = (drawn?.length ? drawn : [null]).map((src, n) => ({ src, n })).reverse();

  return (
    <Dialog title="Save to Files" width={460} onClose={p.onClose} first=".files-name input, .files-go">
      <div ref={body} class="files-save">
        {p.slides > 0 && <Segmented kind="choice" label="Save as" items={[{ value: "picture", label: "Picture" }, { value: "slides", label: "Slides" }]} value={kind}
          onChange={(k) => { if (saving.current) return; setKind(k); setAfresh(false); setProblem(null); setSaid(null); }} />}
        {naming && <div class="files-name"><Field label="Name" value={name} disabled={busy} onInput={(v) => setName(v.slice(0, NAME_MAX))} onEnter={() => { if (fresh) void save(); }} /></div>}
        <div class="files-stage" data-kind={kind} data-done={done || upToDate ? "" : undefined}>
          <div class="files-sheets" aria-hidden="true">
            {cards.map(({ src, n }) => <span key={`${kind}${n}`} class="files-sheet" data-n={n} data-blank={src ? undefined : ""}>{src ? <img src={src} alt="" draggable={false} /> : drawn && <Icon name={kind === "slides" ? "present" : "image"} size={24} />}</span>)}
          </div>
          <div class="files-bar">
            <span class="files-mark" aria-hidden="true">{busy ? <Spinner size={16} color="var(--muted)" /> : <Icon name={done || upToDate ? "check" : kind === "slides" ? "present" : "image"} size={16} />}</span>
            <span class="files-words"><b title={title}>{title}</b><span role="status">{words}</span></span>
            {/* Kept in reach while Files is asked or a file is written: a disabled button would drop the keyboard. */}
            <Button kind="primary" class="files-go" busy={busy || !now} disabled={fresh && !name.trim()} onClick={() => { if (!busy && now) act.run(); }}>{act.label}</Button>
          </div>
        </div>
        <ErrorNote error={problem} />
        {kept && !fresh && !done && <div class="files-more"><Button kind="ghost" size="sm" disabled={busy} onClick={() => { setAfresh(true); setProblem(null); }}>Save as a new file</Button></div>}
      </div>
    </Dialog>
  );
}
