// The admin's board settings: fields, columns and card fields, with a live preview of a card. Saved at the level the admin picks.
import { useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { newerValues } from "@mini/types/newerValues";
import { AskLeave, Button, Checkbox, Dialog, EmptyPanel, ErrorNote, Icon, IconButton, MenuItem, MenuSep, NumberField, Pill, Popover, Select, Sheet, useListMotion } from "@mini/kit";
import { FIELD_TYPES, NEW_ID, OPTION_COLORS, cardFieldDefs, cleanSetup, colorHue, explain, fieldTypeIcon, fieldTypeLabel, moveEntry, sampleValue, setupProblems, slugId, templateName, visibleFields } from "./core";
import type { BoardData, Column, FieldDef, FieldOption, FieldType, SettingsLevel } from "./core";
import type { BoardApi } from "./portal";
import { CardField } from "./fields";
import { focusOnMount } from "./parts";
import { useFocusAfter } from "./keepPlace";
import { SaveTemplateDialog, TemplatePicker, defaultLevel, levelChoices, targetOf } from "./Templates";

const SOURCE_WORDS: Record<string, string> = {
  default: "the built-in default",
  org: "the organisation's default",
  workspace: "this workspace's setup",
  project: "this project's own setup",
};

const LEVELS = ["default", "org", "workspace", "project"];
const SETUP_WORDS = { columns: "Columns", fields: "Fields", cardFields: "Card fields", reviewWorkflow: "The review workflow" };
type SetupKey = keyof typeof SETUP_WORDS;
const SETUP_KEYS = Object.keys(SETUP_WORDS) as SetupKey[];

/** The dot each column wears on the board: by its place, and green for the last one, where finished work goes. */
const COLUMN_HUES = ["var(--faint)", "var(--progress)", "var(--private)", "var(--agent)", "var(--warn)"];
const columnHue = (i: number, count: number) => i === count - 1 ? "var(--ok)" : COLUMN_HUES[i % COLUMN_HUES.length];

export function BoardSettings({ api, data, today, onClose, onSaved }: { api: BoardApi; data: BoardData; today: string; onClose: () => void; onSaved: () => void }) {
  const { board, can } = data;
  const choices = levelChoices(board, can);
  const [level, paintLevel] = useState<SettingsLevel>(() => defaultLevel(board, can, board.sources?.fields));
  const selectedLevel = useRef(level);
  const levelAllowed = choices.some(choice => choice.value === level);
  const [columns, paintColumns] = useState<Column[]>(board.columns);
  const latestColumns = useRef(columns);
  const columnComposition = useRef<string>();
  const [composingColumn, paintColumnComposition] = useState<string>();
  const setColumnComposition = (id?: string) => {
    columnComposition.current = id;
    paintColumnComposition(id);
  };
  const [reviewEnabled, setReviewEnabled] = useState(!!board.reviewWorkflow);
  const [exactReviewDraft, setExactReviewDraft] = useState<boolean>();
  // What a save is made from: the setup as this sheet opened, or a teammate's newer one once the person has been shown it.
  const [originalRule, setOriginalRule] = useState(board.reviewWorkflow);
  const reviewRevision = originalRule?.revision ?? "none";
  const [reviewColumn, setReviewColumn] = useState(board.reviewWorkflow?.reviewColumn ?? "");
  const [doneColumn, setDoneColumn] = useState(board.reviewWorkflow?.doneColumn ?? "");
  const [reviewerId, setReviewerId] = useState(board.reviewWorkflow?.reviewerId ?? "");
  const [fields, paintFields] = useState<FieldDef[]>(board.fields ?? []);
  const latestFields = useRef(fields);
  const [cardFields, paintCardFields] = useState<string[]>(board.cardFields ?? []);
  const latestCardFields = useRef(cardFields);
  const setupOf = (b: Pick<BoardData["board"], "columns" | "fields" | "cardFields">) => cleanSetup({ columns: b.columns, fields: b.fields ?? [], cardFields: b.cardFields ?? [] });
  const [originalSetup, setOriginalSetup] = useState(() => setupOf(board));
  // A teammate's newer setup as it was last shown, and what the board had then: the portal says it before the board has read it.
  const [met, setMet] = useState<Partial<Record<SetupKey, { from: string; now: unknown }>>>({});
  const [newer, setNewer] = useState<SetupKey[]>([]);
  const onBoard = { ...setupOf(board), reviewWorkflow: board.reviewWorkflow ?? null };
  const latest = <K extends SetupKey>(key: K) => { const m = met[key]; /* A setting the board lacks is undefined, as `m` is. */ return (m && m.from === JSON.stringify(onBoard[key]) ? m.now : onBoard[key]) as (typeof onBoard)[K]; };
  const [editing, setEditing] = useState<{ index: number; def: FieldDef } | null>(null);
  const [picking, setPicking] = useState(false);
  const [saveTpl, setSaveTpl] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [discard, showDiscard] = useState<symbol>();
  const discardReview = useRef<symbol>();
  const setDiscard = (review?: symbol) => {
    discardReview.current = review;
    showDiscard(review);
  };
  const savingNow = useRef(false);
  const closed = useRef(false);
  const setColumns = (change: (current: Column[]) => Column[]) => {
    if (closed.current || savingNow.current) return;
    latestColumns.current = change(latestColumns.current);
    if (columnComposition.current !== undefined && !latestColumns.current.some(c => c.id === columnComposition.current)) {
      setColumnComposition();
    }
    paintColumns(latestColumns.current);
  };
  const setFields = (change: (current: FieldDef[]) => FieldDef[]) => {
    if (closed.current || savingNow.current) return;
    latestFields.current = change(latestFields.current);
    paintFields(latestFields.current);
  };
  const setCardFields = (change: (current: string[]) => string[]) => {
    if (closed.current || savingNow.current) return;
    latestCardFields.current = change(latestCardFields.current);
    paintCardFields(latestCardFields.current);
  };
  const setLevel = (next: SettingsLevel) => {
    if (closed.current || savingNow.current) return;
    selectedLevel.current = next;
    paintLevel(next);
  };
  const leave = () => {
    if (closed.current) return;
    closed.current = true;
    onClose();
  };

  const draft = { columns, fields, cardFields };
  const problems = useMemo(() => setupProblems(draft), [columns, fields, cardFields]);
  const hasProjectReview = !!board.project && !board.personal;
  const hasReviewSetting = level === "project" && hasProjectReview;
  const supportsExactReview = board.exactReviewVersion === 1;
  const savedExactReview = board.reviewWorkflow?.requireExactReview === true;
  const exactReviewChanged = reviewEnabled && supportsExactReview && exactReviewDraft !== undefined && exactReviewDraft !== savedExactReview;
  const draftRule = reviewEnabled ? { reviewColumn, doneColumn, reviewerId } : undefined;
  const sameRule = (a: typeof draftRule | null, b: typeof draftRule | null) => a?.reviewColumn === b?.reviewColumn &&
    a?.doneColumn === b?.doneColumn && a?.reviewerId === b?.reviewerId && !!a === !!b;
  const projectReviewDirty = hasProjectReview && (exactReviewChanged ||
    (!sameRule(draftRule, originalRule) && !sameRule(draftRule, board.reviewWorkflow)));
  const ruleChanged = hasReviewSetting && projectReviewDirty;
  const hiddenReviewDraft = !hasReviewSetting && projectReviewDirty;
  const latestRule = latest("reviewWorkflow");
  const ruleConflict = ruleChanged && (!sameRule(originalRule, latestRule) || originalRule?.revision !== latestRule?.revision);
  const effectiveRule = ruleChanged ? draftRule : board.reviewWorkflow;
  const reviewInvalid = hasReviewSetting && !!effectiveRule && (effectiveRule.reviewColumn === effectiveRule.doneColumn ||
    !columns.some((c) => c.id === effectiveRule.reviewColumn) || !columns.some((c) => c.id === effectiveRule.doneColumn) || !effectiveRule.reviewerId);
  const clean = cleanSetup(draft);
  const latestSetup = { columns: latest("columns"), fields: latest("fields"), cardFields: latest("cardFields") };
  const setupKeys = ["columns", "fields", "cardFields"] as const;
  const different = (a: unknown, b: unknown) => JSON.stringify(a) !== JSON.stringify(b);
  const changes = setupKeys.filter(key => different(clean[key], originalSetup[key]) && different(clean[key], latestSetup[key]));
  const dirty = projectReviewDirty || changes.length > 0;
  const tasksIn = (id: string) => data.tasks.filter((t) => t.column === id).length;
  // Each field and column row has one More button; its menu holds the move, hide and remove actions.
  const [rowMenu, setRowMenu] = useState<{ kind: "field" | "column"; id: string; x: number; y: number } | null>(null);
  const openRowMenu = (e: MouseEvent, kind: "field" | "column", id: string) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setRowMenu((m) => m?.kind === kind && m.id === id ? null : { kind, id, x: Math.max(8, r.right - 220), y: r.bottom + 4 });
  };
  const closeRowMenu = () => setRowMenu(null);
  const [placed, setPlaced] = useState("");
  const sayPlace = (name: string, place: number, of: number) => setPlaced(`${name} is ${place} of ${of} now.`);
  // Remove takes the row's own menu button with it: the keyboard goes to the next row's.
  const focusAfter = useFocusAfter();
  const rowLists = { column: useRef<HTMLUListElement>(null), field: useRef<HTMLUListElement>(null) };
  const focusRow = (kind: "field" | "column", i: number) => focusAfter(() => {
    const rows = [...(rowLists[kind].current?.querySelectorAll<HTMLElement>('button[aria-haspopup="menu"]') ?? [])];
    return rows[Math.min(i, rows.length - 1)] ?? rowLists[kind].current?.closest("section")?.querySelector<HTMLElement>(".bs-title button");
  });
  const reviewNeedsAttention = hasReviewSetting && (reviewEnabled || ruleChanged || exactReviewChanged || reviewInvalid);

  // An older footer must not save or discard a layout that is still repainting.
  const layoutCurrent = () => columns === latestColumns.current && fields === latestFields.current && cardFields === latestCardFields.current;
  const save = async () => {
    if (closed.current || columnComposition.current !== undefined || !layoutCurrent() || !levelAllowed || selectedLevel.current !== level || discardReview.current || hiddenReviewDraft ||
        !dirty || problems.length || reviewInvalid || savingNow.current) return;
    const moved: Partial<Record<SetupKey, unknown>> = ruleConflict ? { reviewWorkflow: latestRule } : {};
    for (const key of changes) if (different(originalSetup[key], latestSetup[key])) moved[key] = latestSetup[key];
    if (Object.keys(moved).length) { showNewer(moved); return; }
    savingNow.current = true;
    setSaving(true); setError(null);
    try {
      // Write only sections edited here; untouched settings can keep following the level above or a teammate's newer save.
      const values: Record<string, unknown> = { onboarded: true };
      for (const key of changes) values[key] = clean[key];
      if (ruleChanged) {
        values.reviewWorkflow = reviewEnabled ? {
          reviewColumn, doneColumn, reviewerId,
          ...(exactReviewChanged ? { requireExactReview: exactReviewDraft, expectedRevision: reviewRevision } : {}),
        } : null;
        if (reviewEnabled) values.columns = changes.includes("columns") ? clean.columns : latestSetup.columns;
      }
      // The screen shows what the board follows. Saved for a level above where that was set, nothing here says what that level had.
      const base: Record<string, unknown> = {};
      for (const key of SETUP_KEYS) {
        if (!(key in values) || LEVELS.indexOf(board.sources?.[key] ?? "default") > LEVELS.indexOf(level)) continue;
        base[key] = key === "reviewWorkflow" ? originalRule ?? null : changes.includes(key) ? originalSetup[key] : latestSetup[key];
      }
      await api.putConfig(targetOf(board, level), values, base);
      mini.ui.toast("Board settings saved");
      onSaved();
      leave();
    } catch (e) {
      const now = newerValues(e);
      if (now) showNewer(now); else setError(explain(e));
      setSaving(false);
    } finally { savingNow.current = false; }
  };
  /** A teammate saved these first. The draft stays, theirs is shown, and the next save is made from theirs. */
  const showNewer = (now: Partial<Record<SetupKey, unknown>>) => {
    setError(null);
    const keys = SETUP_KEYS.filter(key => key in now);
    setNewer(keys);
    setMet(was => ({ ...was, ...Object.fromEntries(keys.map(key => [key, { from: JSON.stringify(onBoard[key]), now: now[key] }])) }));
    setOriginalSetup(was => ({ ...was, ...Object.fromEntries(keys.filter(key => key !== "reviewWorkflow").map(key => [key, now[key]])) }));
    if (keys.includes("reviewWorkflow")) setOriginalRule((now.reviewWorkflow ?? undefined) as typeof originalRule);
  };
  const newerWords = (key: SetupKey, now: unknown): string => {
    if (key === "reviewWorkflow") {
      const rule = now as BoardData["board"]["reviewWorkflow"];
      const column = (id: string) => [...originalSetup.columns, ...columns].find(c => c.id === id)?.name ?? "another column";
      return rule ? `${data.people.find(p => p.id === rule.reviewerId)?.name ?? "Another teammate"} reviews, from ${column(rule.reviewColumn)} to ${column(rule.doneColumn)}` : "no review";
    }
    const names = (Array.isArray(now) ? now : []).map(v => typeof v === "string" ? [...originalSetup.fields, ...fields].find(f => f.id === v)?.name ?? v : String((v as { name?: unknown })?.name ?? ""));
    return names.join(", ") || "none";
  };
  const close = () => {
    if (closed.current || savingNow.current || !layoutCurrent()) return;
    if (discardReview.current) setDiscard();
    else if (dirty) setDiscard(Symbol());
    else leave();
  };

  // A column or field that is added, removed or moved by its menu goes where the eye can follow.
  const { column: columnList, field: fieldList } = rowLists;
  useListMotion(columnList, columns.map((c) => c.id));
  useListMotion(fieldList, fields.map((f) => f.id));
  const setColumn = (id: string, name: string) => setColumns((cs) => cs.map((c) => (c.id === id ? { ...c, name } : c)));
  const addColumn = () => setColumns((cs) => [...cs, { id: slugId("New column", cs.map((c) => c.id), "column"), name: "" }]);
  const removeField = (i: number) => {
    const gone = fields[i];
    setFields((fs) => fs.filter((_, k) => k !== i));
    setCardFields((c) => c.filter((id) => id !== gone.id));
  };

  // preview: the first task-like card with the chosen card fields
  const previewDefs = cardFieldDefs({ fields: cleanSetup(draft).fields, cardFields: cleanSetup(draft).cardFields });

  return (
    <>
      <Sheet label="Board settings" width={580} onClose={close}
        title="Board settings"
        sub={<>This board uses {SOURCE_WORDS[board.sources?.fields ?? "default"] ?? "its setup"}.{board.template ? ` Last template: ${templateName(board.template)}.` : ""}</>}
        footer={discard ? (
          <AskLeave question="Discard your changes?" stay="Keep editing" leave="Discard"
            onStay={() => { if (discardReview.current === discard) setDiscard(); }} onLeave={() => { if (discardReview.current === discard) leave(); }} />
        ) : (
          <>
            {can.levels?.org && <Button kind="ghost" icon="layers" onClick={() => setSaveTpl(true)} disabled={dirty}>Save as template</Button>}
            <span class="grow" />
            <Button onClick={close} disabled={saving}>{dirty ? "Cancel" : "Close"}</Button>
            <Button kind="primary" onClick={() => void save()} disabled={composingColumn !== undefined || !levelAllowed || !dirty || hiddenReviewDraft || problems.length > 0 || reviewInvalid || saving}>{saving ? "Saving…" : "Save"}</Button>
          </>
        )}>
        <fieldset class="bs" disabled={saving} aria-busy={saving} style={{ border: 0, margin: 0, padding: 0, minInlineSize: 0 }}>
          <section class="bs-sec">
            <div class="bs-row">
              <div class="grow">
                <h3 class="bs-h">Save changes for</h3>
                <div class="muted">{!levelAllowed
                  ? (choices.length ? "You can no longer save at the previous scope. Choose where to save this draft." : "You no longer have permission to save these settings.")
                  : level === "org" ? "Every board that has no setup of its own follows this." : level === "workspace" ? "Every board in the workspace that has no setup of its own follows this." : "Only this project's board."}</div>
              </div>
              {choices.length > 1 || !levelAllowed
                ? <Select<SettingsLevel | ""> ariaLabel="Save changes for" value={levelAllowed ? level : ""}
                    onChange={value => { if (value) setLevel(value); }} disabled={!choices.length}
                    options={levelAllowed ? choices : [{ value: "", label: "Choose where to save" }, ...choices]} width={250} />
                : null}
            </div>
            {hiddenReviewDraft && <p class="hint" role="status">{choices.some(choice => choice.value === "project")
              ? "Return to the project to review its unsaved workflow changes before saving here."
              : "Your project review changes are still unsaved, but the project is no longer available as a save target."}</p>}
          </section>

          <section class="bs-sec">
            <div class="bs-title"><h3 class="bs-h">Columns</h3><span class="muted">{columns.length} of 8</span><span class="grow" /><Button size="sm" icon="plus" onClick={addColumn} disabled={columns.length >= 8}>Add column</Button></div>
            <div class="muted">A task's status is its column. A column with tasks in it cannot be removed until they are moved.</div>
            <ul ref={columnList} class="bs-list">
              {columns.map((c, i) => {
                const n = tasksIn(c.id);
                return (
                  <li key={c.id} data-flip-key={c.id}>
                    <span class="col-dot" aria-hidden="true" style={{ "--hue": columnHue(i, columns.length) } as never} />
                    <input class="inp bs-in" value={c.name} aria-label={`Column ${i + 1} name`} maxLength={40} placeholder="Column name" ref={!c.name ? focusOnMount : undefined}
                      onInput={(e) => setColumn(c.id, e.currentTarget.value)}
                      onCompositionStart={() => {
                        if (!closed.current && !savingNow.current) setColumnComposition(c.id);
                      }}
                      onCompositionEnd={(e) => {
                        if (columnComposition.current !== c.id) return;
                        setColumn(c.id, e.currentTarget.value);
                        setColumnComposition();
                      }} />
                    {n > 0 && <span class="muted num" title={`${n} ${n === 1 ? "task" : "tasks"} on this board`}>{n}</span>}
                    <IconButton icon="more" size={14} label={`More for ${c.name || "column"}`} haspopup="menu" expanded={rowMenu?.kind === "column" && rowMenu.id === c.id}
                      onClick={(e) => openRowMenu(e, "column", c.id)} />
                  </li>
                );
              })}
            </ul>
          </section>

          <section class="bs-sec">
            <div class="bs-title"><h3 class="bs-h">Fields</h3><span class="muted">{fields.length} of 30</span><span class="grow" /><Button size="sm" icon="plus" onClick={() => setEditing({ index: -1, def: { id: "", name: "", type: "text" } })} disabled={fields.length >= 30}>Add field</Button></div>
            <div class="muted">Title, status, assignee and due date are always there. These come on top, and each task keeps its own values.</div>
            {fields.length === 0 && <EmptyPanel size="inline" icon={null} class="tb-flush" title="No custom fields yet" />}
            <ul ref={fieldList} class="bs-list">
              {fields.map((f, i) => (
                <li key={f.id} data-flip-key={f.id} class={f.hidden ? "off" : ""}>
                  <span class="bs-ico"><Icon name={fieldTypeIcon(f.type)} size={14} /></span>
                  <button type="button" class="bs-name" onClick={() => setEditing({ index: i, def: structuredClone(f) })} aria-label={`Edit ${f.name || "field"}`} aria-describedby={`bs-f-${f.id}`}>
                    <span class="n">{f.name || "Untitled field"}</span>
                    <span class="m" id={`bs-f-${f.id}`}>{fieldTypeLabel(f.type)}{f.type === "select" || f.type === "multiselect" ? ` · ${(f.options ?? []).length} options` : ""}{f.required ? " · Required" : ""}{f.hidden ? " · Hidden" : ""}</span>
                  </button>
                  {(f.type === "select" || f.type === "multiselect") && <span class="bs-dots" aria-hidden="true">{(f.options ?? []).slice(0, 6).map((o) => <i key={o.id} style={{ background: colorHue(o.color) }} />)}</span>}
                  <IconButton icon="more" size={14} label={`More for ${f.name || "field"}`} haspopup="menu" expanded={rowMenu?.kind === "field" && rowMenu.id === f.id}
                    onClick={(e) => openRowMenu(e, "field", f.id)} />
                </li>
              ))}
            </ul>
            {fields.length > 0 && <div class="hint">Hiding or removing a field keeps what people entered. It comes back if you show or add the field again.</div>}
          </section>

          <section class="bs-sec">
            <div class="bs-title"><h3 class="bs-h">Shown on cards</h3></div>
            {/* biome-ignore lint/a11y/useSemanticElements: the title above already names it on the page */}
            <div class="bs-card-pick" role="group" aria-label="Shown on cards">
              {[0, 1].map((slot) => (
                <Select<string> key={slot} label={slot === 0 ? "First" : "Second"} value={cardFields[slot] ?? ""} width={200}
                  onChange={(v) => setCardFields((c) => { const next = c.slice(0, 2); next[slot] = v; return next.filter(Boolean).filter((x, k, a) => a.indexOf(x) === k); })}
                  options={[{ value: "", label: "Nothing" }, ...visibleFields(fields).map((f) => ({ value: f.id, label: f.name || "Untitled field" }))]} />
              ))}
            </div>
          </section>

          <section class="bs-sec" aria-label="Preview">
            <h3 class="bs-h">Preview</h3>
            <div class="bs-prev">
              <div class="bs-prev-cols">{columns.slice(0, 5).map((c) => <span key={c.id}>{c.name || "Untitled"}</span>)}{columns.length > 5 && <span>+{columns.length - 5}</span>}</div>
              <div class="task prev" aria-hidden="true">
                <span class="t-title">Example task</span>
                {previewDefs.length > 0 && <span class="t-cf">{previewDefs.map((d) => <CardField key={d.id} def={d} value={sampleValue(d, today)} people={[]} today={today} />)}</span>}
                <span class="t-meta"><span class="no-assignee" style={{ width: 20, height: 20 }} /><span class="who">Unassigned</span></span>
              </div>
            </div>
          </section>

          {hasReviewSetting && <details class="set-disc bs-sec" open={reviewNeedsAttention || undefined}>
            <summary>Review before Done</summary>
            <section class="bs-sec" aria-label="Review workflow">
              <h3 class="bs-h">Review workflow</h3>
              <div class="muted">A designated reviewer can mark tasks done after they enter the review column. The columns are saved for this project.</div>
              <Checkbox checked={reviewEnabled} onChange={setReviewEnabled} label="Require review before Done" />
              {reviewEnabled && <>
                <Select label="Review column" value={reviewColumn} onChange={setReviewColumn} options={[{ value: "", label: "Choose a column" }, ...columns.map((c) => ({ value: c.id, label: c.name }))]} />
                <Select label="Done column" value={doneColumn} onChange={setDoneColumn} options={[{ value: "", label: "Choose a column" }, ...columns.map((c) => ({ value: c.id, label: c.name }))]} />
                <Select label="Reviewer" value={reviewerId} onChange={setReviewerId} options={[{ value: "", label: "Choose a teammate" }, ...data.people.map((p) => ({ value: p.id, label: `${p.name} · ${p.email}` }))]} />
                {supportsExactReview && <Checkbox checked={exactReviewDraft ?? savedExactReview} disabled={saving} onChange={setExactReviewDraft}
                  label="Require review of the exact task version"
                  sub="If the task changes during review, it stays in Review. Older Mini versions cannot mark it Done on this project." />}
              </>}
            </section>
          </details>}

          <section class="bs-sec">
            <div class="bs-row">
              <div class="grow"><h3 class="bs-h">Start from a template</h3><div class="muted">Replaces the columns and fields above. Tasks are kept.</div></div>
              <Button size="sm" icon="layers" onClick={() => setPicking(true)} disabled={dirty || (hasReviewSetting && reviewEnabled)}>Templates…</Button>
            </div>
            {dirty && <div class="hint">Save or cancel your edits to use templates.</div>}
          </section>

          {problems.length > 0 && <ul class="bs-problems" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          <ErrorNote error={error} />
          {newer.length > 0 && <div class="bs-problems" role="alert">
            {newer.map(key => <div key={key}>{SETUP_WORDS[key]} changed since you opened settings. Now: <b>{newerWords(key, met[key]?.now)}</b></div>)}
            <div>Nothing was saved, and your draft is still here. Save again to use it instead.</div>
          </div>}
        </fieldset>
        {/* Move up and Move down give the keyboard back to the row's button, and where the row went was not said. */}
        <span class="sr-only" role="status">{placed}</span>
        {rowMenu && (() => {
          if (rowMenu.kind === "field") {
            const i = fields.findIndex((f) => f.id === rowMenu.id);
            const f = fields[i];
            if (!f) return null;
            return (
              <Popover x={rowMenu.x} y={rowMenu.y} width={220} label={`${f.name || "Field"} actions`} onClose={closeRowMenu}>
                <MenuItem icon="up" disabled={saving || i === 0} onClick={() => { closeRowMenu(); setFields((fs) => moveEntry(fs, i, -1)); sayPlace(f.name || "Field", i, fields.length); }}>Move up</MenuItem>
                <MenuItem icon="down" disabled={saving || i === fields.length - 1} onClick={() => { closeRowMenu(); setFields((fs) => moveEntry(fs, i, 1)); sayPlace(f.name || "Field", i + 2, fields.length); }}>Move down</MenuItem>
                <MenuItem icon={f.hidden ? "eye" : "eyeoff"} disabled={saving}
                  onClick={() => { closeRowMenu(); setFields((fs) => fs.map((x, k) => (k === i ? { ...x, hidden: !x.hidden } : x))); }}>{f.hidden ? "Show again" : "Hide on cards and sheet"}</MenuItem>
                <MenuSep />
                <MenuItem icon="trash" danger disabled={saving} onClick={() => { closeRowMenu(); removeField(i); focusRow("field", i); }}>Remove field</MenuItem>
              </Popover>
            );
          }
          const i = columns.findIndex((c) => c.id === rowMenu.id);
          const c = columns[i];
          if (!c) return null;
          const n = tasksIn(c.id);
          return (
            <Popover x={rowMenu.x} y={rowMenu.y} width={220} label={`${c.name || "Column"} actions`} onClose={closeRowMenu}>
              <MenuItem icon="up" disabled={saving || i === 0} onClick={() => { closeRowMenu(); setColumns((cs) => moveEntry(cs, i, -1)); sayPlace(c.name || "Column", i, columns.length); }}>Move up</MenuItem>
              <MenuItem icon="down" disabled={saving || i === columns.length - 1} onClick={() => { closeRowMenu(); setColumns((cs) => moveEntry(cs, i, 1)); sayPlace(c.name || "Column", i + 2, columns.length); }}>Move down</MenuItem>
              <MenuSep />
              <MenuItem icon="trash" danger disabled={saving || columns.length <= 1 || n > 0} sub={n > 0 ? n === 1 ? "Move its task out first" : `Move its ${n} tasks out first` : undefined}
                onClick={() => { closeRowMenu(); setColumns((cs) => cs.filter((_, k) => k !== i)); focusRow("column", i); }}>Remove column</MenuItem>
            </Popover>
          );
        })()}
      </Sheet>

      {editing && (
        <FieldEditor def={editing.def} isNew={editing.index < 0} others={fields.filter((_, k) => k !== editing.index)}
          onCancel={() => setEditing(null)}
          onDone={(d) => {
            const def = editing.index < 0 ? { ...d, id: slugId(d.name, fields.map((f) => f.id), "field") } : d;
            setFields((fs) => (editing.index < 0 ? [...fs, def] : fs.map((f, k) => (k === editing.index ? def : f))));
            if (editing.index < 0 && cardFields.length < 2 && (def.type === "select" || def.type === "multiselect")) setCardFields((c) => [...c, def.id]);
            setEditing(null);
          }} />
      )}
      {picking && (
        <Dialog title="Start from a template" sub="Replaces the board's columns and fields at the level you choose. Tasks and their values are kept." width={760} onClose={() => setPicking(false)}>
          <TemplatePicker api={api} board={board} can={can} onApplied={() => { setPicking(false); onSaved(); onClose(); }} />
        </Dialog>
      )}
      {saveTpl && <SaveTemplateDialog api={api} board={board} onClose={() => setSaveTpl(false)} />}
    </>
  );
}

// ---------------------------------------------------------------- one field

function FieldEditor({ def, isNew, others, onCancel, onDone }: { def: FieldDef; isNew: boolean; others: FieldDef[]; onCancel: () => void; onDone: (d: FieldDef) => void }) {
  const [d, setD] = useState<FieldDef>(def);
  const latest = useRef(def);
  const [dismissHint, setDismissHint] = useState(false);
  const composing = useRef(false);
  const [isComposing, setIsComposing] = useState(false);
  const retired = useRef(false);
  const cancel = () => {
    if (retired.current) return;
    retired.current = true;
    onCancel();
  };
  const set = (p: Partial<FieldDef>) => {
    if (retired.current) return;
    latest.current = { ...latest.current, ...p };
    setD(latest.current);
  };
  const textEvents = (edit: (value: string) => void) => ({
    onInput: (e: { currentTarget: HTMLInputElement }) => edit(e.currentTarget.value),
    onCompositionStart: () => { composing.current = true; setIsComposing(true); },
    onCompositionEnd: (e: { currentTarget: HTMLInputElement }) => {
      composing.current = false; setIsComposing(false); edit(e.currentTarget.value);
    },
  });
  const dismiss = () => {
    if (retired.current || composing.current) return;
    const values = (field: FieldDef) => JSON.stringify([field.name, field.type, field.description ?? "",
      !!field.required, !!field.hidden, field.options ?? [], field.min, field.max]);
    if (values(latest.current) !== values(def)) setDismissHint(true);
    else cancel();
  };
  const hasOptions = d.type === "select" || d.type === "multiselect";
  const options = d.options ?? [];
  const optionList = useRef<HTMLUListElement>(null);
  useListMotion(optionList, hasOptions ? options.map((o) => o.id) : []);
  const setOption = (i: number, p: Partial<FieldOption>) => set({ options: options.map((o, k) => (k === i ? { ...o, ...p } : o)) });
  const addOption = () => set({ options: [...options, { id: `${NEW_ID}${options.length}_${Date.now() % 100000}`, label: "", color: OPTION_COLORS[(options.length % (OPTION_COLORS.length - 1)) + 1].id }] });
  const validate = (field: FieldDef) => {
    const name = field.name.trim();
    const folded = name.toLowerCase();
    const clash = others.some(other => other.name.trim().toLowerCase() === folded);
    const reserved = ["title", "status", "column", "assignee", "due", "labels", "notes"].includes(folded);
    const nameError = !name ? undefined : clash ? "Another field has this name." : reserved ? `"${name}" is already built in.` : undefined;
    const bad = field.min !== undefined && field.max !== undefined && field.min > field.max;
    return { name, nameError, bad, ok: !!name && !nameError && !bad };
  };
  const { nameError, bad, ok } = validate(d);
  const list = optionList;
  const focusAfter = useFocusAfter();
  const button = (i: number, label: RegExp) => [...(list.current?.children[i]?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? [])].find((b) => label.test(b.getAttribute("aria-label") ?? ""));
  const moveOption = (i: number, by: 1 | -1) => {
    set({ options: moveEntry(options, i, by) });
    // The same arrow again, or the other one at the end of the list, where this one is off.
    const up = /^Move .* up$/, down = /^Move .* down$/;
    focusAfter(() => button(i + by, by < 0 ? up : down) ?? button(i + by, by < 0 ? down : up));
  };
  const removeOption = (i: number) => {
    set({ options: options.filter((_, k) => k !== i) });
    focusAfter(() => button(Math.min(i, options.length - 2), /^Remove /) ?? list.current?.parentElement?.querySelector<HTMLElement>(".row-gap button"));
  };
  const typeChanged = !isNew && d.type !== def.type;
  const done = () => {
    if (retired.current || composing.current) return;
    const field = latest.current;
    const checked = validate(field);
    if (!checked.ok) return;
    retired.current = true;
    onDone({ ...field, name: checked.name });
  };

  return (
    <Dialog title={isNew ? "Add a field" : `Edit ${def.name || "field"}`} width={500} onClose={dismiss}
      footer={<><Button onClick={cancel}>Cancel</Button><Button kind="primary" disabled={!ok || isComposing} onClick={done}>{isNew ? "Add field" : "Done"}</Button></>}>
      <div>
        <label class="lbl" for="fe-name">Name</label>
        <input id="fe-name" class="inp" value={d.name} maxLength={40} ref={focusOnMount} placeholder="e.g. Priority" aria-invalid={!!nameError} aria-describedby={nameError ? "fe-name-bad" : undefined} {...textEvents(name => set({ name }))} />
        {nameError && <div id="fe-name-bad" class="hint err" role="alert">{nameError}</div>}
      </div>
      <div>
        <div class="lbl" id="fe-type-l">Type</div>
        <div class="types" role="radiogroup" aria-labelledby="fe-type-l" onKeyDown={(event) => {
          if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented) return;
          const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1
            : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
          if (!step) return;
          const radios = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[role="radio"]')];
          const current = radios.indexOf(event.target as HTMLButtonElement);
          if (current < 0) return;
          const next = radios[(current + step + radios.length) % radios.length];
          if (!next) return;
          event.preventDefault();
          next.focus();
          next.click();
        }}>
          {FIELD_TYPES.map((t) => (
            <button key={t.type} type="button" role="radio" tabIndex={d.type === t.type ? 0 : -1} aria-checked={d.type === t.type} class={`ty${d.type === t.type ? " on" : ""}`} title={t.hint}
              onClick={() => set({ type: t.type as FieldType, ...(t.type === "select" || t.type === "multiselect" ? { options: options.length ? options : [{ id: `${NEW_ID}0`, label: "", color: "blue" }] } : {}) })}>
              <Icon name={t.icon} size={14} /> {t.label}
            </button>
          ))}
        </div>
        {typeChanged && <div class="hint">Values that do not fit the new type stop showing. They are kept, and show again if you change the type back.</div>}
      </div>
      {hasOptions && (
        <div>
          <div class="lbl">Options</div>
          <ul ref={optionList} class="opts">
            {options.map((o, i) => (
              <li key={o.id} data-flip-key={o.id}>
                <span class="swatch" style={{ background: colorHue(o.color) }} aria-hidden="true" />
                <select class="inp sm" aria-label={`Colour of option ${i + 1}`} value={o.color} onChange={(e) => setOption(i, { color: (e.target as HTMLSelectElement).value })}>
                  {OPTION_COLORS.map((c) => <option value={c.id}>{c.label}</option>)}
                </select>
                <input class="inp" value={o.label} maxLength={40} aria-label={`Option ${i + 1} label`} placeholder="Option label" ref={!o.label && i === options.length - 1 && options.length > 1 ? focusOnMount : undefined}
                  {...textEvents(label => setOption(i, { label }))} />
                <IconButton icon="up" size={12} label={`Move option ${o.label || i + 1} up`} disabled={i === 0} onClick={() => moveOption(i, -1)} />
                <IconButton icon="down" size={12} label={`Move option ${o.label || i + 1} down`} disabled={i === options.length - 1} onClick={() => moveOption(i, 1)} />
                <IconButton icon="x" size={12} label={`Remove option ${o.label || i + 1}`} onClick={() => removeOption(i)} />
              </li>
            ))}
          </ul>
          <div class="row-gap"><Button size="sm" icon="plus" onClick={addOption} disabled={options.length >= 50}>Add option</Button></div>
          {!isNew && <div class="hint">Removing an option hides it on tasks that use it. It shows again if you add the option back.</div>}
        </div>
      )}
      <Checkbox checked={!!d.required} onChange={(v) => set({ required: v })} label="Required when adding a task" sub="Existing tasks without a value can still be edited." />
      {/* The rarely needed settings fold away; any of them holding a value opens the fold. */}
      <details class="set-disc" open={d.min !== undefined || d.max !== undefined || !!d.description || !!d.hidden || undefined}>
        <summary>More field options</summary>
        {d.type === "number" && (
          <div class="two">
            <div><NumberField label="Smallest (optional)" step={0.01} value={d.min ?? null} onInput={(v) => set({ min: v ?? undefined })} /></div>
            <div><NumberField label="Largest (optional)" step={0.01} value={d.max ?? null} onInput={(v) => set({ max: v ?? undefined })} /></div>
            {bad && <div class="hint err" role="alert">The smallest value is larger than the largest.</div>}
          </div>
        )}
        <div>
          <label class="lbl" for="fe-desc">Hint for people (optional)</label>
          <input id="fe-desc" class="inp" value={d.description ?? ""} maxLength={200} placeholder="Shown when someone hovers the field name" {...textEvents(value => set({ description: value || undefined }))} />
        </div>
        <Checkbox checked={!!d.hidden} onChange={(v) => set({ hidden: v })} label="Hidden" sub="Not shown on the board or in tasks. Values are kept." />
      </details>
      {d.hidden && d.required && <Pill kind="warn" icon="warn">A hidden field is not asked for, even when required.</Pill>}
      {dismissHint && <p class="muted" role="alert">Choose {isNew ? "Add field" : "Done"} to keep these field edits or Cancel to discard them.</p>}
    </Dialog>
  );
}
