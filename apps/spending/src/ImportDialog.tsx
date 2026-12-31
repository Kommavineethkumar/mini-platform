// Bringing in files from a bank or another money app: choose them, see what would be added and what is left out and why, then one
// button. When a file can be read in two ways, the person chooses, and sees the result at once.
import { BusyButton, Button, Dialog, Disclosure, ErrorNote, LinkButton, Segmented, SettingRow, Toggle } from "@mini/kit";
import { useGiven } from "@mini/bring/brought";
import { BringFiles, type BroughtFile } from "@mini/bring/drop";
import { readTableText, TABLE_ACCEPT } from "@mini/bring/sheet";
import { FileRefusal, refusalWords } from "@mini/bring/text";
import { useRef, useState } from "preact/hooks";
import { nameOf } from "./answers";
import { FILE_MAX, type FileChoices as FileWays } from "./csv";
import { dayInWords, dayOf } from "./days";
import { entriesWord, knownWords } from "./importPlan";
import { type Desk, messageOf, minorOf, signedOf, spending } from "./shared";
import { columnDecimals } from "@mini/sdk/view-money";
import type { PreviewOut } from "./worker";

type Chosen = { name: string; text: string }[];
/** How the files are read, and whether what came in is added too. */
type FileChoices = FileWays & { moneyIn?: boolean };
const ACCEPT = `${TABLE_ACCEPT},.ofx,.qfx,.qif,application/x-ofx,application/vnd.intu.qfx,application/qif`;
const FILES_MAX = 24;
const NAMES_SHOWN = 8;

async function read(files: readonly File[]): Promise<Chosen> {
  if (files.length > FILES_MAX) throw new FileRefusal(`Choose up to ${FILES_MAX} files at a time.`, "too-many");
  const out: Chosen = [];
  for (const f of files) {
    try { out.push({ name: f.name, text: await readTableText(f, FILE_MAX) }); } catch (e) { throw files.length > 1 ? new FileRefusal(`${f.name}: ${refusalWords(e)}`, "damaged") : e; }
  }
  return out;
}

const leftOutWords = (n: number): string => `${n} ${n === 1 ? "row is" : "rows are"} left out`;
/** A few names and how many more: another app can bring dozens of categories. */
const someNames = (names: readonly string[]): string => (names.length > NAMES_SHOWN + 1 ? `${names.slice(0, NAMES_SHOWN).join(", ")} and ${names.length - NAMES_SHOWN} more` : names.join(", "));

