// Bring in from a spreadsheet, in Saved data (ui/DataView.tsx): the file, which column goes where, and what will happen. Nothing is
// written before the last press, and that says how many are added and changed (core/savedImport.ts).
import { Button, Checkbox, Dialog, Icon, Segmented, Select, TextArea } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { WordMeans } from "../core/app/bring";
import type { TableSpec } from "../core/app/records";
import { count, label, num, type Rows, titled, tools } from "../core/savedData";
import { bothWays, firstSheet, fromName, type ImportPlan, type Job, layOut, likelyTable, mapped, meaning, orderOf, planImport, whyNot, wordOf } from "../core/savedImport";
import { type Book, openSheet, readSheetText, SHEET_ACCEPT, SHEET_LIMITS } from "../core/sheet";

const said = (e: unknown) => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");
const are = (n: number, one: string, many: string) => (n === 1 ? one : many);
type Step = { at: "file" } | { at: "match"; job: Job } | { at: "check"; job: Job; plan?: ImportPlan };

export function DataImport({ tables, t, rows, where, onBring, onClose }: {
  tables: readonly TableSpec[]; t: TableSpec; rows: Rows;
  /** Where they go, in words: "the data from trying it here". */
  where: string;
  /** Brings them in. Throws what went wrong, when nothing did. */
  onBring: (job: Job, plan: ImportPlan) => Promise<void>;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>({ at: "file" });
  const [busy, setBusy] = useState("");
  const [wrong, setWrong] = useState("");
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const turn = useRef(0);
  const during = async (words: string, work: () => Promise<void>) => {
    setBusy(words);
    setWrong("");
    try { await work(); } catch (e) { setWrong(said(e)); }
    setBusy("");
  };
  const begin = async (from: string, book: Book) => {
    const { which, sheet } = await firstSheet(book);
    setStep({ at: "match", job: layOut({ from, book, which, sheet, t: likelyTable(sheet, tables, t) }) });
  };
  const take = (file: File) => void during("Reading the spreadsheet", async () => {
    if (file.size > SHEET_LIMITS.bytes) await openSheet(new Uint8Array(SHEET_LIMITS.bytes + 1));
    await begin(file.name, await openSheet(new Uint8Array(await file.arrayBuffer())));
  });
  const pasted = (cells: string) => void during("Reading the cells", async () => { const sheet = readSheetText(cells); await begin("", { names: [""], sheet: async () => sheet }); });
  useEffect(() => {
    if (step.at !== "file") return;
    const paste = (e: ClipboardEvent) => {
      const file = e.clipboardData?.files[0], cells = e.clipboardData?.getData("text/plain") ?? "";
      if (!file && !cells.trim()) return;
      e.preventDefault();
      if (cells.trim()) pasted(cells); else if (file) take(file);
    };
    document.addEventListener("paste", paste);
    return () => document.removeEventListener("paste", paste);
  }, [step.at]);

  const job = step.at === "file" ? undefined : step.job;
  const stop = job ? whyNot(job) : "";
  const check = async (j: Job) => {
    const mine = ++turn.current;
    setWrong("");
    setStep((now) => ({ at: "check", job: j, ...(now.at === "check" && now.plan ? { plan: now.plan } : {}) }));
    setBusy("Working it out");
    try {
      const got = await planImport(j, tables, rows);
      if (mine === turn.current) setStep({ at: "check", ...got });
    } catch (e) { if (mine === turn.current) { setWrong(said(e)); setStep({ at: "check", job: j }); } }
    if (mine === turn.current) setBusy("");
  };
  const plan = step.at === "check" ? step.plan : undefined;
  const total = plan ? plan.added.length + plan.updated.length : 0;
  const one = job?.t ?? t;
  const title = step.at === "file" ? `Import ${t.many}` : step.at === "match" ? "Match the columns" : "Check before you import";
  return (
    <Dialog title={title} width={680} onClose={busy === "Saving" ? undefined : onClose} class="bd-dv-import"
      sub={step.at === "file" ? `They are added to ${where}. Nothing there is replaced.` : job ? `${job.from ? `${job.from}: ` : ""}${num(job.read.rows.length)} ${are(job.read.rows.length, "row", "rows")}${job.read.total === undefined ? "" : `. Row ${num(job.read.total)} only adds up the others, so it is left out.`}` : undefined}
      footer={step.at === "file" ? <Button onClick={onClose}>Cancel</Button> : step.at === "match" ? (
        <>
          <Button onClick={() => { setWrong(""); setStep({ at: "file" }); }}>Back</Button>
          <Button kind="primary" disabled={!!stop || !!busy} onClick={() => { void check(step.job); }}>See what will happen</Button>
        </>
      ) : (
        <>
          <Button disabled={busy === "Saving"} onClick={() => { turn.current++; setBusy(""); setWrong(""); setStep({ at: "match", job: step.job }); }}>Back</Button>
          <Button kind="primary" busy={busy === "Saving"} disabled={!plan || total === 0 || !!busy} onClick={() => { if (plan) void during("Saving", async () => { await onBring(step.job, plan); onClose(); }); }}>
            {!plan || total === 0 ? `Import ${one.many}` : plan.added.length === 0 ? `Update ${count(total, one)}` : `Import ${count(total, one)}`}
          </Button>
        </>
      )}>
      <div class="bd-dv-imp">
        {wrong && <p class="bd-dv-bad" role="alert"><Icon name="warn" size={14} /><span>{wrong}</span></p>}
        {step.at === "file" && (
          <>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: a place to drop a file; the button in it does the same */}
            <div class="bd-dv-drop" data-over={over ? "" : undefined}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); const file = e.dataTransfer?.files[0]; if (file) take(file); }}>
              <span class="bd-dv-drop-mark"><Icon name="upload" size={20} /></span>
              <b>{busy || "Drop a spreadsheet here"}</b>
              <span class="muted small">Excel, Numbers, Google Sheets or a .csv file</span>
              <Button kind="primary" disabled={!!busy} onClick={() => input.current?.click()}>Choose a file</Button>
              <input ref={input} type="file" accept={SHEET_ACCEPT} hidden aria-label="Spreadsheet" onChange={(e) => { const el = e.target as HTMLInputElement, file = el.files?.[0]; el.value = ""; if (file) take(file); }} />
            </div>
            <TextArea label="Or paste cells you copied" value={text} rows={3} onInput={setText} placeholder="Copy the cells in your spreadsheet, then paste them here" />
            {text.trim() && <div><Button size="sm" onClick={() => pasted(text)}>Use these cells</Button></div>}
          </>
        )}
        {step.at === "match" && <Match job={step.job} tables={tables} stop={stop} set={(j) => setStep({ at: "match", job: j })}
          onSheet={(which) => void during("Reading the spreadsheet", async () => { const sheet = await step.job.book.sheet(which); setStep({ at: "match", job: layOut({ from: step.job.from, book: step.job.book, which, sheet, t: step.job.t }) }); })} />}
        {step.at === "check" && !plan && busy && <p class="muted" role="status">Working it out. One moment.</p>}
        {step.at === "check" && plan && <Check job={step.job} plan={plan} tables={tables} set={(j) => { void check(j); }} />}
      </div>
    </Dialog>
  );
}

