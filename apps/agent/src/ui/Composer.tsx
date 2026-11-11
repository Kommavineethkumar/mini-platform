// The composer: the message box with its pickers (context and images, mode, model and effort, Research, Ensemble), the
// context meter, the queue, the token-budget question and the model's checklist above it.
import { Button, ErrorNote, Icon, IconButton, ModelEffortSelector, Spinner, type EffortLevel, type ModelOption } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { slashMatches } from "../core/skills";
import type { Mode, ModelInfo } from "../core/types";
import { modelKey } from "../platform/common";
import { TodoList, attIcon, kTokens, openModelSettings } from "./common";
import type { AttachSource, Controller, UiState } from "./controller";
import { EFFORT_INFO, effortFor } from "./effort";
import { IMAGE_ACCEPT, IMAGE_ERRORS, dragHasFiles, imageFiles, imageSrc } from "./images";

// ---------------------------------------------------------------- menus

function Menu({ children, onClose, label, align = "left", width = 280 }: { children: ComponentChildren; onClose: () => void; label: string; align?: "left" | "right"; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    (el?.querySelector("button") as HTMLButtonElement | null)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const items = [...(el?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        const i = items.indexOf(document.activeElement as HTMLButtonElement);
        items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
        e.preventDefault();
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);
  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 34 }} />
      <div ref={ref} role="menu" aria-label={label} style={{ position: "absolute", bottom: "calc(100% + 6px)", [align]: 0, width, maxHeight: 360, overflow: "auto", borderRadius: 12, background: "var(--pop)", boxShadow: "var(--pop-shadow)", padding: 6, zIndex: 35, display: "flex", flexDirection: "column", gap: 2 }}>
        {children}
      </div>
    </>
  );
}

const MODE_INFO: Record<Mode, { label: string; sub: string; icon: string }> = {
  ask: { label: "Ask", sub: "Asks before changing anything", icon: "hand" },
  full: { label: "Full", sub: "Changes Mini data; asks for external and destructive", icon: "shield" },
  read: { label: "Read", sub: "Only reads; never changes anything", icon: "eye" },
};

function ModePicker({ c, s }: { c: Controller; s: UiState }) {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: "relative" }}>
      <button type="button" class="pick" aria-haspopup="menu" aria-expanded={open} aria-label={`Mode: ${MODE_INFO[s.mode].label}`} onClick={() => setOpen(!open)}>
        <Icon name={MODE_INFO[s.mode].icon} size={12} />{MODE_INFO[s.mode].label}<Icon name="down" size={11} />
      </button>
      {open && (
        <Menu label="Mode" onClose={() => setOpen(false)}>
          <div class="menu-head">Mode</div>
          {(["ask", "full", "read"] as Mode[]).map((m) => (
            <button type="button" role="menuitemradio" aria-checked={s.mode === m} class="mrow" onClick={() => { c.setMode(m); setOpen(false); }}>
              <span class="l">{MODE_INFO[m].label}<span style={{ flex: 1 }} />{s.mode === m && <Icon name="check" size={13} />}</span>
              <span class="s">{MODE_INFO[m].sub}</span>
            </button>
          ))}
          <div class="s muted" style={{ fontSize: 11.5, padding: "6px 8px" }}>Mini's agent mode setting and your rules decide what is enforced.</div>
        </Menu>
      )}
    </span>
  );
}

function modelLabel(m: ModelInfo): string {
  return m.name ?? m.id;
}

/** A popover that is not a menu (it holds a radio group and a slider): Escape or a click outside closes it and focus goes back. */
function Pop({ children, onClose, label, width = 300 }: { children: ComponentChildren; onClose: () => void; label: string; width?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    const back = document.activeElement as HTMLElement | null;
    (el?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], [role="slider"], button') ?? el)?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
      back?.focus?.();
    };
    // Outside the popover and its trigger (the wrapping element): the trigger toggles on its own.
    const away = (e: Event) => { if (!el?.parentElement?.contains(e.target as Node)) onClose(); };
    document.addEventListener("keydown", key);
    document.addEventListener("pointerdown", away, true);
    return () => { document.removeEventListener("keydown", key); document.removeEventListener("pointerdown", away, true); };
  }, []);
  return (
    <div ref={ref} role="dialog" aria-label={label} tabIndex={-1} class="effort-pop" style={{ width }}>
      {children}
    </div>
  );
}

