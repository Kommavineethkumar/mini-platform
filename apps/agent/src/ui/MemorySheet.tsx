// Memory (PAR5, MEM4): what the agent knows, as items with a type, a scope and a source, each of which can be edited, pinned,
// moved or forgotten. Suggested items (a proposal, or anything learned after a page tried to instruct the agent) wait here for
// a yes. Finished tasks are listed with how long they stay. Everything can be exported.
import { Button, Empty, ErrorNote, Field, Icon, IconButton, Pill, Select, Sheet, Spinner, Tabs, ago } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { scopeWords, sourceLine, typeWords, type MemoryItem, type MemoryType, type ScopeKind } from "../core/memory";
import { readSettings } from "../core/settings";
import type { Controller, UiState } from "./controller";

type Tab = "items" | "suggested" | "tasks" | "faded";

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

function Row({ c, s, it }: { c: Controller; s: UiState; it: MemoryItem }) {
  const [edit, setEdit] = useState<string | undefined>();
  const chat = it.source.chatId ? s.convs.find((x) => x.id === it.source.chatId)?.title : undefined;
  const m = s.memory;
  const moves: { value: ScopeKind | ""; label: string }[] = [
    { value: "", label: "Move to…" },
    ...(m.personWide && !it.origin.org && !m.ctx.org && it.scope !== "person" ? [{ value: "person" as const, label: "Follows me" }] : []),
    ...(it.scope !== "workspace" ? [{ value: "workspace" as const, label: "This workspace" }] : []),
    ...(m.ctx.project && it.scope !== "project" ? [{ value: "project" as const, label: "This project" }] : []),
    ...(m.ctx.chatId && it.scope !== "chat" ? [{ value: "chat" as const, label: "This chat" }] : []),
  ];
  return (
    <li class={`mem-item ${it.status}`}>
      <div style={{ flex: 1, minWidth: 0 }}>
        {edit === undefined ? (
          <div class="mem-text">{it.text}</div>
        ) : (
          <Field value={edit} onInput={setEdit} autoFocus onEnter={() => void c.editMemory(it.id, edit).then((ok) => ok && setEdit(undefined))} trailing={<><Button size="sm" kind="primary" onClick={() => void c.editMemory(it.id, edit).then((ok) => ok && setEdit(undefined))}>Save</Button><Button size="sm" onClick={() => setEdit(undefined)}>Cancel</Button></>} />
        )}
        {it.type === "episode" && it.detail && <div class="mem-sub">{it.detail.slice(0, 160)}</div>}
        <div class="mem-chips">
          <Pill>{it.digest ? (it.digest.period === "week" ? "Weekly digest" : "Daily digest") : typeWords(it.type)}</Pill>
          <Pill icon={it.scope === "person" ? "user" : it.scope === "project" ? "folder" : "note"}>{scopeWords(it.scope)}</Pill>
          {it.pinned && <Pill icon="pin">Pinned</Pill>}
          {it.status === "dormant" && <Pill kind="neutral" icon="clock">Faded</Pill>}
          {it.status === "superseded" && <Pill kind="neutral">Replaced</Pill>}
          {it.conflictWith?.length ? <Pill kind="warn" icon="alert">May disagree with another note</Pill> : null}
        </div>
        <div class="mem-sub">{sourceLine(it, chat)}{it.type === "episode" ? ` · ${daysLeft(it)}` : ""}</div>
        {it.why && <div class="mem-sub">{it.why}</div>}
        {it.about && <div class="mem-sub">About {it.about.name}</div>}
        {it.aliases?.length ? <div class="mem-sub">Also found by: {it.aliases.join(", ")}</div> : null}
      </div>
      <div class="mem-acts">
        {it.status === "proposed" ? (
          <>
            <Button size="sm" kind="primary" onClick={() => void c.acceptMemory(it.id)}>Save</Button>
            <Button size="sm" onClick={() => void c.declineMemory(it.id)}>No thanks</Button>
          </>
        ) : (
          <>
            {it.digest ? null : it.type === "episode" ? (
              <button type="button" class="pick" aria-pressed={it.kept} title={it.kept ? "Kept longer" : "Keep longer than the usual 30 days"} onClick={() => void c.keepTask(it.id, !it.kept)}>
                <Icon name="pin" size={11} />{it.kept ? "Kept" : "Keep"}
              </button>
            ) : (
              <IconButton icon="pin" size={13} label={it.pinned ? `Unpin: ${it.text}` : `Pin: ${it.text}`} active={it.pinned} onClick={() => void c.pinMemory(it.id, !it.pinned)} />
            )}
            {it.type !== "episode" && it.status !== "superseded" && <IconButton icon="edit" size={13} label={`Edit: ${it.text}`} onClick={() => setEdit(it.text)} />}
            {moves.length > 1 && it.type !== "episode" && it.status !== "superseded" && <Select<ScopeKind | ""> value="" options={moves} onChange={(v) => v && void c.moveMemory(it.id, v)} width={112} />}
            <IconButton icon="trash" size={13} label={`Forget: ${it.text}`} onClick={() => void c.forgetMemory(it.id)} />
          </>
        )}
      </div>
    </li>
  );
}