function Match({ job, tables, stop, set, onSheet }: { job: Job; tables: readonly TableSpec[]; stop: string; set: (j: Job) => void; onSheet: (which: number) => void }) {
  const { t, cols } = job;
  const fields = t.fields.filter((f) => f.type !== "file" && !f.works);
  const again = (o: Partial<Pick<Job, "t">> & { named?: number }) => set(layOut({ from: job.from, book: job.book, which: job.which, sheet: job.sheet, t, ...o }));
  return (
    <>
      {(job.book.names.length > 1 || tables.length > 1) && (
        <div class="bd-dv-two">
          {job.book.names.length > 1 && <Select label="Sheet" value={String(job.which)} options={job.book.names.map((n, i) => ({ value: String(i), label: n || `Sheet ${i + 1}` }))} onChange={(v) => onSheet(Number(v))} />}
          {tables.length > 1 && <Select label="Each row is one" value={t.name} options={tables.map((x) => ({ value: x.name, label: x.one }))} onChange={(v) => again({ t: tables.find((x) => x.name === v) ?? t })} />}
        </div>
      )}
      <ul class="bd-dv-map" aria-label="Columns">
        {cols.map((c, i) => {
          const f = t.fields.find((x) => x.name === job.map[i]);
          const mates = f ? cols.filter((_, k) => k !== i && job.map[k] === f.name).map((o) => o.header) : [];
          return (
            <li key={i} data-out={f ? undefined : ""}>
              <span class="bd-dv-map-from"><b class="ell">{c.header}</b><span class="muted small ell">{mates.length ? `Joined with ${mates.join(", ")}` : c.samples.join(", ") || "Nothing in it"}</span></span>
              <Icon name="right" size={14} />
              <Select ariaLabel={`Where ${c.header} goes`} value={job.map[i] ?? ""} width={190} onChange={(v) => set(mapped(job, i, v || null))}
                options={[{ value: "", label: "Leave out" }, ...fields.map((x) => ({ value: x.name, label: label(x) }))]} />
            </li>
          );
        })}
      </ul>
      <Checkbox checked={job.read.named >= 0} onChange={(on) => again({ named: on ? 0 : -1 })} label="The first row holds the names of the columns" />
      {bothWays(job) && (
        <div class="bd-dv-order"><span>A date like 03/04/2026 is</span>
          <Segmented kind="choice" label="How dates are read" value={orderOf(job)} items={[{ value: "day", label: "3 April" }, { value: "month", label: "March 4" }]} onChange={(order) => set({ ...job, order })} />
        </div>
      )}
      <p class="bd-dv-stop" role="status">{stop}</p>
    </>
  );
}

