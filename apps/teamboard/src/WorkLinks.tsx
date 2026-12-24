// "Linked work" on a task: what was added to it from other apps, with a way to open each and take it off. What the team shares and
// what only this person has (privateWork.ts) are one list, oldest first. "Link something…" (LinkFind.tsx) adds one from here.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Button, ErrorNote, Icon, IconButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { countWords } from "./linkedWork";
import { faceOf, isPrivate } from "./privateWork";
import type { AnyLink, AppNames, WorkFace } from "./privateWork";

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

export function LinkedWork({ links, canWrite, personal = false, names, fresh, onLink, onOpen, onRemove, onPutBack }: {
  links: readonly AnyLink[];
  /** Whether this person may change what the board shares. Their own private links are always theirs to take off. */
  canWrite: boolean;
  /** Everything on a personal board is only here, so nothing says so. */
  personal?: boolean; names: AppNames;
  /** The key of the link that was just added: it is brought into sight. */
  fresh?: string | undefined;
  /** Asks what to link. Without it nothing can be added here. */
  onLink?: (() => void) | undefined;
  /** Opens it in its own app. Answers why not, in words, or null. */
  onOpen: (link: AnyLink) => Promise<string | null>;
  onRemove: (link: AnyLink) => Promise<void>; onPutBack: (link: AnyLink) => Promise<void>;
}) {
  const box = useRef<HTMLElement>(null);
  const [removed, setRemoved] = useState<AnyLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  // Where the focus goes once the row that had it is gone, or is back.
  const next = useRef<string | null>(null);
  useLayoutEffect(() => {
    const want = next.current;
    if (want === null) return;
    const to = [...(box.current?.querySelectorAll<HTMLElement>("[data-work]") ?? [])].find((el) => el.dataset.work === want);
    if (to) { next.current = null; to.focus({ preventScroll: true }); }
  }, [links, removed]);
  const freshHere = !!fresh && links.some((l) => l.key === fresh);
  useLayoutEffect(() => { if (freshHere) box.current?.scrollIntoView?.({ block: "nearest" }); }, [freshHere, fresh]);
  // Someone else may have put it back meanwhile.
  const mayChange = (l: AnyLink) => canWrite || isPrivate(l);
  const undo = removed && mayChange(removed) && !links.some((l) => l.key === removed.key) ? removed : null;
  const link = onLink && <Button size="sm" kind="ghost" icon="link" class="work-link" onClick={onLink}>Link something…</Button>;
  if (!links.length && !undo && !error && !link) return null;

  const run = async (step: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try { await step(); } catch (e) { next.current = null; setError(messageOf(e)); }
    finally { busy.current = false; }
  };
  const remove = (link: AnyLink) => run(async () => { await onRemove(link); next.current = "undo"; setRemoved(link); });
  const putBack = (link: AnyLink) => run(async () => { next.current = link.key; await onPutBack(link); setRemoved(null); });
  const open = (link: AnyLink) => run(async () => { const no = await onOpen(link); if (no) setError(no); });
  return (
    <section ref={box} class="work" aria-label="Linked work">
      {(links.length > 0 || undo || error) && <h3 class="lbl">Linked work</h3>}
      {links.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul class="work-list" role="list">{links.map((l) => {
          const face = faceOf(l, names);
          return (
            <li key={l.key}>
              <WorkIcon face={face} />
              <span class="work-t"><span title={l.title}>{l.title}</span> <span class="work-meta">{faceWords(face)}</span></span>
              {!personal && isPrivate(l) && <span class="work-mine muted" title="Nobody else on this board sees this link"><Icon name="lock" size={11} />Only you</span>}
              <button type="button" class="btn sm" data-work={l.key} aria-label={`Open ${l.title} in ${face.name}`} title={`Open in ${face.name}`} onClick={() => void open(l)}>Open</button>
              {mayChange(l) && <IconButton icon="x" size={12} label={`Remove ${l.title} from this task`} onClick={() => void remove(l)} />}
            </li>
          );
        })}</ul>
      )}
      <div class="work-undo" role="status">{undo && <>
        <span class="work-t">Removed “{undo.title}”. {stillThere(faceOf(undo, names))}</span>
        <button type="button" class="btn sm" data-work="undo" onClick={() => void putBack(undo)}>Undo</button>
      </>}</div>
      <ErrorNote error={error} />
      {link}
    </section>
  );
}
