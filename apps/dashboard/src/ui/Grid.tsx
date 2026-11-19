import { useLayoutEffect, useMemo, useRef } from "preact/hooks";
import { AppIcon, Icon, IconButton, Spinner, ago } from "@mini/kit";
import { builtinSpec } from "../core/builtins";
import type { Instance, WidgetData } from "../core/types";
import { SIZES } from "../core/types";
import type { WState } from "../store";
import { ActionTileView } from "./ActionTile";
import { BuiltinView, waitingCount } from "./builtins";
import { modal, pure, useStore } from "./ctx";
import { GridCtl } from "./gridctl";
import { AudienceView } from "./Redacted";
import { type Actions } from "./render";

export function Grid() {
  const store = useStore();
  const doc = store.doc.value!;
  const editing = store.editing.value;
  const box = useRef<HTMLDivElement>(null);
  const ctl = useMemo(() => new GridCtl(store), [store]);
  useLayoutEffect(() => { ctl.attach(box.current!); return () => ctl.detach(); }, [ctl]);
  useLayoutEffect(() => { ctl.update(doc.items, editing); });
  return (
    <div class={`grid${editing ? " editing" : ""}`} ref={box} role="list" aria-label="Widgets" data-mini-region="widgets" data-mini-region-label="Widgets">
      {doc.items.map((inst, i) => <Card key={inst.id} inst={inst} ctl={ctl} index={i} total={doc.items.length} />)}
    </div>
  );
}

