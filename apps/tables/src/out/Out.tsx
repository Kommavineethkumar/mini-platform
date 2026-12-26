// "Export or print…": the table with the rows on screen, or its summary, as a file of its own, on the clipboard or on paper. What goes
// is sheets.ts, how a file is written files.ts, and the file is put beside the table by the desk, never over another one.
import { Button, Checkbox, Dialog, Field, Icon, Segmented } from "@mini/kit";
import { cross, showDate } from "@mini/tables/ask";
import { useMemo, useRef, useState } from "preact/hooks";
import type { Place } from "../api";
import { copyTable } from "../clipboard";
import type { Desk, OpenFile, SheetView } from "../desk";
import { layoutIn } from "../gridLook";
import { fileNameOf } from "../made";
import { grouped } from "../parts";
import { copyName, folderOf } from "../policy";
import { useSaveFolder } from "../SaveFolder";
import { count } from "../words";
import { TABLE } from "../views/look";
import { type Asked, linesOf, readAsked, startOn, titleOf } from "../views/summary/asked";
import { bytesOf, copied, type Format, FORMATS } from "./files";
import { Pages, usePaper } from "./Pages";
import { type PaperHow, paperOf } from "./paper";
import { printPages } from "./print";
import { type OutSheet, summaryOut, tableOut } from "./sheets";
import "./out.css";

type What = "table" | "summary";
/** A kind of file, or paper. */
type As = Format | "paper";
const PAPER = { value: "paper", name: "Print or PDF", says: "Pages with headings on each" } as const;
/** More than this is not put on a clipboard: the window would stand still, and what takes it would too. */
const MOST_COPIED = 50_000;

