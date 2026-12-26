// "Make a report…" (the recap's Send or save, and What next once a session has ended): the session as a document, drawn as it will be, with
// what is in it and how it looks chosen beside it. It follows the board while it is open. What the person can take away is what works in
// this frame: the print window (paper or a PDF), a web page and a table, both through its own downloads. Nothing is sent anywhere.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Fieldset, Icon, LinkButton, RadioGroup, Segmented, TextArea } from "@mini/kit";
import { onDevice } from "./kept";
import {
  CHOICES_KEY, COLOURS, COLOUR_NAME, LOOKS, LOOK_NAME, OPENING_MAX, openingKey, partsIn, readChoices, reportOf, suggestedOpening,
  type ReportChoices, type ReportPart, type ReportSource,
} from "./report";
import { INK, REPORT_CSS, reportHtml, reportPage } from "./reportPaper";
import { clearPrint, printReport } from "./reportPrint";
import { reportCsv } from "./reportTable";
import { saveText, sessionFileName } from "./saveFile";
import "./report.css";

export const REPORT_TITLE = "Make a report";
export const PRINT_REPORT = "Print or save as PDF";
export const SAVE_PAGE = "Save web page";
export const SAVE_TABLE = "Save table";
export const PAGE_SAVED = "Web page sent to your downloads";
export const TABLE_SAVED = "Table sent to your downloads. It opens in a spreadsheet";
export const NOT_SAVED = "Could not save a file here. Try Copy summary in the recap instead.";
export const NO_WINDOW = "The print window can't open here, so the report was saved as a web page. Open it in a browser to print it.";
const SAID_MS = 6000;

/** The report as it will be, in a shadow root so that neither the app's styles nor its own reach each other. */
function Preview({ html, name }: { html: string; name: string }) {
  const at = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = at.current;
    if (!box) return;
    let root = box.shadowRoot, sheet = root?.querySelector<HTMLElement>(".holds");
    if (!root || !sheet) {
      root = box.attachShadow({ mode: "open" });
      root.innerHTML = `<style>${REPORT_CSS}.holds{display:block}.report a{pointer-events:none}</style><div class="holds"></div>`;
      sheet = root.querySelector<HTMLElement>(".holds");
    }
    if (sheet) sheet.innerHTML = html;
  }, [html]);
  return <div class="report-paper" ref={at} role="document" aria-label={`Preview of ${name}`} />;
}

