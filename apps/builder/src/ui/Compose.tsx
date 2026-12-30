import { useEffect, useRef, useState } from "preact/hooks";
import { Banner, Button, Field, Icon, Pill, Select, TextArea, Toggle } from "@mini/kit";
import { BLUEPRINTS, blueprint } from "../core/blueprints";
import { AUTO_GRANTED, CAPABILITY_IDS, COMMON, LEAST_PRIVILEGE, review, takesFolders, takesHosts, usedCapabilities } from "../core/capabilities";
import { parseHosts, patchCapability, toggleCapability, toggleSurface } from "../core/edit";
import { appCapabilities, describes } from "../core/generate";
import { isReservedId, surfaceTitle, suggestId } from "../core/validate";
import type { Draft, Issue, SurfaceId } from "../core/types";
import { useTouch } from "../core/touch";
import { TouchMap } from "./TouchMap";

export { StartNew } from "./StartNew";

type Set = (next: Draft) => void;

const SURFACE_INFO: Record<SurfaceId, { icon: string; sub: string }> = {
  main: { icon: "window", sub: "A view in a pane, the sidebar or a full page" },
  widget: { icon: "layers", sub: "A card on the Dashboard and in the sidebar" },
  command: { icon: "zap", sub: "Something people can run from the search bar" },
  skill: { icon: "wand", sub: "Steps the Mini agent can follow" },
  background: { icon: "clock", sub: "Works on a schedule and can alert you in the top bar" },
  bot: { icon: "agent", sub: "A bot with its own voice, for your team" },
};

