// Memory (PAR5, MEM4, flow AGT-26, D162): what the agent remembers, in plain words. Each note says where it came from, and can
// be edited, forgotten, pinned, moved or put aside, each with Undo. "To check" gathers everything that needs the person: what
// the agent only suggests, notes that disagree, notes taken from a page, a file or an app, and notes that may be out of date
// (core/memory/upkeep.ts). A suggestion learned while a page was trying to instruct the agent (`source.flagged`) is held in
// red with its source, and its Save asks once more before it keeps it (flow AGT-27). Finished tasks are listed with how long
// they stay. Everything can be exported.
// Files shows the same notes laid out as the folder the agent reads; History shows what changed and when, with a tidy
// pass taken back as a whole, and the tidy setting itself (Apply, Propose or Off, flow AGT-28), which writes the same
// `memoryDream` setting as the Agent's settings page.
import { Banner, Button, Empty, ErrorNote, Field, Icon, IconButton, LinkButton, MenuItem, Pill, Popover, Select, Sheet, Spinner, Tabs, TextArea, Toggle, ago, useListMotion } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { roomWords } from "../core/memory/rooms";
import { broughtWords } from "../core/memory/customs";
import { appsRead, cameFrom, heldReason, memoryChecks, scopeWords, showCommit, sitesIn, typeWords, unconfirmed, type Commit, type MemoryChecks, type MemoryFile, type MemoryItem, type MemoryType, type ScopeKind } from "../core/memory";
import { soundsLikeRule } from "../core/person-rule-cue";
import { readSettings } from "../core/settings";
import type { DreamMode } from "../core/memory/config";
import { plural, type Controller, type UiState } from "./controller";
import { StainKept } from "./StainKeptList";
import { StainSent } from "./StainSent";
import { StainWritten } from "./StainWritten";
import { matchNotebook, Notebook } from "./Notebook";
import { useSlashFind } from "./slashFind";
import { keepFocus } from "./keyFocus";
import { Confirm } from "./bots/Confirm";

type Tab = "notebook" | "items" | "suggested" | "tasks" | "faded" | "files" | "history";
const MORE_VIEWS_WIDTH = 200;
/** The Items tab shows every kept item, or one type of them. */
type Kind = "all" | "fact" | "preference" | "procedure";
const KINDS: { value: Kind; label: string }[] = [
  { value: "all", label: "All" },
  { value: "fact", label: "Facts" },
  { value: "preference", label: "Preferences" },
  { value: "procedure", label: "How-tos" },
];

/** The tab that lists a note: Past tasks for a finished task, To check for a suggestion, Not in use for one that faded or was replaced. */
export function focusTab(it: Pick<MemoryItem, "type" | "status">): Tab {
  if (it.status === "proposed") return "suggested";
  if (it.status === "dormant" || it.status === "superseded") return "faded";
  return it.type === "episode" ? "tasks" : "items";
}

const daysLeft = (t: MemoryItem, now = Date.now()) => {
  const d = Math.max(0, Math.ceil(((t.expiresAt ?? now) - now) / 86_400_000));
  return d <= 1 ? "Goes tomorrow" : `Kept ${d} more days`;
};

function download(name: string, text: string, mime: string) {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch {
    // outside a browser
  }
}

/** A suggestion learned while a page was trying to give the agent instructions: it waits held, and Save asks again. */
const heldSuggestion = (it: MemoryItem) => it.status === "proposed" && it.source.flagged === true;

/** Where a held suggestion came from, in words: the pages the run had read, or a page when none was kept. */
const heldSource = (it: MemoryItem) => `Source: ${it.source.web?.length ? it.source.web.slice(0, 3).join(", ") : "a web page the agent read"}, not you.`;

/** What a row in "To check" asks about its note: why it is there, and the one press that settles it. */
interface Ask { why?: string; yes: string; onYes: () => void }

