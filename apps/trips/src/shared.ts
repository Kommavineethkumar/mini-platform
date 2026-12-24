// What the parts of the view share: the calls to the worker, the data as it is now, and what a part may ask App for.
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { localDay } from "./days";
import type { Actions, TripList, TripOut, Undo } from "./worker";

export const trips = mini.typed<Actions>();
export const explain = (e: unknown): string => (e as { message?: string } | null)?.message || "That did not work. Try again.";

export type Tab = "plan" | "bookings" | "packing";
export interface Place { trip: string; tab: Tab }

/** What a part of the view asks App for. */
export interface Desk {
  /** Says what was done, with a way back. */
  tell: (text: string, undo?: Undo, sub?: string) => void;
  fail: (e: unknown) => void;
  /** A trip went away with an undo. When it is the one on screen, the list shows instead. */
  left: (trip: string | undefined) => void;
  /** Reads everything again. Null when a later read is on its way. */
  reload: () => Promise<TripOut | null>;
}
/** Runs a change made outside a dialog, where a problem has no form to show in. */
export const attempt = async (desk: Desk, work: () => Promise<void>): Promise<void> => { try { await work(); } catch (e) { desk.fail(e); } };

const DAY_CHECK_MS = 30_000;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;

export interface Loaded { list: TripList | null; trip: TripOut | null; /** What was asked for: an id, or the name another app gave. */ asked: string | null; error: string }

/** The list of trips and the one that is open, read again whenever they may have changed: another window or the Agent wrote, the
 *  pane came back into sight, or the day turned while it was open. */
export function useTrips(open: string | null, onGone: () => void): Loaded & { reload: () => Promise<TripOut | null> } {
  const [state, setState] = useState<Loaded>({ list: null, trip: null, asked: null, error: "" });
  const turn = useRef(0), day = useRef(""), wanted = useRef(open), gone = useRef(onGone);
  wanted.current = open; gone.current = onGone;
  const reload = useCallback(async (): Promise<TripOut | null> => {
    const mine = ++turn.current, id = wanted.current;
    try {
      const [list, trip] = await Promise.all([
        trips.call("trips.list.v1", {}),
        id ? trips.call("trips.get.v1", { trip: id, bookings: true }).catch((e) => { if ((e as { code?: string }).code === "not_found") return null; throw e; }) : null,
      ]);
      if (mine !== turn.current) return null; // a later read is on its way
      day.current = list.today;
      setState({ list, trip, asked: id, error: "" });
      if (id && !trip) gone.current();
      return trip;
    } catch (e) {
      if (mine === turn.current) setState((s) => ({ ...s, error: explain(e) }));
      return null;
    }
  }, []);
  useEffect(() => { void reload(); }, [open, reload]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const soon = () => { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); };
    const offs = [
      mini.on("storage.changed", (e) => {
        const change = e as { appId?: string; workspace?: string };
        if (change.appId === mini.app.id && change.workspace === mini.context.workspace) soon();
      }),
      mini.on("events.lagged", soon),
      mini.on("context", () => { turn.current++; setState({ list: null, trip: null, asked: null, error: "" }); soon(); }),
      mini.on("visibility", (visible) => { if (visible) soon(); }),
      mini.activeInterval(() => { if (day.current && localDay(Date.now()) !== day.current) void reload(); }, DAY_CHECK_MS, { resume: "always" }),
    ];
    return () => { clearTimeout(timer); for (const off of offs) off(); };
  }, [reload]);
  // While another trip is being read, the one before it is not shown under its name.
  return { ...state, trip: state.asked === open ? state.trip : null, reload };
}

/** Copies text; false when this window cannot. */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the frame may not use it: the older way below */ }
  const back = document.activeElement as HTMLElement | null, box = document.createElement("textarea");
  box.value = text;
  box.className = "sr-only";
  document.body.append(box);
  box.select();
  try { return document.execCommand("copy"); } catch { return false; } finally { box.remove(); back?.focus(); }
}

/** Up and Down go to the same control of the row above or below; Tab still visits every one. */
export function moveRows(e: KeyboardEvent): void {
  if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]"), row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")].filter((li) => li.getClientRects().length > 0);
  const to = rows[rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)];
  const target = to?.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`) ?? to?.querySelector<HTMLElement>("[data-col]");
  if (!target) return;
  e.preventDefault();
  (target.matches("button, input") ? target : target.querySelector<HTMLElement>("button, input"))?.focus();
}

/** Where a menu opens: under its button, their right edges in line. */
export function under(e: MouseEvent, width: number): { x: number; y: number } {
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  return { x: r.right - width, y: r.bottom + 4 };
}
