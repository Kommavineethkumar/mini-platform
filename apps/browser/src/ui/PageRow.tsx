// The page a form is about, at its top: its picture, its title and its site. The same in every form that asks something of one page.
import type { ComponentChildren } from "preact";
import { displayHost } from "../core/url";
import { SiteTile } from "./common";
import "./PageRow.css";

/** `part`: what of the page, said before its site ("Price"). */
export function PageRow({ url, title, part }: { url: string; title?: string; part?: ComponentChildren }) {
  const host = displayHost(url), named = title && title !== host ? title : "";
  return <div class="page-row"><SiteTile url={url} title={title} size={20} /><div><b dir="auto">{named || host}</b>{(named || part) && <span class="muted">{part}{part && named && " · "}{named && host}</span>}</div></div>;
}