function Row({ c, s, it, ask }: { c: Controller; s: UiState; it: MemoryItem; ask?: Ask }) {
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [details, setDetails] = useState(false);
  const [confirmSave, setConfirmSave] = useState(false);
  const held = heldSuggestion(it);
  const [edit, setEdit] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);
  const [editError, setEditError] = useState<string>();
  const savingEdit = useRef(false);
  const currentEdit = useRef<string>();
  const revision = useRef(0);
  const changeEdit = (text: string | undefined) => {
    revision.current++;
    currentEdit.current = text;
    setEdit(text);
    setEditError(undefined);
  };
  const saveEdit = async () => {
    const text = currentEdit.current;
    if (text === undefined || savingEdit.current) return;
    const reviewed = revision.current;
    savingEdit.current = true;
    setSaving(true);
    setEditError(undefined);
    try {
      if (await c.editMemory(it.id, text) && revision.current === reviewed) changeEdit(undefined);
    } catch {
      setEditError("Could not save this note. Your edit is still here.");
    } finally {
      savingEdit.current = false;
      setSaving(false);
    }
  };
  // The edit box takes the keyboard when it opens (`autoFocus` alone does nothing in a page that already had a focus).
  useLayoutEffect(() => { if (edit !== undefined) rowRef.current?.querySelector<HTMLInputElement>("input")?.focus(); }, [edit !== undefined]);
  const cancelEdit = () => { if (!savingEdit.current) changeEdit(undefined); };
  // Escape while a note is being changed leaves the change, not the whole sheet; the next Escape closes the sheet.
  // Listens on the window, before the sheet's own Escape (as the paste form does).
  useEffect(() => {
    if (edit === undefined) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229 || !rowRef.current?.contains(e.target as Node)) return;
      e.stopPropagation();
      e.preventDefault();
      cancelEdit();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [edit !== undefined]);
  const chat = it.source.chatId ? s.convs.find((x) => x.id === it.source.chatId)?.title : undefined;
  const m = s.memory;
  // Opened at this note (a row from Notes' shelf): brought into view once.
  const focused = m.focus === it.id;
  const rowRef = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (focused) rowRef.current?.scrollIntoView?.({ block: "center" });
  }, [focused]);
  // Customs (labs): a note the person brought into the Room this window is in now can be sent back to its own Room. The
  // window has a Room only while the lab is on, so with it off nothing shows.
  const here = typeof c.sheetRoom === "function" ? c.sheetRoom() : undefined;
  const sendBack = it.brought && it.room && here?.id === it.room ? (it.brought.fromName ? `Send it back to ${it.brought.fromName}` : "Send it back") : undefined;
  // Move to: this chat, this project, this workspace, or everywhere (it follows the person into each personal workspace).
  const moves: { value: ScopeKind; label: string }[] = [
    ...(m.ctx.chatId && it.scope !== "chat" ? [{ value: "chat" as const, label: "Use only in this chat" }] : []),
    ...(m.ctx.project && it.scope !== "project" ? [{ value: "project" as const, label: "Use in this project" }] : []),
    ...(it.scope !== "workspace" ? [{ value: "workspace" as const, label: "Use in this workspace" }] : []),
    ...(m.personWide && !it.origin.org && !m.ctx.org && it.scope !== "person" ? [{ value: "person" as const, label: "Use everywhere" }] : []),
  ];
  const used = it.status === "active" && !it.struck;
  // What a suggestion would take the place of, unless its reason already says so.
  const replaces = it.status === "proposed" ? s.memory.items.filter((i) => it.conflictWith?.includes(i.id) && !it.why?.includes(i.text.slice(0, 80))) : [];
  const editable = it.type !== "episode" && it.status !== "superseded";
  const pick = (go: () => void) => () => { setMenuAt(null); go(); };
  return (
    <li ref={rowRef} data-flip-key={it.id} class={`mem-item ${it.status}${held ? " held" : ""}${focused ? " focus" : ""}`} aria-current={focused ? "true" : undefined}>
      <div class="mem-main">
        {edit === undefined ? (
          <div class="mem-text">{it.text}</div>
        ) : (
          <Field ariaLabel="Change this note" value={edit} onInput={changeEdit} autoFocus onEnter={() => void saveEdit()} error={editError}
            trailing={<><Button size="sm" kind="primary" onClick={() => void saveEdit()} disabled={saving}>{saving ? "Saving…" : "Save"}</Button><Button size="sm" onClick={cancelEdit} disabled={saving}>Cancel</Button></>} />
        )}
        {it.type === "episode" && it.detail && <div class="mem-sub">{it.detail.slice(0, 160)}</div>}
        <div class="mem-sub mem-from"><From c={c} it={it} chat={chat} />{it.type === "episode" ? ` · ${daysLeft(it)}` : ""}</div>
        {held && <div class="mem-sub mem-held-source">{heldSource(it)}</div>}
        {(ask?.why ?? it.why) && <div class="mem-sub">{ask?.why ?? it.why}</div>}
        {replaces.length > 0 && <div class="mem-sub">Saving it replaces {replaces.map((i) => `“${i.text}”`).join(" and ")}.</div>}
        <div class="mem-chips">
          {held && <Pill kind="danger" icon="warn">Held: a page tried to instruct</Pill>}
          {it.digest && <Pill>{it.digest.period === "week" ? "Weekly summary" : "Daily summary"}</Pill>}
          {it.room && <Pill kind="neutral" icon="grid">{roomWords(it)}</Pill>}
          {it.brought && <Pill kind="neutral" icon="lock">{broughtWords(it)}</Pill>}
          {it.pinned && <Pill icon="pin">Pinned</Pill>}
          {it.struck ? <Pill kind="neutral" icon="minus">Not used: you turned it off</Pill> : null}
          {!it.struck && readSettings(c.mini.settings).memoryConfig.hold && heldReason(it) ? <Pill kind="warn" icon="warn">Waiting for you in Notebook</Pill> : null}
          {it.author === "dream" && <Pill kind="neutral">Tidied</Pill>}
          {it.status === "dormant" && <Pill kind="neutral" icon="clock">Not used for a long time</Pill>}
          {it.status === "superseded" && <Pill kind="neutral">Replaced</Pill>}
          {!ask && used && it.conflictWith?.length ? <Pill kind="warn" icon="warn">May disagree with another note</Pill> : null}
          {!ask && used && unconfirmed(it) ? <Pill kind="warn" icon="warn">Not confirmed by you</Pill> : null}
        </div>
        {details && <Details c={c} it={it} />}
      </div>
      <div class="mem-acts">
        {held ? (
          <>
            <Button size="sm" label={`Save: ${it.text}`} onClick={() => setConfirmSave(true)}>Save</Button>
            <Button size="sm" kind="primary" label={`No thanks: ${it.text}`} onClick={() => void c.declineMemory(it.id)}>No thanks</Button>
            {confirmSave && (
              <Confirm title="Save this anyway?" confirmLabel="Save anyway"
                body={<>A page the agent read while learning “{it.text}” tried to give it instructions. Once saved, the agent uses this in later tasks. {heldSource(it)}</>}
                onConfirm={async () => { await c.acceptMemory(it.id); setConfirmSave(false); }}
                onCancel={() => setConfirmSave(false)} />
            )}
          </>
        ) : it.status === "proposed" ? (
          <>
            <Button size="sm" kind="primary" label={`Save: ${it.text}`} onClick={() => void c.acceptMemory(it.id)}>Save</Button>
            <Button size="sm" label={`No thanks: ${it.text}`} onClick={() => void c.declineMemory(it.id)}>No thanks</Button>
          </>
        ) : (
          <>
            {ask && <Button size="sm" label={`${ask.yes}: ${it.text}`} disabled={edit !== undefined} onClick={ask.onYes}>{ask.yes}</Button>}
            {!ask && it.type !== "episode" && !used && <Button size="sm" label={`Use again: ${it.text}`} onClick={() => void (it.struck ? c.strikeMemory(it.id, false) : c.useMemoryAgain(it.id))}>Use again</Button>}
            {it.type === "episode" && !it.digest && (
              <button type="button" class="pick" aria-pressed={it.kept} title={it.kept ? "Kept longer" : "Keep longer than the usual 30 days"} onClick={() => void c.keepTask(it.id, !it.kept)}>
                <Icon name="pin" size={12} />{it.kept ? "Kept" : "Keep"}
              </button>
            )}
            {editable && <Button size="sm" kind="ghost" icon="edit" label={`Edit: ${it.text}`} disabled={edit !== undefined}
              onClick={() => { if (!savingEdit.current && currentEdit.current === undefined) changeEdit(it.text); }}>Edit</Button>}
            {sendBack && <Button size="sm" kind="ghost" label={`${sendBack}: ${it.text}`} onClick={() => void c.sendBackMemory(it.id)}>{sendBack}</Button>}
            <Button size="sm" kind="ghost" icon="trash" label={`Forget: ${it.text}`} onClick={() => void c.forgetMemory(it.id)}>Forget</Button>
            <IconButton icon="more" size={14} label={`More for: ${it.text}`} title="More" haspopup="menu" expanded={!!menuAt} disabled={edit !== undefined}
              onClick={(e) => {
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setMenuAt(menuAt ? null : { x: r.left, y: r.bottom + 4 });
              }} />
            {menuAt && (
              <Popover x={menuAt.x} y={menuAt.y} width={MORE_VIEWS_WIDTH} label="More for this note" onClose={() => setMenuAt(null)}>
                {editable && <MenuItem icon="pin" onClick={pick(() => void c.pinMemory(it.id, !it.pinned))}>{it.pinned ? "Unpin" : "Pin"}</MenuItem>}
                {editable && used && <MenuItem icon="minus" onClick={pick(() => void c.strikeMemory(it.id, true))}>Stop using</MenuItem>}
                {editable && moves.map((v) => <MenuItem key={v.value} onClick={pick(() => void c.moveMemory(it.id, v.value))}>{v.label}</MenuItem>)}
                <MenuItem icon="info" onClick={pick(() => setDetails(!details))}>{details ? "Hide details" : "Show details"}</MenuItem>
              </Popover>
            )}
          </>
        )}
      </div>
    </li>
  );
}

