// Look closer (Labs, `labsLookcloser`): one tile, large, over the Dashboard. It draws what the tile already holds (the same state
// signal, so its ordinary refreshes show here too) through the same audience check, and asks for nothing by itself. Every row of
// a list or table is here, a chart comes with its values, and Escape goes back to the tile. Loaded on first use.
import { useEffect } from "preact/hooks";
import { Button, WidgetBody, agoInline, type WgData } from "@mini/kit";
import { LIMITS, normalizeWidgetData } from "../core/data";
import { builtinSpec } from "../core/builtins";
import { fmtNumber } from "../core/format";
import { chartValues, lookWidth, withoutOwnFooter } from "../core/lookcloser";
import type { Instance, WidgetData } from "../core/types";
import type { Store } from "../store";
import { BuiltinView } from "./builtins";
import { modal } from "./ctx";
import { tileView } from "./Grid";
import { Modal } from "./Modal";
import { AudienceView, audience, redact } from "./Redacted";
import { DASH_SLOTS, kitActions, type Actions } from "./render";
import { chosenTitle } from "./tileChoice";

const close = () => { modal.value = null; };

export function LookDialog({ store, id }: { store: Store; id: string }) {
  const inst = store.aside.value.has(id) ? undefined : store.doc.value?.items.find((i) => i.id === id);
  // The tile went away (another workspace, another layout, another project): so does its large view.
  useEffect(() => { if (!inst) close(); }, [inst]);
  return inst ? <Look store={store} inst={inst} /> : null;
}

function Look({ store, inst }: { store: Store; inst: Instance }) {
  void audience.value; // subscribe: the redaction below reads the current audience
  void store.minute.value; // "5m ago" keeps up while it is open
  const st = store.state(inst.id).value;
  const decl = store.decl(inst), custom = store.custom(inst);
  const privacy = decl?.privacy;
  const app = decl ? { id: decl.appId, name: decl.appName } : custom?.appId ? { id: custom.appId, name: store.decls.value.find((d) => d.appId === custom.appId)?.appName } : undefined;
  const act: Actions = { open: (t) => store.open(t), run: (a) => store.runAction(inst.id, a), runMany: (list) => store.runMany(inst.id, list) };
  const data = st.data as WidgetData | undefined;
  const builtin = inst.ref.t === "builtin" ? inst.ref.id : undefined;
  const title = chosenTitle(store, inst, inst.title ?? (builtin ? builtinSpec(builtin)?.title : data?.title) ?? store.titleOf(inst), data);
  const r = redact(st.data, privacy);
  const kind = builtin ? undefined : data?.kind;
  const footer = tileView(store, inst, st, act).footer;
  return (
    <Modal title={title} label={`${title}, larger`} width={lookWidth(kind)} onClose={close}
      sub={<>
        {/* Only the refresh is announced: "5m ago" moves every minute, and would be read out each time. */}
        <span role="status">{st.busy ? "Refreshing…" : ""}</span>
        {!st.busy && <span>{st.at ? `Updated ${agoInline(st.at)}, ${new Date(st.at).toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" })}` : "Not updated yet"}</span>}
      </>}
      footer={<>
        <Button icon="refresh" disabled={st.busy} onClick={() => store.refresh(inst.id)}>Refresh</Button>
        <span class="c-spacer" />
        {app?.name && <Button icon="popout" onClick={() => store.open({ app: app.id })}>{`Open ${app.name}`}</Button>}
      </>}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: what it shows can be longer than the dialog, and the arrow keys scroll it from here. */}
      <div class="lc wg-themed" role="group" aria-label={title} tabIndex={0} data-kind={kind ?? "builtin"} data-testid="lookcloser">
        {builtin ? <BuiltinView inst={inst} state={st} id={builtin} />
          : r.level === "full" ? <Whole data={withoutOwnFooter(normalizeWidgetData(r.data), app?.id, app?.name)} act={r.interactive ? act : null} />
          : data && <AudienceView data={data} privacy={privacy} act={act} />}
        {footer}
      </div>
    </Modal>
  );
}

function Whole({ data, act }: { data: WidgetData; act: Actions | null }) {
  return (
    <>
      <WidgetBody data={data as WgData} size="xl" rows={LIMITS.rows} act={act ? kitActions(act) : undefined} slots={DASH_SLOTS} />
      {(data.rows?.length === LIMITS.rows || data.items?.length === LIMITS.items) && <p class="muted">{`A widget holds at most ${data.rows ? `${LIMITS.rows} rows` : `${LIMITS.items} items`}. Its app may have more.`}</p>}
      {data.kind === "chart" && data.series && <Values series={data.series} />}
    </>
  );
}

function Values({ series }: { series: NonNullable<WidgetData["series"]> }) {
  const t = chartValues(series);
  return (
    <table class="lc-values">
      <caption>Values</caption>
      <thead><tr><td />{t.columns.map((c, i) => <th key={`${i}-${c}`} scope="col" class="lc-col">{c}</th>)}</tr></thead>
      <tbody>{t.rows.map((r) => (
        <tr key={r.key}><th scope="row" class="lc-x">{r.x}</th>{r.values.map((v, i) => <td key={t.columns[i]} class="lc-n num">{v === null ? "–" : fmtNumber(v)}</td>)}</tr>
      ))}</tbody>
    </table>
  );
}
