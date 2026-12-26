// Lasso: turn it on, choose where answers show, and manage the shortcuts that appear on a selection. Saved through state/lasso.ts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { api } from "../../api/client";
import { Button, Checkbox, Dialog, Empty, Field, Icon, IconButton, Pill, Segmented, Select, TextArea, Toggle, useRovingGrid, type IconName } from "@mini/kit";
import { apps } from "../../state/store";
import { lassoPrefs, saveLassoPrefs } from "../../state/lasso";
import { BUILTIN_ACTIONS, LASSO_ICONS, moveAction, newAction, restoreBuiltins, validateAction, type LassoAction, type LassoPrefs, type LassoRun } from "../../state/lassoActions";
import { useRowMotion } from "../common/hooks";
import { ConfirmDialog } from "../common/ui";
import { appName } from "../../state/sidebar";
import type { PageProps } from "../common/shell";
import { Room, RowMenu, SectionHead, Setting, SettingGroup } from "./SettingsUi";
import { actionsOf, appOfAction, type ActionRow, defaultRun, handlersFor, inputHint, KIND_OPTIONS, ON_OPTIONS, PLACEHOLDERS, parsePatterns, previewLine, runSummary, scopeSummary, SEND_INTENTS, withScope } from "./lassoModel";

export function LassoSettings(_props: PageProps) {
  const p = lassoPrefs.value;
  const [edit, setEdit] = useState<{ draft: LassoAction; isNew: boolean } | undefined>();
  const [del, setDel] = useState<LassoAction | undefined>();
  const save = (next: LassoPrefs) => void saveLassoPrefs(next);
  const put = (a: LassoAction) => save({ ...p, actions: p.actions.some((x) => x.id === a.id) ? p.actions.map((x) => (x.id === a.id ? a : x)) : [...p.actions, a] });
  // A shortcut moved up or down travels past its neighbour; one added or removed makes or closes its room.
  const list = useRef<HTMLDivElement>(null);
  useRowMotion(list, [...p.actions.map((a) => a.id), "~add"]);
  const missing = BUILTIN_ACTIONS.some((b) => !p.actions.some((a) => a.id === b.id));

  return (
    <>
      <SectionHead title="Selection shortcuts" sub="Select text, or capture part of a page, and pick a shortcut." />
      <SettingGroup id="lasso-general" title="Selection">
        <Setting id="lasso-enabled" title="Show shortcuts when I select something" sub="A small bar of shortcuts next to what you select."
          control={<Toggle on={p.enabled} label="Show shortcuts when I select something" onChange={(v) => save({ ...p, enabled: v })} />} />
        <Setting id="lasso-answer" title="Answers appear" sub="Where a shortcut that asks the Agent shows its answer."
          control={<Select ariaLabel="Answers appear" value={p.answer} width={220} onChange={(v) => save({ ...p, answer: v })}
            options={[{ value: "panel", label: "Next to the selection" }, { value: "agent", label: "In the Agent" }]} />} />
      </SettingGroup>

      <SettingGroup boxRef={list} id="lasso-shortcuts" title="Shortcuts" sub="They show in this order. A built-in can be edited, switched off or removed.">
        {p.actions.length === 0 ? (
          <div style={{ padding: "var(--sp-2) 0 var(--sp-35)" }}><Empty icon="wand" title="No shortcuts" sub="Add one, or bring the built-in ones back." /></div>
        ) : p.actions.map((a, i) => {
          const scope = scopeSummary(a, appName);
          return (
            <div class="set-row set-glyph-row" data-setting={`lasso-${a.id}`} key={a.id} data-flip-key={a.id}>
              <span style={{ color: "var(--muted)", display: "flex" }}><Icon name={a.icon as IconName} size={16} /></span>
              <div class="tx">
                <div class="ti">{a.label}{a.builtin && <Pill>Built-in</Pill>}</div>
                <div class="su">{runSummary(a, appName)}{scope && ` · ${scope}`}</div>
              </div>
              <Toggle on={a.enabled} label={`${a.label} enabled`} onChange={(v) => put({ ...a, enabled: v })} />
              {/* The switch, then one More: editing, order and removal are not daily, so they share the row's menu. */}
              <RowMenu label={`More for ${a.label}`} items={() => [
                { text: "Edit", icon: "edit", run: () => setEdit({ draft: structuredClone(a), isNew: false }) },
                ...(i > 0 ? [{ text: "Move up", icon: "up", run: () => save(moveAction(p, a.id, i - 1)) }] : []),
                ...(i < p.actions.length - 1 ? [{ text: "Move down", icon: "down", run: () => save(moveAction(p, a.id, i + 1)) }] : []),
                { text: a.builtin ? "Remove" : "Delete", icon: "trash", danger: true, run: () => setDel(a) },
              ]} />
            </div>
          );
        })}
        <div class="set-row" data-flip-key="~add" style={{ gap: "var(--sp-2)" }}>
          <Button icon="plus" onClick={() => setEdit({ draft: newAction(p.actions), isNew: true })}>Add shortcut</Button>
          <Button disabled={!missing} onClick={() => save(restoreBuiltins(p))}>Restore built-in shortcuts</Button>
        </div>
      </SettingGroup>

      {edit && <ShortcutDialog start={edit.draft} isNew={edit.isNew} onClose={() => setEdit(undefined)} onSave={(a) => { put(a); setEdit(undefined); }} />}
      {del && (
        <ConfirmDialog title={`${del.builtin ? "Remove" : "Delete"} ${del.label}?`}
          sub={del.builtin ? "It goes from the bar. Restore built-in shortcuts brings it back." : "This shortcut is deleted. It cannot be undone."}
          confirm={del.builtin ? "Remove shortcut" : "Delete shortcut"} danger onClose={() => setDel(undefined)}
          onConfirm={() => { save({ ...p, actions: p.actions.filter((x) => x.id !== del.id) }); setDel(undefined); }} />
      )}
    </>
  );
}