const FOUND: { value: Job["found"]; label: string }[] = [{ value: "skip", label: "Skip them" }, { value: "update", label: "Update them" }, { value: "all", label: "Add them again" }];
const SAID: Record<Job["found"], string> = {
  skip: "The ones you have stay as they are.",
  update: "Only the columns in the file change. An empty cell changes nothing.",
  all: "You will have them twice.",
};

function Check({ job, plan, tables, set }: { job: Job; plan: ImportPlan; tables: readonly TableSpec[]; set: (j: Job) => void }) {
  const { t } = job;
  const more = plan.put.filter((x) => x.table !== t.name);
  const tiles = [
    { n: plan.added.length, words: "to add", tone: "ok" }, { n: plan.updated.length, words: "to update", tone: "info" },
    { n: plan.skipped, words: "to skip", tone: "" }, { n: plan.problems.length, words: "left out", tone: "warn" },
  ].filter((x) => x.n > 0);
  return (
    <>
      <ul class="bd-dv-tiles" role="status" aria-label="What will happen">
        {tiles.length === 0 && <li><b class="num">0</b><span>to add</span></li>}
        {tiles.map((x) => <li key={x.words} data-tone={x.tone || undefined}><b class="num">{num(x.n)}</b><span>{x.words}</span></li>)}
      </ul>
      {more.map((x) => { const o = tables.find((y) => y.name === x.table) ?? t; return <p key={x.table} class="small muted">{num(x.records.length)} new {x.records.length === 1 ? o.one : o.many} {are(x.records.length, "is", "are")} added too, because the rows link to {are(x.records.length, "it", "them")}.</p>; })}
      {plan.here > 0 && (
        <section class="bd-dv-ask">
          <h4>{num(plan.here)} of these {t.many} {are(plan.here, "is", "are")} here already</h4>
          <Segmented kind="choice" label={`${titled(t.many)} that are here already`} value={job.found} items={FOUND} onChange={(found) => set({ ...job, found })} />
          <p class="muted small">{SAID[job.found]}</p>
        </section>
      )}
      {plan.unknown.map(({ field: f, table, words }) => {
        const answers = job.words.get(f.name);
        if (table) {
          const can = fromName(table), add = can && "add" in (answers?.get("") ?? { add: true });
          const some = `${words.slice(0, 4).map((w) => w.word).join(", ")}${words.length > 4 ? ` and ${num(words.length - 4)} more` : ""}`;
          return (
            <section key={f.name} class="bd-dv-ask">
              <h4>{num(words.length)} {are(words.length, "name is", "names are")} not in {table.many} yet</h4>
              <p class="muted small">{some}{can ? "" : `. The ${tools.say(f)} is left empty there.`}</p>
              {can && <Segmented kind="choice" label={`Names not in ${table.many}`} value={add ? "add" : "empty"} items={[{ value: "add", label: `Add them to ${table.many}` }, { value: "empty", label: "Leave it empty" }]} onChange={(v) => set(meaning(job, f.name, "", v === "add" ? { add: true } : { empty: true }))} />}
            </section>
          );
        }
        const usual = f.options?.[0] ?? "";
        return (
          <section key={f.name} class="bd-dv-ask">
            <h4>{label(f)}: {num(words.length)} {are(words.length, "word is", "words are")} new here</h4>
            <ul class="bd-dv-map">
              {words.slice(0, 30).map((w) => {
                const means: WordMeans | undefined = answers?.get(wordOf(w.word));
                return (
                  <li key={w.word}>
                    <span class="bd-dv-map-from"><b class="ell">{w.word}</b><span class="muted small">{num(w.times)} {are(w.times, "row", "rows")}</span></span>
                    <Icon name="right" size={14} />
                    <Select ariaLabel={`What ${w.word} means`} width={190} value={means && "option" in means ? means.option : usual} options={(f.options ?? []).map((o) => ({ value: o, label: o }))} onChange={(option) => set(meaning(job, f.name, wordOf(w.word), { option }))} />
                  </li>
                );
              })}
            </ul>
            {words.length > 30 && <p class="muted small">And {num(words.length - 30)} more words, which become {usual}. Is this the right column?</p>}
          </section>
        );
      })}
      <Odd title={`${num(plan.problems.length)} ${are(plan.problems.length, "row does not fit and is left out", "rows do not fit and are left out")}`} items={plan.problems} open />
      <Odd title={`${num(plan.loose.length)} ${are(plan.loose.length, "value does", "values do")} not fit. The rows come in without ${are(plan.loose.length, "it", "them")}`} items={plan.loose} />
    </>
  );
}

function Odd({ title, items, open }: { title: string; items: { row: number; message: string }[]; open?: boolean }) {
  if (items.length === 0) return null;
  return (
    <details class="bd-dv-odd" open={open}>
      <summary>{title}</summary>
      <ul>{items.slice(0, 200).map((p, i) => <li key={i}><span class="num muted">Row {num(p.row)}</span><span>{p.message}</span></li>)}{items.length > 200 && <li class="muted">And {num(items.length - 200)} more.</li>}</ul>
    </details>
  );
}