const modelSub = (m: ModelInfo) =>
  [m.provider, m.providerKind && m.providerKind !== m.provider ? m.providerKind : "", m.contextWindow ? `${kTokens(m.contextWindow)} context` : "", m.default ? "default" : ""].filter(Boolean).join(" · ");

/** Model and reasoning effort in one place: the kit's selector (model chips, effort detents) plus a way to Settings › Models. */
function ModelPicker({ c, s }: { c: Controller; s: UiState }) {
  const [open, setOpen] = useState(false);
  const cur = s.models.find((m) => modelKey(m) === s.model);
  // Older states (and tests) may carry only `thinking`; the effort shown follows it.
  const effort: EffortLevel = s.effort ?? effortFor(s.thinking);
  const info = EFFORT_INFO[effort];
  const options: ModelOption[] = s.models.map((m) => ({ id: modelKey(m), label: modelLabel(m), sub: modelSub(m) || undefined }));
  return (
    <span style={{ position: "relative" }}>
      <button type="button" class="pick" aria-haspopup="dialog" aria-expanded={open} aria-label={`Model: ${cur ? modelLabel(cur) : "none"}, effort ${info.label}`} onClick={() => setOpen(!open)}>
        {cur ? modelLabel(cur) : s.models.length ? "Model" : "No model"}
        <span class="pick-sep" aria-hidden="true" />
        <Icon name="zap" size={12} />{info.label}<Icon name="down" size={11} />
      </button>
      {open && (
        <Pop label="Model and effort" onClose={() => setOpen(false)} width={300}>
          <ModelEffortSelector models={options} model={s.model} onModelChange={(id) => c.setModel(id)} effort={effort} onEffortChange={(e) => c.setEffort(e)} label="Model and effort" />
          {!s.models.length && <div class="muted" style={{ fontSize: 12.5, padding: "2px 4px" }}>No models yet. Effort applies once you add one.</div>}
          <div class="s muted" style={{ fontSize: 11.5, padding: "2px 4px", lineHeight: 1.45 }}>{info.sub} Models without reasoning ignore effort; reasoning shows collapsed in the thread.</div>
          <div style={{ height: 1, background: "var(--hair)", margin: "2px 0" }} />
          <button type="button" class="mrow" onClick={() => { setOpen(false); openModelSettings(c); }}>
            <span class="l"><Icon name="gear" size={13} />Model settings…</span>
          </button>
        </Pop>
      )}
    </span>
  );
}

