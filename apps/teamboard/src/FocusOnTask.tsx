// "Focus on this" on an open task, and the time this person has focused on it so far (focusTask.ts). The total is read from
// Focus when the task opens and whenever the person comes back to it. It is theirs alone, on this device: on a shared board the
// line says so. No Focus here, or one that refuses or answers oddly: no control, no line, and nothing said about it.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { FOCUS_TIME, focusHere, focusOpen, focusedWords, readFocused, type Focused } from "./focusTask";

const place = () => { const c = mini.context; return JSON.stringify([c?.account, c?.org, c?.workspace, c?.project]); };

export function useFocusTask({ task, done, shared }: { task: { id: string; title: string }; done: boolean; shared: boolean }): { button: ComponentChildren; said: string } {
  const [read, setRead] = useState<{ here: boolean; focused: Focused | null }>({ here: false, focused: null });
  const turn = useRef(0);
  useEffect(() => {
    const was = place();
    const look = async () => {
      const mine = ++turn.current;
      const current = () => turn.current === mine && was === place();
      const here = await Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(focusHere, () => false);
      if (!current()) return;
      const answer = here ? await Promise.resolve().then(() => mini.invoke(FOCUS_TIME, { task: task.id })).then((r) => (r.status === "ok" ? r.output : null), () => null) : null;
      if (current()) setRead({ here, focused: readFocused(answer, Date.now()) });
    };
    void look();
    const off = mini.on("visibility", (visible) => { if (visible) void look(); });
    return () => { turn.current++; off?.(); };
  }, [task.id]);
  const open = () => {
    const now = mini.context;
    if (!now) return;
    try { mini.ui.openView(focusOpen(task, now, Date.now())); } catch { mini.ui.toastError("Could not open Focus."); }
  };
  return {
    button: read.here && !done ? <Button size="sm" kind="ghost" onClick={open} title="Open Focus with this task. Nothing starts until you press Start there.">Focus on this</Button> : null,
    said: read.focused ? `${focusedWords(read.focused, Date.now())}${shared ? ". Only you see this." : ""}` : "",
  };
}
