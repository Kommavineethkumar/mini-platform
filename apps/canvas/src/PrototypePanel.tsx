// The prototype beside the board: where it starts and Play; for the selected shape what sets its link off, where it goes and how the
// screen changes; and what does not add up yet. While it is open the board shows its arrows (PrototypeLayer.tsx).
import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { Badge, Button, EmptyState, IconButton, Segmented, Select } from "@mini/kit";
import type { Doc, ProtoLink, ShapeId } from "./model";
import { AFTER_MS, CHANGES, FROM, keyName, NORMAL_MS, sided, SPEEDS, TRIGGERS, triggerWords, waitOf, type Checked } from "./prototype";
import { leavingProps, PANE_EXIT_MS, useLeaving } from "./useLeaving";

export interface PrototypePanelProps {
  open: boolean; canEdit: boolean; doc: Doc;
  screens: readonly ShapeId[]; start: { id: ShapeId; chosen: boolean } | null; checked: Checked;
  /** The one selected shape that can lead somewhere: the screen it stands on, and its link. */
  picked: { id: ShapeId; screen: ShapeId; link: ProtoLink | undefined } | null;
  /** Something is selected, and it cannot. */
  why: string | null;
  nameOf(id: ShapeId): string;
  onPlay(from?: ShapeId): void; onStart(id: ShapeId): void; onLink(id: ShapeId, patch: Partial<Omit<ProtoLink, "v">>): void; onUnlink(id: ShapeId): void; onShow(id: ShapeId): void; onClose(): void;
}

export function PrototypePanel(p: PrototypePanelProps): ComponentChildren {
  const still = typeof document !== "undefined" && document.documentElement.dataset.motion === "reduced", pane = useLeaving(p.open, still ? 0 : PANE_EXIT_MS);
  return pane.mounted ? <Pane {...p} leaving={pane.leaving} /> : null;
}

/** Two frames of one name are told apart by their place among the screens. */
const names = (p: PrototypePanelProps): Map<ShapeId, string> => {
  const of = p.screens.map((id) => p.nameOf(id));
  return new Map(p.screens.map((id, i) => [id, of.filter((n) => n === of[i]).length > 1 ? `${of[i]} (${i + 1})` : of[i] as string]));
};

function Pane(p: PrototypePanelProps & { leaving: boolean }) {
  const called = names(p), wrong = p.checked.lost.length + p.checked.broken.length + p.checked.loose.length;
  return (
    <section class="layers-pane proto-pane" aria-label="Prototype" {...leavingProps(p.leaving)} onKeyDown={(e) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing || e.repeat || p.leaving) return;
      e.preventDefault(); e.stopPropagation();
      p.onClose();
    }}>
      <header class="layers-head chat-head"><h2 class="chat-title">Prototype</h2><IconButton icon="x" label="Close prototype" onClick={p.onClose} /></header>
      <div class="proto-body">
        {!p.screens.length ? <div class="panel-empty"><EmptyState icon="play" title="No screens yet" sub={p.canEdit ? "Each frame on the board is a screen. Draw two, then link a shape on one to the other." : "Frames on this board become screens you can click through."} /></div> : <>
          <div class="proto-top">
            {p.canEdit ? <Select label="Starts on" value={p.start?.id ?? ""} options={p.screens.map((id) => ({ value: id, label: called.get(id) ?? "" }))} onChange={(id) => p.onStart(id as ShapeId)} />
              : <p class="part-note">Starts on {p.start && called.get(p.start.id)}</p>}
            <Button kind="primary" icon="play" onClick={() => p.onPlay()}>Play</Button>
          </div>
          {p.picked ? <LinkForm key={p.picked.id} p={p} at={p.picked} called={called} />
            : <p class="part-note proto-hint">{p.why ?? (p.checked.links ? `${p.checked.links} ${p.checked.links === 1 ? "link" : "links"} on ${p.screens.length} ${p.screens.length === 1 ? "screen" : "screens"}. Select a shape to see where it leads.` : p.canEdit ? "Select a shape on a frame, then drag its round handle to the frame it leads to." : "Nothing is linked yet.")}</p>}
          {p.checked.links > 0 && <section class="proto-check" aria-label="To check">
            <h3>To check{wrong > 0 && <Badge>{String(wrong)}</Badge>}</h3>
            {!wrong && !p.checked.ends.length && <p class="part-note">Every screen can be reached, and every link leads somewhere.</p>}
            <Row ids={p.checked.broken.map((b) => b.id)} what="Leads nowhere" sub={(id) => { const s = p.checked.broken.find((b) => b.id === id)?.screen; return s ? `On ${called.get(s) ?? p.nameOf(s)}` : ""; }} p={p} />
            <Row ids={p.checked.lost} what="Cannot be reached" sub={() => "No link leads here"} p={p} called={called} />
            <Row ids={p.checked.loose} what="Not on a frame" sub={() => "Its link is never shown"} p={p} />
            <Row ids={p.checked.ends} what="Nothing leads on" sub={() => "Only Back leaves it"} p={p} called={called} />
          </section>}
        </>}
      </div>
    </section>
  );
}