/** How full the model's context is. Click to summarize older messages now. */
export function ContextMeter({ c, s }: { c: Controller; s: UiState }) {
  const m = c.contextMeter();
  if (!m) return null;
  const pct = Math.min(100, Math.round(m.ratio * 100));
  const label = `Context ${m.estimated ? "about " : ""}${pct}% full (${kTokens(m.used)} of ${kTokens(m.window)} tokens)`;
  return (
    <button type="button" class={`meter${m.near ? " near" : ""}`} title={`${label}. ${m.near ? "Older messages are summarized automatically when you send." : "Click to summarize older messages now."}`} aria-label={`${label}. Summarize older messages`} disabled={s.session.running || s.compacting} onClick={() => void c.compact()}>
      {s.compacting ? <Spinner size={10} /> : <span class="meter-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>}
      <span>{pct}%</span>
    </button>
  );
}

/** A run reached its token budget: continue for another budget's worth, or stop. */
export function BudgetCard({ c, s }: { c: Controller; s: UiState }) {
  const q = s.budgetAsk;
  if (!q) return null;
  return (
    <div class="req" role="alertdialog" aria-label="Token budget reached">
      <Icon name="warn" size={16} color="var(--agent-ink)" />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div class="q">This run has used {kTokens(q.used)} tokens</div>
        <div class="sub">Its budget is {kTokens(q.limit)}. Continue for another {kTokens(Math.max(1, c.budgetStep()))}, or stop here and keep what it found.</div>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <Button size="sm" kind="primary" onClick={() => c.answerBudget("continue")}>Continue</Button>
          <Button size="sm" onClick={() => c.answerBudget("stop")}>Stop</Button>
        </div>
      </div>
    </div>
  );
}

function SlashMenu({ items, onPick }: { items: ReturnType<typeof slashMatches>; onPick: (name: string) => void }) {
  return (
    <div class="slash" role="listbox" aria-label="Skills and commands">
      {items.map((it, i) => (
        <button type="button" role="option" aria-selected={i === 0} class="mrow" onMouseDown={(e) => { e.preventDefault(); onPick(it.name); }}>
          <span class="l"><Icon name={it.kind === "command" ? "layers" : "wand"} size={12} />/{it.name}</span>
          {it.description && <span class="s">{it.description}</span>}
        </button>
      ))}
    </div>
  );
}

/** "+ Add": an image or screenshot from disk, and the context the installed apps can read (this page, the terminal, a file, a Browser screenshot). */
function AttachPicker({ c, s, sources, onPickImages }: { c: Controller; s: UiState; sources: AttachSource[]; onPickImages: () => void }) {
  const [open, setOpen] = useState(false);
  const [path, setPath] = useState("");
  const [askPath, setAskPath] = useState<AttachSource | null>(null);
  return (
    <span style={{ position: "relative" }}>
      <button type="button" class="pick" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} disabled={!!s.attaching}>
        {s.attaching ? <Spinner size={10} /> : <Icon name="plus" size={12} />}Add
      </button>
      {open && (
        <Menu label="Add context" onClose={() => { setOpen(false); setAskPath(null); }} width={260}>
          <div class="menu-head">Add context</div>
          {askPath ? (
            <form style={{ display: "flex", gap: 6, padding: 6 }} onSubmit={(e) => { e.preventDefault(); if (path.trim()) { void c.attach(askPath, path.trim()); setOpen(false); setAskPath(null); setPath(""); } }}>
              <input class="inp" aria-label="File path" placeholder="~/project/README.md" value={path} onInput={(e) => setPath((e.target as HTMLInputElement).value)} autoFocus />
              <Button type="submit" size="sm" kind="primary">Add</Button>
            </form>
          ) : (
            <>
              <button type="button" role="menuitem" class="mrow" onClick={() => { setOpen(false); onPickImages(); }}>
                <span class="l"><Icon name="upload" size={13} />Image or screenshot…</span>
                <span class="s">PNG, JPEG, WebP or GIF; or paste or drop one</span>
              </button>
              {sources.map((src) => (
                <button type="button" role="menuitem" class="mrow" onClick={() => { if (src.needsPath) setAskPath(src); else { void c.attach(src); setOpen(false); } }}>
                  <span class="l"><Icon name={src.icon} size={13} />{src.label}</span>
                  <span class="s">{src.action}</span>
                </button>
              ))}
            </>
          )}
        </Menu>
      )}
    </span>
  );
}

