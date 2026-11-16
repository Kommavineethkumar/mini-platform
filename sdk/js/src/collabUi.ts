// Framework-free UI helper for collab rooms (design § 3.4). Preact apps use `@mini/kit` instead.
import type { CollabRoom } from "./collab";

/** The parts of an element this helper touches (an `HTMLElement` fits). */
export interface CollabUiRoot {
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelectorAll(selector: string): ArrayLike<{ setAttribute(name: string, value: string): void; removeAttribute(name: string): void }>;
}

/**
 * Keep a subtree in step with the room's access: while the room is read-only, `root` carries `data-collab-readonly`,
 * every `[data-collab-editable]` descendant gets `aria-readonly="true"`, and every `[data-collab-write-only]` control
 * is made `inert`. Follows `access` changes; the returned function undoes everything.
 */
export function bindReadOnly(room: Pick<CollabRoom<any, any>, "readOnly" | "subscribe">, root: CollabUiRoot): () => void {
  const each = (selector: string, fn: (el: { setAttribute(n: string, v: string): void; removeAttribute(n: string): void }) => void) => {
    const list = root.querySelectorAll(selector);
    for (let i = 0; i < list.length; i++) fn(list[i]!);
  };
  const apply = (readOnly: boolean) => {
    if (readOnly) root.setAttribute("data-collab-readonly", ""); else root.removeAttribute("data-collab-readonly");
    each("[data-collab-editable]", (el) => (readOnly ? el.setAttribute("aria-readonly", "true") : el.removeAttribute("aria-readonly")));
    each("[data-collab-write-only]", (el) => (readOnly ? el.setAttribute("inert", "") : el.removeAttribute("inert")));
  };
  apply(room.readOnly);
  const off = room.subscribe("access", (e) => apply(e.readOnly));
  return () => { off(); apply(false); };
}