export function ReportDialog({ session, source, allowed, onClose }: {
  session: string; source: ReportSource;
  /** Whether this person may still read the session: asked at the press, as every copy of the recap does. */
  allowed: () => boolean; onClose: () => void;
}) {
  const [choices, setChoices] = useState<ReportChoices>(() => readChoices(onDevice.getItem(CHOICES_KEY)));
  /** Their own opening; null while it is the one Creative suggests, which follows the board. */
  const [own, setOwn] = useState<string | null>(() => onDevice.getItem(openingKey(session)));
  const [side, setSide] = useState<"preview" | "choices">("preview");
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const report = useMemo(() => reportOf(source), [source]);
  const suggested = useMemo(() => suggestedOpening(report), [report]), opening = own ?? suggested;
  const html = useMemo(() => reportHtml(report, opening, choices), [report, opening, choices]);
  const parts = partsIn(report), shown = (p: ReportPart) => !choices.off.includes(p);
  const all = [...report.lanes.flatMap((l) => l.cards), ...report.parked], pictures = all.some((c) => c.picture);
  // Without a choice about each card there is nothing to ask: no pictures, or no part that shows a card.
  const onCards = (["decisions", "open", "parked", "cards"] as const).some((p) => shown(p) && parts.some((x) => x.part === p));
  const empty = !opening.trim() && !parts.some((p) => shown(p.part));

  const change = (to: Partial<ReportChoices>) => setChoices((was) => {
    const next = { ...was, ...to };
    onDevice.setItem(CHOICES_KEY, JSON.stringify(next));
    return next;
  });
  const write = (text: string | null) => {
    setOwn(text);
    if (text === null) onDevice.removeItem(openingKey(session)); else onDevice.setItem(openingKey(session), text);
  };
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(t);
  }, [said]);
  useEffect(() => () => clearPrint(), []);

  const savePage = () => allowed() && saveText(sessionFileName(report.title, ".html", "Session report"), reportPage(report, opening, choices, document.documentElement.lang || "en"), "text/html;charset=utf-8");
  const page = () => { const ok = savePage(); setSaid({ ok, text: ok ? PAGE_SAVED : NOT_SAVED }); };
  const table = () => {
    const ok = allowed() && saveText(sessionFileName(report.title, ".csv", "Session cards"), reportCsv(report, { writers: choices.writers }), "text/csv;charset=utf-8");
    setSaid({ ok, text: ok ? TABLE_SAVED : NOT_SAVED });
  };
  const print = async () => {
    if (busy || empty || !allowed()) return;
    setBusy(true);
    setSaid(null);
    try {
      if ((await printReport(sessionFileName(report.title, "", "Session report"), html)) === "printed") return;
      const ok = savePage();
      setSaid({ ok, text: ok ? NO_WINDOW : NOT_SAVED });
    } catch { setSaid({ ok: false, text: "Could not print this report. Try again." }); }
    finally { setBusy(false); }
  };
  // Ctrl or Cmd+P prints the report, not the app around it.
  const printNow = useRef(print);
  printNow.current = print;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "p") return;
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void printNow.current();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, []);

  const left = source.faceDown;
  return (
    <Dialog title={REPORT_TITLE} sub="Choose what's in it, then print it or save it." class="report-dialog" width={1160} still onClose={onClose}
      footer={<>
        <span class={`report-said${said && !said.ok ? " bad" : ""}`} role="status">{said ? <>{said.ok && <Icon name="check" size={14} />}{said.text}</> : ""}</span>
        <Button icon="grid" onClick={table} title="Every card in a table for a spreadsheet (CSV)">{SAVE_TABLE}</Button>
        <Button icon="globe" onClick={page} disabled={empty} title="One file that opens in any browser">{SAVE_PAGE}</Button>
        <Button kind="primary" icon="download" onClick={() => void print()} disabled={busy || empty}>{PRINT_REPORT}</Button>
      </>}>
      <div class="report-tabs"><Segmented kind="choice" label="Show" value={side} onChange={setSide} items={[{ value: "preview", label: "Preview" }, { value: "choices", label: "Choices" }]} /></div>
      <div class="report-desk" data-side={side}>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the preview scrolls, so the keyboard has to reach it */}
        <section class="report-view" tabIndex={0} aria-label="Preview">
          <Preview html={html} name={report.title} />
        </section>
        <div class="report-choices">
          {left > 0 && <p class="report-note" role="note"><Icon name="lock" size={14} />{left === 1 ? "1 card is still face down and is left out." : `${left} cards are still face down and are left out.`}</p>}
          {report.veiled && <p class="report-note" role="note"><Icon name="lock" size={14} />Votes are hidden, so the report says nothing of them.</p>}
          <section aria-label="Look">
            <h3 class="report-h">Look</h3>
            <RadioGroup label="Look" class="report-looks">
              {LOOKS.map((l) => (
                // biome-ignore lint/a11y/useSemanticElements: a small drawing with its name in a roving radio group, the same pattern as Home's kind picker
                <button key={l} type="button" role="radio" aria-checked={choices.look === l} class="report-look" onClick={() => change({ look: l })}>
                  <span class="report-mini" data-look={l} aria-hidden="true" style={{ "--rp": INK[choices.colour].deep, "--rp-wash": INK[choices.colour].edge }}><i class="c" /><i class="t" /><i class="p" /><i class="p s" /><i class="k" /><i class="k" /></span>
                  <span>{LOOK_NAME[l]}</span>
                </button>
              ))}
            </RadioGroup>
            <div class="report-colours">
              <RadioGroup label="Colour" class="report-dots">
                {COLOURS.map((c) => (
                  // biome-ignore lint/a11y/useSemanticElements: colour dots in a roving radio group, the same pattern as Home's kind picker
                  <button key={c} type="button" role="radio" aria-checked={choices.colour === c} aria-label={COLOUR_NAME[c]} title={COLOUR_NAME[c]} class="report-dot" style={{ "--rp": INK[c].a }} onClick={() => change({ colour: c })}><i /></button>
                ))}
              </RadioGroup>
              <span class="report-colour muted" aria-hidden="true">{COLOUR_NAME[choices.colour]}</span>
            </div>
          </section>
          <section aria-label="Opening">
            <TextArea label="Opening" value={opening} rows={5} maxLength={OPENING_MAX} onInput={write} placeholder="Say in a few words what this session was about" resizable />
            {own !== null && own !== suggested && <LinkButton size="inline" onClick={() => write(null)}>Use the suggested opening</LinkButton>}
          </section>
          <Fieldset legend="What's in it" class="report-parts">
            {parts.map((p) => (
              <div key={p.part} class="report-part">
                <Checkbox size="sm" checked={shown(p.part)} label={p.name} onChange={(on) => change({ off: on ? choices.off.filter((x) => x !== p.part) : [...choices.off, p.part] })} />
                {p.part !== "numbers" && <span class="muted num" aria-hidden="true">{p.count}</span>}
              </div>
            ))}
          </Fieldset>
          {onCards && (
            <Fieldset legend="On each card" class="report-parts">
              {pictures && <Checkbox size="sm" checked={choices.pictures} label="Pictures" onChange={(on) => change({ pictures: on })} />}
              <Checkbox size="sm" checked={choices.writers} label="Who wrote it" onChange={(on) => change({ writers: on })} />
            </Fieldset>
          )}
        </div>
      </div>
    </Dialog>
  );
}
