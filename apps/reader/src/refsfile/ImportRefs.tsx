// The window for a file of references from Zotero, Mendeley or EndNote: what is in it, which are PDFs here, then one button. PDFs get
// their citation details; the others can become a reading list in Notes, which is saved there. Nothing is looked up on the web.
import { ImportWindow } from "@mini/bring/importWindow";
import type { BroughtFile } from "@mini/bring/drop";
import { Checkbox, Select } from "@mini/kit";
import { mini } from "@mini/sdk";
import { CITE_STYLES, CITE_STYLE_NAMES, type CiteStyle } from "@mini/sdk/cite";
import { useEffect, useState } from "preact/hooks";
import { api } from "../api";
import type { WordsKv } from "../findall/saved";
import { pdfsUnder, type Entry } from "../home/folderPdfs";
import type { PlacesKv } from "../place";
import { basename, hostPath, WORKSPACE } from "../policy";
import { loadOwn, type OwnPdf } from "../refs/next";
import { giveDetails, loadRefsKept, noteListed, standings, takeBackRefs, type LastRefs } from "./keep";
import { matchRefs } from "./match";
import { ACCEPT_REFS, addWords, planRefs, readRefsFiles, type Choices, type Here, type RefsPlan } from "./plan";
import "./refsfile.css";

type Kv = PlacesKv & WordsKv;
const OPTIONS = CITE_STYLES.map((value) => ({ value, label: CITE_STYLE_NAMES[value] }));

/** Every PDF here: the ones Reader has looked into, and the others of the folder by their names. One that is gone is not offered. */
async function ownPdfs(kv: Kv, workspace: string): Promise<{ own: OwnPdf[]; unread: number }> {
  const list = (folder: string) => mini.fs.list(folder ? hostPath(folder) : WORKSPACE) as Promise<Entry[]>;
  const known = await loadOwn(kv, workspace);
  // The title of a PDF that was opened and said nothing more of itself is only in the list of recent ones.
  const recent = await api.library(1000).then((r) => r.documents, () => []), had = new Map(known.map((p) => [p.path, p]));
  for (const { path, title } of recent) {
    const p = had.get(path), name = basename(path).replace(/\.pdf$/i, "");
    if (!p) { const one = { path, title: title || name }; had.set(path, one); known.push(one); } else if (title && p.title === name) p.title = title;
  }
  try {
    const top = await list(""), { pdfs, cut } = await pdfsUnder((f) => (f ? list(f) : Promise.resolve(top))), there = new Set(pdfs.map((p) => p.path)), others = pdfs.filter((p) => !had.has(p.path));
    return { own: [...(cut ? known : known.filter((p) => there.has(p.path))), ...others.map((p) => ({ path: p.path, title: basename(p.path).replace(/\.pdf$/i, "") }))], unread: others.length };
  } catch { return { own: known, unread: 0 }; }
}

export interface ImportRefsProps {
  brought: BroughtFile[];
  style: CiteStyle;
  /** What was done, with the way back when there is one. */
  onDone(said: string, undo?: () => Promise<string>): void;
  onProblem(said: string): void;
  onClose(): void;
}
const pdfsWord = (n: number): string => `${n.toLocaleString("en")} ${n === 1 ? "PDF" : "PDFs"}`;
export const backWords = (n: number): string => (n ? `Taken back. ${pdfsWord(n)} ${n === 1 ? "has" : "have"} the details from before.` : "Taken back.");

export function ImportRefs({ brought, style, onDone, onProblem, onClose }: ImportRefsProps) {
  const kv = mini.kv as unknown as Kv, workspace = mini.context?.workspace ?? "";
  const [last, setLast] = useState<LastRefs | undefined>();
  useEffect(() => { loadRefsKept(kv, workspace).then((k) => setLast(k.last), () => undefined); }, []);
  const read = async (files: BroughtFile[]): Promise<Here> => {
    const file = await readRefsFiles(files.map((f) => f.file)), { own, unread } = await ownPdfs(kv, workspace), matched = matchRefs(file.read.refs, own);
    return { file, own, unread, matched, standing: await standings(kv, workspace, matched.matches), kept: await loadRefsKept(kv, workspace) };
  };
  const add = async (here: Here, choices: Choices): Promise<void> => {
    const plan = planRefs(here, choices), at = Date.now(), name = here.file.name;
    if (mini.context?.workspace !== workspace) throw new Error("The workspace changed. Bring the file in again.");
    const gave = plan.fills.length ? await giveDetails(kv, workspace, name, plan.fills, at) : 0;
    let listed = false;
    if (plan.list) {
      try { mini.ui.openView(plan.list.target); listed = true; } catch { onProblem("Notes could not be opened. Check that Notes is installed."); }
      if (listed) await noteListed(kv, workspace, name, plan.list.marks, at);
    }
    if (gave) onDone(`Citation details added to ${pdfsWord(gave)}`, async () => backWords(await takeBackRefs(kv, workspace)));
    else if (listed) onDone("");
    onClose();
  };
  const back = (): void => { onClose(); takeBackRefs(kv, workspace).then((n) => onDone(backWords(n)), (e: unknown) => onProblem(e instanceof Error ? e.message : "That could not be taken back. Try again.")); };
  return (
    <ImportWindow<Here, Choices, RefsPlan> title="Import references" first={{ style }} brought={brought} multiple
      sub="Bring in what Zotero, Mendeley or EndNote exported. You see what it would do before anything changes, and nothing leaves this device."
      label="File of references" accept={ACCEPT_REFS} hint="A BibTeX (.bib) or RIS (.ris) file."
      read={read} look={async (here, choices) => planRefs(here, choices)} explain={(e) => (e instanceof Error && e.message ? e.message : "This file could not be read. Try again.")}
      adjust={(plan, choices, set) => plan.rest.length > 0 && (
        <div class="refs-list-too">
          {plan.fills.length > 0 && <Checkbox checked={plan.listing} onChange={(list) => set({ ...choices, list })} label={plan.rest.length === 1 ? "Also put the other one on a reading list in Notes" : `Also make a reading list of the other ${plan.rest.length.toLocaleString("en")} in Notes`} />}
          {plan.listing && <Select label="Style of the list" value={choices.style} options={OPTIONS} onChange={(s) => set({ ...choices, style: s })} width={140} />}
        </div>
      )}
      addLabel={(_n, plan) => addWords(plan)} add={add}
      last={last?.pdfs.length ? `details for ${pdfsWord(last.pdfs.length)} from ${last.name}` : undefined} onTakeBack={back} onClose={onClose} />
  );
}
