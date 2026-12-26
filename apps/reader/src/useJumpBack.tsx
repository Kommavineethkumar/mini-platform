// "Back to page 12" (jumpBack.ts): remembers where the person was as a jump starts, and takes them back to that spot from the
// button or Alt+Left. Forgotten when another PDF opens; nothing is stored.
import { Button, Icon, useExit } from "@mini/kit";
import { useCallback, useRef, useState } from "preact/hooks";
import { type Place, type Stop, type Why, jumped, offered } from "./jumpBack";
import { shownKeys } from "./keys";
import { readingLine } from "./Reflow";
import type { ReaderSession } from "./session";
import type { PageScrollerHandle } from "./view/PageScroller";

interface Deps {
  session: ReaderSession;
  view(): "page" | "reflow";
  pages: { current: PageScrollerHandle | null };
  stage: { current: HTMLElement | null };
  /** The paragraph the reading view's next jump lands on. */
  block: { current: string | null };
  say(text: string): void;
}

/** The paragraph at the reading line of the reading view, so going back lands on it and not at the top of its page. */
export function blockAtLine(stage: HTMLElement | null, page: number): string | undefined {
  const section = stage?.querySelector<HTMLElement>(`.rpage[data-page="${page}"]`);
  if (!stage || !section) return undefined;
  const line = readingLine(stage);
  let at: string | undefined;
  for (const b of section.querySelectorAll<HTMLElement>("[data-block-id]")) {
    if (b.getBoundingClientRect().top > line) break;
    at = b.dataset.blockId;
  }
  return at;
}

export function useJumpBack(d: Deps) {
  const deps = useRef(d);
  deps.current = d;
  const [kept, paint] = useState<{ generation: number; stops: readonly Stop[]; hidden: boolean }>({ generation: -1, stops: [], hidden: false });
  const now = useRef(kept);
  const set = (next: typeof kept) => { now.current = next; paint(next); };
  /** The open PDF's places: another PDF's are gone the moment it opens. */
  const stops = () => (now.current.generation === deps.current.session.state.generation ? now.current.stops : []);

  /** Call as a jump to page `to` starts, before anything moves. */
  const leave = useCallback((to: number, why: Why = "go") => {
    const { session, view, pages, stage } = deps.current;
    const { status, page, generation } = session.state;
    if (status !== "ready") return;
    const before = stops();
    const from: Place = { page };
    if (view() === "page") { const at = pages.current?.where?.(); if (at) from.at = at; } else { const block = blockAtLine(stage.current, page); if (block) from.block = block; }
    const after = jumped(before, from, to, why, performance.now());
    if (after !== before) set({ generation, stops: after, hidden: false });
  }, []);

  const back = useCallback(() => {
    const { session, view, pages, block, say } = deps.current;
    const all = stops(), top = all[all.length - 1];
    if (!top || session.state.status !== "ready") { say("You have not jumped anywhere in this PDF"); return; }
    set({ generation: session.state.generation, stops: all.slice(0, -1), hidden: false });
    const { page, at } = top.from;
    if (view() === "page" && pages.current) {
      pages.current.scrollToPage(at?.page ?? page, at && { y: at.y, ...(at.x === undefined ? {} : { x: at.x }) });
      session.observe(page); // a jump's own scroll is not reported, as with a link
    } else { block.current = top.from.block ?? null; session.goto(page); }
    say(`Back to page ${(session.state.model ?? session.state.preview)?.pages[page - 1]?.label || page}`);
  }, []);
  const stay = useCallback(() => set({ ...now.current, hidden: true }), []);

  const { state } = d.session;
  const top = kept.generation === state.generation && state.status === "ready" && !kept.hidden ? offered(kept.stops, state.page) : null;
  return { leave, back, stay, page: top?.from.page ?? null };
}

export type JumpBack = ReturnType<typeof useJumpBack>;

/** The button, in the corner across from the reading progress. `after`: where the keyboard goes on, as pressing takes it away. */
export function JumpBackButton({ api, label, after }: { api: JumpBack; label: string; after: () => void }) {
  const pill = useRef<HTMLDivElement>(null);
  useExit(pill);
  return (
    <div ref={pill} class="jump-back" data-mini-region="jump-back" data-mini-region-label="Way back">
      <Button size="sm" kind="ghost" icon="left" title={`Back to where you were (${shownKeys("goBack")[0]})`} onClick={() => { api.back(); after(); }}>Back to page {label}</Button>
      <button type="button" class="tool plain" aria-label="Stay here" title="Stay here" onClick={() => { api.stay(); after(); }}><Icon name="x" size={12} /></button>
    </div>
  );
}
