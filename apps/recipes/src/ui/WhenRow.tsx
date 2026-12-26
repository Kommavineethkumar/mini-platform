// "When: by hand" at the end of the recipe editor: one line that opens to when this recipe runs by itself. The form and its checks are
// a routine's own (routineForm.tsx); Save in the editor makes both (Editor.tsx).
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Recipe, Routine } from "../core";
import { runsWords } from "../routineWords";
import { saidSchedule } from "../saidSchedule";
import { watchesPage } from "../watchPage";
import type { ActionInfo, RoutineRow } from "./api";
import { type WhenKind, WhenSwitch } from "./EventWhen";
import { type KeptWhen, WhenChoice, WhenGiven, WhenNote, useRoutineForm } from "./routineForm";
import { useLab } from "./useLab";

const AT_FIRST = "08:30";

/** `recipe`: as it is written now. `rows`: the routines that run it already, which are changed where they are. */
export function useEditorWhen({ recipe, kept, rows, recipes, routines, installed, actions }: { recipe: Recipe; kept?: KeptWhen | undefined; rows: readonly RoutineRow[]; recipes: readonly Recipe[]; routines: readonly RoutineRow[]; installed: ReadonlySet<string>; actions: readonly ActionInfo[] }) {
  const f = useRoutineForm({ recipe, kept, recipes, routines, installed, actions });
  const [by, setBy] = useState<WhenKind | "hand">(kept?.by ?? "hand");
  const watching = useLab("labsPageWatch");
  /** A page can be checked by itself only with its lab on, as on the recipe's own sheet. */
  const byHandOnly = watchesPage(recipe) && !watching;
  const on = by !== "hand" && !rows.length && !byHandOnly;
  // The time that is said in the recipe's name, until the person has picked one.
  const looked = useRef(!!kept);
  const pick = (next: WhenKind | "hand") => {
    if (next === "schedule" && !looked.current) {
      const said = saidSchedule(recipe.title, recipe.suggested?.at ?? AT_FIRST);
      if (said) { f.sched.setKind(said.kind as "days" | "weekdays" | "daily"); f.sched.setAt(said.at ?? AT_FIRST); if (said.days) f.sched.setDays(said.days); }
      looked.current = true;
    }
    setBy(next);
    f.setError(null);
    if (next !== "hand") f.pickWhen(next);
  };
  const routine = (made: Recipe): Routine | string => f.routineFor(made, { label: made.title.trim() || "New recipe", allow: [] });
  return { f, by, pick, on, byHandOnly, rows, kept: on ? f.keptNow() : undefined, routine, busy: () => f.composing.current.size > 0 };
}
export type EditorWhen = ReturnType<typeof useEditorWhen>;

export function WhenRow({ w, recipe }: { w: EditorWhen; recipe: Recipe }) {
  const { f } = w;
  const [open, setOpen] = useState(w.on);
  const alert = useRef<HTMLDivElement>(null);
  useEffect(() => { if (f.error) setOpen(true); }, [f.error]);
  useLayoutEffect(() => { if (f.error && open) alert.current?.focus(); }, [f.error, open]);
  // What a choice opens is under it, often below the edge.
  const box = useRef<HTMLDetailsElement>(null);
  const shown = useRef(w.by);
  useEffect(() => { if (shown.current !== w.by) box.current?.scrollIntoView?.({ block: "nearest" }); shown.current = w.by; }, [w.by]);
  if (w.rows.length) return <div class="rc-sub">When: {w.rows.map((r) => `${runsWords(r)}${r.enabled ? "" : " (paused)"}`).join("; ")}. Change it under Routines.</div>;
  if (w.byHandOnly) return <div class="rc-sub">When: by hand. Checking a page by itself is still being tried out: turn on “Check a web page by itself” in Settings › Advanced › Labs.</div>;
  const now = w.on ? w.routine(recipe) : null;
  const says = !w.on ? "by hand" : typeof now === "string" || !now ? (w.by === "event" ? "something happens" : "at a time") : runsWords(now).replace(/^when /, "");
  return (
    <details ref={box} class="rc-more rc-when" open={open} onToggle={(e) => { const opened = e.currentTarget.open && !open; setOpen(e.currentTarget.open); if (opened) e.currentTarget.scrollIntoView?.({ block: "nearest" }); }}>
      <summary>When: {says}</summary>
      <div class="rc-more-body">
        <WhenSwitch hand value={w.by} onChange={w.pick} />
        {!w.on ? <div class="rc-sub">It runs when you press Run.</div> : <>
          <WhenChoice f={f} told="You hear from it only when it needs you." />
          <WhenGiven f={f} title="Its answers, each time" />
          <WhenNote f={f} />
          <div class="rc-sub">It runs while Mini is open. Under Routines you can pause it or set more.</div>
        </>}
        {f.error && <div ref={alert} tabIndex={-1} class="rc-err" role="alert">{f.error}</div>}
      </div>
    </details>
  );
}
