// The workspaces this window's person used last, newest first, on this device. With more workspaces than the menu shows at once, the
// ones they go between are the ones in it, and removing the open workspace goes back to where they were before.
import { effect, signal } from "@preact/signals";
import { PREVIEW } from "./packPreview";
import { activeWorkspaceId } from "./store";

const KEY = "mini.recentWorkspaces";
const MAX = 20;

function load(): string[] {
  try { const v: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, MAX) : []; } catch { return []; }
}

export const recentWorkspaces = signal<readonly string[]>(load());

effect(() => {
  const id = activeWorkspaceId.value, was = recentWorkspaces.peek();
  if (!id || was[0] === id) return;
  recentWorkspaces.value = [id, ...was.filter((x) => x !== id)].slice(0, MAX);
  if (!PREVIEW) try { localStorage.setItem(KEY, JSON.stringify(recentWorkspaces.peek())); } catch { /* private mode */ }
});

/** `n` workspaces of `order` besides `here`: the ones used last, then the ones that follow `here` in the list. */
export function nearWorkspaces(order: readonly string[], here: string, recent: readonly string[], n: number): string[] {
  const at = Math.max(0, order.indexOf(here));
  const after = [...order.slice(at + 1), ...order.slice(0, at)];
  return [...new Set([...recent.filter((id) => order.includes(id)), ...after])].filter((id) => id !== here).slice(0, n);
}

/** Tests: read the list again from storage. */
export function reloadRecentForTests(): void { recentWorkspaces.value = load(); }