const Card = pure(function Card({ inst, ctl, index, total }: { inst: Instance; ctl: GridCtl; index: number; total: number }) {
  const store = useStore();
  const editing = store.editing.value;
  const st = store.state(inst.id).value;
  const decl = store.decl(inst);
  const custom = store.custom(inst);
  const spec = inst.ref.t === "builtin" ? builtinSpec(inst.ref.id) : undefined;
  const bare = inst.ref.t === "builtin" && inst.ref.id === "greeting";
  const data = st.data as WidgetData | undefined;
  const title = inst.title ?? (inst.ref.t === "builtin" ? spec?.title : undefined) ?? (data && inst.ref.t !== "builtin" ? data.title : undefined) ?? store.titleOf(inst);
  const sizes = store.sizesOf(inst);
  const hasSettings = !!(spec?.schema || spec?.settings || (decl?.input && decl.input.properties && Object.keys(decl.input.properties).length));
  const label = `${title}, ${{ s: "small", m: "medium", l: "large", xl: "extra large" }[inst.size]}, ${index + 1} of ${total}${editing ? ". Arrow keys move it, Shift and arrow keys resize it, Delete removes it." : ""}`;
  const act = useMemo<Actions>(() => ({ open: (t) => store.open(t), run: (a) => store.runAction(inst.id, a) }), [store, inst.id]);

  const waiting = inst.ref.t === "builtin" ? waitingCount(inst.ref.id, st.data) : undefined;
  const iconUrl = decl?.icon ? (decl.icon.startsWith("http") ? decl.icon : store.host.appIconUrl(decl.appId)) : custom?.appId ? store.host.appIconUrl(custom.appId) : inst.ref.t === "action" ? store.host.appIconUrl(inst.ref.app) : undefined;
  return (
    <section
      class={`w${bare ? " bare" : ""}`} role="listitem" ref={(el) => ctl.register(inst.id, el)} data-id={inst.id} data-kind={inst.ref.t === "builtin" ? inst.ref.id : inst.ref.t}
      aria-roledescription={editing ? "movable widget" : undefined} aria-label={label} tabIndex={editing ? 0 : -1}
      onPointerDown={(e) => { if (editing && !(e.target as HTMLElement).closest("button,input,select,textarea,a,.rz")) ctl.beginDrag(e, inst.id); }}
      onKeyDown={(e) => { if (editing && e.target === e.currentTarget) ctl.key(e, inst.id); }}
    >
      {!bare && (
        <header class="wh">
          {inst.ref.t === "builtin" ? <Icon name={spec?.icon ?? "box"} size={14} /> : iconUrl ? <AppIcon src={iconUrl} size={14} /> : <Icon name="puzzle" size={14} />}
          <h3 class="wh-t">{title}</h3>
          {!!waiting && <span class="wh-count num">{waiting}<span class="sr"> waiting</span></span>}
          {st.busy && st.data !== undefined && <span class="wh-spin" aria-label="Refreshing"><Spinner size={10} /></span>}
          {!editing && (
            <span class="wh-r">
              {st.at && <span class="wh-when num" title={new Date(st.at).toLocaleString()}>{ago(st.at)}</span>}
              <IconButton icon="refresh" label={`Refresh ${title}`} onClick={() => store.refresh(inst.id)} size={13} />
            </span>
          )}
        </header>
      )}
      <div class="wb"><Body inst={inst} st={st} act={act} /></div>
      {editing && (
        <div class="wc" role="toolbar" aria-label={`Edit ${title}`}>
          <span class="sizes" role="group" aria-label="Size">
            {SIZES.filter((s) => sizes.includes(s)).map((s) => <button type="button" class="sz" aria-pressed={inst.size === s} aria-label={`Size ${s.toUpperCase()}`} onClick={() => { store.resize(inst.id, s); store.say(`${title}, size ${s.toUpperCase()}.`); }}>{s.toUpperCase()}</button>)}
          </span>
          {inst.ref.t === "custom" && custom && <IconButton icon="edit" label={`Edit ${title}`} onClick={() => modal.value = { t: "builder", edit: { custom, instanceId: inst.id } }} size={14} />}
          {hasSettings && <IconButton icon="gear" label={`Settings for ${title}`} onClick={() => modal.value = { t: "settings", instance: inst }} size={14} />}
          <IconButton icon="trash" label={`Remove ${title}`} onClick={() => { store.remove(inst.id); store.say(`${title} removed.`); }} size={14} />
        </div>
      )}
      {editing && <span class="rz" role="presentation" onPointerDown={(e) => ctl.beginResize(e, inst.id)} title="Drag to resize"><svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M10 4L4 10M10 8L8 10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" fill="none" /></svg></span>}
    </section>
  );
}, "Card");

/** What goes in the card: skeleton while loading, plain-words error with Retry, or the widget itself. */
export function Body({ inst, st, act, retry }: { inst: Instance; st: WState; act: Actions; retry?: () => void }) {
  const store = useStore();
  const doRetry = retry ?? (() => store.refresh(inst.id));
  if (st.status === "loading" && st.data === undefined) return <Loading />;
  if (st.status === "error" && st.data === undefined) return <Failed message={st.error ?? "Something went wrong."} retry={doRetry} />;
  return (
    <>
      {inst.ref.t === "builtin"
        ? <BuiltinView inst={inst} state={st} id={inst.ref.id} preview={inst.id === "preview"} />
        : inst.ref.t === "action" ? <ActionTileView inst={inst} />
        : <AudienceView data={st.data as WidgetData} privacy={store.decl(inst)?.privacy} act={act} />}
      {st.host?.status === "stale" && st.status !== "error" && <div class="stale" role="status"><Icon name="clock" size={12} /><span>{st.host.updatedAt ? `Out of date. Last updated ${ago(st.host.updatedAt)}.` : "Out of date."}</span><button type="button" class="link" onClick={doRetry}>Refresh</button></div>}
      {st.host?.status === "paused" && <div class="stale" role="status"><Icon name="pause" size={12} /><span>{st.host.reason ?? "Paused: used too much"}. Resume it in Settings, Diagnostics.</span></div>}
      {st.status === "error" && <div class="stale" role="alert"><Icon name="warn" size={12} /><span>Couldn't refresh: {st.error}</span><button type="button" class="link" onClick={doRetry}>Retry</button></div>}
    </>
  );
}

export function Loading() {
  return <div class="loading" role="status" aria-label="Loading"><span class="sk" style={{ width: "46%", height: 12 }} /><span class="sk" style={{ width: "88%", height: 10 }} /><span class="sk" style={{ width: "72%", height: 10 }} /><span class="sk" style={{ width: "58%", height: 10 }} /></div>;
}

export function Failed({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div class="failed" role="alert">
      <span class="e-ic bad"><Icon name="warn" size={16} /></span>
      <div class="e-tx">{message}</div>
      <button type="button" class="btn sm" onClick={retry}>Retry</button>
    </div>
  );
}
