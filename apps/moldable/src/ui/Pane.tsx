// One object in the inspector: a tab per view that applies to it, and the selected view's content.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ErrorNote, Icon, IconButton, Pill, Skeleton } from "@mini/kit";
import { RAW_ID, typeName, type ViewDef, type ViewSpec } from "../core/views";
import type { Services } from "../services";
import type { Inspect } from "./BasicViews";
import type { PaneState } from "./panes";
import { ViewHost } from "./ViewHost";

type Built = { spec: ViewSpec } | { error: string };

/** The remembered tab for this type of object, else the first view a person wrote, else Raw. */
export function defaultView(views: ViewDef[], remembered: string | undefined): ViewDef | undefined {
  return views.find((v) => v.title === remembered) ?? views.find((v) => v.origin === "tool") ?? views.find((v) => v.id === RAW_ID) ?? views[0];
}

interface Props {
  pane: PaneState; index: number; count: number; services: Services;
  /** Changes when tools are added, changed or removed, so the tabs follow. */
  rev: number;
  onInspect: Inspect; onPin(): void; onClose(): void; onCloseOthers(): void;
}

export function Pane({ pane, index, count, services, rev, onInspect, onPin, onClose, onCloseOthers }: Props) {
  const { session, store } = services;
  const type = typeName(pane.value);
  const views = useMemo(() => session.views.viewsFor(pane.value), [session, pane.value, rev]);
  const [remembered, setRemembered] = useState<string | undefined | null>(null); // null: not read yet
  const [chosen, setChosen] = useState<string | null>(null);
  const [notice, setNotice] = useState(false);
  const [, rebuilt] = useState(0);
  const cache = useRef(new Map<string, Built>());

  useEffect(() => {
    let live = true;
    store.get<string>(`pref:tab:${type}`).then((t) => live && setRemembered(t));
    return () => { live = false; };
  }, [store, type]);

  const key = (d: ViewDef) => `${rev}:${d.id}`;
  const wanted = remembered === null ? undefined : views.find((v) => v.id === chosen) ?? defaultView(views, remembered);
  const broken = wanted && "error" in (cache.current.get(key(wanted)) ?? {});
  const shown = broken ? views.find((v) => v.id === RAW_ID) : wanted;
  const built = shown && cache.current.get(key(shown));

  // Views are built only when selected, off the render path, and once per tab.
  useEffect(() => {
    if (!shown || cache.current.has(key(shown))) return;
    const k = key(shown);
    Promise.resolve().then(() => shown.build(pane.value)).then(
      (spec): Built => ({ spec }),
      (e): Built => ({ error: e instanceof Error ? e.message : String(e) }),
    ).then((result) => {
      cache.current.set(k, result);
      if ("error" in result && shown.id !== RAW_ID) {
        setNotice(true);
        if (shown.origin === "tool") session.reportViewError(shown.id, result.error);
      }
      rebuilt((n) => n + 1);
    });
  }, [shown?.id, rev, pane.value]);

  const select = (v: ViewDef) => {
    setChosen(v.id);
    setNotice(false);
    void store.set(`pref:tab:${type}`, v.title);
  };
  const onTabKey = (e: KeyboardEvent) => {
    const at = views.findIndex((v) => v.id === shown?.id);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: views.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    const next = (to + views.length) % views.length;
    select(views[next]!);
    (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };

  const tabId = (v: ViewDef) => `mo-${pane.id}-tab-${v.id}`;
  return (
    <section class="mo-pane" aria-label={`${pane.label}, pane ${index + 1} of ${count}`} tabIndex={-1} data-pane={pane.id}>
      <header class="mo-pane-head">
        <h2 class="mo-pane-title" title={pane.label}>{pane.label}</h2>
        <Pill>{type}</Pill>
        <span class="mo-spacer" />
        <IconButton icon="pin" label={pane.pinned ? "Unpin this pane" : "Keep this pane open"} active={pane.pinned} onClick={onPin} />
        {count > 1 && <IconButton icon="columns" label="Close other panes" onClick={onCloseOthers} />}
        <IconButton icon="x" label="Close pane" onClick={onClose} />
      </header>
      <div class="mo-tabs" role="tablist" aria-label="Views" onKeyDown={onTabKey}>
        {views.map((v) => (
          <button type="button" role="tab" id={tabId(v)} aria-selected={v.id === shown?.id} aria-controls={`mo-${pane.id}-panel`}
            tabIndex={v.id === shown?.id ? 0 : -1} onClick={() => select(v)}>{v.title}</button>
        ))}
      </div>
      <div class="mo-panel" role="tabpanel" id={`mo-${pane.id}-panel`} aria-labelledby={shown && tabId(shown)} aria-busy={!built}>
        {notice && <p class="mo-notice" role="alert"><Icon name="warn" size={14} /> This view failed. Showing Raw instead.</p>}
        {!built ? <Skeleton height={48} /> : "error" in built ? <ErrorNote error={built.error} />
          : <ViewHost key={shown?.id} spec={built.spec} onInspect={onInspect} raw={shown?.id === RAW_ID} />}
      </div>
    </section>
  );
}
