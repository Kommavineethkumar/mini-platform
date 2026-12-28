// Starters of the person's own (core/starters.ts) and of their organisation (core/teamStarters.ts), for App:
// the list, the window that keeps (and optionally shares) an app as a starter, and what is said after.
import { Button, Checkbox, Dialog, Field, Segmented, ToastStack } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { faceOf } from "../core/appIcon";
import { MAX_NAME } from "../core/draftCreate";
import type { KvLike } from "../core/persist";
import { MAX_ABOUT, openStarters, ownEntry, ownId, type StarterKept, type StarterRow, starterFrom } from "../core/starters";
import { withChoices } from "../core/starterChoices";
import { openTeamStarters, teamEntry, teamId, type TeamStarterHost, type TeamStarterRow } from "../core/teamStarters";
import type { Draft } from "../core/types";
import { FaceTile } from "./AppFace";
import { firstScreen } from "./readyPictures";
import { ScreenPictureFrame } from "./ScreenPictures";
import "./KeepStarter.css";

/** What the list of all ready-made apps needs of personal starters. */
export interface OwnStarters {
  rows: readonly StarterRow[];
  /** The page of one, under the name it has in the list. */
  read: (id: string) => Promise<StarterKept>;
  say: (id: string, said: { name: string; about: string }) => Promise<void>;
  /** Takes one away, and answers how to put it back. */
  remove: (id: string) => Promise<() => Promise<void>>;
}