/** What is going with the next message: context chips and image thumbnails, each removable. */
function AttachmentChips({ c, s }: { c: Controller; s: UiState }) {
  return (
    <>
      {s.attachments.map((a, i) => {
        const src = imageSrc(a);
        return src ? (
          <span class="chip img-chip" title={`${a.label} · image, sent with your next message`}>
            <img src={src} alt={a.label} />
            <span class="img-label">{a.label}</span>
            <button type="button" aria-label={`Remove ${a.label}`} onClick={() => c.detach(i)}><Icon name="x" size={11} /></button>
          </span>
        ) : (
          <span class="chip" title={`${a.label} · ${a.text.length.toLocaleString()} characters, sent with your next message`}><Icon name={attIcon(a.kind)} size={12} />{a.label}<button type="button" aria-label={`Remove ${a.label}`} onClick={() => c.detach(i)}><Icon name="x" size={11} /></button></span>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------- Ensemble

/** Ensemble (2×2 verify): what the chip says, and the `team:` prefix the core understands. */
export const ENSEMBLE_INFO = "Two teams of two work on it independently with read-only tools and debate in a team forum, then their answers are synthesized. Answers are unverified.";
/** The text to send with Ensemble on: `team:` once, never twice, and never in front of a command or skill. */
export function ensembleText(text: string, on: boolean): string {
  const t = text.trim();
  if (!on || !t || t.startsWith("/") || /^team(-verify)?:/i.test(t)) return text;
  return `team: ${t}`;
}

/** The composer's Ensemble chip: one click turns the next message into a 2×2 verify, with the badge saying so. */
function EnsembleChip({ c, s, compact }: { c: Controller; s: UiState; compact?: boolean }) {
  const on = !!s.ensemble;
  return (
    <button type="button" class={`pick ensemble${on ? " on" : ""}`} aria-pressed={on} aria-label={compact ? "Ensemble (2×2 verify)" : undefined}
      title={`Ensemble (2×2 verify): ${ENSEMBLE_INFO}${s.session.running ? " Applies to a message that starts a new turn, not to steering this one." : ""}`}
      onClick={() => c.setEnsemble?.(!on)}>
      <Icon name="users" size={12} />{compact ? "2×2" : "Ensemble"}
    </button>
  );
}

// ---------------------------------------------------------------- queue

export function Queue({ c, s }: { c: Controller; s: UiState }) {
  const st = s.session;
  const note = st.waiting ? (
    <div class="queue" role="status">
      <Spinner size={11} />
      <span class="muted">Waiting for a free slot: {s.slots.running} of {s.slots.limit} runs are going.</span>
      <span style={{ flex: 1 }} />
      <Button size="sm" kind="ghost" onClick={() => c.stop()}>Cancel</Button>
    </div>
  ) : st.pauseRequested && st.running ? (
    <div class="queue" role="status">
      <Icon name="clock" size={13} color="var(--muted)" />
      <span class="muted">{st.runId && s.runs[st.runId]?.takenOver ? "You took this run over. It holds until you hand it back." : st.runId && s.runs[st.runId]?.paused ? "Paused. The run holds at its next step." : "Pausing… the run holds at its next step."}</span>
      <span style={{ flex: 1 }} />
      <Button size="sm" kind="ghost" onClick={() => st.runId && void (s.runs[st.runId]?.takenOver ? c.handBack(st.runId) : c.requestResume(st.runId))}>{st.runId && s.runs[st.runId]?.takenOver ? "Hand back" : "Resume"}</Button>
    </div>
  ) : null;
  if (!st.queue.length && !note) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
      {note}
      {s.session.queue.map((q) => (
        <div class="queue">
          <Icon name="clock" size={13} color="var(--muted)" />
          <span class="muted">Queued:</span>
          <span class="t">{q.text}</span>
          {!s.session.running && <Button size="sm" kind="ghost" onClick={() => c.session.resume()}>Send now</Button>}
          {!s.conv?.bot && <IconButton icon="x" label={`Remove queued message: ${q.text}`} size={13} onClick={() => c.removeQueued(q.id)} />}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- composer

export function Composer({ c, s, compact, placeholder }: { c: Controller; s: UiState; compact?: boolean; placeholder?: string }) {
  const [text, setText] = useState("");
  const [drag, setDrag] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const running = s.session.running;
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(200, el.scrollHeight)}px`;
  }, [text]);
  const pre = s.prefill;
  useEffect(() => {
    // Another view (Browser, Terminal, the palette) handed us a prompt: put it in the composer for the person to read and send.
    if (!pre) return;
    setText(pre.text);
    c.saveDraft(s.conv?.id, pre.text);
    const el = ta.current;
    if (el) {
      el.focus();
      el.setSelectionRange(pre.text.length, pre.text.length);
    }
    c.consumePrefill(pre.n);
  }, [pre?.n]);
  const convId = s.conv?.id;
  const followUp = c.followUpDefault();
  // What Enter does while a run is going, and what Alt+Enter does instead.
  const submit = (flip = false) => {
    if (!text.trim() || s.failedSend) return;
    const how = running ? (flip ? (followUp === "steer" ? "queue" : "steer") : followUp) : undefined;
    const submitted = text;
    // A queued follow-up starts its own turn, so Ensemble applies; a message that steers the running turn stays plain.
    const ensemble = !!s.ensemble && how !== "steer";
    void c.send(ensembleText(submitted, ensemble), how ? { how } : {}).then((sent) => {
      if (!sent || ta.current?.value !== submitted) return;
      setText("");
      c.saveDraft(convId, "");
      // Ensemble is for one message: the next one is an ordinary turn again unless the chip is pressed again.
      if (ensemble) c.setEnsemble?.(false);
    });
  };
  // The unsent text of a chat is kept (and thrown away with the chat).
  useEffect(() => {
    let live = true;
    void c.draftOf(convId).then((d) => {
      if (live && d && !ta.current?.value) setText(d);
    });
    return () => {
      live = false;
    };
  }, [convId]);
  const slash = slashMatches(text, s.skills);
  const wasSlash = useRef(false);
  useEffect(() => {
    // Typing "/" is the cue to refresh the list (an app may have been installed since the view opened).
    if (text === "/" && !wasSlash.current) void c.loadSkills();
    wasSlash.current = text.startsWith("/");
  }, [text]);
  const pick = (name: string) => {
    const value = `/${name} `;
    setText(value);
    c.saveDraft(convId, value);
    ta.current?.focus();
  };
  const sources = c.attachSources();
  const noModels = s.modelsLoaded && !s.models.length;
  // Images: pasted, dropped on the composer, or picked from disk. Other files are refused in words.
  const takeImages = (files: File[], label?: string) => { if (files.length) void c.attachImageFiles?.(files, label); };
  const box = useRef<HTMLDivElement>(null);
  const live = useRef({ c, noModels, takeImages });
  live.current = { c, noModels, takeImages };
  useEffect(() => {
    // Plain listeners (not props): every engine that drags files fires these, whatever it exposes as `on…` properties.
    const el = box.current;
    if (!el) return;
    const takes = (e: DragEvent) => dragHasFiles(e.dataTransfer) && !live.current.noModels;
    const enter = (e: DragEvent) => {
      if (!takes(e)) return;
      e.preventDefault();
      dragDepth.current++;
      setDrag(true);
    };
    const over = (e: DragEvent) => {
      if (!takes(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const leave = () => {
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (!dragDepth.current) setDrag(false);
    };
    const drop = (e: DragEvent) => {
      dragDepth.current = 0;
      setDrag(false);
      if (!takes(e)) return;
      e.preventDefault();
      const files = imageFiles(e.dataTransfer);
      if (files.length) live.current.takeImages(files, "Dropped image");
      else live.current.c.set?.({ error: IMAGE_ERRORS.type });
    };
    const on: [string, (e: DragEvent) => void][] = [["dragenter", enter], ["dragover", over], ["dragleave", leave], ["drop", drop]];
    for (const [name, fn] of on) el.addEventListener(name, fn as EventListener);
    return () => { for (const [name, fn] of on) el.removeEventListener(name, fn as EventListener); };
  }, []);
  return (
    <div class="composer-wrap">
      <div class="composer-inner">
        <TodoList items={c.todoItems()} />
        {s.ensemble && (
          <div class="ensemble-badge" role="status">
            <Icon name="users" size={12} />
            <span><b>Ensemble on</b> for your next message. {ENSEMBLE_INFO}</span>
            <IconButton icon="x" size={12} label="Turn Ensemble off" onClick={() => c.setEnsemble?.(false)} />
          </div>
        )}
        {s.failedSend && !s.conv?.bot && <div class="queue" role="alert">
          <span>Saved message (not retried; outcome may be unknown): {s.failedSend.text} ({s.failedSend.attachments?.length ?? 0} attachments)</span>
          <Button size="sm" onClick={() => void c.restoreFailedSend(text)}>Restore to composer</Button>
          <Button size="sm" onClick={() => void c.discardFailedSend()}>Clear saved copy</Button>
        </div>}
        <Queue c={c} s={s} />
        <BudgetCard c={c} s={s} />
        {s.error && <ErrorNote error={s.error} />}
        {s.info && <div class="muted" role="status" style={{ fontSize: 12.5 }}>{s.info}</div>}
        <div ref={box} class={`composer${drag ? " drag" : ""}`}>
          {drag && <div class="drop-hint" aria-hidden="true"><Icon name="upload" size={14} />Drop images to attach them</div>}
          {(s.attachments.length > 0 || compact) && (
            <div class="chips">
              <AttachmentChips c={c} s={s} />
              {compact && <AttachPicker c={c} s={s} sources={sources} onPickImages={() => picker.current?.click()} />}
            </div>
          )}
          {slash.length > 0 && <SlashMenu items={slash} onPick={pick} />}
          <label class="visually-hidden" for="ag-input">Message the agent</label>
          <textarea
            id="ag-input"
            ref={ta}
            rows={1}
            value={text}
            disabled={noModels}
            placeholder={noModels ? "Add a model in Settings › Models to start" : placeholder ?? (running ? (followUp === "steer" ? "Steer the run: it stops what it is saying and takes this in (Alt+Enter queues instead)" : "Reply, or ask something else (sent when this run is done; Alt+Enter steers instead)") : "Ask the agent to do something")}
            onInput={(e) => {
              const v = (e.target as HTMLTextAreaElement).value;
              setText(v);
              c.saveDraft(convId, v);
            }}
            onPaste={(e) => {
              const files = imageFiles(e.clipboardData);
              if (!files.length) return;
              // A copied picture has no text to paste; a copied page with pictures keeps its text in the box.
              if (!e.clipboardData?.getData("text/plain")) e.preventDefault();
              takeImages(files, "Pasted image");
            }}
            onKeyDown={(e) => {
              if (e.key === "Tab" && slash.length && !e.shiftKey) {
                e.preventDefault();
                pick(slash[0].name);
              } else if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                // "/tri" + Enter completes the name; "/triage" + Enter sends.
                if (slash.length && text.trim() !== `/${slash[0].name}`) pick(slash[0].name);
                else submit(e.altKey);
              }
            }}
          />
          <input ref={picker} type="file" accept={IMAGE_ACCEPT} multiple hidden aria-hidden="true" tabIndex={-1} class="visually-hidden" data-image-picker
            onChange={(e) => { const el = e.currentTarget; takeImages(imageFiles({ files: el.files }), "Image"); el.value = ""; }} />
          <div class="bar">
            {!compact && <AttachPicker c={c} s={s} sources={sources} onPickImages={() => picker.current?.click()} />}
            <ModePicker c={c} s={s} />
            <ModelPicker c={c} s={s} />
            <button type="button" class="pick" aria-pressed={s.research} onClick={() => c.setResearch(!s.research)} title="Research: read more sources, cite them, allow more steps">
              <Icon name="book" size={12} />Research
            </button>
            <EnsembleChip c={c} s={s} compact={compact} />
            <span style={{ flex: 1 }} />
            <ContextMeter c={c} s={s} />
            {running && (
              <button type="button" class="send stop" aria-label="Stop" title="Stop" onClick={() => c.stop()}>
                <Icon name="stop" size={13} />
              </button>
            )}
            <button type="button" class="send" aria-label={running ? (followUp === "steer" ? "Steer the run" : "Queue message") : "Send"} title={running ? (followUp === "steer" ? "Steer the run now (Alt+Enter queues)" : "Queue message (Alt+Enter steers)") : "Send"} disabled={!text.trim() || noModels || !!s.failedSend} onClick={() => submit()}>
              <Icon name="up" size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