/** Pick a template (a blueprint in the code): one card each, one radio group, arrow keys move. */
export function BlueprintPicker({ current, onPick }: { current: string; onPick: (id: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    if (!["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"].includes(e.key)) return;
    e.preventDefault();
    const i = BLUEPRINTS.findIndex((b) => b.id === current);
    const step = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : BLUEPRINTS.length - 1;
    const next = BLUEPRINTS[(i + step) % BLUEPRINTS.length];
    onPick(next.id);
    requestAnimationFrame(() => ref.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus());
  };
  return (
    <div class="bp-list" role="radiogroup" aria-label="Template" ref={ref} onKeyDown={onKey}>
      {BLUEPRINTS.map((b) => (
        <button key={b.id} type="button" role="radio" aria-checked={b.id === current} tabIndex={b.id === current ? 0 : -1} class="bp" onClick={() => onPick(b.id)}>
          <span class="bp-tile"><Icon name={b.icon} size={16} /></span>
          <span class="bp-text"><b class="ell">{b.title}</b><span class="muted bp-tag">{b.tagline}</span></span>
        </button>
      ))}
    </div>
  );
}

export function Details({ draft, set, issues }: { draft: Draft; set: Set; issues: Issue[] }) {
  const err = (path: string) => issues.find((i) => i.path === path && i.severity === "error")?.message;
  const reserved = isReservedId(draft.id);
  const idIssue = issues.find((i) => i.path === "id");
  // What only a published package needs waits folded, and opens itself when something in it needs a fix.
  const attention = reserved || ["id", "version", "publisher.id", "publisher.name"].some(err);
  const [technical, setTechnical] = useState(attention);
  useEffect(() => { if (attention) setTechnical(true); }, [attention]);
  return (
    <div class="stack">
      <Field label="Name" value={draft.name} onInput={(v) => set({ ...draft, name: v })} error={err("name")} />
      <TextArea label="Description" rows={3} value={describes(draft)} onInput={(v) => set({ ...draft, description: v })} />
      <details class="more" open={technical} onToggle={(e) => setTechnical((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>Technical details</summary>
      <div class="stack">
      <div>
        <Field label="App id" value={draft.id} mono onInput={(v) => set({ ...draft, id: v.trim().toLowerCase() })} error={idIssue?.severity === "error" ? idIssue.message : undefined}
          hint={reserved ? undefined : `A name no other app has, like ${suggestId(draft)}`} />
        {reserved && (
          <Banner class="note" tone="warn" role="status" title="Reserved"
            action={<Button size="sm" label={`Use ${suggestId(draft)} as the app id`} onClick={() => set({ ...draft, id: suggestId(draft) })}>Use {suggestId(draft)}</Button>}>
            {idIssue?.message ?? "dev.mini.* belongs to Mini."}
          </Banner>
        )}
      </div>
      <Field label="Version" value={draft.version} mono onInput={(v) => set({ ...draft, version: v.trim() })} error={err("version")} />
      <div class="two">
        <Field label="Publisher id" value={draft.publisherId} mono onInput={(v) => set({ ...draft, publisherId: v.trim().toLowerCase() })} />
        <Field label="Publisher name" value={draft.publisherName} onInput={(v) => set({ ...draft, publisherName: v })} />
      </div>
      </div>
      </details>
    </div>
  );
}

export function Surfaces({ draft, set }: { draft: Draft; set: Set }) {
  const b = blueprint(draft.blueprint);
  return (
    <ul class="rows" aria-label="Where it shows up">
      {b.offers.map((s) => (
        <li key={s} class="srow">
          <span class="ico"><Icon name={SURFACE_INFO[s].icon} size={14} /></span>
          <span class="txt"><b>{cap(surfaceTitle(s))}</b><span class="muted">{SURFACE_INFO[s].sub}</span></span>
          <Toggle on={draft.surfaces.includes(s)} label={`${cap(surfaceTitle(s))} on`} onChange={(on) => set(toggleSurface(draft, s, on))} />
        </li>
      ))}
    </ul>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Tactile permission toggles, each with the sentence a person will read at install. */
export function Permissions({ draft, set }: { draft: Draft; set: Set }) {
  const used = usedCapabilities(draft.files.worker, draft.files.view);
  // The host associates indexed collections with specific built-in apps.
  const more = CAPABILITY_IDS.filter((id) => !COMMON.includes(id) && id !== "storage.docs");
  const row = (id: string) => {
    const c = draft.capabilities.find((x) => x.id === id);
    const r = review(c ?? { id });
    const on = !!c;
    return (
      <li key={id} class={`bd-cap${on ? " on" : ""}`}>
        <div class="cap-h">
          <span class="txt">
            <span class="bd-cap-title"><b>{r.title}</b> <span class="muted mono">{id}</span></span>
            <span class="muted">{r.sentence}</span>
          </span>
          {AUTO_GRANTED.includes(id) && <Pill>Always allowed</Pill>}
          {r.sensitive && on && <Pill kind="warn">Look closely</Pill>}
          <Toggle on={on} label={`Ask for ${r.title}`} onChange={(v) => set(toggleCapability(draft, id, v))} />
        </div>
        {c && (
          <div class="cap-b">
            <Field label="Why (shown at install)" value={c.reason} onInput={(v) => set(patchCapability(draft, id, { reason: v }))} />
            {takesHosts(id) && <Field label="Sites it may reach" mono value={(c.hosts ?? []).join(", ")} placeholder="example.com, api.example.com" hint="Without https://. Comma or space between." onInput={(v) => set(patchCapability(draft, id, { hosts: parseHosts(v) }))} />}
            {takesFolders(id) && (
              <div class="two">
                <Field label="Folder" mono value={(c.roots ?? []).join(", ")} placeholder="${workspace}" onInput={(v) => set(patchCapability(draft, id, { roots: v.split(",").map((x) => x.trim()).filter(Boolean) }))} />
                <Select label="Access" value={c.mode ?? "r"} options={[{ value: "r", label: "Read only" }, { value: "rw", label: "Read and change" }]} onChange={(mode) => set(patchCapability(draft, id, { mode }))} />
              </div>
            )}
            <p class="hint-row">
              <Icon name={used.includes(id) ? "check" : "info"} size={12} />
              <span>{used.includes(id) ? "The code uses it." : "The code does not use it yet."}{LEAST_PRIVILEGE[id] ? ` ${LEAST_PRIVILEGE[id]}` : ""}</span>
            </p>
          </div>
        )}
      </li>
    );
  };
  return (
    <div class="stack">
      <ul class="rows caps" aria-label="Permissions">{COMMON.map(row)}</ul>
      <details class="more">
        <summary>More permissions ({more.length})</summary>
        <ul class="rows caps" aria-label="More permissions">{more.map(row)}</ul>
      </details>
    </div>
  );
}

/** The install review as the person will see it: one line per permission, in Mini's own words, with the app's reason. */
export function ReviewCard({ draft: open }: { draft: Draft }) {
  // An app made in the chat asks for what its own page uses, not for what the draft's first blueprint asked.
  const draft = open.app ? { ...open, capabilities: appCapabilities(open.app) } : open;
  // With What it can touch on (the shell's word), the install review is the map, so Builder shows the map it will draw.
  if (useTouch()) return <TouchMap draft={draft} />;
  const asks = draft.capabilities.filter((c) => !AUTO_GRANTED.includes(c.id));
  const quiet = draft.capabilities.filter((c) => AUTO_GRANTED.includes(c.id));
  return (
    <section class="review" aria-label="What a person sees at install">
      <h3 class="cap-t">At install, {draft.name || "the app"} asks to</h3>
      {asks.length === 0 && <p class="muted">Nothing that needs approval.</p>}
      <ul class="rv">
        {asks.map((c) => {
          const r = review(c);
          return (
            <li key={c.id}>
              <Icon name={r.sensitive ? "warn" : "check"} size={13} />
              <span class="txt"><b>{r.sentence}</b><span class="muted">{c.reason.trim() || "No reason given"}</span></span>
            </li>
          );
        })}
      </ul>
      {quiet.length > 0 && <p class="muted small">Granted without a prompt: {quiet.map((c) => review(c).title.toLowerCase()).join(", ")}.</p>}
    </section>
  );
}
