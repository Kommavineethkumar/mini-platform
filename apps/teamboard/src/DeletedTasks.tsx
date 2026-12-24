// "Recently deleted…" of a team's board: what was deleted from it in the last 30 days, and the way back. The Portal keeps them
// (docs/PORTAL_API.md § Deleted tasks); the dialog is the one every shared app uses (ui/past).
import { DeletedShared, type Gone, type Past } from "@mini/past";
import { useMemo, useState } from "preact/hooks";
import type { Task } from "./core";
import type { BoardApi, GoneTask } from "./portal";

type GoneApi = Pick<BoardApi, "goneTasks" | "bringBackTask" | "forgetTask">;
export type GoneList = Pick<Past<GoneTask>, "state" | "canWrite" | "open" | "deleted" | "back" | "forget">;

/** The Portal's list, in the shape the dialog reads. `tell`: it changed. */
export function goneList(api: GoneApi, meId: string | undefined, tell: () => void, forgotten?: (id: string) => void): GoneList {
  let state: GoneList["state"] = "closed", rows: GoneTask[] = [];
  const without = (id: string) => { rows = rows.filter((r) => r.id !== id); tell(); };
  return {
    get state() { return state; },
    canWrite: true,
    open: async () => {
      if (state === "opening") return false;
      state = "opening"; tell();
      try { rows = await api.goneTasks?.() ?? []; state = "ready"; } catch { state = "failed"; }
      tell();
      return state === "ready";
    },
    deleted: (there) => rows.filter((r) => !there(r.id)).map((r): Gone<GoneTask> => ({ id: r.id, of: r.id, value: r, by: r.deletedBy, mine: r.deletedBy.id === meId, at: r.deletedAt })),
    back: async (id) => without(id),
    forget: async (id) => { await api.forgetTask?.(id); without(id); forgotten?.(id); },
  };
}

export const goneLine = (t: GoneTask): string => [t.column && `In ${t.column}`, t.comments > 0 && (t.comments === 1 ? "1 comment" : `${t.comments} comments`)].filter(Boolean).join(" · ");

export function DeletedTasks({ api, meId, there, onBack, onForgotten, onClose }: {
  api: GoneApi; meId: string | undefined;
  there: (id: string) => boolean;
  /** It is back on the board. */
  onBack: (t: Task) => void;
  /** It is gone for good, and so is what the board kept about it. */
  onForgotten?: (id: string) => void;
  onClose: () => void;
}) {
  const [, tell] = useState(0);
  // One list for as long as the dialog is up
  const list = useMemo(() => goneList(api, meId, () => tell((n) => n + 1), onForgotten), [api]);
  const mayForget = (id: string) => list.deleted(() => false).some((g) => g.of === id && g.value.canForget);
  return (
    <DeletedShared past={list} what="tasks" place="" sub="Everyone who can edit this board sees these. Each is kept for 30 days, or until room is needed." there={there} describe={(t) => ({ title: t.title, line: goneLine(t) })}
      mayForget={mayForget} sure="Delete it for good, with its comments? Nobody can bring it back then."
      onBack={async (g) => { const t = await api.bringBackTask?.(g.of); if (t) onBack(t); }} onClose={onClose} />
  );
}