/** Where a note came from, in one line: who, in which chat (which opens it), after reading what, and when. */
function From({ c, it, chat }: { c: Controller; it: MemoryItem; chat?: string }) {
  const id = it.source.chatId;
  const inChat = id && it.source.kind !== "sheet" && it.source.kind !== "migration";
  return (
    <>
      {cameFrom(it)}
      {inChat ? (chat ? <> in <button type="button" class="mem-chat" title="Open this chat" onClick={() => c.openMemoryChat(id)}>{chat}</button></> : " in a chat that is gone") : null}
      {` · ${fullDay(it.source.at || it.createdAt)}`}
    </>
  );
}

/** The rest of what is known about a note, for who asks. */
function Details({ c, it }: { c: Controller; it: MemoryItem }) {
  const often = readSettings(c.mini.settings).memoryConfig;
  const rows: [string, string][] = [
    ["Kind", typeWords(it.type)],
    ["Applies to", scopeWords(it.scope)],
    ["Used", it.uses ? `${plural(it.uses, "time")}${it.lastUsedAt ? `, last on ${fullDay(it.lastUsedAt)}` : ""}` : "Not yet"],
    ...(it.updatedAt > it.createdAt ? [["Last changed", fullDay(it.updatedAt)] as [string, string]] : []),
    ...(it.checkedAt ? [["Confirmed by you", fullDay(it.checkedAt)] as [string, string]] : []),
    ...(it.source.web?.length ? [[sitesIn(it.source.web).length ? "Pages read before" : "Read before", it.source.web.join(", ")] as [string, string]] : []),
    ...(it.source.tools?.length ? [["Also looked at", appsRead(it.source.tools)] as [string, string]] : []),
    ...(it.about ? [["About", it.about.name] as [string, string]] : []),
    ...(it.aliases?.length ? [["Also found by", it.aliases.join(", ")] as [string, string]] : []),
    ...(it.supersededAt ? [["Deleted for good", `after ${often.supersededDays} days`] as [string, string]] : []),
  ];
  return <dl class="mem-details">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}

/** Rows shown at once in each part of To check. */
const CHECK_ROWS = 5;

function CheckPart({ title, sub, action, rows }: { title: string; sub: string; action?: ComponentChildren; rows: ComponentChildren[] }) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const rest = rows.length - CHECK_ROWS;
  return (
    <section class="mem-check" aria-label={title}>
      <div class="mem-check-head">
        <div><div class="menu-head">{title}</div><div class="mem-sub">{sub}</div></div>
        {action}
      </div>
      <ul class="mem-list">{all ? rows : rows.slice(0, CHECK_ROWS)}</ul>
      {!all && rest > 0 && <Button size="sm" kind="ghost" onClick={() => setAll(true)}>{`Show ${rest} more`}</Button>}
    </section>
  );
}

