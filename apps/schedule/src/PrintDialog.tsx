// "Print or save a picture", from the More menu: a day, week, month or year as it will be on paper, with a preview of the page itself.
// What is drawn is laid out in print/sheets.ts; nothing is sent, and nothing in the schedule changes.
import { Banner, Button, Checkbox, Dialog, IconButton, Segmented } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Away } from "./away";
import { NO_LINES, type DayLines } from "./dayLines";
import { LABEL_COLORS, labelOf, type Kept } from "./labels";
import { dayFromKey, type Occurrence, type Stored, type WeekStart } from "./model";
import { canvasMeasure, pngOf, svgOf } from "./print/ops";
import { countSaid, fileName, printedOf, spanOf, stepOf, titleOf, type Layout, type PaperSize, type PaperLabel, type PrintAsk, type Range } from "./print/sheets";
import { clearPrint, printSheets } from "./print/window";

const RANGES: { value: Range; label: string }[] = [{ value: "day", label: "Day" }, { value: "week", label: "Week" }, { value: "month", label: "Month" }, { value: "year", label: "Year" }];
/** Letter is the paper of North America, and of a few places that take theirs from there; everywhere else it is A4. */
const LETTER = new Set(["US", "CA", "MX", "PH", "CL", "CO", "VE", "PR", "GT", "CR", "PA", "DO", "SV", "NI"]);
const paperHere = (): PaperSize => { try { return LETTER.has(new Intl.Locale(navigator.language).region ?? "") ? "letter" : "a4"; } catch { return "a4"; } };
const canCopy = (): boolean => typeof ClipboardItem === "function" && typeof navigator.clipboard?.write === "function";

