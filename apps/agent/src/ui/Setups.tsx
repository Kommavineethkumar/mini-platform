// Setups (the Mode menu's last row, ⌘K): the saved choices for one kind of work. One press uses one in this chat; "Save this
// chat's choices" makes one from what the message box has now. Limits and apps sit behind a disclosure in the editor, because
// most setups need neither (docs/dev/SIMPLE_FIRST.md). Loaded on first use, with the app picker bots already have.
import { Button, Empty, ErrorNote, Pill, Sheet, useFieldId } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { useActedSettle } from "./motion";
import { CHAT_MODE_INFO, chatModeOf } from "../core/chat-mode";
import { SETUP_LIMITS, readLimit, type Setup } from "../core/setups";
import { appSetupId } from "../core/harness/app";
import { isOwnId, specOf } from "../core/harness/builtin";
import type { SetupWork } from "../core/harness/types";
import { modelKey } from "../core/tools";
import { availableBotScopes } from "./bot";
import { ScopePicker } from "./bots/ScopePicker";
import { IMODE_INFO, MODE_INFO, displayModelName, modelLabel } from "./Composer";
import type { Controller, UiState } from "./controller";
import { EFFORT_INFO } from "./effort";
import { saveBlob } from "./keepFile";
import { WorkEditor } from "./work/WorkEditor";

/** A setup in one line: only what it sets, in the words the message box uses. */
export function setupWords(x: Setup, s: Pick<UiState, "models" | "actions">): string {
  const model = x.model && s.models.find((m) => modelKey(m) === x.model);
  const families = new Map(availableBotScopes(s.actions, x.apps ?? []).map((f) => [f.id, f.label]));
  // Chat, Work or Vibe where the two settings add up to one, as the Mode button says it.
  const preset = x.mode && chatModeOf(x.interactionMode, x.mode);
  return [
    x.work ? specOf(x.work).about.replace(/\.$/, "") : "",
    x.model ? (model ? modelLabel(model) : `${displayModelName(x.model.split("::").pop() ?? x.model)} (not available now)`) : "",
    x.effort ? `${EFFORT_INFO[x.effort].label} effort` : "",
    preset ? CHAT_MODE_INFO[preset].label : x.interactionMode ? IMODE_INFO[x.interactionMode].label : "",
    !preset && x.mode ? MODE_INFO[x.mode].label : "",
    x.research ? "Research" : "",
    x.maxSteps ? `up to ${x.maxSteps} steps` : "",
    x.costBudgetUsd ? `up to $${x.costBudgetUsd}` : "",
    x.apps?.length ? `changes only ${x.apps.map((a) => families.get(a) ?? a).join(", ")}` : "",
  ].filter(Boolean).join(" · ");
}