/** Everything that needs the person, most important first, each with the one press that settles it. */
function Checks({ c, s, checks }: { c: Controller; s: UiState; checks: MemoryChecks }) {
  const { waiting, disagree, outside, old } = checks;
  if (!checks.count) return <Empty icon="check" title="Nothing to check" sub="When the agent is not sure about something it remembers, it asks here." />;
  return (
    <>
      <CheckPart title="Suggested" sub="The agent does not use these until you save them."
        rows={waiting.map((i) => <Row key={i.id} c={c} s={s} it={i} />)} />
      <CheckPart title="These disagree" sub="Keep the one that is right. The agent stops using the other."
        rows={disagree.map((group) => (
          <li key={group[0].id} class="mem-group">
            <ul class="mem-list">{group.map((i) => <Row key={i.id} c={c} s={s} it={i} ask={{ yes: "Keep this one", onYes: () => void c.settleMemory(i.id) }} />)}</ul>
            <Button size="sm" onClick={() => void c.bothRightMemory(group[0].id)}>{group.length > 2 ? "All are right" : "Both are right"}</Button>
          </li>
        ))} />
      <CheckPart title="Not your words" sub="The agent took these from a page, a file or an app. It treats them with care until you keep them."
        action={outside.length > 1 ? <Button size="sm" onClick={() => void c.confirmMemory(outside.map((i) => i.id))}>Keep all</Button> : undefined}
        rows={outside.map((i) => <Row key={i.id} c={c} s={s} it={i} ask={{ yes: "Keep", onYes: () => void c.confirmMemory([i.id]) }} />)} />
      <CheckPart title="May be out of date" sub="Change or forget what is no longer true."
        rows={old.map(({ item, why }) => <Row key={item.id} c={c} s={s} it={item} ask={{ why, yes: "Still true", onYes: () => void c.confirmMemory([item.id]) }} />)} />
    </>
  );
}

const BY: Record<string, string> = { person: "You", agent: "The agent", dream: "A tidy", external: "Another tool", import: "An import" };
/** Who made a commit, in words: "The agent and you". */
const byWords = (by: string) => by.split(", ").map((b) => BY[b] ?? b).map((w, i) => (i ? w.toLowerCase() : w)).join(" and ");
const fullDay = (t: number) => new Date(t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });

