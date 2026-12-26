// Starters of the person's own (core/starters.ts), for App: the list, the window that keeps an app as one, and what is said after.
import { Button, Dialog, Field, Segmented, ToastStack } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { faceOf } from "../core/appIcon";
import { MAX_NAME } from "../core/draftCreate";
import type { KvLike } from "../core/persist";
import { MAX_ABOUT, openStarters, ownEntry, ownId, type StarterKept, type StarterRow, starterFrom } from "../core/starters";
import { withChoices } from "../core/starterChoices";
import type { Draft } from "../core/types";
import { FaceTile } from "./AppFace";
import { firstScreen } from "./readyPictures";
import { ScreenPictureFrame } from "./ScreenPictures";
import "./KeepStarter.css";

/** What the list of all ready-made apps needs of them. */
export interface OwnStarters {
  rows: readonly StarterRow[];
  /** The page of one, under the name it has in the list. */
  read: (id: string) => Promise<StarterKept>;
  say: (id: string, said: { name: string; about: string }) => Promise<void>;
  /** Takes one away, and answers how to put it back. */
  remove: (id: string) => Promise<() => Promise<void>>;
}

const wordsOf = (e: unknown, or: string) => (e instanceof Error && e.message ? e.message : or);
const WIDTH = 460, PICTURE = WIDTH - 40;

/** Its name and what it is for. Shared by keeping one and by changing the words of one. */
export function StarterWords({ name, about, onName, onAbout, onEnter }: { name: string; about: string; onName: (v: string) => void; onAbout: (v: string) => void; onEnter: () => void }) {
  return (
    <>
      <Field label="Name" value={name} onInput={(v) => onName(v.slice(0, MAX_NAME))} onEnter={onEnter} {...(name.trim() ? {} : { error: "Give the starter a name." })} />
      <Field label="What it is for" value={about} onInput={(v) => onAbout(v.slice(0, MAX_ABOUT))} onEnter={onEnter} placeholder="For example, a board for each new client" />
    </>
  );
}

/** Asks for the words of a starter, with a picture of what is kept. */
function KeepStarter({ draft, kept, was, theme, onKeep, onClose }: {
  draft: Draft; kept: StarterKept; theme: "light" | "dark";
  /** The starter that is a copy of this app already. */
  was?: StarterRow;
  onKeep: (name: string, about: string, over: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(was?.name ?? kept.header.name), [about, setAbout] = useState(was?.about ?? "");
  const [over, setOver] = useState(was !== undefined);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string>();
  const [doc, setDoc] = useState<string>();
  useEffect(() => { let live = true; void firstScreen(kept.html, theme).then((d) => { if (live && d) setDoc(d); }); return () => { live = false; }; }, [kept, theme]);
  const keep = () => {
    if (busy || !name.trim()) return;
    setBusy(true); setProblem(undefined);
    onKeep(name.trim(), about.trim(), over).catch((e) => { setBusy(false); setProblem(wordsOf(e, "It could not be kept. Try again.")); });
  };
  return (
    <Dialog title="Keep as a starter" sub="Start new apps from it whenever you like." width={WIDTH} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={keep} disabled={busy || !name.trim()}>{busy ? "Keeping it" : was && over ? "Update starter" : "Keep starter"}</Button></>}>
      <div class="bd-keep">
        <span class="bd-keep-look">
          <ScreenPictureFrame {...(doc ? { doc } : {})} width={PICTURE} />
          {!doc && <span class="bd-shelf-wait"><FaceTile face={faceOf(draft)} size={40} /></span>}
        </span>
        <StarterWords name={name} about={about} onName={setName} onAbout={setAbout} onEnter={keep} />
        {was && (
          <Segmented kind="choice" label="Which starter" value={over ? "over" : "new"} onChange={(v) => setOver(v === "over")}
            items={[{ value: "over", label: "Update the one you have" }, { value: "new", label: "Keep another one" }]} />
        )}
        <p class="muted small">A starter is a copy. What you put in your app stays out of it.</p>
        {problem && <p class="bd-own-wrong" role="alert">{problem}</p>}
      </div>
    </Dialog>
  );
}

export interface StartersUi {
  /** Absent until they are read, or where they could not be. */
  own?: OwnStarters;
  /** A starter's page by its id in the list of all ready-made apps, or null for one that is ready-made. */
  open: (id: string) => Promise<StarterKept> | null;
  /** Asks to keep this app as a starter. */
  keep: (d: Draft) => void;
  view: ComponentChildren;
}

/** `shown`: Start is open, so the list is read again: another Builder window may have changed it. `onSee`: opens the list on one. */
export function useStarters(kv: KvLike | null, theme: "light" | "dark", shown: boolean, onSee: (id: string) => void): StartersUi {
  const book = useMemo(() => openStarters(kv), [kv]);
  const [rows, setRows] = useState<readonly StarterRow[]>();
  const [asking, setAsking] = useState<{ draft: Draft; kept: StarterKept; was?: StarterRow } | null>(null);
  const [told, setTold] = useState<{ row: StarterRow; updated: boolean } | null>(null);
  const seq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current, all = await book.rows().catch(() => undefined);
    if (n === seq.current) setRows(all);
    return all;
  }, [book]);
  useEffect(() => { if (shown) void load(); }, [shown, load]);
  const read = useCallback(async (id: string): Promise<StarterKept> => {
    const row = (await book.rows()).find((r) => r.id === id), kept = await book.read(id);
    const named = row && row.name !== kept.header.name ? withChoices(kept, { name: row.name }) : kept;
    return "problem" in named ? kept : { ...kept, ...named };
  }, [book]);
  const own = useMemo<OwnStarters | undefined>(() => rows && {
    rows, read,
    say: async (id, said) => { await book.say(id, said); await load(); },
    remove: async (id) => { const back = await book.remove(id); await load(); return async () => { await back(); await load(); }; },
  }, [rows, read, book, load]);
  const keep = (d: Draft) => {
    const kept = starterFrom(d);
    if (!kept) return;
    setTold(null);
    void load().then((all) => { const was = d.projectId ? all?.find((r) => r.from === d.projectId) : undefined; setAsking({ draft: d, kept, ...(was ? { was } : {}) }); });
  };
  return {
    ...(own ? { own } : {}), keep,
    open: (id) => { const mine = ownId(id); return mine === null ? null : read(mine); },
    view: (
      <>
        {asking && (
          <KeepStarter {...asking} theme={theme} onClose={() => setAsking(null)} onKeep={async (name, about, over) => {
            const { draft, kept, was } = asking;
            const named = name === kept.header.name ? kept : withChoices(kept, { name });
            const row = await book.keep("problem" in named ? kept : { ...kept, ...named }, { about, ...(draft.projectId ? { from: draft.projectId } : {}) }, over ? was?.id : undefined);
            await load();
            setAsking(null);
            setTold({ row, updated: Boolean(over && was) });
          }} />
        )}
        {told && (
          <ToastStack label="Kept as a starter" center items={[{
            id: `starter-${told.row.id}-${told.row.at}`, icon: "check", text: told.updated ? `Updated the starter ${told.row.name}` : `Kept ${told.row.name} as a starter`, duration: 8000,
            actions: [{ label: "See it", run: () => { const { id } = ownEntry(told.row); setTold(null); onSee(id); } }],
          }]} onDismiss={() => setTold(null)} pauseOnHover />
        )}
      </>
    ),
  };
}