function savePicture(blob: Blob, name: string): boolean {
  try {
    const url = URL.createObjectURL(blob), a = document.createElement("a");
    a.href = url; a.download = name; a.rel = "noopener"; a.style.display = "none";
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch { return false; }
}

export function PrintDialog({ lines = NO_LINES, labels, view, at: first, stored, shared, away, keep, filtered, place, now, hour12, weekStart, onClose }: {
  /** Their own lines for the days: left out in the same way. */
  lines?: DayLines;
  /** The person's own labels. Nobody else sees them, so on a schedule that others see they are left out until they are ticked. */
  labels: Kept;
  /** The view on screen: what is offered first. */
  view: Range | "agenda"; at: number;
  stored: readonly Stored[];
  /** Others see this schedule: then Only me events are left out until they are ticked, as in "Copy a week’s plan". */
  shared: boolean;
  away: readonly Away[];
  keep?: ((o: Occurrence) => boolean) | undefined;
  /** What the search or the project filter leaves, in words: “Only events that match “standup””. */
  filtered?: string | undefined;
  place: string;
  now: number; hour12: boolean; weekStart: WeekStart;
  onClose: () => void;
}) {
  const [range, setRange] = useState<Range>(view === "agenda" ? "week" : view), [layout, setLayout] = useState<Layout>(view === "agenda" ? "list" : "calendar");
  const [at, setAt] = useState(first), [size, setSize] = useState<PaperSize>(paperHere), [grey, setGrey] = useState(false), [notes, setNotes] = useState(false), [mine, setMine] = useState(!shared), [named, setNamed] = useState(!shared), [lined, setLined] = useState(!shared);
  const [page, setPage] = useState(0), [busy, setBusy] = useState(false), [said, setSaid] = useState(""), [failed, setFailed] = useState("");
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; clearPrint(); }; }, []);
  const measure = useMemo(canvasMeasure, []);
  const inRange = useMemo(() => spanOf(range, at, weekStart), [range, at, weekStart]);
  const privates = shared && stored.some((s) => s.private);
  const events = useMemo(() => (mine ? stored : stored.filter((s) => !s.private)), [stored, mine]);
  const labelled = useMemo(() => stored.some((s) => labelOf(labels, s.id)), [stored, labels]);
  const label = useMemo(() => (named && labelled ? (o: Occurrence): PaperLabel | undefined => { const l = labelOf(labels, o.eventId); return l && { name: l.name, hex: LABEL_COLORS[l.color].hex }; } : undefined), [named, labelled, labels]);
  const list = layout === "list" && range !== "year";
  // Said on the page as well: somebody who only has the paper should know that it is not everything.
  const says = [filtered, privates && !mine ? "Without Only me events" : ""].filter(Boolean).join(". ") || undefined;
  const ask: PrintAsk = { range, at, layout: list ? "list" : "calendar", size, grey, notes, events, keep, away, now, hour12, weekStart, place, says, label, lines: lined ? lines : undefined, measure };
  // The clock ticks under the dialog; the page only changes with the day.
  const today = new Date(now).toDateString();
  // `ask` is made anew each time, from what is listed here.
  const printed = useMemo(() => printedOf(ask), [range, inRange.start, list, size, grey, notes, events, keep, away, today, hour12, weekStart, place, says, label, lined, lines, measure]);
  const pages = printed.sheets.length, shown = Math.min(page, pages - 1), sheet = printed.sheets[shown];
  const name = fileName(range, at, weekStart), title = titleOf(range, at, weekStart);
  const picture = useMemo(() => (sheet ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgOf(sheet, title))}` : ""), [sheet, title]);
  // Another choice makes the last message old.
  useEffect(() => { setSaid(""); setFailed(""); }, [printed]);
  // Another choice starts at its first page.
  useEffect(() => { setPage(0); }, [range, inRange.start, list]);

  const act = async (what: () => Promise<string>, wrong: string): Promise<void> => {
    if (busy) return;
    setBusy(true); setSaid(""); setFailed("");
    try { const done = await what(); if (alive.current) setSaid(done); } catch { if (alive.current) setFailed(wrong); } finally { if (alive.current) setBusy(false); }
  };
  /** A picture has no pages: a long list is one tall picture. */
  const asPicture = (): Promise<Blob> => { const one = pages > 1 ? printedOf({ ...ask, endless: true }).sheets[0] : sheet; return one ? pngOf(one) : Promise.reject(new Error("no page")); };
  const save = (): Promise<void> => act(async () => {
    if (!savePicture(await asPicture(), `${name}.png`)) throw new Error("no download");
    return `Saved as ${name}.png.`;
  }, "Schedule could not save a picture here.");
  const copy = (): Promise<void> => act(async () => {
    // The promise goes in as it is: Safari takes a picture only while the press that asked for it still counts.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": asPicture() })]);
    return "Copied. Paste it where you want it.";
  }, "Schedule could not copy a picture here. Save it instead.");
  const print = (): Promise<void> => act(async () => {
    if ((await printSheets(name, printed.sheets)) === "unavailable") throw new Error("no print window");
    return "";
  }, "This window cannot print. Save a picture, then print that.");

  const unit = range === "day" ? "day" : range;
  return (
    <Dialog title="Print or save a picture" width={820} onClose={onClose} class="print-dialog" footer={<>
      <span class="grow print-said" role="status">{said}</span>
      {canCopy() && <Button icon="copy" disabled={busy} onClick={() => void copy()}>Copy picture</Button>}
      <Button icon="download" disabled={busy} onClick={() => void save()}>Save picture</Button>
      <Button kind="primary" icon="print" disabled={busy} onClick={() => void print()}>Print…</Button>
    </>}>
      <div class="print-body">
        <div class="print-page">
          <div class="print-step">
            <IconButton icon="left" label={`Previous ${unit}`} onClick={() => setAt(stepOf(range, at, -1))} />
            <strong aria-live="polite">{title}</strong>
            <IconButton icon="right" label={`Next ${unit}`} onClick={() => setAt(stepOf(range, at, 1))} />
          </div>
          <div class="print-stage" data-wide={sheet && sheet.w > sheet.h ? "" : undefined}>
            <img src={picture} width={sheet?.w} height={sheet?.h} alt={`The page: ${title}, ${printed.count ? countSaid(printed.count) : "nothing planned"}`} />
          </div>
          {pages > 1 && <div class="print-step small">
            <IconButton icon="left" label="Previous page" size={14} disabled={shown === 0} onClick={() => setPage(shown - 1)} />
            <span class="num" aria-live="polite">{`Page ${shown + 1} of ${pages}`}</span>
            <IconButton icon="right" label="Next page" size={14} disabled={shown === pages - 1} onClick={() => setPage(shown + 1)} />
          </div>}
        </div>
        <div class="print-choices">
          {failed && <Banner tone="warn">{failed}</Banner>}
          <div class="import-choice"><span aria-hidden="true">What to print</span><Segmented kind="choice" label="What to print" value={range} items={RANGES} onChange={setRange} /></div>
          {range !== "year" && <div class="import-choice"><span aria-hidden="true">Layout</span><Segmented kind="choice" label="Layout" value={layout} items={[{ value: "calendar", label: range === "month" ? "Calendar" : "Hours" }, { value: "list", label: "List" }]} onChange={setLayout} /></div>}
          <div class="import-choice"><span aria-hidden="true">Colours</span><Segmented kind="choice" label="Colours" value={grey ? "grey" : "colour"} items={[{ value: "colour", label: "Colour" }, { value: "grey", label: "Black and white" }]} onChange={(v) => setGrey(v === "grey")} /></div>
          <div class="import-choice"><span aria-hidden="true">Paper</span><Segmented kind="choice" label="Paper" value={size} items={[{ value: "a4", label: "A4" }, { value: "letter", label: "Letter" }]} onChange={setSize} /></div>
          {list && <Checkbox label="Include notes" checked={notes} onChange={setNotes} />}
          {labelled && <Checkbox label="Show my labels" sub={shared ? "Whoever has the page can read them" : grey ? "By name, in a list" : "Their colours, with a key"} checked={named} onChange={setNamed} />}
          {range !== "year" && [...lines.keys()].some((k) => { const d = dayFromKey(k); return d !== null && d >= inRange.start && d < inRange.end; }) && <Checkbox label="Show my lines for the days" sub={shared ? "Whoever has the page can read them" : undefined} checked={lined} onChange={setLined} />}
          {privates && <Checkbox label="Include my Only me events" sub="Whoever has the page can read them" checked={mine} onChange={setMine} />}
          {filtered && <p class="print-hint">{filtered}, as on screen.</p>}
        </div>
      </div>
    </Dialog>
  );
}
