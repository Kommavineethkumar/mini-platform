// "Use data from this page…": what Mini finds on the page in front, each list, table or single thing with its first rows. The person
// takes one and gives it a name; from then on it can be read with the page closed. Columns, and the part of the address that may change
// each time, wait under "More choices".
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Dialog, Disclosure, EmptyPanel, Field, Radio, useFieldId } from "@mini/kit";
import { cellWords } from "../siteData/core/show";
import type { Field as DataField, Row } from "../siteData/core/types";
import type { FoundSet } from "../siteData/worker";
import { useOcclusion } from "../tabActions";
import { dataAsk, lookAtPage, openData, saveSet, type PageLook } from "../websiteData";
import "./PageTablesDialog.css";
import "./WebsiteData.css";

const TITLE = "Use data from this page";
const close = () => { dataAsk.value = null; };
const COLUMNS_SHOWN = 6;
const right = (f: DataField): boolean => f.kind === "number" || f.kind === "money" || f.kind === "percent";

export function DataDialog() {
  const ask = dataAsk.value;
  return ask ? <Panel key={ask.tabId + ask.url} url={ask.url} title={ask.title} /> : null;
}

type State = { at: "looking"; deep: boolean } | { at: "failed"; says: string } | { at: "found"; look: PageLook };

function Panel({ url, title }: { url: string; title: string }) {
  useOcclusion(true, "website-data");
  const [state, setState] = useState<State>({ at: "looking", deep: false });
  const alive = useRef(true), asked = useRef(0);
  useEffect(() => () => { alive.current = false; }, []);
  const start = (deep: boolean) => {
    const mine = ++asked.current;
    setState({ at: "looking", deep });
    lookAtPage(url, deep).then((look) => { if (alive.current && mine === asked.current) setState({ at: "found", look }); }, (e: unknown) => { if (alive.current && mine === asked.current) setState({ at: "failed", says: (e as Error).message }); });
  };
  useEffect(() => start(false), []);
  if (state.at === "found" && state.look.sets.length) return <Sets look={state.look} title={title} onDeep={() => start(true)} />;
  const says = state.at === "looking"
    ? { kind: "loading" as const, title: state.deep ? "Opening the page out of sight…" : "Looking for data on this page…" }
    : state.at === "failed"
      ? { kind: "empty" as const, title: "Mini couldn’t read this page", body: state.says, action: { label: "Try again", onClick: () => start(false) } }
      : { kind: "empty" as const, title: "No list or table found", body: state.look.note ?? "Mini reads the page as a visitor who is not signed in.", ...(state.look.deep ? {} : { action: { label: "Look again, with the page open", onClick: () => start(true) } }) };
  return (
    <Dialog title={TITLE} width={640} onClose={close} footer={<Button onClick={close}>Close</Button>}>
      <EmptyPanel size="compact" announce icon={null} {...says} />
    </Dialog>
  );
}

/** What a set is called before the person says otherwise: its own heading, or the page's title. */
export const nameOf = (s: FoundSet, title: string): string => (s.name === "List" || s.name === "Table" ? title || s.name : s.name).slice(0, 80);
const sizeOf = (s: FoundSet): string => (s.one ? "One thing" : `${s.count}${s.more ? " or more" : ""} rows`);

