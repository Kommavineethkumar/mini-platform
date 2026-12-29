// "Linked work" on a task: what was added to it from other apps, with a way to open each and take it off. What the team shares and
// what only this person has (privateWork.ts) are one list, oldest first. "Link something…" (LinkFind.tsx) adds one, from under the task's notes.
// A meeting says when it is next (meetingTimes.ts), and a record of a made app how it stands (recordsNow.ts).
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, ErrorNote, Icon, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { countWords } from "./linkedWork";
import { NO_TIMES, linkNow, whenSaid } from "./meetingTimes";
import type { MeetingTimes } from "./meetingTimes";
import { faceOf, isPrivate } from "./privateWork";
import type { AnyLink, AppNames, WorkFace } from "./privateWork";
import { NO_RECORDS, recordSaid } from "./recordsNow";
import type { RecordsNow } from "./recordsNow";

const hostUrl = (): string => { try { return mini.hostUrl ?? ""; } catch { return ""; } };
/** The app's own icon on a quiet tile; a plain one stands in until it is there. The app's name is always beside it. */
export function WorkIcon({ face }: { face: WorkFace }) {
  const host = hostUrl().replace(/\/+$/, "");
  return <span class="work-tile" aria-hidden="true">{host ? <AppIcon src={`${host}/api/v1/apps/${encodeURIComponent(face.app)}/icon`} size={16} fallback={face.icon} /> : <Icon name={face.icon} size={14} />}</span>;
}
/** "Files", or for a page "Browser · example.com". */
export const faceWords = (f: WorkFace): string => (f.site ? `${f.name} · ${f.site}` : f.name);

/** The small count on a card. Nothing at all for a task without links. */
export function LinkedCount({ count }: { count: number }) {
  return count > 0 ? <span class="cc" title={countWords(count)}><Icon name="link" size={12} /> {count}<span class="sr-only"> {count === 1 ? "linked item" : "linked items"}</span></span> : null;
}

const stillThere = (f: WorkFace): string => (f.site ? "The page itself has not changed." : `It is still in ${f.name}.`);
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function LinkedWork({ links, times = NO_TIMES, records = NO_RECORDS, today = "", canWrite, personal = false, names, fresh, onOpen, onRemove, onPutBack }: {
  links: readonly AnyLink[];
  /** What Schedule says of the meetings among them, by the link's key. */
  times?: MeetingTimes; today?: string;
  /** What their apps say of the records among them, by the link's key. */
  records?: RecordsNow;
  /** Whether this person may change what the board shares. Their own private links are always theirs to take off. */
  canWrite: boolean;
  /** Everything on a personal board is only here, so nothing says so. */
  personal?: boolean; names: AppNames;
  /** The key of the link that was just added: it is brought into sight. */
  fresh?: string | undefined;
  /** Opens it in its own app. Answers why not, in words, or null. */
  onOpen: (link: AnyLink) => Promise<string | null>;
  onRemove: (link: AnyLink) => Promise<void>; onPutBack: (link: AnyLink) => Promise<void>;
}) {
  const box = useRef<HTMLElement>(null);
  const [removed, setRemoved] = useState<{ link: AnyLink; title: string; gone: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  // Where the focus goes once the row that had it is gone, or is back.
  const next = useRef<string | null>(null);
  useLayoutEffect(() => {
    const want = next.current;
    if (want === null) return;
    const to = [...(box.current?.querySelectorAll<HTMLElement>("[data-work]") ?? [])].find((el) => el.dataset.work === want)
      // A meeting or a record that is gone, or not for this person, has no Open button: its row's Remove takes the focus.
      ?? [...(box.current?.querySelectorAll<HTMLElement>("li[data-row]") ?? [])].find((el) => el.dataset.row === want)?.querySelector<HTMLElement>("button");
    if (to) { next.current = null; to.focus({ preventScroll: true }); }
  }, [links, removed]);
  const freshHere = !!fresh && links.some((l) => l.key === fresh);
  useLayoutEffect(() => { if (freshHere) box.current?.scrollIntoView?.({ block: "nearest" }); }, [freshHere, fresh]);
  // Someone else may have put it back meanwhile.
  const mayChange = (l: AnyLink) => canWrite || isPrivate(l);
  const undo = removed && mayChange(removed.link) && !links.some((l) => l.key === removed.link.key) ? removed : null;
  if (!links.length && !undo && !error) return null;

  const run = async (step: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try { await step(); } catch (e) { next.current = null; setError(messageOf(e)); }
    finally { busy.current = false; }
  };
  const titleOf = (l: AnyLink): string => { const r = records.get(l.key); return r && typeof r !== "string" ? r.title : linkNow(l, times).title; };
  const goneNow = (l: AnyLink): boolean => times.get(l.key) === "gone" || records.get(l.key) === "gone";
  const remove = (link: AnyLink) => run(async () => {
    const said = { title: titleOf(link), gone: goneNow(link) };
    await onRemove(link);
    next.current = "undo"; setRemoved({ link, ...said });
  });
  const putBack = (link: AnyLink) => run(async () => { next.current = link.key; await onPutBack(link); setRemoved(null); });
  const open = (link: AnyLink) => run(async () => { const no = await onOpen(link); if (no) setError(no); });
  return (
    <section ref={box} class="work" aria-label="Linked work">
      <h3 class="lbl">Linked work</h3>
      {links.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul class="work-list" role="list">{links.map((l) => {
          const face = faceOf(l, names), at = times.get(l.key), record = records.get(l.key), title = titleOf(l);
          const meta = record ? recordSaid(record, face) : whenSaid(at, faceWords(face), today, Date.now());
          return (
            <li key={l.key} data-row={l.key}>
              <WorkIcon face={face} />
              <span class="work-t"><span title={title}>{title}</span> <span class={at || record ? "work-meta work-when" : "work-meta"} title={at || record ? meta : undefined}>{meta}</span></span>
              {!personal && isPrivate(l) && <span class="work-mine muted" title="Nobody else on this board sees this link"><Icon name="lock" size={12} />Only you</span>}
              {!goneNow(l) && record !== "closed" && <button type="button" class="btn sm" data-work={l.key} aria-label={`Open ${title} in ${face.name}`} title={`Open in ${face.name}`} onClick={() => void open(l)}>Open</button>}
              {mayChange(l) && <IconButton icon="x" size={12} label={`Remove ${title} from this task`} onClick={() => void remove(l)} />}
            </li>
          );
        })}</ul>
      )}
      <div class="work-undo" role="status">{undo && <>
        <span class="work-t">Removed “{undo.title}”.{undo.gone ? "" : ` ${stillThere(faceOf(undo.link, names))}`}</span>
        <button type="button" class="btn sm" data-work="undo" onClick={() => void putBack(undo.link)}>Undo</button>
      </>}</div>
      <ErrorNote error={error} />
    </section>
  );
}