const sub = { fontSize: "var(--fs-sm)", color: "var(--muted)" } as const;
const block = { display: "flex", flexDirection: "column", gap: 6 } as const;

/** The icons are one Tab stop, the one in use until focus moves, and the arrows step over them as they are laid out. */
function IconGrid({ icon, onPick }: { icon: string; onPick: (icon: IconName) => void }) {
  const grid = useRovingGrid(LASSO_ICONS.length, { cell: "button", target: "button" });
  const entered = useRef(false);
  useLayoutEffect(() => {
    const stop = entered.current ? grid.active : Math.max(0, LASSO_ICONS.indexOf(icon as IconName));
    grid.props.ref.current?.querySelectorAll("button").forEach((b, i) => { b.tabIndex = i === stop ? 0 : -1; });
  });
  return (
    <div {...grid.props} onFocusIn={(e) => { entered.current = true; grid.props.onFocusIn(e); }} style={{ display: "flex", flexWrap: "wrap", gap: "var(--sp-1)" }}>
      {LASSO_ICONS.map((n) => <IconButton key={n} icon={n} label={`Icon ${n}`} pressed={icon === n} active={icon === n} onClick={() => onPick(n)} />)}
    </div>
  );
}

type ScopeMode = "all" | "apps" | "urls" | "both";
const scopeMode = (a: LassoAction): ScopeMode => (a.scope?.apps?.length ? (a.scope.urls?.length ? "both" : "apps") : a.scope?.urls?.length ? "urls" : "all");

