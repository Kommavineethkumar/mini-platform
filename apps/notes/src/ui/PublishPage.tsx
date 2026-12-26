// The one question between a note and its organisation (orgPage.ts, D93): who will read it, and, once it is published,
// whether the page still says what the note says, with Take down beside it.
import { mini } from "@mini/sdk";
import { AskLeave, Button, Dialog, ErrorNote, Spinner, ago } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { readKept, type Kept } from "../leave/kept";
import { pageMarkdown } from "../leave/render";
import { SourcesChoice, useDetails, type Chosen } from "../leave/SourcesChoice";
import { hasSources, turnSources } from "../leave/turn";
import { hasDrawn, hasRich, plainRich } from "../rich/plain";
import { pageView, publishNote, readPageRecord, takeDownNote, textMark, type PageDeps, type PageRecord } from "../orgPage";

/** `ago` in the middle of a sentence: "just now" and "yesterday" are not names. */
const when = (at: number): string => ago(at).replace(/^(Just now|Yesterday)$/, (w) => w.toLowerCase());

const listed = (titles: readonly string[]): string => { const all = titles.map((t) => `“${t}”`); return all.length > 3 ? `${all.slice(0, 2).join(", ")} and ${all.length - 2} more notes` : all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : all[0] ?? ""; };

export interface PublishTarget { id: string; title: string; text: string; /** Titles of the notes a part of which is shown in this one: their words are on the page too. */ also?: string[] | undefined; org: string; workspace: string | undefined }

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
  // A note with sources: how they are written on the page, as wherever else a note leaves Notes (leave/).
  const cites = useMemo(() => hasSources(note.text), [note.text]), facts = useDetails(note.text);
  const [how, setHow] = useState<(Chosen & Pick<Kept, "wrote">) | null>(null);
  const drawn = useMemo(() => hasDrawn(note.text), [note.text]);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    if (cites) void readKept().then((k) => { if (live.current) setHow(k); });
    readPageRecord(deps, note.id, note.org).then((r) => { if (live.current) setWas(r); }, () => { if (live.current) setProblem("Notes could not check whether this note is published. Close this and try again."); });
    return () => { live.current = false; };
  }, [note.id, note.org]);

  /** `run` answers the page as it now is: then the dialog stays and says so, with the page one press away. */
  const act = async (what: "publish" | "takeDown", run: () => Promise<PageRecord | undefined>, said: string) => {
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
  const written = how && `${how.as}${how.as === "asIs" ? "" : ` ${how.style}`}`;
  const publish = () => act("publish", () => publishNote(deps, note, note.org, was ?? null, setWaiting, how && written ? { content: plainRich(pageMarkdown(turnSources(note.text, { ...how, known: facts ?? undefined }))), how: written } : hasRich(note.text) ? { content: plainRich(note.text) } : undefined), was ? "The page is up to date." : "Published to your organisation.");
  const takeDown = () => act("takeDown", async () => { if (was) await takeDownNote(deps, note.id, was, setWaiting); return undefined; }, "The page was taken down.");
  const edited = !!was && was.text !== textMark(note.text), changed = edited || (!!was && !!written && was.sources !== written), wait = cites && (!how || !facts);

  return (
    <Dialog title={was ? "This note is a page in your organisation" : "Publish to your organisation?"} sub={note.title} width={440} onClose={onClose}
      footer={was ? sure ? <AskLeave question="Take the page down?" stay="Keep it" leave="Take it down for everyone" onStay={() => setSure(false)} onLeave={() => { setSure(false); void takeDown(); }} /> : <>
        <Button kind="ghost" busy={busy === "takeDown"} disabled={!!busy} onClick={() => setSure(true)}>Take down</Button>
        <span style={{ flex: 1 }} />
        <Button disabled={!!busy} onClick={() => { void mini.ui.openView(pageView(was.pageId)); onClose(); }}>Open the page</Button>
        <Button kind="primary" busy={busy === "publish"} disabled={!!busy || !changed || wait} onClick={() => void publish()}>Publish changes</Button>
      </> : <>
        <Button onClick={onClose}>Cancel</Button>
        <Button kind="primary" icon="org" busy={busy === "publish"} disabled={!!busy || was === undefined || wait || !note.text.trim()} onClick={() => void publish()}>Publish</Button>
      </>}>
      <p class="publish-says">{was
        ? edited ? `Published ${when(was.at)}. The note has changed since; the page has not.` : changed ? `Published ${when(was.at)}. Publish changes to have the page's sources as chosen here.` : `Published ${when(was.at)}. The page says what this note says.`
        : "Everyone in your organisation will be able to read it. Later changes to this note stay here until you publish them."}</p>
      {!!note.also?.length && <p class="publish-says">The page also has the words shown here from {listed(note.also)}.</p>}
      {how && <SourcesChoice value={how} onChange={(v) => setHow({ ...how, ...v })} disabled={!!busy} />}
      {drawn && <p class="muted">Diagrams and formulas are written out in words on the page.</p>}
      {!was && <p class="muted">Only you or an administrator can change the page or take it down.</p>}
      {waiting && <p class="publish-wait" role="status"><Spinner color="currentColor" /> Waiting for your OK in Requests.</p>}
      <ErrorNote error={problem} />
    </Dialog>
  );
}
