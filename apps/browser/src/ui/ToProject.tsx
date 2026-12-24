// The "Add to project…" row of a menu (Labs: Projects). Draws nothing while Mini does not offer it, for a page no project can keep, and in a
// private or an agent's tab. The words say it when only the first 50 can go.
import { Button, MenuItem, useCanAddToProject } from "@mini/kit";
import { addLabel, mayAddFrom, namedPages, type PageToAdd } from "../core/toProject";
import type { Tab } from "../core/types";
import { addPages } from "../toProject";

type Props = { pages: readonly PageToAdd[]; /** The tab the page, or the list it is in, is shown in. */ from: Pick<Tab, "private" | "agent"> | null | undefined; /** "this group", for words about several. */ what?: string };

/** The row's words, or null where it is not offered. */
export function useAddToProject({ pages, from, what }: Props): string | null {
  if (!useCanAddToProject() || !mayAddFrom(from)) return null;
  const { named, more } = namedPages(pages);
  return named.length ? addLabel(named.length + more, what) : null;
}

export function AddToProjectItem({ onDone, ...p }: Props & { onDone(): void }) {
  const label = useAddToProject(p);
  // Asked before the menu goes, so Mini's picker opens in its place.
  return label ? <MenuItem icon="folder" onClick={() => { addPages(p.pages); onDone(); }}>{label}</MenuItem> : null;
}

export function AddToProjectButton(p: Props) {
  const label = useAddToProject(p);
  return label ? <Button size="sm" onClick={() => addPages(p.pages)}>{label}</Button> : null;
}
