// The one question between a note and its organisation (orgPage.ts, D93): who will read it, and, once it is published,
// whether the page still says what the note says, with Take down beside it.
import { mini } from "@mini/sdk";
import { Button, Dialog, ErrorNote, Spinner, ago } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { pageView, publishNote, readPageRecord, takeDownNote, textMark, type PageDeps, type PageRecord } from "../orgPage";

/** `ago` in the middle of a sentence: "just now" and "yesterday" are not names. */
const when = (at: number): string => ago(at).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase());

export interface PublishTarget { id: string; title: string; text: string; org: string; workspace: string | undefined }

const hostDeps = (): PageDeps => ({
  kv: mini.kv as PageDeps["kv"],
  call: (action, input, waiting) => mini.invokeOrWait(action, input, waiting ? { onPending: () => waiting(true), onAllowed: () => waiting(false) } : {}),
});

export function PublishPage({ note, onClose, announce }: { note: PublishTarget; onClose: () => void; announce: (text: string) => void }) {
  const deps = useMemo(hostDeps, []);
  const [was, setWas] = useState<PageRecord | null | undefined>(undefined);
  const [busy, setBusy] = useState<"publish" | "takeDown" | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState("");
  const [sure, setSure] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    readPageRecord(deps, note.id, note.org).then((r) => { if (live.current) setWas(r); }, () => { if (live.current) setProblem("Notes could not check whether this note is published. Close this and try again."); });
    return () => { live.current = false; };
  }, [note.id, note.org]);

  /** `run` answers the page as it now is: then the dialog stays and says so, with the page one press away. */
  const act = async (what: "publish" | "takeDown", run: () => Promise<PageRecord | void>, said: string) => {
    if (busy) return;
    // The note was read where the dialog opened: nothing is published from another workspace than the one on screen.
    if (mini.context?.workspace !== note.workspace || mini.context?.org !== note.org) { onClose(); return; }
    setBusy(what); setProblem("");
    try {
      const now = await run();
      announce(said);
      if (live.current && now) setWas(now); else if (live.current) onClose();
    } catch (e) {
      if (live.current) setProblem((e as Error).message);
    } finally {
      if (live.current) { setBusy(null); setWaiting(false); }
    }
  };
  const publish = () => act("publish", () => publishNote(deps, note, note.org, was ?? null, setWaiting), was ? "The page is up to date." : "Published to your organisation.");
  const takeDown = () => act("takeDown", async () => { if (was) await takeDownNote(deps, note.id, was, setWaiting); }, "The page was taken down.");
  const changed = !!was && was.text !== textMark(note.text);

  return (
    <Dialog title={was ? "This note is a page in your organisation" : "Publish to your organisation?"} sub={note.title} width={440} onClose={onClose}
      footer={was ? <>
        <Button kind={sure ? "danger" : "ghost"} busy={busy === "takeDown"} disabled={!!busy} onClick={() => (sure ? void takeDown() : setSure(true))}>{sure ? "Take it down for everyone" : "Take down"}</Button>
        <span style={{ flex: 1 }} />
        <Button disabled={!!busy} onClick={() => { void mini.ui.openView(pageView(was.pageId)); onClose(); }}>Open the page</Button>
        <Button kind="primary" busy={busy === "publish"} disabled={!!busy || !changed} onClick={() => void publish()}>Publish changes</Button>
      </> : <>
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" icon="org" busy={busy === "publish"} disabled={!!busy || was === undefined || !note.text.trim()} onClick={() => void publish()}>Publish</Button>
      </>}>
      <p class="publish-says">{was
        ? changed ? `Published ${when(was.at)}. The note has changed since; the page has not.` : `Published ${when(was.at)}. The page says what this note says.`
        : "Everyone in your organisation will be able to read it. Later changes to this note stay here until you publish them."}</p>
      {!was && <p class="muted">Only you or an administrator can change the page or take it down.</p>}
      {waiting && <p class="publish-wait" role="status"><Spinner color="currentColor" /> Waiting for your OK in Requests.</p>}
      <ErrorNote error={problem} />
    </Dialog>
  );
}
