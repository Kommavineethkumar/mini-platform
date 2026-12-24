// Looks for lines (state/fileLines.ts) a moment after typing stops, while what is typed asks for them, and keeps what came. The
// person typing on stops the search: nothing more is asked for the old words. Nothing is asked for other text, or while Mini is locked.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import type { CrossHit } from "../../state/crossSearch";
import { FIRST, MORE, canLook, findLines, readLines, type LinesAsk, type LinesFound } from "../../state/fileLines";
import { askOnce } from "../../state/foundSlips";
import type { PaletteItem } from "../../state/rank";
import type { PaletteGroup } from "./bar";
import { LINES_MORE_ID, carried, keepsPhrase, lineGroups, lineOf, linesNotice, linesSay, placeLines } from "./lines";

const AFTER_MS = 200;
const NONE: PaletteGroup[] = [];

export interface LinesOptions {
  on: boolean; q: string; actions: readonly ActionInfo[]; workspace: string; context?: Context;
  /** The one place that is looked in, by its word ("files"). */
  place?: string;
  /** Changes when the launcher is shown again: files are looked through afresh. */
  opening: number;
  /** Rows are about to come in, so the selected one can be followed. */
  before: () => void;
  /** Select this row once the list has changed. */
  follow: (id: string) => void;
}

export function useLines({ on, q, actions, workspace, context, place, opening, before, follow }: LinesOptions) {
  const ask = useMemo((): LinesAsk | null => (on ? readLines(q, place) : null), [on, q, place]);
  const key = ask && canLook(ask, actions) ? JSON.stringify([workspace, opening, ask]) : "";
  const [got, setGot] = useState<{ key: string; found: LinesFound } | null>(null);
  const shown = useRef(got);
  const [wider, setWider] = useState("");
  const limits = wider === key && key ? MORE : FIRST;
  // One search's answers, so "Show more" goes on from them instead of asking again.
  const asked = useRef<{ key: string; invoke: typeof api.invoke } | null>(null);
  useEffect(() => {
    if (!key || !ask) { asked.current = null; shown.current = null; setGot(null); return; }
    let live = true, first = limits === MORE;
    if (asked.current?.key !== key) asked.current = { key, invoke: askOnce(api.invoke) as typeof api.invoke };
    const invoke = asked.current.invoke;
    const t = setTimeout(() => void findLines(ask, {
      actions, invoke, context, limits, live: () => live,
      onFound: (found) => {
        // An answer for a workspace the person has since left is dropped.
        if (!live || found.workspace !== (context?.workspace ?? "")) return;
        const old = shown.current?.key === key ? shown.current.found : null;
        // More were asked for: the ones on screen stay until there are at least as many.
        if (first && old && !found.done && count(found) < count(old)) return;
        const last = first ? old?.groups.at(-1) : undefined;
        first = false;
        // "Show more" gives way to what it brought: the selection stays on the line before it.
        if (last) follow(`line:${last.of}:${last.ref}:${last.lines.at(-1)?.n ?? 1}`); else before();
        shown.current = { key, found };
        setGot(shown.current);
      },
    }), limits === MORE ? 0 : AFTER_MS);
    return () => { live = false; clearTimeout(t); };
  }, [key, limits, actions]);

  const found = useMemo(() => (!key || !ask || !got ? null : got.key === key ? got.found : got.found.workspace === workspace ? carried(got.found, ask.phrase) : null), [key, got]);
  const phrase = ask?.quoted ? ask.phrase : null;
  return useMemo(() => {
    const mine = found && ask ? lineGroups(found, ask.phrase, limits) : NONE;
    return {
      /** The words in quotes, without them: what the other apps are asked for, and must have. */
      phrase,
      any: mine.length > 0,
      looking: !!key && !found?.done,
      says: key ? linesSay(ask, found) : null,
      notice: key ? linesNotice(ask, found, limits) : null,
      keeps: (h: CrossHit): boolean => !phrase || keepsPhrase(h, phrase),
      place: (groups: PaletteGroup[], keep = 0): PaletteGroup[] => placeLines(groups, mine, ask, keep, !!place),
      /** Return on "Show more lines"; false for any other row. */
      run: (it: PaletteItem): boolean => { if (it.id !== LINES_MORE_ID) return false; setWider(key); return true; },
      verb: (it: PaletteItem | undefined): string | null => (it?.id === LINES_MORE_ID ? "show them" : lineOf(it) ? "open" : null),
    };
  }, [found, ask, key, limits, phrase, place]);
}

const count = (f: LinesFound): number => f.groups.reduce((n, g) => n + g.lines.length, 0);
