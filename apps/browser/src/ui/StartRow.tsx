// One page in a list on the new tab page (Read later, Recently closed, the project's pages): its icon, its name and one quiet detail.
import type { ComponentChildren, JSX } from "preact";
import { SiteBadge } from "./common";

export function StartRow({ url, title, detail, class: extra, ...rest }: { url: string; title: string; detail?: ComponentChildren; class?: string } & Omit<JSX.HTMLAttributes<HTMLButtonElement>, "title" | "class">) {
  return (
    <button type="button" class={`start-row${extra ? ` ${extra}` : ""}`} title={`${title}\n${url}`} {...rest}>
      <SiteBadge url={url} title={title} />
      <span class="n" dir="auto">{title}</span>
      {detail && <span class="d">{detail}</span>}
    </button>
  );
}