/** What the list of all ready-made apps needs of organisation-shared starters. */
export interface TeamStarters {
  orgLabel: string;
  rows: readonly TeamStarterRow[];
  canPublish: boolean;
  stale?: true;
  read: (id: string) => Promise<StarterKept>;
  publish: (kept: StarterKept, meta: { id?: string; name?: string; about: string; appId?: string }) => Promise<TeamStarterRow>;
  say: (id: string, said: { name: string; about: string }) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

const wordsOf = (e: unknown, or: string) => (e instanceof Error && e.message ? e.message : or);
/** Said before a starter goes to others. */
export const SHARED_ALONG = "Words and examples written into the app itself go along, so check them first.";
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
function KeepStarter({ draft, kept, was, theme, teamLabel, onKeep, onClose }: {
  draft: Draft; kept: StarterKept; theme: "light" | "dark";
  /** The starter that is a copy of this app already. */
  was?: StarterRow;
  /** Name of the organisation when the person can also share the starter with their team. */
  teamLabel?: string;
  onKeep: (name: string, about: string, over: boolean, shareWithTeam: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(was?.name ?? kept.header.name), [about, setAbout] = useState(was?.about ?? "");
  const [over, setOver] = useState(was !== undefined);
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string>();
  const [doc, setDoc] = useState<string>();
  useEffect(() => { let live = true; void firstScreen(kept.html, theme).then((d) => { if (live && d) setDoc(d); }); return () => { live = false; }; }, [kept, theme]);
  const keep = () => {
    if (busy || !name.trim()) return;
    setBusy(true); setProblem(undefined);
    onKeep(name.trim(), about.trim(), over, share).catch((e) => { setBusy(false); setProblem(wordsOf(e, "It could not be kept. Try again.")); });
  };
  return (
    <Dialog title="Keep as a starter" sub="Start new apps from it whenever you like." width={WIDTH} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={keep} disabled={busy || !name.trim()}>{busy ? "Keeping it" : share ? "Keep and share" : was && over ? "Update starter" : "Keep starter"}</Button></>}>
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
        {teamLabel && (
          <Checkbox size="sm" label={`Also share with ${teamLabel}`} checked={share} onChange={setShare} />
        )}
        <p class="muted small">A starter is a copy. What you put in your app stays out of it.{share && ` ${SHARED_ALONG}`}</p>
        {problem && <p class="bd-own-wrong" role="alert">{problem}</p>}
      </div>
    </Dialog>
  );
}

export interface StartersUi {
  /** Absent until personal starters are read, or where they could not be. */
  own?: OwnStarters;
  /** Present when Builder is in an organisation workspace/project with a starter feed. */
  team?: TeamStarters;
  /** A starter's page by its id in the list of all ready-made apps, or null for a built-in ready-made one. */
  open: (id: string) => Promise<StarterKept> | null;
  /** Asks to keep this app as a starter. */
  keep: (d: Draft) => void;
  view: ComponentChildren;
}

/** `shown`: Start is open, so the lists are read again. `onSee`: opens the list on one. */
export function useStarters(kv: KvLike | null, theme: "light" | "dark", shown: boolean, onSee: (id: string) => void, teamHost?: TeamStarterHost | null): StartersUi {
  const book = useMemo(() => openStarters(kv), [kv]);
  const teamBook = useMemo(() => (teamHost ? openTeamStarters(teamHost) : null), [teamHost]);
  const [rows, setRows] = useState<readonly StarterRow[]>();
  const [teamFeed, setTeamFeed] = useState<{ rows: readonly TeamStarterRow[]; canPublish: boolean; stale?: true } | null>(null);
  const [asking, setAsking] = useState<{ draft: Draft; kept: StarterKept; was?: StarterRow } | null>(null);
  const [told, setTold] = useState<{ id: string; name: string; at: number; updated: boolean; shared?: boolean } | null>(null);
  const seq = useRef(0);
  const teamSeq = useRef(0);
  const load = useCallback(async () => {
    const n = ++seq.current, all = await book.rows().catch(() => undefined);
    if (n === seq.current) setRows(all);
    return all;
  }, [book]);
  const loadTeam = useCallback(async () => {
    if (!teamBook || !teamBook.available()) { setTeamFeed(null); return null; }
    const n = ++teamSeq.current;
    const f = await teamBook.feed().catch(() => null);
    if (n === teamSeq.current) setTeamFeed(f ? { rows: f.starters, canPublish: f.canPublish, ...(f.stale ? { stale: f.stale } : {}) } : null);
    return f;
  }, [teamBook]);
  useEffect(() => { if (shown) { void load(); void loadTeam(); } }, [shown, load, loadTeam]);
  const read = useCallback(async (id: string): Promise<StarterKept> => {
    const row = (await book.rows()).find((r) => r.id === id), kept = await book.read(id);
    const named = row && row.name !== kept.header.name ? withChoices(kept, { name: row.name }) : kept;
    return "problem" in named ? kept : { ...kept, ...named };
  }, [book]);
  const readTeam = useCallback(async (id: string): Promise<StarterKept> => {
    if (!teamBook) throw new Error("Not connected to an organisation.");
    const { row, ...kept } = await teamBook.read(id), { header } = kept;
    const named = row.name !== header.name ? withChoices(kept, { name: row.name }) : kept;
    return "problem" in named ? kept : { ...kept, ...named };
  }, [teamBook]);
  const own = useMemo<OwnStarters | undefined>(() => rows && {
    rows, read,
    say: async (id, said) => { await book.say(id, said); await load(); },
    remove: async (id) => { const back = await book.remove(id); await load(); return async () => { await back(); await load(); }; },
  }, [rows, read, book, load]);
  const team = useMemo<TeamStarters | undefined>(() => {
    if (!teamBook || !teamFeed) return undefined;
    return {
      orgLabel: teamBook.orgLabel(),
      rows: teamFeed.rows,
      canPublish: teamFeed.canPublish,
      ...(teamFeed.stale ? { stale: teamFeed.stale } : {}),
      read: readTeam,
      publish: async (kept, meta) => { const row = await teamBook.publish(kept, meta); await loadTeam(); return row; },
      say: async (id, said) => { await teamBook.say(id, said); await loadTeam(); },
      remove: async (id) => { await teamBook.remove(id); await loadTeam(); },
    };
  }, [teamBook, teamFeed, readTeam, loadTeam]);
  const keep = (d: Draft) => {
    const kept = starterFrom(d);
    if (!kept) return;
    setTold(null);
    void Promise.all([load(), loadTeam()]).then(([all]) => {
      const was = d.projectId ? all?.find((r) => r.from === d.projectId) : undefined;
      setAsking({ draft: d, kept, ...(was ? { was } : {}) });
    });
  };
  return {
    ...(own ? { own } : {}),
    ...(team ? { team } : {}),
    keep,
    open: (id) => {
      const mine = ownId(id);
      if (mine !== null) return read(mine);
      const shared = teamId(id);
      if (shared !== null && teamBook) return readTeam(shared);
      return null;
    },
    view: (
      <>
        {asking && (
          <KeepStarter {...asking} theme={theme} {...(team?.canPublish ? { teamLabel: team.orgLabel } : {})} onClose={() => setAsking(null)} onKeep={async (name, about, over, shareWithTeam) => {
            const { draft, kept, was } = asking;
            const named = name === kept.header.name ? kept : withChoices(kept, { name });
            const ready = "problem" in named ? kept : { ...kept, ...named };
            const row = await book.keep(ready, { about, ...(draft.projectId ? { from: draft.projectId } : {}) }, over ? was?.id : undefined);
            let sharedRow: TeamStarterRow | undefined;
            if (shareWithTeam && teamBook) {
              sharedRow = await teamBook.publish(ready, { name, about, ...(draft.id ? { appId: draft.id } : {}) });
              await loadTeam();
            }
            await load();
            setAsking(null);
            setTold({
              id: sharedRow ? teamEntry(sharedRow).id : ownEntry(row).id,
              name: row.name,
              at: row.at,
              updated: Boolean(over && was),
              ...(sharedRow ? { shared: true } : {}),
            });
          }} />
        )}
        {told && (
          <ToastStack label="Kept as a starter" center items={[{
            id: `starter-${told.id}-${told.at}`, icon: "check",
            text: told.shared
              ? `Kept and shared ${told.name} with ${team?.orgLabel ?? "your team"}`
              : told.updated ? `Updated the starter ${told.name}` : `Kept ${told.name} as a starter`,
            duration: 8000,
            actions: [{ label: "See it", run: () => { const id = told.id; setTold(null); onSee(id); } }],
          }]} onDismiss={() => setTold(null)} pauseOnHover />
        )}
      </>
    ),
  };
}