function Row({ ids, what, sub, p, called }: { ids: readonly ShapeId[]; what: string; sub(id: ShapeId): string; p: PrototypePanelProps; called?: Map<ShapeId, string> }) {
  const [all, setAll] = useState(false);
  if (!ids.length) return null;
  return (
    <div class="proto-issue">
      <p class="proto-what">{what}</p>
      <ul>{(all ? ids : ids.slice(0, 5)).map((id) => <li key={id}><button type="button" class="part-change" onClick={() => p.onShow(id)}><span class="part-change-name">{called?.get(id) ?? p.nameOf(id)}</span><span class="part-change-what">{sub(id)}</span></button></li>)}</ul>
      {!all && ids.length > 5 && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>Show all {String(ids.length)}</Button>}
    </div>
  );
}

function LinkForm({ p, at, called }: { p: PrototypePanelProps; at: NonNullable<PrototypePanelProps["picked"]>; called: Map<ShapeId, string> }) {
  const { id, link, screen } = at, whole = id === screen, set = (patch: Partial<Omit<ProtoLink, "v">>) => p.onLink(id, patch);
  const gone = link && link.to !== "back" && link.to !== "start" && !called.has(link.to);
  const targets = [{ value: "", label: gone ? "A frame that is gone" : "Nowhere" }, ...p.screens.filter((s) => s !== screen).map((s) => ({ value: s as string, label: called.get(s) ?? "" })), { value: "back", label: "Back to the screen before" }, { value: "start", label: "The start again" }];
  const [wait, setWait] = useState(link ? waitOf(link) / 1000 : AFTER_MS / 1000);
  useEffect(() => { if (link?.on === "after") setWait(waitOf(link) / 1000); }, [link?.on, link?.after]);
  const title = p.nameOf(id);
  if (!p.canEdit) return <section class="part-here" aria-label={`Link of ${title}`}><h3 class="part-here-title"><span>{title}</span></h3><p class="part-note">{link ? `${triggerWords(link)}: goes to ${link.to === "back" ? "the screen before" : link.to === "start" ? "the start" : called.get(link.to) ?? "a frame that is gone"}.` : "Leads nowhere."}</p></section>;
  return (
    <section class="proto-form" aria-label={`Link of ${title}`}>
      <h3 class="part-here-title"><span title={title}>{title}</span>{whole && <span class="proto-whole">whole screen</span>}</h3>
      <Select label="Goes to" value={link && !gone ? link.to : ""} options={targets} invalid={!!gone} onChange={(to) => { if (to) set({ to: to as ProtoLink["to"] }); else p.onUnlink(id); }} />
      {link && <>
        <Select label="When" value={link.on} options={TRIGGERS.map(([value, label]) => ({ value, label }))} onChange={(on) => set({ on })} />
        {link.on === "after" && <label class="proto-wait"><span class="lbl">Seconds</span><input class="inp num" type="number" min={0.1} max={60} step={0.5} value={wait} onInput={(e) => setWait(Number(e.currentTarget.value))}
          onBlur={() => { const s = Math.min(60, Math.max(0.1, wait || 0.1)); setWait(s); set({ after: Math.round(s * 1000) }); }} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} /></label>}
        {link.on === "key" && <KeyField value={link.key ?? "Enter"} onChange={(key) => set({ key })} />}
        <Select label="Screen change" value={link.how} options={CHANGES.map(([value, label]) => ({ value, label }))} onChange={(how) => set({ how })} />
        {sided(link.how) && <Select label="Comes in" value={link.from ?? "right"} options={FROM.map(([value, label]) => ({ value, label }))} onChange={(from) => set({ from })} />}
        {link.how !== "none" && <div><span class="lbl">Speed</span><Segmented kind="choice" label="Speed" value={String(SPEEDS.reduce((a, [ms]) => (Math.abs(ms - (link.ms ?? NORMAL_MS)) < Math.abs(a - (link.ms ?? NORMAL_MS)) ? ms : a), SPEEDS[0][0] as number))} items={SPEEDS.map(([ms, label]) => ({ value: String(ms), label }))} onChange={(ms) => set({ ms: Number(ms) })} /></div>}
      </>}
      <div class="part-here-acts">
        <Button size="sm" icon="play" onClick={() => p.onPlay(screen)}>Play from here</Button>
        {link && <Button size="sm" kind="ghost" onClick={() => p.onUnlink(id)}>Remove link</Button>}
      </div>
    </section>
  );
}

/** The key that sets a link off, taken by pressing it. Tab goes on and Escape lets go, as they do everywhere. */
function KeyField({ value, onChange }: { value: string; onChange(key: string): void }) {
  return (
    <label class="proto-wait"><span class="lbl">Key</span>
      <input class="inp" readOnly value={keyName(value)} aria-description="Press the key to use" title="Press the key to use" onFocus={(e) => e.currentTarget.select()}
        onKeyDown={(e) => { if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey || ["Tab", "Escape", "Shift", "Control", "Alt", "Meta", "CapsLock", "Dead"].includes(e.key) || e.key.length > 20) return; e.preventDefault(); e.stopPropagation(); onChange(e.key.length === 1 ? e.key.toLowerCase() : e.key); }} />
    </label>
  );
}
