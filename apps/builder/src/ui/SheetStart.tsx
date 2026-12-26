// Start › Or start from a spreadsheet (docs/design/builder-from-sheet.md): the ways in. A file is chosen, dropped anywhere on Start,
// or its rows are pasted into the box. What was found is then confirmed in place (SheetStep.tsx), which loads with the first file:
// Start's own first frame reads no spreadsheet code.
import { Banner, Button, Icon, platformKind } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SheetPlan, SheetRows } from "../core/fromSheet";
import type { Book, Sheet } from "../core/sheet";
import "./SheetStart.css";

export interface SheetStartProps {
  /** Makes the app of a plan and puts these rows beside it. It rejects with a sentence when that did not work. */
  onMake: (plan: SheetPlan, rows: SheetRows) => Promise<void>;
  /** What is in the box, and a way to put words there. */
  words: string;
  onWords: (text: string) => void;
  /** Sends an ask to the model. Absent: there is none. */
  onAsk?: (ask: string) => void;
  /** No model: this way in is as clear as the ready-made apps. */
  prominent: boolean;
}

interface Given { key: number; file: string; book: Book; first: Sheet; pasted?: string }

const ACCEPT = ".xlsx,.xlsm,.csv,.tsv,.txt,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** On Linux the window hears of a dropped file and is not given it: a list of addresses that reads as empty. A link's can be read. */
const mayBeUngiven = (e: DragEvent) => { const types = [...(e.dataTransfer?.types ?? [])]; return !types.includes("Files") && types.includes("text/uri-list") && !types.includes("text/plain"); };
const says = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function useSheetStart(p: SheetStartProps | undefined): { entry: ComponentChildren; step: ComponentChildren; over: ComponentChildren; onPaste: (e: ClipboardEvent) => void } {
  const [given, setGiven] = useState<Given | null>(null);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const [over, setOver] = useState(false);
  const [mod, setMod] = useState<typeof import("./SheetStep") | null>(null);
  const button = useRef<HTMLSpanElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const turn = useRef(0);
  const on = p !== undefined;

  const take = async (file: string, read: () => Promise<{ book: Book; pasted?: string }>) => {
    const now = ++turn.current;
    setReading(true);
    setProblem(undefined);
    try {
      const [{ book, pasted }, step] = await Promise.all([read(), import("./SheetStep")]);
      // The first sheet with rows in it: a book often opens on an empty one, or on a page of notes.
      let first: Sheet | undefined;
      for (let i = 0; i < Math.min(book.names.length, 10) && !(first && first.rows.length > 1); i++) first = { ...await book.sheet(i), name: book.names[i] ?? "" };
      if (turn.current !== now) return;
      if (!first || first.rows.length < 1) throw new Error("There are no rows in this spreadsheet yet.");
      setMod(step);
      setGiven({ key: now, file, book, first, ...(pasted !== undefined ? { pasted } : {}) });
    } catch (e) {
      if (turn.current === now) { setGiven(null); setProblem(says(e)); }
    } finally {
      if (turn.current === now) setReading(false);
    }
  };
  const open = (file: File) => void take(file.name, async () => {
    const { openSheet, SHEET_LIMITS } = await import("../core/sheet");
    // Its size is looked at before it is read, so a huge one does not fill the memory first.
    if (file.size > SHEET_LIMITS.bytes) throw new Error(`This file is over ${Math.round(SHEET_LIMITS.bytes / 1048576)} MB. Keep only the rows you need in a smaller file.`);
    return { book: await openSheet(new Uint8Array(await file.arrayBuffer())) };
  });

  // The whole of Start takes a dropped file. A miss would make the browser open the file in Builder's place, so every drop is caught.
  const taking = useRef(open);
  taking.current = open;
  useEffect(() => {
    if (!on) return;
    let away: ReturnType<typeof setTimeout> | undefined;
    const files = (e: DragEvent) => e.dataTransfer?.types.includes("Files") === true;
    const drag = (e: DragEvent) => {
      if (mayBeUngiven(e)) e.preventDefault();
      if (!files(e)) return;
      e.preventDefault();
      setOver(true);
      // Leaving says nothing reliable from inside a frame: when no more moves come, the file is gone.
      clearTimeout(away);
      away = setTimeout(() => setOver(false), 400);
    };
    const drop = (e: DragEvent) => {
      if (mayBeUngiven(e) && !e.dataTransfer?.getData("text/uri-list")) {
        e.preventDefault();
        setProblem("Linux doesn't hand Builder a dropped file. Press the button to choose a spreadsheet.");
        return;
      }
      if (!files(e)) return;
      e.preventDefault();
      clearTimeout(away);
      setOver(false);
      const file = e.dataTransfer?.files[0];
      if (file) taking.current(file);
    };
    addEventListener("dragover", drag);
    addEventListener("drop", drop);
    return () => { clearTimeout(away); removeEventListener("dragover", drag); removeEventListener("drop", drop); };
  }, [on]);

  /** Reads rows out of a paste. `loose`: it was made beside the box, so it can only be meant as rows: commas between the cells do too. */
  const takePaste = (e: ClipboardEvent, loose: boolean) => {
    const text = e.clipboardData?.getData("text/plain") ?? "";
    // Two lines with a tab in each: worth reading as rows. Anything else goes into the box as it always did.
    if (!(loose ? /[\t,;][^\n]*\n[^\n]*[\t,;]/ : /\t[^\n]*\n[^\n]*\t/).test(text)) return;
    e.preventDefault();
    void take("", async () => {
      const { pastedSheet } = await import("../core/fromSheet");
      const sheet = pastedSheet(text, loose);
      if (!sheet && loose) throw new Error("What you pasted could not be read as a table. Copy the rows together with the names of their columns.");
      if (!sheet) { p?.onWords(p.words ? `${p.words}\n${text}` : text); throw new Error("These rows could not be read as a table, so they are in the box as they are."); }
      return { book: { names: [""], sheet: async () => sheet }, pasted: text };
    });
  };
  // "Paste its rows here" holds for the whole of Start: somebody who has just come from the spreadsheet has clicked nothing yet.
  const pasting = useRef(takePaste);
  pasting.current = takePaste;
  const step = given !== null;
  useEffect(() => {
    if (!on || step) return;
    const paste = (e: ClipboardEvent) => {
      const at = e.target instanceof Element ? e.target : null;
      if (e.defaultPrevented || at?.closest("input, textarea, [contenteditable], [role=dialog]") || document.querySelector('[role="dialog"]')) return;
      pasting.current(e, true);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [on, step]);

  const close = () => {
    turn.current++;
    // Pasted rows that are not wanted as an app are what the person put in the box.
    if (given?.pasted !== undefined) p?.onWords(p.words ? `${p.words}\n${given.pasted}` : given.pasted);
    setGiven(null);
    button.current?.querySelector("button")?.focus({ preventScroll: true });
  };
  if (!p) return { entry: null, step: null, over: null, onPaste: () => {} };

  const pick = (
    <>
      <span ref={button}>
        <Button {...(p.prominent ? {} : { kind: "ghost" as const, size: "sm" as const })} icon="columns" busy={reading} disabled={reading} onClick={() => input.current?.click()}>
          {reading ? "Reading" : p.prominent ? "Choose a spreadsheet" : "Or start from a spreadsheet"}
        </Button>
      </span>
      <input ref={input} type="file" accept={ACCEPT} hidden tabIndex={-1} aria-hidden="true"
        onChange={(e) => { const el = e.currentTarget as HTMLInputElement; const file = el.files?.[0]; el.value = ""; if (file) open(file); }} />
    </>
  );
  const wrong = problem && <Banner tone="warn" role="alert" title={problem} action={<Button size="sm" onClick={() => setProblem(undefined)}>Dismiss</Button>} />;
  return {
    entry: p.prominent ? (
      <>
        <div class="bd-sheet-in" data-prominent="">
          <Icon name="columns" size={20} />
          <p><b>Start from a spreadsheet</b><span class="muted small">Your stock list, members or jobs become an app with your rows in it. {platformKind() === "linux" ? "Choose a file, or paste its rows here." : "Drop a file here, or paste its rows."}</span></p>
          {pick}
        </div>
        {wrong}
      </>
    ) : <>{<div class="bd-sheet-in">{pick}</div>}{wrong}</>,
    step: given && mod && (
      <mod.SheetStep key={given.key} file={given.file} book={given.book} first={given.first} onMake={p.onMake} onClose={close}
        {...(p.onAsk && p.words.trim() ? { words: p.words.trim(), onAsk: p.onAsk } : {})} />
    ),
    over: over && <div class="bd-sheet-over" aria-hidden="true"><span><Icon name="columns" size={20} />Drop a spreadsheet to make an app from it</span></div>,
    onPaste: (e) => takePaste(e, false),
  };
}