export function OutDialog({ desk, file, view, disk, taken, onClose }: { desk: Desk; file: OpenFile; view: SheetView; disk: Place["disk"]; taken: boolean; onClose: () => void }) {
  const { shown, rows } = view, sheets = file.table?.sheets ?? [], sheet = sheets.length > 1 ? sheets[file.sheet]?.name ?? "" : "", stem = fileNameOf(`${file.name.replace(/\.[a-z]+$/i, "")}${sheet ? `, ${sheet}` : ""}`);
  const [what, setWhat] = useState<What>(view.look.kind === "summary" ? "summary" : "table"), [as, setAs] = useState<As>("xlsx"), [totals, setTotals] = useState(true);
  const [typed, setTyped] = useState<string>(), [busy, setBusy] = useState(false), [error, setError] = useState(""), [said, setSaid] = useState("");
  /** The summary as it is kept for this sheet, or the one it would start with. */
  const summary = useMemo((): { asked: Asked; x: ReturnType<typeof cross>; lines: ReturnType<typeof linesOf> } | null => {
    if (what !== "summary" || !shown.rows) return null;
    const asked = readAsked(shown, view.look.sets.summary ?? {}, startOn(file, file.sheet, shown)), x = cross(shown, asked, rows);
    return { asked, x, lines: linesOf(x, asked) };
  }, [what, shown, rows]);
  /** The columns as the table is laid out, and its rows as they stand under their groups. */
  const laid = useMemo(() => { const { shown: cols, groups } = layoutIn(shown, view.look.sets[TABLE]); return { cols, rows: groups?.length ? grouped(shown, rows, groups).filter((g) => g.level === groups.length - 1).flatMap((g) => g.rows) : rows }; }, [shown, rows]);
  const wide = laid.cols?.length ?? shown.columns.length, out = useMemo((): OutSheet => (summary ? summaryOut(shown, summary.asked, summary.x, summary.lines, totals) : tableOut(shown, laid.rows, laid.cols)), [summary, totals, shown, laid]);
  const onPaper = as === "paper", format: Format = onPaper ? "csv" : as, [how, setHow] = useState<PaperHow>(() => ({ wide: wide > 6, size: paperOf(navigator.language), fit: true }));
  const name = typed ?? (what === "summary" ? `${stem} summary` : stem), folder = folderOf(file.path);
  const now = useRef({ busy });
  /** Long work begins once the button has said so. */
  const work = async (go: () => Promise<void>) => {
    if (now.current.busy) return;
    now.current.busy = true; setBusy(true); setError(""); setSaid("");
    await new Promise((r) => setTimeout(r, 0));
    try { await go(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { now.current.busy = false; setBusy(false); }
  };
  const save = () => work(async () => {
    const full = copyName(name, `.${format}`).replace(/^(.*)(\.[a-z]+)$/i, (_, a: string, b: string) => `${a}${b.toLowerCase()}`);
    const r = await desk.writeBeside(file, full, await bytesOf(out, format, what === "summary" ? "Summary" : sheet || stem), "files");
    if (r.ok) onClose(); else setError(r.words);
  });
  const copy = () => work(async () => { setSaid(await copyTable(copied(out, format)) ? `Copied ${count(out.rows, "row")}` : "This could not be copied here. Save it as a file."); });
  const [today] = useState(() => { const d = new Date(); return showDate(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())); }), sub = [today, summary ? titleOf(shown, summary.asked) : count(rows.length, "row")].join(" · ");
  const { paper, fresh, done } = usePaper(onPaper, out, how, name.trim() || stem, sub);
  const print = () => work(async () => { if (paper && fresh && await printPages(name.trim() || stem, paper, how) === "unavailable") setError("The print window did not open here. Save the table as an Excel file and print it from there."); });
  const setUp = useSaveFolder(error, disk, () => void save()), many = out.rows > MOST_COPIED;
  const less = shown.rows - rows.length, away = shown.columns.length - wide, left = [...(less ? [count(less, "row")] : []), ...(away ? [`${count(away, "column")}`] : [])], says = summary ? `${titleOf(shown, summary.asked)}.` : `${count(rows.length, "row")} and ${count(wide, "column")}, in the order on screen${left.length ? `. ${left.join(" and ")} ${less + away === 1 ? "is" : "are"} left out, as on screen` : ""}.`;
  const cut = summary && summary.x.acrossAll > summary.x.across.length ? ` It has the ${summary.x.across.length} columns on screen, of ${summary.x.acrossAll.toLocaleString("en-US")}.` : "";
  return (
    <Dialog title="Export or print" width={onPaper ? 720 : 560} onClose={onClose} footer={<>
      <span class="out-said" role="status">{said}</span>
      <Button onClick={onClose}>Cancel</Button>
      {!onPaper && <Button icon="copy" disabled={busy || many} title={many ? "Too many rows to copy. Save them as a file." : undefined} onClick={() => void copy()}>Copy</Button>}
      {onPaper ? <Button kind="primary" icon="print" disabled={busy || !paper || !fresh} onClick={() => void print()}>{busy ? "Working…" : "Print…"}</Button> : setUp ?? <Button kind="primary" disabled={busy || taken} onClick={() => void save()}>{busy ? "Working…" : "Save file"}</Button>}
    </>}>
      <div class="out">
        {shown.rows > 0 && <div class="out-what"><Segmented kind="choice" label="What to take" items={[{ value: "table", label: "The table" }, { value: "summary", label: "Its summary" }]} value={what} onChange={(v) => { setWhat(v as What); setError(""); setSaid(""); }} /></div>}
        <p class="out-says">{says}{cut}</p>
        <Formats as={as} onAs={(f) => { setAs(f); setError(""); setSaid(""); }} />
        {what === "summary" && <Checkbox checked={totals} onChange={setTotals} label="With totals" sub={onPaper ? undefined : "Leave them out if the file is to be added up again."} />}
        {onPaper && <Pages paper={paper} done={done} how={how} onHow={setHow} rows={out.rows} />}
        <Field label={onPaper ? "Title" : "Name"} value={name} onInput={(v) => { setTyped(v); setError(""); }} onEnter={() => { if (onPaper) void print(); else if (!taken) void save(); }} error={error || undefined} trailing={onPaper ? undefined : <span class="muted">.{format}</span>} />
        {!onPaper && <p class="hint">{taken ? "Tables can't reach this workspace's folder right now, so it can only be copied." : `It goes ${folder ? `in the folder “${folder}”, beside the table` : "in your workspace folder"}. If the name is taken, it gets a number.`}</p>}
      </div>
    </Dialog>
  );
}

function Formats({ as, onAs }: { as: As; onAs: (f: As) => void }) {
  return (
    <fieldset class="out-as">
      <legend class="sr-only">As</legend>
      {[...FORMATS, PAPER].map((f) => <label key={f.value} class="out-tile" data-on={f.value === as || undefined}>
        <input type="radio" name="out-format" class="sr-only" value={f.value} checked={f.value === as} onChange={() => onAs(f.value)} />
        <span class="out-tile-n">{f.name}{f.value === as && <Icon name="check" size={13} />}</span><span class="out-tile-s">{f.says}</span>
      </label>)}
    </fieldset>
  );
}
