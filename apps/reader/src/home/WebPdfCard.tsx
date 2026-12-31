// The PDF on its way here from the web: which site, how far, and the one thing to do about it (webPdf.ts, useWebPdf.ts). Drawn in
// the open-a-PDF screen, or as a notice over the PDF that is open.
import { useEffect, useRef } from "preact/hooks";
import { Button, Icon, IconButton } from "@mini/kit";
import { focusLost } from "../keepFocus";
import { siteOf } from "./home";
import { howFar, type WebPdf } from "./webPdf";
import "./webPdf.css";

const nameOf = (url: string): string => {
  try { const last = new URL(url).pathname.split("/").filter(Boolean).pop(); return last ? decodeURIComponent(last) : siteOf(url); } catch { return siteOf(url); }
};

export function WebPdfCard({ pdf, onGet, onStop, onBrowser }: { pdf: WebPdf; onGet(url: string): void; onStop(): void; onBrowser(url: string): void }) {
  const card = useRef<HTMLElement>(null);
  // The button pressed goes away with the state it was in: the keyboard stays on the card. Not out of the sidebar or another app,
  // where the person may be by the time the PDF is here or was refused.
  useEffect(() => { if (focusLost()) card.current?.focus({ preventScroll: true }); }, [pdf.at]);
  const part = pdf.at === "getting" && pdf.total ? Math.min(1, pdf.received / pdf.total) : null;
  return (
    <section ref={card} class="web-pdf" aria-label="PDF from the web" tabIndex={-1} data-at={pdf.at}>
      <span class="web-pdf-icon" aria-hidden="true"><Icon name={pdf.at === "failed" ? "warn" : "download"} size={16} /></span>
      <span class="web-pdf-what">
        <b title={pdf.url}>{nameOf(pdf.url)}</b>
        {pdf.at === "failed" ? <small role="alert">{pdf.text}</small>
          : <small><span>From {siteOf(pdf.url)}</span>{pdf.at === "getting" && <span class="num"> · {pdf.received ? howFar(pdf.received, pdf.total) : "Asking the site…"}</span>}</small>}
        {pdf.at === "getting" && <span class={`web-pdf-bar${part === null ? " any" : ""}`} role="progressbar" aria-label="Getting the PDF" aria-valuemin={0} aria-valuemax={100} aria-valuenow={part === null ? undefined : Math.round(part * 100)}>
          <i style={part === null ? undefined : { transform: `scaleX(${part})` }} /></span>}
      </span>
      <span class="web-pdf-acts">
        {pdf.at === "asked" && <Button size="sm" kind="primary" onClick={() => onGet(pdf.url)}>Get this PDF</Button>}
        {pdf.at === "failed" && pdf.next === "again" && <Button size="sm" onClick={() => onGet(pdf.url)}>Try again</Button>}
        {pdf.at === "failed" && pdf.next === "browser" && <Button size="sm" onClick={() => onBrowser(pdf.url)}>Open in Browser</Button>}
        {pdf.at === "getting" ? <Button size="sm" kind="ghost" onClick={onStop}>Cancel</Button> : <IconButton icon="x" size={14} label="Dismiss" onClick={onStop} />}
      </span>
    </section>
  );
}