function SetupEditor({ c, s, edit, isNew }: { c: Controller; s: UiState; edit: Setup; isNew: boolean }) {
  const id = useFieldId("setup");
  const name = useRef<HTMLInputElement>(null);
  const steps = useRef<HTMLInputElement>(null);
  const cost = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [apps, setApps] = useState<string[]>(edit.apps ?? []);
  const [work, setWork] = useState<SetupWork | undefined>(edit.work);
  const own = isOwnId(edit.id), changed = own && !edit.work?.own;
  const [asking, setAsking] = useState(false);
  const [exportNote, setExportNote] = useState<string>();
  /** A limit that cannot be read: the words, and the box they are about. */
  const [refused, setRefused] = useState<{ box: "steps" | "cost" | "work"; text: string }>();
  const { saving, error } = s.setupsSheet;
  const limited = !!(edit.maxSteps || edit.costBudgetUsd || edit.apps?.length);
  useEffect(() => { name.current?.focus(); }, []);
  const save = () => {
    if (saving || composing.current) return;
    const most = readLimit("steps", steps.current?.value ?? ""), spend = readLimit("cost", cost.current?.value ?? "");
    if (!most.ok) { setRefused({ box: "steps", text: most.message }); steps.current?.focus(); return; }
    if (!spend.ok) { setRefused({ box: "cost", text: spend.message }); cost.current?.focus(); return; }
    // A way of working without its two first words is nothing the Agent could go by.
    if (work && !(specOf(work).about.trim() && specOf(work).method.trim())) { setRefused({ box: "work", text: "Say what it is for and how to work, or take the way of working out." }); return; }
    setRefused(undefined);
    void c.setups.save({ name: name.current?.value ?? "", maxSteps: most.value, costBudgetUsd: spend.value, apps, ...(work ? { work } : edit.work ? { work: null } : {}) });
  };
  const doExport = () => {
    if (saving || !c.setups.exportFile) return;
    const most = readLimit("steps", steps.current?.value ?? ""), spend = readLimit("cost", cost.current?.value ?? "");
    if (!most.ok) { setRefused({ box: "steps", text: most.message }); steps.current?.focus(); return; }
    if (!spend.ok) { setRefused({ box: "cost", text: spend.message }); cost.current?.focus(); return; }
    const snapshot: Setup = {
      ...edit,
      name: (name.current?.value ?? edit.name).trim() || edit.name,
      ...(most.value !== undefined ? { maxSteps: most.value } : { maxSteps: undefined }),
      ...(spend.value !== undefined ? { costBudgetUsd: spend.value } : { costBudgetUsd: undefined }),
      ...(apps.length ? { apps } : { apps: undefined }),
      ...(work ? { work } : { work: undefined }),
    };
    const out = c.setups.exportFile(snapshot);
    if (!out.ok) { setRefused({ box: "work", text: out.message }); setExportNote(undefined); return; }
    setRefused(undefined);
    if (saveBlob(out.name, out.text, "application/json;charset=utf-8")) {
      const leftNote = out.left.length ? ` Left out: ${out.left.join(" ")}` : "";
      setExportNote(`Exported ${out.name}.${leftNote}`);
    } else {
      setRefused({ box: "work", text: "Could not download the setup file." });
    }
  };
  const small = { fontSize: "var(--fs-sm)" };
  const wrong = (box: "steps" | "cost") => (refused?.box === box ? { "aria-invalid": true, "aria-describedby": `${id}-wrong` } : {});
  return (
    <form class="mini-settle-sm" aria-label={isNew ? "New setup" : `Change ${edit.name}`} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", minWidth: 0 }}
      onSubmit={(e) => { e.preventDefault(); save(); }}
      onCompositionStart={() => { composing.current = true; }} onCompositionEnd={() => { composing.current = false; }}>
      <div>
        <label class="lbl" for={id}>Name</label>
        <input ref={name} id={id} class="inp" defaultValue={edit.name} maxLength={SETUP_LIMITS.name} disabled={saving} placeholder="Support replies" autocomplete="off" />
      </div>
      <div style={small}>
        <div class="muted">Uses</div>
        <div>{setupWords({ ...edit, work: undefined, maxSteps: undefined, costBudgetUsd: undefined, apps: undefined }, s) || "What the chat already has"}</div>
        {!isNew && <div style={{ margin: "var(--sp-1) 0 0 calc(var(--sp-2) * -1)" }}><Button size="sm" kind="ghost" disabled={saving} onClick={() => c.setups.takeNow()}>Use this chat's choices instead</Button></div>}
      </div>
      <WorkEditor work={work} onChange={setWork} disabled={!!saving} />
      <details class="ag-fold" open={limited || undefined}>
        <summary>Limits and apps</summary>
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", marginTop: "var(--sp-2)" }}>
          <div style={{ display: "flex", alignItems: "flex-end", gap: "var(--sp-3)" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <label class="lbl" for={`${id}-steps`}>Most steps in one task</label>
              <input ref={steps} id={`${id}-steps`} class="inp" inputMode="numeric" {...wrong("steps")} defaultValue={edit.maxSteps ?? ""} disabled={saving} placeholder={String(c.maxSteps())} autocomplete="off" />
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <label class="lbl" for={`${id}-cost`}>Most to spend on one task (US$)</label>
              <input ref={cost} id={`${id}-cost`} class="inp" inputMode="decimal" {...wrong("cost")} defaultValue={edit.costBudgetUsd ?? ""} disabled={saving} placeholder="As in Settings" autocomplete="off" />
            </div>
          </div>
          <ScopePicker actions={s.actions} scopes={apps} onChange={setApps} />
          <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>It can still read in every app you have allowed.</div>
        </div>
      </details>
      {exportNote && <div class="muted" role="status" style={small}>{exportNote}</div>}
      {(refused || error) && <ErrorNote id={`${id}-wrong`} error={refused?.text || error} />}
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center", flexWrap: "wrap" }}>
        {!isNew && (!own || changed) && (asking
          ? <><span style={small}>{own ? `Go back to Mini's ${edit.name}? Your changes to it go.` : `Delete ${edit.name}?`}</span><Button size="sm" disabled={saving} onClick={() => setAsking(false)}>Keep it</Button><Button size="sm" kind="danger" disabled={saving} onClick={() => void c.setups.remove(edit.id)}>{own ? "Go back" : "Delete"}</Button></>
          : <Button size="sm" kind="ghost" disabled={saving} onClick={() => setAsking(true)}>{own ? "Go back to Mini's…" : "Delete…"}</Button>)}
        {!asking && typeof c.setups.exportFile === "function" && <Button size="sm" kind="ghost" disabled={saving} onClick={doExport}>Export</Button>}
        <span style={{ flex: 1 }} />
        <Button size="sm" disabled={saving} onClick={() => c.setups.cancelEdit()}>Cancel</Button>
        <Button size="sm" kind="primary" type="submit" disabled={saving}>{saving ? "Saving…" : isNew ? "Save and use" : "Save"}</Button>
      </div>
    </form>
  );
}

function SetupImportReview({ c, s, importing }: { c: Controller; s: UiState; importing: NonNullable<UiState["setupsSheet"]["importing"]> }) {
  const id = useFieldId("setup-import");
  const nameRef = useRef<HTMLInputElement>(null);
  const { saving, error } = s.setupsSheet;
  const spec = importing.setup.work ? specOf(importing.setup.work) : undefined;
  useEffect(() => { nameRef.current?.focus(); }, []);
  const submit = (e: Event) => {
    e.preventDefault();
    if (!saving) void c.setups.confirmImport(nameRef.current?.value ?? importing.setup.name);
  };
  return (
    <form class="mini-settle-sm" aria-label="Import Agent setup" onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", minWidth: 0 }}>
      <div style={{ fontWeight: "var(--fw-semibold)" }} role="status">Import this setup?</div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>From {importing.fileName}. Review it first; an imported setup never grants permissions.</div>
      <div>
        <label class="lbl" for={id}>Name</label>
        <input ref={nameRef} id={id} class="inp" defaultValue={importing.setup.name} maxLength={SETUP_LIMITS.name} disabled={saving} autocomplete="off" />
      </div>
      <div style={{ fontSize: "var(--fs-sm)" }}>
        <div class="muted">Summary</div>
        <div>{setupWords({ id: "preview", ...importing.setup }, s) || "Uses your chat’s current choices"}</div>
      </div>
      {spec && (
        <div style={{ fontSize: "var(--fs-sm)", display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
          <div class="muted">How the Agent works</div>
          <pre class="inp" style={{ margin: 0, whiteSpace: "pre-wrap", maxHeight: 160, overflowY: "auto", fontFamily: "inherit" }}>{spec.method}</pre>
          {spec.stages && spec.stages.length > 0 && (
            <div class="muted">Stages: {spec.stages.map((st) => st.label).join(" → ")}</div>
          )}
          {spec.controls && spec.controls.length > 0 && (
            <div class="muted">Controls: {spec.controls.map((ct) => ct.label).join(", ")}</div>
          )}
          {importing.setup.work?.kit && (
            <div class="muted">Board kit: {importing.setup.work.kit.name}</div>
          )}
        </div>
      )}
      {importing.notes.length > 0 && (
        <ul class="muted" style={{ margin: 0, paddingLeft: "var(--sp-4)", fontSize: "var(--fs-sm)" }}>
          {importing.notes.map((n, i) => <li key={i}>{n}</li>)}
        </ul>
      )}
      {error && <ErrorNote error={error} />}
      <div style={{ display: "flex", gap: "var(--sp-2)", justifyContent: "flex-end" }}>
        <Button size="sm" disabled={saving} onClick={() => c.setups.cancelImport()}>Cancel</Button>
        <Button size="sm" kind="primary" type="submit" disabled={saving}>{saving ? "Importing…" : "Import setup"}</Button>
      </div>
    </form>
  );
}

export function SetupsSheet({ c, s }: { c: Controller; s: UiState }) {
  const sheet = s.setupsSheet;
  const running = !!s.session.running;
  // A chat can still hold a setup that was deleted from the list: it is named here, so its limits are never a mystery.
  const used = s.setup;
  const orphan = used && !s.setups.some((x) => x.id === used.id) && !isOwnId(used.id) ? used : undefined;
  const mine = s.setups, minis = (c.setups.all?.() ?? []).filter((x) => !mine.includes(x));
  const picker = useRef<HTMLInputElement>(null);
  // The kit keeps the handler it was first given, so it reads the live state: Escape leaves the editor or import review first.
  const close = () => {
    if (c.state.setupsSheet.importing) c.setups.cancelImport();
    else if (c.state.setupsSheet.edit) c.setups.cancelEdit();
    else c.setups.close();
  };
  // The list and the editor take turns in the sheet: back from the editor, the list settles in as the editor did.
  const body = useRef<HTMLUListElement>(null);
  useActedSettle(body, sheet.edit ? sheet.edit.id || "new" : sheet.importing ? "import" : "list");
  const use = (id: string | undefined) => { void c.setups.choose(id).then((ok) => { if (ok) c.setups.close(); }); };
  const onPickFile = (file: File) => {
    void file.text().then(
      (text) => c.setups.beginImport?.(text, file.name),
      () => c.setups.beginImport?.("", file.name),
    );
  };
  const row = (x: Setup, deleted = false) => {
    const current = s.setup?.id === x.id;
    return (
      <li key={x.id} class="setup-row">
        <div class="setup-text">
          <div style={{ fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>{x.name}{deleted && " (deleted)"}</div>
          <div class="muted" style={{ fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}>{setupWords(x, s)}</div>
        </div>
        <div class="setup-acts">
        {!deleted && <Button size="sm" kind="ghost" label={`Edit ${x.name}`} onClick={() => c.setups.edit(x.id)}>Edit</Button>}
        {current
          ? <><Pill kind="ok">In use</Pill><Button size="sm" label={`Stop using ${x.name}`} disabled={running} onClick={() => use(undefined)}>Stop using</Button></>
          : <Button size="sm" label={`Use ${x.name}`} disabled={running} onClick={() => use(x.id)}>Use</Button>}
        </div>
      </li>
    );
  };
  return (
    <Sheet title="Setups" sub="How the Agent works on one kind of task. A setup stays with the chat you use it in." width={520} onClose={close} label="Setups"
      footer={sheet.edit || sheet.importing ? undefined : <>
        {typeof c.setups.beginImport === "function" && <>
          <input ref={picker} type="file" accept=".mini-setup.json,.json,application/json" hidden aria-hidden="true" tabIndex={-1} onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) onPickFile(file);
          }} />
          <Button size="sm" kind="ghost" disabled={!!sheet.saving} onClick={() => picker.current?.click()}>Import…</Button>
        </>}
        {s.actions.some((a) => a.id === "builder.apps.list.v1") && <Button size="sm" kind="ghost" title="An app of your own that is the Agent's screen for one kind of work" onClick={() => c.setups.makeInBuilder()}>Make one in Builder…</Button>}
        <Button size="sm" kind={s.setups.length ? undefined : "primary"} onClick={() => c.setups.startNew()}>Save this chat's choices…</Button>
      </>}>
      {sheet.importing
        ? <SetupImportReview key={sheet.importing.fileName} c={c} s={s} importing={sheet.importing} />
        : sheet.edit
        ? <SetupEditor key={sheet.edit.id || "new"} c={c} s={s} edit={sheet.edit} isNew={!!sheet.isNew} />
        : <>
          {sheet.notice && <div class="muted" role="status" style={{ fontSize: "var(--fs-sm)" }}>{sheet.notice}</div>}
          {sheet.error && <ErrorNote error={sheet.error} />}
          {running && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>You can change this when the task finishes.</div>}
          {(mine.length > 0 || orphan) && <ul ref={body} class="setup-list">{orphan && row(orphan, true)}{mine.map((x) => row(x))}</ul>}
          {(sheet.offers ?? []).flatMap((o) => {
            const has = mine.find((x) => x.id === appSetupId(o.app)), x = o.setup, bad = "error" in x ? x.error : undefined;
            if (has && (bad || JSON.stringify(has.work) === JSON.stringify((x as Setup).work))) return [];
            const name = bad ? o.name : (x as Setup).name;
            return [(
              <div key={o.app} class="setup-row setup-offer">
                <div class="setup-text">
                  <div style={{ fontWeight: "var(--fw-semibold)", overflowWrap: "anywhere" }}>{name}</div>
                  <div class="muted" style={{ fontSize: "var(--fs-sm)", overflowWrap: "anywhere" }}>{bad ? `From ${o.name}. It cannot be used. ${bad}` : has ? `${o.name} has new words for it.` : `${setupWords(x as Setup, s)}. ${o.name} sees what the Agent does there and can fill in its boxes.`}</div>
                </div>
                {!bad && <div class="setup-acts"><Button size="sm" disabled={!!sheet.saving} label={has ? `Take the new words of ${name}` : `Add ${name}`} onClick={() => void c.setups.add(o.app)}>{has ? "Update" : "Add"}</Button></div>}
              </div>
            )];
          })}
          {minis.length > 0 && <>
            {(mine.length > 0 || orphan || !!sheet.offers?.length) && <h3 class="setup-group">From Mini</h3>}
            <ul class="setup-list">{minis.map((x) => row(x))}</ul>
          </>}
          {!mine.length && !orphan && !minis.length && <Empty icon="gear" title="No setups yet" sub="Choose a model, effort and mode in the message box, then save them here to use them again in one press." />}
        </>}
    </Sheet>
  );
}