function Sets({ look, title, onDeep }: { look: PageLook; title: string; onDeep(): void }) {
  const [at, setAt] = useState(0), [typed, setTyped] = useState<string | null>(null), [off, setOff] = useState<Record<number, string[]>>({}), [open, setOpen] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const group = useFieldId("data"), alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);
  const set = look.sets[at] as FoundSet, without = off[at] ?? [], fields = set.fields.filter((f) => !without.includes(f.id)), name = typed ?? nameOf(set, look.title || title);
  const choose = (n: number) => { if (busy) return; setAt(n); setTyped(null); setProblem(""); };
  const save = async () => {
    setBusy(true); setProblem("");
    try {
      const { source } = await saveSet({ look: look.look, set: set.n, name: name.trim(), fields: fields.map((f) => f.id), inputs: look.inputs.filter((i) => open.includes(i.key)).map((i) => ({ key: i.key, name: i.name })) });
      if (alive.current) close();
      await openData(source.id);
    } catch (e) { if (alive.current) { setBusy(false); setProblem((e as Error).message); } }
  };
  return (
    <Dialog title={TITLE} width={640} onClose={close} class="pt-dialog" first={look.sets.length > 1 ? "[data-chosen] input" : ".sd-form input"}
      sub="Mini can read it again later with this page closed."
      footer={<>
        <span class="pt-said" role="status">{problem || (!fields.length ? "Tick at least one column." : !name.trim() ? "Give it a name." : "")}</span>
        <Button onClick={close}>Cancel</Button>
        <Button kind="primary" busy={busy} disabled={busy || !fields.length || !name.trim()} onClick={() => void save()}>Save</Button>
      </>}>
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the role is "radiogroup" wherever there is a label */}
      <div class="pt-list" role={look.sets.length > 1 ? "radiogroup" : undefined} aria-label={look.sets.length > 1 ? "Data on this page" : undefined}>
        {look.sets.map((s, i) => {
          const chosen = i === at, called = nameOf(s, look.title || title);
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: a press anywhere on a card chooses it; its radio is the control
            // biome-ignore lint/a11y/useKeyWithClickEvents: the radio inside takes the keyboard
            <div key={s.n} class="pt-table" data-chosen={chosen ? "" : undefined} onClick={chosen ? undefined : () => choose(i)}>
              {look.sets.length > 1
                ? <Radio name={group} checked={chosen} onChange={() => choose(i)} label={<strong class="pt-name" dir="auto">{called}</strong>} sub={sizeOf(s)} />
                : <div><strong class="pt-name" dir="auto">{called}</strong><span class="pt-size">{sizeOf(s)}</span></div>}
              <Rows fields={(chosen ? fields : s.fields).slice(0, COLUMNS_SHOWN)} rows={s.rows.slice(0, chosen ? 4 : 2)} name={called} />
              {chosen && fields.length > COLUMNS_SHOWN && <p class="pt-note">{`And ${fields.length - COLUMNS_SHOWN} more columns.`}</p>}
            </div>
          );
        })}
      </div>
      <div class="sd-form">
        <Field label="Name" value={name} onInput={setTyped} />
        {(set.fields.length > 1 || look.inputs.length > 0) && (
          <Disclosure title="More choices">
            {set.fields.length > 1 && (
              <fieldset class="pt-columns" aria-label="Columns to keep">
                <div class="pt-bar"><span aria-hidden="true">Columns to keep</span></div>
                <div class="pt-ticks">
                  {set.fields.map((f) => <Checkbox key={f.id} checked={!without.includes(f.id)} onChange={(on) => setOff({ ...off, [at]: on ? without.filter((x) => x !== f.id) : [...without, f.id] })} label={<span class="pt-column" title={f.name}>{f.name}</span>} />)}
                </div>
              </fieldset>
            )}
            {look.inputs.length > 0 && (
              <fieldset class="pt-columns" aria-label="What can change each time">
                <div class="pt-bar"><span aria-hidden="true">What can change each time</span></div>
                <div class="pt-ticks">
                  {look.inputs.map((i) => <Checkbox key={i.key} checked={open.includes(i.key)} onChange={(on) => setOpen(on ? [...open, i.key] : open.filter((x) => x !== i.key))} label={i.name} sub={`Now “${i.example}”`} />)}
                </div>
              </fieldset>
            )}
          </Disclosure>
        )}
        {!look.deep && <p class="pt-note">Not what you see on the page? <Button size="sm" kind="ghost" disabled={busy} onClick={onDeep}>Look again, with the page open</Button></p>}
      </div>
    </Dialog>
  );
}

/** The first rows, as a small table. The whole of it is on the page of the saved one. */
function Rows({ fields, rows, name }: { fields: readonly DataField[]; rows: readonly Row[]; name: string }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a wide table scrolls sideways, so the keyboard needs a way in
    <section class="pt-preview" data-scroll="" tabIndex={0} aria-label={`First rows of ${name}`}>
      <table>
        <thead><tr>{fields.map((f) => <th key={f.id} scope="col" data-num={right(f) ? "" : undefined}>{f.name}</th>)}</tr></thead>
        <tbody>{rows.map((r, n) => <tr key={n}>{fields.map((f) => <td key={f.id} dir="auto" data-num={right(f) ? "" : undefined}>{cellWords(r, f)}</td>)}</tr>)}</tbody>
      </table>
    </section>
  );
}
