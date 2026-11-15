// Small shared pieces of the Agent UI with no other UI imports: the state hook, opening views, formatting, the checklist.
// `parts.tsx`, `Composer.tsx` and `AskCard.tsx` build on these (and `parts.tsx` re-exports them for older imports).
import { Icon } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { TodoItem } from "../core/types";
import type { Controller, UiState } from "./controller";

export function useCtl(c: Controller): UiState {
  const [, force] = useState(0);
  const seen = c.state;
  useEffect(() => {
    const bump = () => force((x) => x + 1);
    // A change between this render and the subscription would otherwise never be drawn.
    if (c.state !== seen) bump();
    return c.subscribe(bump);
  }, [c]);
  return c.state;
}

/** Whether this view runs in a frame of Mini's shell. The shell then shows the app's name, the view's title and the chats itself. */
export function inShell(): boolean {
  try {
    return typeof window !== "undefined" && window.parent !== window;
  } catch {
    return false;
  }
}

export function openView(c: Controller, spec: { app?: string; view: string; params?: unknown; slot?: "pane" | "full-page" }) {
  try {
    c.mini.ui.openView(spec as never);
  } catch {
    // outside the shell
  }
}

export const openRun = (c: Controller, runId: string) => openView(c, { view: "run", params: { runId }, slot: "pane" });
export const openRequests = (c: Controller, id?: string) => openView(c, { app: "core", view: "requests", params: id ? { id } : undefined });
export const openModelSettings = (c: Controller) => openView(c, { app: "core", view: "settings", params: { section: "models" } });

/** A toast through the shell; nothing outside it. */
export function toast(c: Pick<Controller, "mini">, text: string) {
  try {
    c.mini.ui.toast(text);
  } catch {
    // outside the shell
  }
}

export function dur(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const m = Math.floor(ms / 60_000);
  return `${m} min ${Math.round((ms % 60_000) / 1000)} s`;
}

export function kTokens(n: number): string {
  return n >= 1000 ? `${(n / 1000).toFixed(n >= 10_000 ? 0 : 1)}K` : String(n);
}

export const attIcon = (kind: string) => (kind === "page" ? "doc" : kind === "terminal" ? "term" : kind === "skill" ? "wand" : kind === "image" ? "eye" : "file");

/** The checklist the model keeps for the task. Shown above the composer. */
export function TodoList({ items }: { items: TodoItem[] }) {
  const [open, setOpen] = useState(true);
  if (!items.length) return null;
  const done = items.filter((i) => i.status === "done").length;
  return (
    <section class="todo" aria-label="Task checklist">
      <button type="button" class="todo-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="check" size={12} />
        <b>Checklist</b>
        <span class="muted">{done} of {items.length} done</span>
        <span style={{ flex: 1 }} />
        <Icon name={open ? "down" : "up"} size={11} />
      </button>
      {open && (
        <ul>
          {items.map((i, n) => (
            <li key={n} class={i.status}>
              <span class="box" aria-hidden="true">{i.status === "done" ? <Icon name="check" size={10} /> : i.status === "in_progress" ? <span class="dot" /> : null}</span>
              <span class="t">{i.text}</span>
              <span class="visually-hidden">{i.status === "done" ? "done" : i.status === "in_progress" ? "in progress" : "to do"}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
