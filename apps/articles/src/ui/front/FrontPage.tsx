// New as a front page or as cards. It draws the posts it is given where arrange.ts put them, and decides nothing about which they are.
import { MenuItem, RollingFigures, Skeleton } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Post } from "../../core/types";
import { Sun } from "../marks";
import { MoreMenu } from "../Menu";
import { HeadButton } from "../Row";
import { FoldList, Rows } from "../Rows";
import type { State, Store } from "../store";
import { type Edition, editionWords } from "../words";
import { type Arranged, keyOfPost, keysIn, type Look, type Section, whyOnTop } from "./arrange";
import { type Place, Tale } from "./Tale";

const NAMES: Record<Look, { icon: "doc" | "grid" | "list"; name: string }> = { front: { icon: "doc", name: "Front page" }, cards: { icon: "grid", name: "Cards" }, list: { icon: "list", name: "List" } };

/** The choice of a layout, beside the line that counts the posts. */
export function LookMenu({ look, onLook }: { look: Look; onLook: (l: Look) => void }) {
  return (
    <div class="to-look">
      <MoreMenu label="Layout" text="Layout">{(close) => (Object.keys(NAMES) as Look[]).map((l) => (
        <MenuItem key={l} icon={NAMES[l].icon} check={l === look} onClick={() => { close(); if (l !== look) onLook(l); }}>{NAMES[l].name}</MenuItem>
      ))}</MoreMenu>
    </div>
  );
}

/** The day, and what there is to read. It says what the line over the list says. */
export function Masthead({ edition, children }: { edition: Edition; children?: ComponentChildren }) {
  return (
    <div class="mast">
      <Sun done={1 - edition.left / edition.total} size={44} />
      <div class="mast-words">
        <h2 class="mast-day">{new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}</h2>
        <p class="mast-sum"><RollingFigures text={editionWords(edition)} /></p>
      </div>
      {children}
    </div>
  );
}

export interface FrontPageProps {
  at: Arranged;
  look: Look;
  posts: readonly Post[];
  store: Store;
  state: State;
  /** The key of the post that is open. */
  current: string | null;
  onOpen: (p: Post) => void;
  onSite: (id: string) => void;
}
export function FrontPage({ at, look, posts, store, state, current, onOpen, onSite }: FrontPageProps) {
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  // Opened without a connection, it is set in type alone. One that goes later takes no picture away that is here already.
  const off = state.offline || (typeof navigator !== "undefined" && navigator.onLine === false), [bare, setBare] = useState(off);
  useEffect(() => { if (!off) setBare(false); }, [off]);
  const byKey = useMemo(() => new Map(posts.map((p) => [keyOfPost(p), p])), [posts]), names = useMemo(() => new Map(state.sites.map((s) => [s.id, s.title])), [state.sites]);
  const tale = (key: string, place: Place, why?: string | null) => {
    const p = byKey.get(key);
    return p && <Tale key={key} post={p} place={place} site={names.get(p.siteId) ?? ""} store={store} current={current === key} bare={bare} why={why} onOpen={onOpen} onSite={onSite} />;
  };
  const place: Place = look === "cards" ? "card" : "brief";
  const section = (s: Section) => {
    const open = unfolded.has(s.id), all = [...s.shown, ...s.folded].flatMap((k) => byKey.get(k) ?? []);
    return (
      <section key={s.id} class="group front-day" aria-labelledby={`front-${s.id}`}>
        <div class="head">
          <h2 class="head-title" id={`front-${s.id}`}>{s.title}</h2>
          {all.filter((p) => !p.readAt).length > 1 && <HeadButton label={`Mark as read: ${s.title}`} onClick={() => void store.markAll(all)}>Mark as read</HeadButton>}
        </div>
        <FoldList few={s.shown.length} all={open}>
          {s.shown.map((k) => tale(k, place))}
          {open ? s.folded.map((k) => tale(k, place)) : s.folded.length > 0 && (
            <li class="row tale fold"><div class="row-main">
              <button type="button" class="row-hit" data-row={`more:${s.id}`} aria-expanded={false} onClick={(e) => {
                const list = (e.currentTarget as HTMLElement).closest("ul");
                setUnfolded(new Set([...unfolded, s.id]));
                // The button is gone once the rest shows: the keyboard goes on with the first of them.
                requestAnimationFrame(() => list?.querySelectorAll<HTMLElement>("[data-row]")[s.shown.length]?.focus());
              }}>{`${s.folded.length} more${s.id === "watched" ? " with a word you watch for" : s.id === "day-7" ? " from earlier" : ` from ${s.id === "day-0" || s.id === "day-1" ? s.title.toLowerCase() : s.title}`}`}</button>
            </div></li>
          )}
        </FoldList>
      </section>
    );
  };
  return (
    <div class="paper" data-look={look}>
      <Rows keys={keysIn(at)}>
        {at.lead && (
          <section class="front-top" aria-label="On top" data-beside={at.beside.length || undefined}>
            {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
            <ul class="front-lead" role="list">{tale(at.lead.key, "lead", whyOnTop(at.lead.why))}</ul>
            {/* biome-ignore lint/a11y/noRedundantRoles: a list without bullets loses its role in Safari */}
            {at.beside.length > 0 && <ul class="front-beside" role="list">{at.beside.map((k) => tale(k, "beside"))}</ul>}
          </section>
        )}
        {at.sections.map(section)}
      </Rows>
    </div>
  );
}

/** The shape of the page while it is read. */
export const FrontSkeleton = ({ look }: { look: Look }) => (
  <div class="paper skel-paper" data-look={look} role="status" aria-label="Loading">
    {(look === "cards" ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4]).map((n) => (
      <div key={n} class="skel-tale"><span class="shot" /><Skeleton width="82%" height={14} /><Skeleton width="96%" height={8} /><Skeleton width="64%" height={8} /></div>
    ))}
  </div>
);