function ShortcutDialog({ start, isNew, onClose, onSave }: { start: LassoAction; isNew: boolean; onClose: () => void; onSave: (a: LassoAction) => void }) {
  const [d, setD] = useState<LassoAction>(start);
  const [mode, setMode] = useState<ScopeMode>(scopeMode(start));
  const [sites, setSites] = useState((start.scope?.urls ?? []).join("\n"));
  const installed = apps.value.filter((a) => a.enabled);
  // Actions with their input schemas come from `GET /actions` (the apps list need not carry them).
  const [actions, setActions] = useState<readonly ActionRow[]>([]);
  useEffect(() => {
    let live = true;
    api.actions().then((list) => { if (live) setActions(list); }, () => {});
    return () => { live = false; };
  }, []);
  const run = d.run;
  const setRun = (r: LassoRun) => setD({ ...d, run: r });
  const setScope = (m: ScopeMode, appIds = d.scope?.apps ?? [], text = sites) => setD(m === "all" ? withScope(d, [], []) : withScope(d, m === "urls" ? [] : appIds, m === "apps" ? [] : parsePatterns(text)));

  // The name it starts with is only a stand-in, so it is selected: typing puts the person's own there.
  const nameBox = useRef<HTMLDivElement>(null);
  useEffect(() => { if (isNew) nameBox.current?.querySelector("input")?.select(); }, []);

  const err = validateAction(d);
  // Which field a message belongs to: ask the model again without that field and see whether the message goes.
  const labelErr = err && validateAction({ ...d, label: "Shortcut" }) !== err ? err : null;
  const scopeErr = err && !labelErr && validateAction({ ...d, scope: undefined }) !== err ? err : null;
  const runErr = err && !labelErr && !scopeErr ? err : null;
  const preview = previewLine(run);
  const pick = (t: string) => setRun(run.kind === "prompt" || run.kind === "url" ? { ...run, template: run.template + t } : run);

  return (
    <Dialog title={isNew ? "Add shortcut" : `Edit ${start.label}`} width={600} onClose={onClose} typed={[d, sites]}
      footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!!err} onClick={() => onSave({ ...d, label: d.label.trim() })}>Save</Button></>}>
      <div ref={nameBox} style={{ display: "contents" }}><Field label="Name" value={d.label} error={labelErr ?? undefined} autoFocus onInput={(v) => setD({ ...d, label: v })} placeholder="Summarise" /></div>

      <fieldset style={{ ...block, margin: 0, border: 0, padding: 0, minWidth: 0 }}>
        <legend class="lbl" style={{ padding: 0 }}>Icon</legend>
        <IconGrid icon={d.icon} onPick={(icon) => setD({ ...d, icon })} />
      </fieldset>

      <div style={block}>
        <div class="lbl" style={{ margin: 0 }}>Works on</div>
        <Segmented kind="choice" label="Works on" items={ON_OPTIONS} value={d.on} onChange={(v) => setD({ ...d, on: v })} />
      </div>

      <div style={block}>
        <Select label="What it does" value={run.kind} options={KIND_OPTIONS} onChange={(k) => setRun(defaultRun(k))} />
      </div>

      {/* What it does asks for other fields: they come in where the others stood, and what is under them makes the room. */}
      <Room shows={run.kind}>
      {(run.kind === "prompt" || run.kind === "url") && (
        <div key={run.kind} style={block}>
          {run.kind === "prompt"
            ? <TextArea label="What to ask" value={run.template} rows={4} maxLength={4000} onInput={(v) => setRun({ ...run, template: v })} />
            : <Field label="Link" value={run.template} mono onInput={(v) => setRun({ ...run, template: v })} placeholder="https://example.com/?q={text}" />}
          <div style={sub}>The selection and its page fill these in:</div>
          <div style={{ display: "flex", gap: "var(--sp-1)", flexWrap: "wrap" }}>
            {PLACEHOLDERS.map((t) => <Button key={t} size="sm" label={`Insert ${t}`} onClick={() => pick(t)}>{t}</Button>)}
          </div>
          {preview !== null && <div style={sub}>With a sample selection: <span class="mono">{preview.length > 160 ? `${preview.slice(0, 159)}…` : preview}</span></div>}
          {run.kind === "url" && <div style={sub}>Only http and https links. The selection is encoded for you.</div>}
          {run.kind === "prompt" && (
            <Select label="Answer" value={run.answer ?? ""} onChange={(v) => setRun({ ...run, answer: v === "" ? undefined : v })}
              options={[{ value: "", label: "Use my default" }, { value: "panel", label: "Next to the selection" }, { value: "agent", label: "In the Agent" }]} />
          )}
        </div>
      )}

      {run.kind === "copy" && <div style={sub}>Copies the selection. Nothing else to set.</div>}

      {run.kind === "intent" && (() => {
        const handlers = handlersFor(apps.value, run.intent);
        return (
          <div style={block}>
            <Select label="Send as" value={run.intent} options={SEND_INTENTS} onChange={(v) => setRun({ kind: "intent", intent: v })} />
            <Select label="Send to" value={run.handler ?? ""} onChange={(v) => setRun({ ...run, handler: v === "" ? undefined : v })}
              options={[{ value: "", label: "Any app that takes it" }, ...handlers.map((h) => ({ value: h.id, label: h.label })),
                ...(run.handler && !handlers.some((h) => h.id === run.handler) ? [{ value: run.handler, label: `${run.handler} (not installed)` }] : [])]} />
            {handlers.length === 0 && <div style={sub}>No installed app takes this yet. The shortcut will say so when used.</div>}
          </div>
        );
      })()}

      {run.kind === "action" && (() => {
        const owner = appOfAction(installed, actions, run.action);
        const pickApp = (id: string) => setRun({ ...run, action: actionsOf(actions, id)[0]?.id ?? "" });
        const choices = actionsOf(actions, owner?.id);
        const hint = inputHint(choices.find((c) => c.id === run.action)?.input);
        return (
          <div style={block}>
            <Select label="App" value={owner?.id ?? ""} onChange={pickApp}
              options={[{ value: "", label: "Choose an app" }, ...installed.filter((a) => actionsOf(actions, a.id).length).map((a) => ({ value: a.id, label: a.manifest.name }))]} />
            <Select label="Action" value={run.action} disabled={!owner} onChange={(v) => setRun({ ...run, action: v })}
              options={[...(owner ? [] : [{ value: run.action, label: run.action ? `${run.action} (not installed)` : "Choose an app first" }]), ...choices.map((c) => ({ value: c.id, label: `${c.title} · ${c.id}` }))]} />
            <TextArea label="Input (JSON)" value={run.input} rows={4} mono maxLength={4000} onInput={(v) => setRun({ ...run, input: v })}
              hint={hint ? `Fields this action takes: ${hint}.` : undefined} />
            <div style={sub}>The selection is placed inside the text safely, so quotes in it cannot break the JSON.</div>
          </div>
        );
      })()}
      </Room>
      {runErr && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-sm)" }}>{runErr}</div>}

      <div style={block}>
        <Select label="Show in" value={mode} onChange={(m) => { setMode(m); setScope(m); }}
          options={[{ value: "all", label: "Everywhere" }, { value: "apps", label: "Only these apps" }, { value: "urls", label: "Only on these sites" }, { value: "both", label: "These apps or these sites" }]} />
        <Room shows={mode === "all" ? "" : mode}>
        {(mode === "apps" || mode === "both") && (
          <fieldset style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)", maxHeight: 160, overflowY: "auto", border: 0, padding: 0, margin: 0, minWidth: 0 }}>
            <legend class="sr-only">Apps</legend>
            {installed.map((a) => (
              <Checkbox key={a.id} label={a.manifest.name} checked={!!d.scope?.apps?.includes(a.id)}
                onChange={(on) => setScope(mode, on ? [...(d.scope?.apps ?? []), a.id] : (d.scope?.apps ?? []).filter((x) => x !== a.id))} />
            ))}
          </fieldset>
        )}
        {(mode === "urls" || mode === "both") && (
          <TextArea label="Sites" value={sites} rows={3} mono placeholder={"github.com\nhttps://docs.example.com/*"} onInput={(v) => { setSites(v); setScope(mode, undefined, v); }}
            hint="One per line. A bare name like github.com matches that site and its subdomains. Anything with a path or https:// is matched against the whole address, and * stands for any text." />
        )}
        </Room>
        {scopeErr && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-sm)" }}>{scopeErr}</div>}
      </div>
    </Dialog>
  );
}
