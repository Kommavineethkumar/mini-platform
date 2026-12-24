// A team item named in an answer (`[Launch plan](mini://open?…)`, the link the team actions give), as a quiet link that opens it in
// its own app. Like a file's name (FileRefLink.tsx) it only marks the place, and one listener on the document opens it. The app gets
// the item's key and nothing else, and the link is read strictly (`parseItemLink`), so an answer cannot make a press do more.
import type { Context } from "@mini/types";
import { appWords } from "@mini/types/itemDiscussion";
import { itemLinkParts, itemLinkWords, parseItemLink, type ItemLink } from "@mini/types/itemLink";
import type { ComponentChildren } from "preact";
import { toastError } from "./common";
import type { Controller } from "./controller";

type Host = Pick<Controller, "mini">;

let listening = 0;

// `data-team-item`, not `data-item`: that one marks the rows of a chat.

function ItemRefLink({ link, raw, children }: { link: ItemLink; raw: string; children: ComponentChildren }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: an anchor needs an address, and this opens an item through the shell
    <span class="ag-file-link" role="link" tabIndex={0} title={`Open in ${appWords(link.app)}`} data-team-item={raw}>{children}</span>
  );
}

/** The words of a Markdown link whose address is a team item; undefined when it is not one. */
export function addressItemLink(href: string, shown: ComponentChildren): ComponentChildren | undefined {
  const link = listening > 0 ? parseItemLink(href) : null;
  // Without words of its own the address stands there, which nobody can read.
  return link ? <ItemRefLink link={link} raw={href}>{shown === href ? itemLinkWords(null, appWords(link.app)).words : shown}</ItemRefLink> : undefined;
}

/** Plain words with the links to team items in them; undefined when there are none. `words` draws the rest. */
export function textItemLinks(text: string, words: (text: string) => ComponentChildren): ComponentChildren | undefined {
  if (listening === 0 || !/mini:\/\/open/i.test(text)) return undefined;
  const parts = itemLinkParts(text);
  if (!parts.some((p) => "link" in p)) return undefined;
  return parts.map((p, i) => ("link" in p ? <ItemRefLink key={i} link={p.link} raw={p.raw}>{itemLinkWords(null, appWords(p.link.app)).words}</ItemRefLink> : words(p.text)));
}

const bare = (id: string | undefined): string => (id ?? "").slice((id ?? "").lastIndexOf("/") + 1);

/** Open what a link names. This view knows only its own workspace: for another one it says so instead of opening the wrong thing. */
export function openItemLink(c: Host, link: ItemLink): boolean {
  const here = c.mini.context as Context | undefined;
  if (link.workspace && (!here || bare(here.workspace) !== link.workspace)) {
    toastError(c, "That item is in another workspace. Switch to it, then open the link again.");
    return false;
  }
  const { project: _, ...place } = here ?? ({} as Context);
  c.mini.shared.openItem({ app: link.app, key: link.key, ...(link.workspace ? { context: { ...place, ...(link.project ? { project: link.project } : {}) } } : {}) });
  return true;
}

/** Listen for presses on items; returns the function that stops. */
export function installItemOpen(c: Host, doc: Document = document): () => void {
  const press = (e: MouseEvent | KeyboardEvent) => {
    if (e.defaultPrevented || e.altKey || e.shiftKey || ("key" in e ? e.key !== "Enter" || e.repeat || e.isComposing : e.button !== 0)) return;
    const t = e.target as Element | null, el = typeof t?.closest === "function" ? t.closest("[data-team-item]") : null;
    if (!el) return;
    // The end of selecting text is not a press.
    const sel = "key" in e ? null : doc.getSelection?.();
    if (sel && !sel.isCollapsed && String(sel) && sel.containsNode?.(el, true)) return;
    const link = parseItemLink(el.getAttribute("data-team-item"));
    if (!link) return;
    e.preventDefault();
    openItemLink(c, link);
  };
  doc.addEventListener("click", press);
  doc.addEventListener("keydown", press);
  listening++;
  let on = true;
  return () => {
    if (!on) return;
    on = false;
    listening--;
    doc.removeEventListener("click", press);
    doc.removeEventListener("keydown", press);
  };
}