export function MemorySheet({ c, s }: { c: Controller; s: UiState }) {
  const m = s.memory;
  const [tab, setTab] = useState<Tab>("items");
  const [note, setNote] = useState("");
  const [type, setType] = useState<MemoryType>("fact");
  const [scope, setScope] = useState<ScopeKind>("workspace");
  useEffect(() => {
    if (m.open && scope === "person" && !m.personWide) setScope("workspace");
  }, [m.open, m.personWide]);
  if (!m.open) return null;
  const cfg = readSettings(c.mini.settings);
  const off = !cfg.memory;
  const proposed = m.items.filter((i) => i.status === "proposed");
  const live = m.items.filter((i) => i.status === "active" && i.type !== "episode");
  const tasks = m.items.filter((i) => i.type === "episode" && i.status !== "proposed");
  const faded = m.items.filter((i) => i.status === "dormant" || i.status === "superseded");
  const add = async () => {
    if (!note.trim()) return;
    if (await c.addMemory(note, { type, scope })) setNote("");
  };
  const scopes: { value: ScopeKind; label: string }[] = [
    ...(m.personWide ? [{ value: "person" as const, label: "Follows me everywhere" }] : []),
    { value: "workspace", label: "This workspace" },
    ...(m.ctx.project ? [{ value: "project" as const, label: "This project" }] : []),
    ...(m.ctx.chatId ? [{ value: "chat" as const, label: "This chat only" }] : []),
  ];
  const groups: ScopeKind[] = ["person", "workspace", "project", "chat"];
  const list = (items: MemoryItem[], label: string, empty: { title: string; sub: string }) =>
    items.length === 0 ? (
      <Empty icon="note" title={empty.title} sub={empty.sub} />
    ) : (
      <div aria-label={label}>
        {groups.map((g) => {
          const part = items.filter((i) => i.scope === g);
          return part.length ? (
            <section key={g}>
              <div class="menu-head" style={{ padding: "8px 0 2px" }}>{scopeWords(g)}</div>
              <ul class="mem-list">{part.map((i) => <Row key={i.id} c={c} s={s} it={i} />)}</ul>
            </section>
          ) : null;
        })}
      </div>
    );
  return (
    <Sheet title="Memory" sub="What the agent knows, and where it learned it." width={500} onClose={() => c.closeMemory()} label="Agent memory">
      {off && <div class="muted" style={{ fontSize: 12.5 }}>Memory is off in the Agent's settings, so the agent does not see these and cannot change them.</div>}
      <Tabs<Tab>
        label="Memory"
        value={tab}
        onChange={setTab}
        items={[
          { value: "items", label: `Remembered${live.length ? ` · ${live.length}` : ""}` },
          { value: "suggested", label: `Suggested${proposed.length ? ` · ${proposed.length}` : ""}` },
          { value: "tasks", label: `Tasks${tasks.length ? ` · ${tasks.length}` : ""}` },
          { value: "faded", label: `Faded${faded.length ? ` · ${faded.length}` : ""}` },
        ]}
      />
      {m.error && <ErrorNote error={m.error} />}
      {m.notice && (
        <div class="notice" role="status">
          <Icon name="check" size={13} />
          <span style={{ flex: 1 }}>{m.notice}</span>
          {m.undo && <Button size="sm" kind="ghost" onClick={() => void c.undoMemory()}>Undo</Button>}
        </div>
      )}
      {!m.notice && m.undo && (
        <div class="notice" role="status">
          <Icon name="check" size={13} />
          <span style={{ flex: 1 }}>Saved.</span>
          <Button size="sm" kind="ghost" onClick={() => void c.undoMemory()}>Undo</Button>
        </div>
      )}
      {m.loading ? (
        <div style={{ display: "flex", justifyContent: "center", padding: 24 }}><Spinner size={16} /></div>
      ) : tab === "items" ? (
        <>
          <Field label="Add something" value={note} onInput={setNote} placeholder="I prefer short answers" onEnter={() => void add()} trailing={<Button size="sm" onClick={() => void add()} disabled={!note.trim()}>Add</Button>} hint="One short line. Passwords and keys are refused." />
          <div style={{ display: "flex", gap: 8 }}>
            <Select<MemoryType> value={type} onChange={setType} options={[{ value: "fact", label: "A fact" }, { value: "preference", label: "A preference" }, { value: "procedure", label: "A how-to" }]} width={150} />
            <Select<ScopeKind> value={scope} onChange={setScope} options={scopes} width={190} />
          </div>
          {list(live, "Remembered", { title: "Nothing remembered yet", sub: "Tell the agent “remember that I prefer…”, or add something above." })}
        </>
      ) : tab === "suggested" ? (
        list(proposed, "Suggested", { title: "Nothing waiting", sub: "When the agent is not sure it should keep something, it asks here first." })
      ) : tab === "tasks" ? (
        list(tasks, "Finished tasks", { title: "No finished tasks", sub: `Tasks the agent finishes are kept for ${cfg.memoryConfig.episodeDays} days so it can recall them. Keep one to hold it ${cfg.memoryConfig.keptDays} days.` })
      ) : (
        list(faded, "Faded", { title: "Nothing has faded", sub: "Items nobody uses fade out of the agent's view before they are deleted. They come back when you pin or edit them." })
      )}
      <div style={{ display: "flex", gap: 8, alignItems: "center", paddingTop: 4 }}>
        <span class="muted" style={{ fontSize: 12, flex: 1 }}>
          {m.personWide ? "Preferences you set in personal workspaces follow you. Organizations never see them." : "Memory stays in this workspace."}
        </span>
        <Button size="sm" kind="ghost" icon="download" onClick={() => void c.exportMemory("markdown").then((t) => download("mini-memory.md", t, "text/markdown"))}>Export</Button>
        <Button size="sm" kind="ghost" onClick={() => void c.exportMemory("json").then((t) => download("mini-memory.json", t, "application/json"))}>JSON</Button>
      </div>
    </Sheet>
  );
}