export function ImportDialog({ desk, brought, onClose }: { desk: Desk; /** Files chosen already, in Mini's "Bring something in". */ brought?: BroughtFile[] | undefined; onClose: () => void }) {
  const { money, today, setup } = desk;
  const [names, setNames] = useState<string[]>([]);
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [choices, setChoices] = useState<FileChoices>({});
  const [preview, setPreview] = useState<PreviewOut | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const asked = useRef(0);
  const last = setup.lastImport;
  const filesWith = (list: Chosen, { moneyIn, ...c }: FileChoices) => ({ files: list.map((f) => ({ ...f, ...c })), ...(moneyIn === undefined ? {} : { moneyIn }) });

  async function look(list: Chosen, c: FileChoices): Promise<void> {
    const mine = ++asked.current;
    setChoices(c);
    setError(null);
    try {
      const p = await spending.call("spending.import.preview.v1", filesWith(list, c));
      if (mine === asked.current) setPreview(p);
    } catch (e) {
      if (mine === asked.current) { setPreview(null); setError(messageOf(e)); }
    }
  }
  async function choose(files: File[]): Promise<void> {
    if (!files.length || busy) return;
    const mine = ++asked.current;
    setNames(files.map((f) => f.name));
    setChosen(null);
    setPreview(null);
    setError(null);
    try {
      const list = await read(files);
      if (mine !== asked.current) return;
      setChosen(list);
      await look(list, {});
    } catch (e) {
      if (mine === asked.current) setError(refusalWords(e));
    }
  }
  useGiven(brought, (files) => choose(files.map((f) => f.file)));
  async function run(): Promise<void> {
    if (!chosen) return;
    setBusy(true);
    try {
      const r = await spending.call("spending.import.v1", filesWith(chosen, choices));
      onClose();
      desk.tell(r.message, r.undo);
      await desk.refresh();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }
  async function takeBack(id: string): Promise<void> {
    onClose();
    try { desk.tell((await spending.call("spending.import.undo.v1", { id })).message); await desk.refresh(); } catch (e) { desk.fail(e); }
  }

  const came = preview?.moneyIn, adds = (preview?.adds ?? 0) + (came?.taken ? came.adds : 0), several = names.length > 1, these = several ? "these files" : "this file";
  const dated = preview?.files.find((f) => f.dayExample), mixed = preview?.files.find((f) => f.signsMixed);
  const from = [...new Set(preview?.files.flatMap((f) => f.from ?? []))];
  const decimals = columnDecimals(preview?.sample.map((e) => signedOf(e, money)) ?? [], money.cash);
  return (
    <Dialog title="Import a file" width={480} typed={adds ? [names.join("/"), choices] : []} onClose={onClose} sub="From your bank or another money app: CSV, Excel, OFX, QFX or QIF. You see what it would add before anything changes." footer={
      <>
        <Button onClick={onClose}>{preview && !adds ? "Close" : "Cancel"}</Button>
        {adds > 0 && <BusyButton kind="primary" busy={busy} busyLabel="Adding…" onClick={() => void run()}>{`Add ${entriesWord(adds)}`}</BusyButton>}
      </>
    }>
      <div class="fields">
        <BringFiles label="File with spending" multiple accept={ACCEPT} disabled={busy} buttonLabel={names.length ? "Choose other files" : "Choose files"} fileNames={names}
          hint={names.length ? undefined : "Also what YNAB, Mint, Monarch, Copilot, Money Manager, Wallet and Quicken export. Several files at once are fine."} onFiles={(f) => void choose(f.map((x) => x.file))} />
        <ErrorNote error={error} />
        {chosen && dated?.dayExample && (
          <div class="choice">
            <span class="lbl" aria-hidden="true">{`Dates in ${these}`}</span>
            <Segmented kind="choice" label={`Dates in ${these}`} value={dated.dayFirst ? "day" : "month"} items={[{ value: "day", label: "Day first" }, { value: "month", label: "Month first" }]} onChange={(v) => void look(chosen, { ...choices, dayFirst: v === "day" })} />
            <p class="hint">{`${dated.dayExample.text} is read as ${dayInWords(dated.dayExample.date, today)}.`}</p>
          </div>
        )}
        {chosen && mixed && (
          <div class="choice">
            <span class="lbl" aria-hidden="true">{`Money spent in ${these}`}</span>
            <Segmented kind="choice" label={`Money spent in ${these}`} value={mixed.spentHasMinus ? "minus" : "plain"} items={[{ value: "minus", label: "With a minus" }, { value: "plain", label: "Without a minus" }]} onChange={(v) => void look(chosen, { ...choices, spentHasMinus: v === "minus" })} />
          </div>
        )}
        {chosen && preview?.hasTheirCategories && (
          <div class="choice">
            <span class="lbl" aria-hidden="true">{`Categories from ${from.join(" and ")}`}</span>
            <Segmented kind="choice" label={`Categories from ${from.join(" and ")}`} value={choices.theirCategories === false ? "mine" : "theirs"} items={[{ value: "theirs", label: "Bring them along" }, { value: "mine", label: "Use the ones here" }]} onChange={(v) => void look(chosen, { ...choices, theirCategories: v === "theirs" })} />
            {preview.newCategories.length > 0 && <p class="hint">{`${preview.newCategories.length === 1 ? "New category" : "New categories"}: ${someNames(preview.newCategories)}.`}</p>}
            {preview.noRoom.length > 0 && <p class="hint">{`There is no room for ${someNames(preview.noRoom)}. Their entries go to a category that is here.`}</p>}
          </div>
        )}
        {chosen && came && came.adds > 0 && (
          <SettingRow first title={came.adds === 1 ? "Add the payment that came in" : `Add the ${came.adds} payments that came in`} sub={`${money.say(minorOf(came.total, money))}. Kept apart from what you spend.`}
            control={<Toggle on={came.taken} onChange={(on) => void look(chosen, { ...choices, moneyIn: on })} label="Add the money that came in" />} />
        )}
        <p class="sr-only" role="status">{preview ? `${preview.message}${preview.leftOut ? ` ${leftOutWords(preview.leftOut)}.` : ""}` : ""}</p>
        {preview && (
          <div class="found">
            <p><b>{preview.message}</b></p>
            {preview.sample.length > 0 && (
              <table class="sample">
                <caption class="sr-only">The first entries</caption>
                <tbody>{preview.sample.map((e, i) => <tr key={i}><td class="num">{dayInWords(e.date, today)}</td><td class="ell">{nameOf(e)}</td><td class="muted">{e.category}</td><td class="num">{money.column(signedOf(e, money), decimals)}</td></tr>)}</tbody>
              </table>
            )}
            {preview.newCategories.length > 0 && !preview.hasTheirCategories && <p>{`${preview.newCategories.length === 1 ? "New category" : "New categories"}: ${preview.newCategories.join(", ")}.`}</p>}
            {knownWords(preview.alreadyHere + (came?.taken ? came.alreadyHere : 0)) && <p>{knownWords(preview.alreadyHere + (came?.taken ? came.alreadyHere : 0))}</p>}
            {preview.leftOut > 0 && (
              <Disclosure title={leftOutWords(preview.leftOut)} sub={preview.leftReasons.join(" ")}>
                {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
                <ul class="left" role="list">{preview.leftRows.map((r) => <li key={`${r.file ?? ""}${r.line}`}><span class="num muted">{r.file ? `${r.file}, row ${r.line}` : `Row ${r.line}`}</span> <span>{r.text || "(empty)"}</span> <span class="muted">{r.reason}</span></li>)}</ul>
                {preview.leftOut > preview.leftRows.length && <p class="hint">{`And ${preview.leftOut - preview.leftRows.length} more.`}</p>}
              </Disclosure>
            )}
          </div>
        )}
        {!names.length && last && (
          <p class="hint">{`Last import: ${entriesWord(last.count)} from ${last.name}, ${dayInWords(dayOf(new Date(last.at)), today)}. `}<LinkButton size="inline" onClick={() => void takeBack(last.id)}>Take them back</LinkButton></p>
        )}
      </div>
    </Dialog>
  );
}
