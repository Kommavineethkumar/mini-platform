// A1 · Agent chat (full page / pane): conversation list, thread, composer.
import { Button, Empty, Icon, IconButton, Skeleton, Tile, ago } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Controller, UiState } from "./controller";
import { MemorySheet } from "./MemorySheet";
import { Composer, NoModels, RunBody, StatusPill, attIcon, openRun, useCtl } from "./parts";

function useWide(min: number) {
  const [wide, setWide] = useState(() => window.innerWidth >= min);
  useEffect(() => {
    const on = () => setWide(window.innerWidth >= min);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, [min]);
  return wide;
}

/** Keep the thread pinned to the bottom while new content streams in, unless the person scrolled up. */
function useStickToBottom(dep: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const on = () => (pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    el.addEventListener("scroll", on);
    return () => el.removeEventListener("scroll", on);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [dep]);
  return ref;
}

const LIST_STATUS: Record<string, [string, string]> = { waiting: ["Needs you", "needs"], running: ["Working", "working"], done: ["Done", ""], stopped: ["Stopped", ""], error: ["Failed", ""] };

function ConvList({ c, s }: { c: Controller; s: UiState }) {
  return (
    <nav class="ag-list" aria-label="Chats">
      <div style={{ display: "flex", alignItems: "center", padding: "10px 8px 6px 14px" }}>
        <span style={{ fontWeight: 650, fontSize: 13 }}>Chats</span>
        <span style={{ flex: 1 }} />
        <IconButton icon="plus" label="New chat" onClick={() => c.newChat()} disabled={s.session.running} />
      </div>
      <div style={{ flex: 1, overflow: "auto", display: "flex", flexDirection: "column", gap: 1, paddingBottom: 8 }}>
        {s.convs.length === 0 && <div class="muted" style={{ fontSize: 12.5, padding: "6px 14px" }}>No chats yet.</div>}
        {s.convs.map((cv) => {
          const live = s.session.running && s.session.conversationId === cv.id ? (s.runs[s.session.runId ?? ""]?.status ?? "running") : cv.lastStatus;
          const [label, cls] = LIST_STATUS[live ?? ""] ?? ["", ""];
          return (
            <div class="row" aria-current={s.conv?.id === cv.id ? "page" : undefined} style={{ padding: 0 }}>
              <button type="button" onClick={() => void c.open(cv.id)} style={{ flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 8, border: 0, background: "transparent", height: 28, padding: "0 0 0 8px", textAlign: "left" }}>
                <Icon name="agent" size={13} color="var(--agent)" />
                <span class="t">{cv.title}</span>
                <span class={`status ${cls}`}>{cls ? label : ago(cv.updatedAt)}</span>
              </button>
              <span class="del"><IconButton icon="trash" size={13} label={`Delete chat ${cv.title}`} onClick={() => void c.remove(cv.id)} /></span>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

function suggestions(s: UiState): string[] {
  const ids = new Set(s.actions.map((a) => a.id.replace(/\.v\d+$/, "")));
  const out: string[] = [];
  if (ids.has("notes.list") || ids.has("notes.search")) out.push("What's in my notes?");
  if (ids.has("notes.create")) out.push("Make a note: call the dentist on Friday");
  if ([...ids].some((i) => i.startsWith("browser."))) out.push("Summarize the page I'm on");
  if ([...ids].some((i) => i.startsWith("terminal."))) out.push("Explain the last terminal error");
  out.push("What can you do in this workspace?");
  return out.slice(0, 4);
}

function Welcome({ c, s }: { c: Controller; s: UiState }) {
  return (
    <div class="welcome">
      <Tile icon="agent" size={44} radius={12} color="var(--agent)" />
      <h2>What should I do?</h2>
      <div class="muted" style={{ fontSize: 13, maxWidth: 440 }}>
        I work through your apps' actions{s.actions.length ? ` (${new Set(s.actions.filter((a) => a.appId !== "dev.mini.agent").map((a) => a.appId)).size} apps)` : ""}. Mini asks you before anything external or destructive.
      </div>
      <div class="suggest">
        {suggestions(s).map((t) => <Button size="sm" onClick={() => c.send(t)}>{t}</Button>)}
      </div>
    </div>
  );
}

export function Chat({ c }: { c: Controller }) {
  const s = useCtl(c);
  const wide = useWide(720);
  const [showList, setShowList] = useState<boolean | null>(null);
  const listOpen = showList ?? wide;
  const conv = s.conv;
  const currentRun = conv?.lastRunId ? s.runs[conv.lastRunId] : undefined;
  const liveRun = s.session.running && s.session.conversationId === conv?.id ? s.runs[s.session.runId ?? ""] : undefined;
  const tick = conv ? `${conv.items.length}:${Object.values(s.runs).map((r) => r.segments.length + ":" + (r.segments[r.segments.length - 1] as { text?: string })?.text?.length + r.status).join(",")}` : "";
  const scroll = useStickToBottom(tick);
  const noModels = s.modelsLoaded && !s.models.length;

  return (
    <div class="ag-shell">
      {listOpen && <ConvList c={c} s={s} />}
      <main class="ag-main">
        <header class="ag-head">
          <IconButton icon="sidebar" label={listOpen ? "Hide chats" : "Show chats"} onClick={() => setShowList(!listOpen)} />
          <span class="crumb"><Icon name="agent" size={14} color="var(--agent)" />Agent</span>
          <span class="muted">/</span>
          <span class="title">{conv?.title ?? "New chat"}</span>
          {(liveRun ?? currentRun) && <StatusPill status={(liveRun ?? currentRun)!.status} />}
          <span style={{ flex: 1 }} />
          {s.session.running && <Button size="sm" icon="stop" onClick={() => c.stop()}>Stop</Button>}
          {currentRun && <IconButton icon="list" label="Open run inspector" onClick={() => openRun(c, currentRun.id)} />}
          <IconButton icon="note" label="Memory" onClick={() => void c.openMemory()} active={s.memory.open} />
          <IconButton icon="edit" label="New chat" onClick={() => c.newChat()} disabled={s.session.running} />
        </header>
        <div class="ag-scroll" ref={scroll}>
          {!s.ready ? (
            <div class="ag-thread"><Skeleton width="60%" /><Skeleton width="80%" /><Skeleton width="40%" /></div>
          ) : noModels && !conv ? (
            <NoModels c={c} />
          ) : !conv ? (
            <Welcome c={c} s={s} />
          ) : (
            <div class="ag-thread" aria-live="polite">
              {conv.items.map((it) =>
                it.kind === "user" ? (
                  <div class="msg-user" key={it.id}>
                    {it.attachments && it.attachments.length > 0 && (
                      <div class="att">{it.attachments.map((a) => <span class="chip"><Icon name={attIcon(a.kind)} size={11} />{a.label}</span>)}</div>
                    )}
                    {it.text}
                  </div>
                ) : it.kind === "note" ? (
                  <div class="note-line" key={it.id} role="status"><span>{it.text}</span></div>
                ) : s.runs[it.runId] ? (
                  <RunBody key={it.id} run={s.runs[it.runId]} c={c} />
                ) : (
                  <Skeleton key={it.id} width="50%" />
                ),
              )}
              {s.session.running && s.session.conversationId !== conv.id && (
                <Empty icon="agent" title="The agent is working in another chat" sub="Messages you send now are queued there." />
              )}
            </div>
          )}
        </div>
        <Composer c={c} s={s} />
        <MemorySheet c={c} s={s} />
      </main>
    </div>
  );
}
