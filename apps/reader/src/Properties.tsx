// The Properties sheet: what the open PDF is (its file, its metadata, the size of the page being read). It only shows what it
// is given; App reads it through the session. Every value is untrusted text from the file and is rendered as text.
import type { ComponentChildren } from "preact";
import { Button, Sheet } from "@mini/kit";
import { CiteSection } from "./cite/CiteSection";
import type { CiteApi } from "./cite/useCite";
import { siteOf } from "./home/home";
import "./home/home.css";
import { formatBytes, paperName, type DocProperties } from "./view/docinfo";

export interface PropertiesProps {
  name: string;
  /** The file's size in bytes; null when unknown. */
  size: number | null;
  pages: number;
  /** The page the page size row describes (the current page). */
  page: number;
  /** Null while it is being read (or when it could not be read, once `loaded`). */
  properties: DocProperties | null;
  /** The page's size in points, when measured. */
  pageSize: { w: number; h: number } | null;
  /** Present only after the current page could not be measured. */
  pageSizeUnavailable?: boolean;
  /** Whether reading the properties and the page size has finished. */
  loaded: boolean;
  /** Present only after a failed metadata read, not if metadata is absent. */
  metadataUnavailable?: boolean;
  /** Where on the web the PDF is from, when that is known, and what can be done with it. */
  web?: { url: string; title?: string; open(): void; copy(): void; remove(): void } | null;
  /** The PDF as a reference, with its details to correct. */
  cite?: { api: CiteApi; onCopy: () => void };
  onClose: () => void;
}

type Row = [string, ComponentChildren];

const ABSENT = "—";
const LOADING = "…";

function fileSize(n: number | null): string {
  const short = n == null ? "" : formatBytes(n);
  if (!short) return ABSENT;
  return n! < 1024 ? short : `${short} (${n!.toLocaleString()} bytes)`;
}

function pageSizeText(s: { w: number; h: number }): string {
  const paper = paperName(s.w, s.h);
  if (!paper) return ABSENT;
  return `${paper.mm.w} × ${paper.mm.h} mm (${paper.name ? `${paper.name}, ` : ""}${paper.orientation})`;
}

function date(d: Date | null, calendar?: string): ComponentChildren {
  if (calendar?.length === 4) return calendar;
  if (calendar) {
    const day = new Date(`${calendar}${calendar.length === 7 ? "-01" : ""}T00:00:00Z`);
    const opts: Intl.DateTimeFormatOptions = calendar.length === 7 ? { month: "short", year: "numeric" } : { dateStyle: "medium" };
    return <time dateTime={calendar}>{day.toLocaleDateString(undefined, { ...opts, timeZone: "UTC" })}</time>;
  }
  return d ? <time dateTime={d.toISOString()}>{d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</time> : ABSENT;
}

/** The site and the address, and the three things a person may want with it. */
function FromWeb({ url, title, open, copy, remove }: NonNullable<PropertiesProps["web"]>) {
  return (
    <div class="from-web">
      <span>{title ? `${title} · ` : ""}{siteOf(url)}</span>
      <span class="from-url" title={url}>{url}</span>
      <span class="from-acts">
        <Button size="sm" label="Open the web page" onClick={open}>Open</Button>
        <Button size="sm" onClick={copy}>Copy address</Button>
        <Button size="sm" kind="ghost" label="Remove the web address from this PDF" onClick={remove}>Remove</Button>
      </span>
    </div>
  );
}

export function Properties(p: PropertiesProps) {
  const props = p.properties;
  /** A row read from the document: "…" while reading, "—" when absent or unreadable. */
  const read = (show: (d: DocProperties) => ComponentChildren) => (props ? show(props) : p.loaded || p.metadataUnavailable ? ABSENT : LOADING);
  const text = (v: string) => v || ABSENT;
  const size = p.pageSize ? pageSizeText(p.pageSize)
    : p.pageSizeUnavailable ? "Couldn’t read this page’s size" : p.loaded ? ABSENT : LOADING;
  // Title and Author stay up top while they are being read or when the file has them; an empty one moves under More details.
  const known = (v: (d: DocProperties) => string) => !props || v(props) !== "";
  const title: Row = ["Title", read((d) => text(d.title))];
  const author: Row = ["Author", read((d) => text(d.author))];
  const main: Row[] = [
    ["File name", text(p.name)],
    ...(known((d) => d.title) ? [title] : []),
    ...(known((d) => d.author) ? [author] : []),
    ["Pages", String(p.pages)],
    [`Page size (page ${p.page})`, size],
    ["File size", fileSize(p.size)],
    ...(p.web ? [["From", <FromWeb key="web" {...p.web} />] satisfies Row] : []),
  ];
  const more: Row[] = [
    ...(known((d) => d.title) ? [] : [title]),
    ...(known((d) => d.author) ? [] : [author]),
    ["Subject", read((d) => text(d.subject))],
    ["Keywords", read((d) => text(d.keywords))],
    ["Created", read((d) => date(d.created, d.createdCalendar))],
    ["Modified", read((d) => date(d.modified, d.modifiedCalendar))],
    ["Creator", read((d) => text(d.creator))],
    ["Producer", read((d) => text(d.producer))],
    ["PDF version", read((d) => text(d.pdfVersion))],
  ];
  const busy = p.loaded ? undefined : "true";
  const list = (rows: Row[]) => (
    <dl class="props" aria-busy={busy}>
      {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
  );
  return (
    <Sheet title="Properties" sub={p.name} onClose={p.onClose}>
      {p.metadataUnavailable && <p role="alert">Couldn’t read the PDF metadata.</p>}
      {list(main)}
      {p.cite && <CiteSection {...p.cite} />}
      <details class="more-opts">
        <summary>More details</summary>
        {list(more)}
      </details>
    </Sheet>
  );
}
