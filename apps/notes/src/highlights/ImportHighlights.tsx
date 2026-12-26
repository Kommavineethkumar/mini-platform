// The import window for highlights: what is new by book, what is here already, what is left out and why, then one button. The order of
// things is the shared one (@mini/bring/importWindow); taking it back is the notes' own (ui/NoteFiles.tsx).
import { ImportWindow } from "@mini/bring/importWindow";
import { ago } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { api, explain } from "../api";
import type { ImportNotesProps } from "../bring/ImportNotes";
import { TOOLS, notesWord, type LastImport } from "../bring/model";
import { highlightsWord } from "./model";
import { addPlan, askWorks, planOf, prepare, type Plan } from "./plan";
import { ACCEPT_HIGHLIGHTS, readHighlights, type Shelf } from "./read";

export default function ImportHighlights({ workspace, brought, onAdded, onTakeBack, onClose }: ImportNotesProps) {
  const [last, setLast] = useState<LastImport | undefined>();
  useEffect(() => { api.importCheck([], workspace).then((r) => setLast(r.last), () => undefined); }, [workspace]);
  const look = async (shelf: Shelf): Promise<Plan> => planOf(shelf, await askWorks(prepare(shelf).works.map((w) => w.add), api, workspace));
  return (
    <ImportWindow<Shelf, Record<string, never>, Plan> title="Import highlights" first={{}} brought={brought}
      sub="Bring in what you highlighted somewhere else. You see what it would add before anything changes, and nothing leaves this device."
      label="File of highlights" accept={ACCEPT_HIGHLIGHTS} multiple hint="“My Clippings.txt” from a Kindle, or an export from Readwise, Instapaper or Hypothesis."
      read={readHighlights} look={look} addLabel={(n) => `Add ${highlightsWord(n)}`} explain={explain}
      add={async (shelf) => { onAdded(await addPlan(await look(shelf), api, workspace)); onClose(); }}
      last={last && `${notesWord(last.count)} from ${TOOLS[last.from]}, ${ago(last.at).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase())}`} onTakeBack={last && (() => { onClose(); onTakeBack(last); })} onClose={onClose} />
  );
}
