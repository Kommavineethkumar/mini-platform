// Sending excerpts on (share.ts builds what is sent): Notes' capture sheet, the Agent, a board in Canvas, a live session in Creative, an app the person picks, or the
// clipboard, each on the person's press, and one quiet line when something did not go.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { saveCsv, saveMarkdown } from "@mini/bring/save";
import { fileTitle } from "@mini/bring/text";
import { boardHandoff, boardLeftOut, mini, putOnBoard, sendToSession, sessionCardsHere, SESSION_CARDS_LIMITS } from "@mini/sdk";
import { agentAsk, boardInput, countOf, excerptMarkdown, excerptWords, excerptsFile, excerptsMarkdown, excerptsTable, notesCapture, sessionSend, type ShareDoc } from "./share";
import type { Excerpt } from "./model";
import { compareInTable, useReadingTables } from "../notebook/readingTable";
import { sendTo } from "@mini/sdk/sendTo";
import { excerptsRequest } from "../sendTo";

export interface ShareDeps {
  /** There are excerpts to send: Study is on. */
  on: boolean;
  tell(text: string): void;
  /** A line that stays until it is put away. */
  problem(text: string): void;
  /** The address on the web a PDF came from, when known (home/useHome.ts). */
  webOf?(path: string): string | undefined;
}
export interface ShareApi {
  /** `named`: the note's title, for a whole project. */
  toNotes(docs: readonly ShareDoc[], named?: string): void;
  ask(docs: readonly ShareDoc[]): void;
  toBoard(docs: readonly ShareDoc[]): void;
  /** Into a live session: Creative asks which cards and which session. Absent while Creative is not here, or is off. */
  session?: (docs: readonly ShareDoc[]) => void;
  /** Their PDFs as the rows of a reading table in Notes. Absent where Notes makes none. */
  table?: (docs: readonly ShareDoc[]) => void;
  copy(docs: readonly ShareDoc[]): void;
  /** The same words as a Markdown file. */
  save(docs: readonly ShareDoc[]): void;
  /** A row for each, for a spreadsheet. */
  saveTable(docs: readonly ShareDoc[]): void;
  /** "Send to…": the same words, to an app the person picks. */
  send(docs: readonly ShareDoc[]): void;
  /** One card, with its PDF and page. */
  copyOne(title: string, e: Excerpt): void;
}

const NO_NOTES = "Notes could not be opened. Check that Notes is installed.";
const UNSURE = "Could not confirm the handoff. Check Agent before trying again.";
const NO_CLIPBOARD = "Could not copy. Allow Mini to use the clipboard, then try again.";

/** Whether Creative is here and on; asked again when the apps change. */
function useCreativeHere(want: boolean): boolean {
  const [here, setHere] = useState(false);
  useEffect(() => {
    if (!want) return;
    let live = true;
    const ask = () => void Promise.resolve().then(() => sessionCardsHere(mini)).then((a) => a === "on", () => false).then((yes) => { if (live) setHere(yes); });
    ask();
    const off = mini.on("apps.changed", ask);
    return () => { live = false; off(); };
  }, [want]);
  return want && here;
}

export function useShare(deps: ShareDeps): ShareApi {
  const now = useRef(deps);
  now.current = deps;
  const api = useMemo((): Required<ShareApi> => {
    let asking = false, boarding = false;
    const put = async (text: string, done: string) => {
      try { await navigator.clipboard.writeText(text); now.current.tell(done); } catch { now.current.problem(NO_CLIPBOARD); }
    };
    const stayed = (left: number) => { if (left) now.current.tell(`This set is too long to send at once. ${excerptWords(left)} at the end ${left === 1 ? "was" : "were"} left out.`); };
    const withWeb = (docs: readonly ShareDoc[]): ShareDoc[] => docs.map((d) => { const web = now.current.webOf?.(d.path); return web ? { ...d, web } : d; });
    return {
      toNotes(docs, named) {
        const note = notesCapture(withWeb(docs), named);
        if (!note) return;
        try { mini.ui.openView(note.target); } catch { now.current.problem(NO_NOTES); return; }
        stayed(note.left);
      },
      async ask(docs) {
        const q = agentAsk(withWeb(docs));
        if (!q || asking) return;
        asking = true;
        try {
          const r = await mini.intents.send({ intent: q.intent, data: { ...q.data } });
          if (r.ok) { stayed(q.left); return; }
          if (r.status === "cancelled") return;
          now.current.problem(r.status === "pending" ? "Sending to Agent is waiting for approval in Requests." : r.status === "none" ? "No Agent is installed to send this to." : r.status === "denied" ? "The handoff to Agent was declined." : UNSURE);
        } catch { now.current.problem(UNSURE); }
        finally { asking = false; }
      },
      async toBoard(docs) {
        const input = boardInput(docs), put = input && boardHandoff(input);
        if (!put || boarding) return;
        boarding = true;
        try {
          const sent = await putOnBoard(mini, put);
          if (!sent.ok) now.current.problem(sent.message);
          else if (put.left) now.current.tell(boardLeftOut(put.left));
        } finally { boarding = false; }
      },
      async session(docs) {
        const send = sessionSend(docs), most = SESSION_CARDS_LIMITS.cards;
        if (!send) return;
        const sent = await sendToSession(mini, send);
        if (!sent.ok) now.current.problem(sent.message);
        else if (send.cards.length > most) now.current.tell(`The first ${most} of ${send.cards.length} went to Creative.`);
      },
      table(docs) { try { compareInTable(docs); } catch { now.current.problem(NO_NOTES); } },
      copy(docs) { const n = countOf(docs); if (n) void put(excerptsMarkdown(docs), `${excerptWords(n)} copied`); },
      save(docs) {
        const n = countOf(docs), first = docs[0];
        if (!n || !first) return;
        const about = docs.length === 1 ? first.title || first.path : `${docs.length} PDFs`;
        if (saveMarkdown(`${fileTitle(`Excerpts from ${about}`, "Excerpts")}.md`, excerptsFile(docs))) now.current.tell(`${excerptWords(n)} saved as a file`);
        else now.current.problem("The file could not be saved.");
      },
      saveTable(docs) {
        const n = countOf(docs), [first] = docs;
        if (!n || !first) return;
        const about = docs.length === 1 ? first.title || first.path : `${docs.length} PDFs`;
        if (saveCsv(`${fileTitle(`Excerpts from ${about}`, "Excerpts")}.csv`, excerptsTable(docs))) now.current.tell(`${excerptWords(n)} saved as a CSV file`);
        else now.current.problem("The file could not be saved.");
      },
      send(docs) { const req = excerptsRequest(docs); if (req) void sendTo(mini, req); },
      copyOne(title, e) { void put(excerptMarkdown(title, e), "Excerpt copied with its source"); },
    };
  }, []);
  const here = useCreativeHere(deps.on), tables = useReadingTables(deps.on);
  return useMemo(() => { const { session, table, ...rest } = api; return { ...rest, ...(here ? { session } : {}), ...(tables ? { table } : {}) }; }, [api, here, tables]);
}
