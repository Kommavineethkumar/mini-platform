// The person's own agent commands: extra commands the Terminal should treat as coding agents, beside the ones it knows.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Disclosure, ErrorNote, LinkButton, useListMotion } from "@mini/kit";
import { AGENTS, KNOWN_AGENT_IDS, PATTERNS_MAX, patternError, readPatterns, type AgentId, type AgentPattern } from "./agents";

/** What the list says a pattern is treated as. */
export const patternAgentLabel = (p: AgentPattern): string => (p.agent ? AGENTS[p.agent].label : "Another agent");

export function AgentCommandsDialog(props: { patterns: AgentPattern[]; onSave: (next: AgentPattern[]) => void | Promise<void>; onClose: () => void }) {
  const [list, setList] = useState<AgentPattern[]>(props.patterns);
  const rows = useRef<HTMLDivElement>(null);
  useListMotion(rows, list.map((p) => p.pattern));
  const [pattern, setPattern] = useState("");
  const [agent, setAgent] = useState<AgentId | "">("");
  const [error, setError] = useState<string | null>(null);
  const liveList = useRef(list);
  const fields = useRef<{ pattern: string; agent: AgentId | "" }>({ pattern: "", agent: "" });
  const closed = useRef(false);
  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const composing = useRef(false);
  const [composingText, setComposingText] = useState(false);
  // "Matching rules" stays folded until the typed pattern uses * or ?, then opens once; the person can still fold it again.
  const [rulesOpen, setRulesOpen] = useState(false);
  const updatePattern = (text: string) => {
    if (/[*?]/.test(text) && !/[*?]/.test(fields.current.pattern)) setRulesOpen(true);
    fields.current.pattern = text;
    setPattern(text);
    setError(null);
  };
  const replaceList = (next: AgentPattern[]) => {
    liveList.current = next;
    setList(next);
  };
  const close = () => {
    if (closed.current || saving.current) return;
    closed.current = true;
    props.onClose();
  };
  const save = async () => {
    if (closed.current || saving.current || composing.current) return;
    saving.current = true;
    setBusy(true);
    setSaveError(null);
    try {
      await props.onSave(liveList.current);
    } catch {
      setSaveError("Mini couldn’t confirm the save. Your edits are still here.");
      return;
    } finally {
      saving.current = false;
      setBusy(false);
    }
    close();
  };

  // A removed row takes its button with it: the keyboard goes on to the next row's, or to the field once the list is empty.
  const field = useRef<HTMLInputElement>(null);
  const removed = useRef<number | null>(null);
  useEffect(() => {
    const at = removed.current;
    removed.current = null;
    if (at === null) return;
    const left = rows.current?.querySelectorAll<HTMLElement>(".prow:not([data-exit]) button") ?? [];
    (left[Math.min(at, left.length - 1)] ?? field.current)?.focus();
  }, [list]);

  const add = () => {
    const text = fields.current.pattern.trim();
    if (closed.current || saving.current || composing.current || !text) return;
    const current = liveList.current;
    const why = patternError(text)
      ?? (current.some((p) => p.pattern === text) ? "This pattern is already in the list." : null)
      ?? (current.length >= PATTERNS_MAX ? `You can keep up to ${PATTERNS_MAX} patterns. Remove one first.` : null);
    setError(why);
    if (why) return;
    replaceList(readPatterns([...current, { pattern: text, agent: fields.current.agent || null }]));
    fields.current = { pattern: "", agent: "" };
    setPattern("");
    setAgent("");
    field.current?.focus(); // Add turns itself off with the field empty; the next command starts in the field
  };

  return (
    <Dialog title="Agent commands" width={560}
      sub="Terminal already knows Claude Code, Codex, Gemini CLI and other common coding agents; add any other by how its command starts."
      onClose={() => close()}
      footer={<><span style={{ flex: 1 }} /><Button disabled={busy} onClick={close}>Cancel</Button><Button kind="primary" disabled={busy || composingText} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button></>}
    >
      <ErrorNote error={saveError} />
      <div ref={rows} class="plist">
        {list.map((p, i) => (
          <div class="prow" key={p.pattern} data-flip-key={p.pattern}>
            <b class="agpat">{p.pattern}</b><span class="muted">{patternAgentLabel(p)}</span>
            <span style={{ flex: 1 }} />
            <LinkButton tone="danger" label={`Remove ${p.pattern}`} disabled={busy} onClick={() => { if (closed.current || saving.current) return; removed.current = i; replaceList(liveList.current.filter((x) => x.pattern !== p.pattern)); }}>Remove</LinkButton>
          </div>
        ))}
        {!list.length && <p class="muted" style={{ fontSize: "var(--fs-sm)" }}>No commands added yet.</p>}
      </div>
      <form class="pform agadd" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <label class="pfield"><span>Command starts with</span>
          <input ref={field} class="inp" spellcheck={false} value={pattern} placeholder="my-agent" readOnly={busy} aria-invalid={error ? "true" : undefined}
            onInput={(e) => updatePattern(e.currentTarget.value)}
            onCompositionStart={() => { composing.current = true; setComposingText(true); }}
            onCompositionEnd={(e) => {
              composing.current = false;
              setComposingText(false);
              updatePattern(e.currentTarget.value);
            }} />
          {error && <span class="aerr" role="alert">{error}</span>}
        </label>
        <Disclosure title="Matching rules" open={rulesOpen} onToggle={setRulesOpen}>
          <p class="muted">Use * for any text and ? for any one character; the pattern then has to match the whole command.</p>
        </Disclosure>
        <label class="pfield"><span>Treat as</span>
          <select class="inp" value={agent} disabled={busy} onChange={(e) => {
            fields.current.agent = KNOWN_AGENT_IDS.find((id) => id === e.currentTarget.value) ?? "";
            setAgent(fields.current.agent);
          }}>
            <option value="">Another agent</option>
            {KNOWN_AGENT_IDS.map((id) => <option key={id} value={id}>{AGENTS[id].label}</option>)}
          </select>
        </label>
        <div><Button type="submit" disabled={busy || composingText || !pattern.trim()}>Add</Button></div>
      </form>
    </Dialog>
  );
}