/** The notes as the agent reads them: a list of files, or one file's text. Read-only; notes are edited under Notes. */
function Files({ files, open, onOpen }: { files: MemoryFile[]; open?: string; onOpen: (path?: string) => void }) {
  const f = open ? files.find((x) => x.path === open) : undefined;
  const previewHead = useRef<HTMLDivElement>(null);
  const fileList = useRef<HTMLUListElement>(null);
  const focusNext = useRef<{ path: string; to: "preview" | "list" }>();
  const go = (e: MouseEvent, path: string, to: "preview" | "list") => {
    focusNext.current = document.activeElement === e.currentTarget ? { path, to } : undefined;
    onOpen(to === "preview" ? path : undefined);
  };
  useLayoutEffect(() => {
    const next = focusNext.current;
    focusNext.current = undefined;
    // Only replace the focus the disappearing control lost, not a newer focus choice.
    const active = document.activeElement;
    if (!next || (active !== document.body && active?.isConnected)) return;
    if (next.to === "preview" && f?.path === next.path) {
      previewHead.current?.querySelector<HTMLButtonElement>("button")?.focus();
    } else if (next.to === "list" && open === undefined) {
      const row = files.findIndex((x) => x.path === next.path);
      if (row >= 0) fileList.current?.children[row]?.querySelector<HTMLButtonElement>("button")?.focus();
    }
  }, [files, f?.path, open]);
  if (f)
    return (
      <div>
        <div class="tasks-head" ref={previewHead}>
          <Button size="sm" kind="ghost" icon="left" onClick={(e) => go(e, f.path, "list")}>All files</Button>
          <span class="muted mem-path">{f.path}</span>
        </div>
        <pre class="mem-file">{f.text}</pre>
      </div>
    );
  if (!files.length) return <Empty icon="file" title="No files yet" sub="What the agent remembers is also laid out as a folder of files it can list, read and search. They appear once something is remembered." />;
  return (
    <div>
      <div class="muted" style={{ fontSize: "var(--fs-sm)", padding: "var(--sp-2) 0 var(--sp-05)" }}>The same notes, laid out the way the agent reads them. To change one, edit it under Notes.</div>
      <ul class="mem-list" aria-label="Memory files" ref={fileList}>
        {files.map((x) => (
          <li key={x.path}>
            <button type="button" class="mem-filerow" onClick={(e) => go(e, x.path, "preview")}>
              <Icon name="file" size={14} />
              <span class="mem-path">{x.path}</span>
              {x.ids.length > 0 && <span class="muted">{plural(x.ids.length, "note")}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * What changed and when, newest first. Commits are written when the notes are tidied: one for what changed since the
 * last tidy, then the tidy's own, which is what "Undo this tidy" takes back.
 */
const TIDY_MODES: { value: DreamMode; label: string }[] = [
  { value: "apply", label: "Apply" },
  { value: "propose", label: "Propose" },
  { value: "off", label: "Off" },
];

/**
 * How the agent tidies its notes, chosen where the tidies are listed. It writes the Agent's own `memoryDream` setting,
 * so this and the Agent's settings page are one choice; the new value shows at once and stays shown while it is saved.
 */
function TidySetting({ c, mode, onChosen }: { c: Controller; mode: DreamMode; onChosen: (m: DreamMode | undefined) => void }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const choose = async (next: DreamMode) => {
    if (next === mode || saving) return;
    setSaving(true);
    setError(undefined);
    onChosen(next);
    try {
      await c.mini.updateSettings({ memoryDream: next });
    } catch {
      onChosen(undefined);
      setError("Could not change how the agent tidies. Nothing was changed.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div class="mem-tidy-setting">
      <Select<DreamMode> label="Tidying" value={mode} options={TIDY_MODES} onChange={(v) => void choose(v)} disabled={saving} width={160}
        hint="Apply tidies on its own, and each tidy can be undone. Propose waits for your yes under To check. Off never tidies." />
      {error && <ErrorNote error={error} />}
    </div>
  );
}

function History({ c, commits, tidying, why, mode, onMode, open, onOpen }: { c: Controller; commits: Commit[]; tidying: boolean; why: { line: string; can: boolean }; mode: DreamMode; onMode: (m: DreamMode | undefined) => void; open?: string; onOpen: (id?: string) => void }) {
  return (
    <div>
      <div class="tasks-head" style={{ padding: "var(--sp-2) 0 var(--sp-05)" }}>
        <span class="muted" style={{ fontSize: "var(--fs-sm)", flex: 1, minWidth: 0 }}>{why.line}</span>
        <Button size="sm" icon="wand" disabled={!why.can || tidying} onClick={() => void c.tidyMemory()}>{tidying ? "Tidying…" : "Tidy now"}</Button>
      </div>
      <TidySetting c={c} mode={mode} onChosen={onMode} />
      {commits.length ? (
        <ul class="mem-list" aria-label="Memory history">
          {commits.map((k) => (
            <li key={k.id} class="mem-commit">
              <div class="mem-commit-head">
                <button type="button" class="mem-filerow" aria-expanded={open === k.id} onClick={() => onOpen(open === k.id ? undefined : k.id)}>
                  <span class="mem-path">{k.message}</span>
                  <span class="muted">{byWords(k.by)} · {ago(k.at)}</span>
                </button>
                {k.run && <Button size="sm" kind="ghost" onClick={() => void c.undoTidy(k.run!)}>Undo this tidy</Button>}
              </div>
              {open === k.id && <pre class="mem-file">{showCommit(k, fullDay)}</pre>}
            </li>
          ))}
        </ul>
      ) : (
        <Empty icon="history" title="No history yet" sub="History is written each time the notes are tidied: first what changed since the last tidy, then what the tidy itself changed." />
      )}
    </div>
  );
}

export function MemorySheet({ c, s }: { c: Controller; s: UiState }) {
  const m = s.memory;
  const available = !m.loading && !m.readFailed;
  // Notebook (labs): with the lab on, the sheet opens on the notebook.
  const notebookOn = readSettings(c.mini.settings).labsNotebook;
  const [tab, setTab] = useState<Tab>(notebookOn ? "notebook" : "items");
  const [moreAt, setMoreAt] = useState<{ x: number; y: number } | null>(null);
  const [note, setNote] = useState("");
  const noteText = useRef("");
  const noteRevision = useRef(0);
  const savingNote = useRef(false);
  const [adding, setAdding] = useState(false);
  const [type, setType] = useState<MemoryType>("fact");
  const [scope, setScope] = useState<ScopeKind>("workspace");
  const [kind, setKind] = useState<Kind>("all");
  const [find, setFind] = useState(m.find ?? "");
  useSlashFind("Find a remembered item");
  const [file, setFile] = useState<string | undefined>();
  const [commit, setCommit] = useState<string | undefined>();
  const [tidyChoice, setTidyChoice] = useState<DreamMode | undefined>();
  const savedTidy = readSettings(c.mini.settings).memoryConfig.dream;
  // A choice made here shows until the saved setting says otherwise (it arrives, or something else changed it).
  useEffect(() => { setTidyChoice(undefined); }, [savedTidy]);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const exportFlight = useRef<symbol>();
  const exportScope = JSON.stringify([m.open, c.mini.context?.account, c.mini.context?.org, c.mini.context?.workspace,
    c.mini.context?.project, m.ctx.org, m.ctx.workspace, m.ctx.project, m.ctx.chatId, s.conv?.id]);
  useLayoutEffect(() => {
    setExporting(false);
    setExportError(undefined);
    return () => { exportFlight.current = undefined; };
  }, [c, exportScope]);
  const close = () => { exportFlight.current = undefined; c.closeMemory(); };
  // The pasted list stays while the form is closed, so a Cancel does not lose it; it clears once the notes were read.
  const [paste, setPaste] = useState("");
  const formWasShown = useRef(false);
  const returnToImport = useRef(false);
  const importNow = async () => {
    if (m.importBusy || !paste.trim()) return;
    // The form closes as the notes are read, so the focus target is set first; a refused paste keeps the form and the cursor.
    returnToImport.current = true;
    const out = await c.importMemories(paste);
    if (!out || out.stopped === "too_long" || out.stopped === "empty") { returnToImport.current = false; return; }
    // Nothing was kept because memory is off or full: keep the text so the person does not have to paste it again.
    if (out.added === 0 && out.stopped) return;
    setPaste("");
    if (out.added > 0) setTab("suggested");
  };
  const exportFile = async (format: "markdown" | "json") => {
    if (exportFlight.current || !m.open || !available) return;
    const flight = Symbol();
    exportFlight.current = flight;
    setExporting(true);
    setExportError(undefined);
    try {
      const text = await c.exportMemory(format);
      if (exportFlight.current !== flight) return;
      if (format === "markdown") download("mini-memory.md", text, "text/markdown");
      else download("mini-memory.json", text, "application/json");
    } catch {
      if (exportFlight.current === flight) setExportError("Could not export memory. Try again.");
    } finally {
      if (exportFlight.current === flight) { exportFlight.current = undefined; setExporting(false); }
    }
  };
  useEffect(() => {
    if (m.open && scope === "person" && !m.personWide) setScope("workspace");
  }, [m.open, m.personWide]);
  useEffect(() => {
    if (!notebookOn && tab === "notebook") setTab("items");
  }, [notebookOn, tab]);
  // Opened at a note (a row from Notes' shelf): the tab that lists it, all kinds shown.
  const focusItem = m.focus && available ? m.items.find((i) => i.id === m.focus) : undefined;
  useEffect(() => {
    if (!focusItem) return;
    setTab(focusTab(focusItem));
    setKind("all");
  }, [focusItem?.id]);
  // `/memory <words>`: the notes that hold them, also when the sheet was open already.
  useEffect(() => {
    if (!m.find) return;
    setFind(m.find);
    setKind("all");
    setTab("items");
  }, [m.find]);
  const items = m.open && available ? m.items : [];
  const checks = memoryChecks(items);
  const live = items.filter((i) => i.status === "active" && i.type !== "episode" && !i.struck);
  const shown = matchNotebook(kind === "all" ? live : live.filter((i) => i.type === kind), find);
  const tasks = items.filter((i) => i.type === "episode" && i.status !== "proposed" && !i.struck);
  const faded = items.filter((i) => i.status === "dormant" || i.status === "superseded" || (!!i.struck && i.status === "active"));
  const groups: ScopeKind[] = ["person", "workspace", "project", "chat"];
  // An item forgotten, added or moved to another scope: its row goes, comes or travels. Another view or kind is another list.
  const listed = tab === "tasks" ? tasks : tab === "faded" ? faded : tab === "items" ? shown : [];
  const listRef = useRef<HTMLDivElement>(null);
  useListMotion(listRef, groups.flatMap((g) => listed.filter((i) => i.scope === g).map((i) => i.id)), { view: `${tab}|${kind}|${find}` });
  if (!m.open) return null;
  const cfg = readSettings(c.mini.settings);
  const off = !cfg.memory;
  const dream = tidyChoice ?? cfg.memoryConfig.dream;
  const often = cfg.memoryConfig.dreamEveryHours === 24 ? "about once a day" : `at most every ${plural(cfg.memoryConfig.dreamEveryHours, "hour")}`;
  const here = m.here;
  const offHere = !!here && !(here.workspace && here.project);
  const tidy = off
    ? { can: false, line: "Memory is off, so nothing is tidied." }
    : offHere || m.hereFailed
      ? { can: false, line: "Memory is off here, so nothing is tidied." }
    : dream === "off"
      ? { can: false, line: "Tidying is off in the Agent's settings." }
      : dream === "propose"
        ? { can: true, line: `The agent suggests tidy-ups ${often} and waits for your yes under To check.` }
        : { can: true, line: `The agent tidies its notes ${often}: it merges repeats and drops what is stale. Each tidy can be undone.` };
  const canImport = available && !off && !offHere && !m.hereFailed;
  // Customs (labs): in a Room, what is typed here is kept in that Room, so the field says so.
  const sheetRoom = typeof c.sheetRoom === "function" ? c.sheetRoom() : undefined;
  const addHint = sheetRoom ? `One short line, kept in ${sheetRoom.name ?? "this room"}. Passwords and keys are refused.` : "One short line. Passwords and keys are refused.";
  const add = async () => {
    const text = noteText.current;
    if (!text.trim() || savingNote.current) return;
    const revision = noteRevision.current;
    savingNote.current = true;
    setAdding(true);
    try {
      if (await c.addMemory(text, { type, scope }) && noteRevision.current === revision) {
        noteText.current = "";
        setNote("");
      }
    } finally {
      savingNote.current = false;
      setAdding(false);
    }
  };
  const scopes: { value: ScopeKind; label: string }[] = [
    ...(m.personWide ? [{ value: "person" as const, label: "Follows me everywhere" }] : []),
    { value: "workspace", label: "This workspace" },
    ...(m.ctx.project ? [{ value: "project" as const, label: "This project" }] : []),
    ...(m.ctx.chatId ? [{ value: "chat" as const, label: "This chat only" }] : []),
  ];
  const list = (items: MemoryItem[], label: string, empty: { title: string; sub: string }) =>
    items.length === 0 ? (
      <Empty icon="note" title={empty.title} sub={empty.sub} />
    ) : (
      <div ref={listRef} aria-label={label}>
        {groups.map((g) => {
          const part = items.filter((i) => i.scope === g);
          return part.length ? (
            <section key={g}>
              <div data-flip-key={`head:${g}`} class="menu-head" style={{ padding: "var(--sp-2) 0 var(--sp-05)" }}>{scopeWords(g)} · {part.length}</div>
              <ul class="mem-list">{part.map((i) => <Row key={i.id} c={c} s={s} it={i} />)}</ul>
            </section>
          ) : null;
        })}
      </div>
    );
  // Notebook, Notes and Past tasks are always tabs; To check and Not in use only when they hold something. The rest are rows
  // of "More memory views", and the open one is a tab while it is open.
  const views: { value: Tab; label: string; shown: boolean }[] = [
    ...(notebookOn ? [{ value: "notebook" as const, label: "Notebook", shown: true }] : []),
    { value: "items", label: `Notes${live.length ? ` · ${live.length}` : ""}`, shown: true },
    { value: "suggested", label: `To check${checks.count ? ` · ${checks.count}` : ""}`, shown: checks.count > 0 },
    { value: "tasks", label: `Past tasks${tasks.length ? ` · ${tasks.length}` : ""}`, shown: true },
    { value: "faded", label: `Not in use${faded.length ? ` · ${faded.length}` : ""}`, shown: faded.length > 0 },
    { value: "files", label: "Files", shown: false },
    { value: "history", label: "History", shown: false },
  ];
  // Picking a view leaves the paste form (the draft stays); while a paste is being read the form holds.
  const pickTab = (t: Tab) => {
    if (m.importing) {
      if (m.importBusy) return;
      c.closeMemoryImport();
    }
    setTab(t);
  };
  const formRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const leaveForm = () => { returnToImport.current = true; c.closeMemoryImport(); };
  // Escape in the paste form leaves the form first (the draft stays); the next Escape closes the sheet. While a paste is being read
  // the form holds. Listens on the window, before the sheet's own Escape, so the X button still closes the whole sheet.
  const leavePasteOnEscape = m.importing && canImport && !moreAt;
  useEffect(() => {
    if (!leavePasteOnEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
      e.stopPropagation();
      e.preventDefault();
      if (!m.importBusy) leaveForm();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [leavePasteOnEscape, m.importBusy, c]);
  // Focus follows the form: the paste box when it opens, the Import button when Escape or Cancel leaves it (a tab pick keeps
  // the focus the person chose). Without this the box disappears under the cursor and the keyboard falls back to the page.
  // A note forgotten, kept or declined leaves the list: the keyboard goes to the one that took its place. Undo goes once it is
  // pressed: the keyboard goes to the open tab, above the list.
  useEffect(() => {
    const sheet = footRef.current?.closest<HTMLElement>(".mini-sheet");
    if (!sheet) return;
    return keepFocus(sheet, ({ row, at }) => {
      const rows = sheet.querySelectorAll<HTMLElement>(".mem-item, .nb-line");
      const to = row ?? rows[Math.min(at, rows.length - 1)];
      return (row && to?.querySelector<HTMLElement>('[aria-label^="Edit: "]:not(:disabled)'))
        || to?.querySelector<HTMLElement>(".mem-acts button:not(:disabled), .nb-acts button:not(:disabled)") || sheet.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    }, { rows: ".mem-item, .nb-line", only: ".mem-item, .nb-line, .mem-notice" });
  }, [m.open]);
  const formShown = !!m.importing && canImport && !m.loading && !m.readFailed;
  useEffect(() => {
    const was = formWasShown.current;
    formWasShown.current = formShown;
    if (formShown && !was) formRef.current?.querySelector<HTMLTextAreaElement>("textarea")?.focus();
    if (!formShown && was && returnToImport.current) {
      const importBtn = [...(footRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === "Import");
      importBtn?.focus();
    }
    if (!formShown) returnToImport.current = false;
  }, [formShown]);
  const moreViews = views.filter((v) => !v.shown && v.value !== tab);
  return (
    <Sheet title="Memory" sub="What the agent remembers, and where it came from." width={560} onClose={close} label="Agent memory">
      {off && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Memory is off in the Agent's settings, so the agent does not see these and cannot change them.</div>}
      <div style={{ display: "flex", alignItems: "center", gap: "var(--sp-1)" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <Tabs<Tab> label="Memory" value={tab} onChange={pickTab} items={views.filter((v) => v.shown || v.value === tab)} />
        </div>
        {moreViews.length > 0 && (
          <IconButton icon="more" size={14} label="More memory views" haspopup="menu" expanded={!!moreAt}
            onClick={(e) => {
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setMoreAt(moreAt ? null : { x: Math.max(0, r.right - MORE_VIEWS_WIDTH), y: r.bottom + 4 });
            }} />
        )}
        {moreAt && (
          <Popover x={moreAt.x} y={moreAt.y} width={MORE_VIEWS_WIDTH} label="More memory views" onClose={() => setMoreAt(null)}>
            {moreViews.map((v) => <MenuItem key={v.value} onClick={() => { setMoreAt(null); pickTab(v.value); }}>{v.label}</MenuItem>)}
          </Popover>
        )}
      </div>
      {m.readFailed && <Banner tone="warn" role="alert" action={<Button size="sm" disabled={m.loading} onClick={() => void c.retryMemoryRead()}>Retry memory</Button>}>
        Could not load memory.
      </Banner>}
      {available && <HereSwitch c={c} s={s} />}
      {m.error && <ErrorNote error={m.error} />}
      {exportError && <ErrorNote error={exportError} />}
      {/* Undo stays in sight wherever the list is scrolled to. */}
      {available && (m.notice || m.undo) && (
        <div class="mem-notice">
          <Banner tone="ok" role="status" action={m.undo ? <Button size="sm" kind="ghost" onClick={() => void c.undoMemory()}>Undo</Button> : undefined}>{m.notice ?? "Saved."}</Banner>
        </div>
      )}
      {m.loading ? (
        <div style={{ display: "flex", justifyContent: "center", padding: "var(--sp-6)" }}><Spinner size={16} /></div>
      ) : m.readFailed ? null : m.importing && canImport ? (
        <div ref={formRef} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
          <TextArea label="Memories to import" value={paste} onInput={setPaste} rows={8} disabled={m.importBusy}
            placeholder="Paste the list here, one note per line"
            hint="In ChatGPT, ask: What do you remember about me? Copy the answer and paste it here. Mini puts each note under To check so you can keep or skip it." />
          <div style={{ display: "flex", gap: "var(--sp-2)", justifyContent: "flex-end", alignItems: "center" }}>
            {m.importBusy && <Spinner size={14} />}
            <Button kind="ghost" onClick={leaveForm} disabled={m.importBusy}>Cancel</Button>
            <Button onClick={() => void importNow()} disabled={m.importBusy || !paste.trim()}>Add for review</Button>
          </div>
        </div>
      ) : tab === "notebook" && notebookOn ? (
        <Notebook c={c} s={s} hold={cfg.memoryConfig.hold === true} />
      ) : tab === "items" || tab === "notebook" ? (
        <>
          {!offHere && !m.hereFailed && (<>
            <Field label="Add something" value={note} onInput={value => { noteText.current = value; noteRevision.current++; setNote(value); }} placeholder="I prefer short answers" onEnter={() => void add()} trailing={<Button size="sm" onClick={() => void add()} disabled={adding || !note.trim()}>{adding ? "Adding…" : "Add"}</Button>} hint={addHint} />
            {!!c.rules && soundsLikeRule(note) && <div class="muted">This sounds like a rule. <LinkButton onClick={() => { const words = note; setNote(""); noteText.current = ""; c.closeMemory(); c.rules.open(words); }}>Make it a rule for every chat</LinkButton></div>}
            <details class="mem-more"><summary>More options</summary><div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
              <Select<MemoryType> ariaLabel="Kind of note" value={type} onChange={value => { noteRevision.current++; setType(value); }} options={[{ value: "fact", label: "A fact" }, { value: "preference", label: "A preference" }, { value: "procedure", label: "A how-to" }]} width={150} />
              <Select<ScopeKind> ariaLabel="Where it applies" value={scope} onChange={value => { noteRevision.current++; setScope(value); }} options={scopes} width={190} />
            </div></details>
          </>)}
          {(new Set(live.map((i) => i.type)).size > 1 || kind !== "all") && (
            <fieldset aria-label="Show notes" class="mem-kinds">
              {KINDS.map((k) => {
                const n = k.value === "all" ? live.length : live.filter((i) => i.type === k.value).length;
                if (!n && k.value !== kind) return null;
                return <Button key={k.value} size="sm" kind={kind === k.value ? undefined : "ghost"} pressed={kind === k.value} onClick={() => setKind(k.value)}>{n ? `${k.label} · ${n}` : k.label}</Button>;
              })}
            </fieldset>
          )}
          {(live.length > 3 || !!find) && (
            <Field value={find} onInput={setFind} icon="search" placeholder="Find a note" ariaLabel="Find a remembered item"
              trailing={find ? <IconButton icon="x" size={12} label="Clear" onClick={() => setFind("")} /> : <kbd class="ag-find-kbd" title="Press / to find">/</kbd>} />
          )}
          <span class="visually-hidden" role="status">{find.trim() ? `${plural(shown.length, "note")} found` : ""}</span>
          {live.length > 0 && shown.length === 0 && find.trim()
            ? <div class="muted">Nothing here matches “{find.trim()}”. <button type="button" class="ag-look-reset" onClick={() => setFind("")}>Clear the search</button></div>
            : live.length > 0 && shown.length === 0
            ? <Empty icon="note" title={`No ${KINDS.find((k) => k.value === kind)?.label.toLowerCase()} yet`} sub="Pick All to see everything the agent keeps." />
            : list(shown, "Notes", { title: "Nothing remembered yet", sub: "Tell the agent “remember that I prefer…”, or add something above." })}
          <StainSent c={c} />
          <StainKept c={c} />
          <StainWritten c={c} />
        </>
      ) : tab === "suggested" ? (
        <Checks c={c} s={s} checks={checks} />
      ) : tab === "files" ? (
        <Files files={m.files} open={file} onOpen={setFile} />
      ) : tab === "history" ? (
        <History c={c} commits={m.commits} tidying={!!m.tidying} why={tidy} mode={dream} onMode={setTidyChoice} open={commit} onOpen={setCommit} />
      ) : tab === "tasks" ? (
        list(tasks, "Past tasks", { title: "No finished tasks", sub: `Tasks the agent finishes are kept for ${cfg.memoryConfig.episodeDays} days so it can recall them. Keep one to hold it ${cfg.memoryConfig.keptDays} days.` })
      ) : (
        list(faded, "Not in use", { title: "Everything is in use", sub: "Notes that were replaced, turned off or not used for a long time are kept here. The agent does not use them." })
      )}
      <div ref={footRef} class="mem-foot">
        <span class="muted">
          {m.personWide ? "Preferences you set in personal workspaces follow you. Organisations never see them." : "Memory stays in this workspace."}
        </span>
        <Button size="sm" kind="ghost" icon="note" title="See memory beside your notes and other kept things. You still change it here." onClick={() => c.openMemoryInNotes(m.focus)}>Open in Notes</Button>
        {canImport && <Button size="sm" kind="ghost" icon="upload" disabled={!!m.importing} onClick={() => void c.openMemoryImport()}>Import</Button>}
        <Button size="sm" kind="ghost" icon="download" disabled={exporting || !available} onClick={() => void exportFile("markdown")}>Export</Button>
        <Button size="sm" kind="ghost" disabled={exporting || !available} onClick={() => void exportFile("json")} title="A file another tool can read">Export as JSON</Button>
      </div>
    </Sheet>
  );
}

/**
 * "Remember here": whether the agent reads and saves memory in this workspace, and in the open chat's project. A row shows
 * only where there is a real choice (more than one workspace, or more than one project in this one), and a switch that is
 * already off always shows so it can be turned back on. Turning one off keeps every note.
 */
function HereSwitch({ c, s }: { c: Controller; s: UiState }) {
  const m = s.memory;
  const counts = s.contextCounts;
  const here = m.here;
  if (!here && !m.hereFailed) return null;
  if (!here) {
    return (
      <Banner tone="warn" role="alert" action={<Button size="sm" disabled={m.loading} onClick={() => void c.retryMemoryRead()}>Retry</Button>}>
        Could not check whether the agent remembers here, so it does not.
      </Banner>
    );
  }
  const project = m.ctx.project;
  const showWorkspace = (counts?.workspaces ?? 0) > 1 || !here.workspace;
  const showProject = !!project && ((counts?.projects ?? 0) > 1 || !here.project);
  if (!showWorkspace && !showProject) return null;
  const rows: { scope: "workspace" | "project"; label: string; on: boolean; title?: string }[] = [
    ...(showWorkspace ? [{ scope: "workspace" as const, label: "Remember in this workspace", on: here.workspace, title: m.ctx.workspaceName }] : []),
    ...(showProject ? [{ scope: "project" as const, label: "Remember in this project", on: here.project, title: m.ctx.projectName }] : []),
  ];
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
      {rows.map((r) => (
        <div key={r.scope} title={r.title} style={{ display: "flex", alignItems: "center", gap: "var(--sp-2)" }}>
          <span style={{ flex: 1, minWidth: 0 }}>{r.label}</span>
          <Toggle on={r.on} label={r.label} onChange={(on) => void c.setMemoryHere(r.scope, on)} />
        </div>
      ))}
      {(!here.workspace || !here.project) && <div class="muted" style={{ fontSize: "var(--fs-sm)" }}>Memory is off here. The agent does not read or save anything. Your notes are kept.</div>}
    </div>
  );
}
