// A bot's working memory (`bot-mem:<id>`), key by key: see what it keeps, correct it, add to it, remove from it.
import { Button, Chip, IconButton, Select, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { botMemorySlots } from "../../core/bot-state";
import type { BotMemoryDoc, BotMemoryEntry, Conversation } from "../../core/types";
import type { Controller } from "../controller";
import { Confirm } from "./Confirm";
import { LoadFailed } from "./LoadFailed";
import { deleteBotMemory, errText, parseMemoryValue, readBotMemory, setBotMemory } from "./actions";

type Kind = NonNullable<BotMemoryEntry["kind"]> | "";
const KINDS: { value: Kind; label: string }[] = [{ value: "", label: "Plain value" }, { value: "cursor", label: "Cursor" }, { value: "seen", label: "Seen list" }, { value: "summary", label: "Summary" }, { value: "note", label: "Note" }];
const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2) ?? String(v));
/**
 * Customs (labs), round sixty-three: a key can keep one value per Room and one shared value. Each is its own row; `slot`
 * names it by its Room ("" shared), and is left out for a key with one value, so that key reads and changes as before.
 */
interface MemRow { key: string; entry: BotMemoryEntry; slot?: string; label: string }
function memRows(doc: BotMemoryDoc | undefined): MemRow[] {
  const rows: MemRow[] = [];
  for (const [k, e] of Object.entries(doc?.keys ?? {}).sort((a, b) => a[0].localeCompare(b[0]))) {
    const slots = botMemorySlots(e);
    if (slots.length < 2) { rows.push({ key: k, entry: slots[0] ?? e, label: k }); continue; }
    for (const s of slots) rows.push({ key: k, entry: s, slot: s.room ?? "", label: `${k} (${s.room ? `kept in ${s.roomName ?? "one room"}` : "shared"})` });
  }
  return rows;
}
const rowId = (r: Pick<MemRow, "key" | "slot">) => (r.slot === undefined ? r.key : `${r.key}\u0000${r.slot}`);
const when = (ms: number) => (ms > 0 ? new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "");

export function MemoryInspector({ c, conv, running, rev = 0, onChanged }: { c: Controller; conv: Conversation; running: boolean; rev?: number; onChanged?: () => void }) {
  const [doc, setDoc] = useState<BotMemoryDoc | undefined>();
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [kind, setKind] = useState<Kind>("");
  const [editing, setEditing] = useState<string | undefined>();
  const [draft, setDraft] = useState("");
  const initialDraft = useRef("");
  const editBox = useRef<HTMLTextAreaElement>(null);
  const composingEdit = useRef(false);
  const [editComposing, setEditComposing] = useState(false);
  const composeEdit = (active: boolean) => { composingEdit.current = active; setEditComposing(active); };
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | undefined>();
  const [retry, setRetry] = useState(0);
  const [asking, setAsking] = useState<{ botId: string; key: string; entry: string; slot?: string; roomName?: string }>();
  const [note, setNote] = useState<{ ok: boolean; text: string } | undefined>();
  useEffect(() => {
    let on = true;
    void readBotMemory(c, conv.id).then((d) => { if (on) { setFailed(undefined); setDoc(d); } }, (e) => { if (on) setFailed(errText(e)); });
    return () => { on = false; };
  }, [conv.id, rev, retry]);
  const act = async (fn: () => Promise<BotMemoryDoc>, done: string, after?: () => void) => {
    setBusy(true);
    setNote(undefined);
    try {
      setDoc(await fn());
      after?.();
      setNote({ ok: true, text: done });
      onChanged?.();
    } catch (e) {
      const m = errText(e);
      setNote({ ok: false, text: /active or interrupted run/i.test(m) ? `${conv.title} is busy right now. Change its memory when it is idle.` : m });
    } finally {
      setBusy(false);
    }
  };
  const add = () => {
    const k = key.trim();
    if (!k) { setNote({ ok: false, text: "Enter a key." }); return; }
    if (!value.trim()) { setNote({ ok: false, text: "Enter a value." }); return; }
    void act(() => setBotMemory(c, conv.id, k, parseMemoryValue(value), kind || undefined), `Saved “${k}”.`, () => { setKey(""); setValue(""); setKind(""); });
  };
  const openEdit = (key: string, slot: string | undefined, entry: BotMemoryEntry) => {
    const next = rowId({ key, slot });
    if (editing !== undefined && (editing === next || composingEdit.current || (editBox.current?.value ?? draft) !== initialDraft.current)) {
      if (editing !== next) setNote({ ok: false, text: "Save or cancel your current edit before opening another key." });
      editBox.current?.focus();
      return;
    }
    composeEdit(false);
    initialDraft.current = show(entry.value);
    setEditing(next);
    setDraft(initialDraft.current);
    setNote(undefined);
  };
  const entries = Object.keys(doc?.keys ?? {});
  const rows = memRows(doc);
  const kept = useRef<HTMLUListElement>(null);
  useListMotion(kept, rows.map(rowId), { layout: editing ?? "" });
  const seen = Object.entries(doc?.seen ?? {});
  const lock = busy || running;
  const why = running ? "Wait for the current run to finish" : undefined;
  const whyId = `mem-why-${conv.id}`;
  // An icon button has no room for the reason, so its name carries it.
  const named = (name: string) => (why ? `${name} (${why.toLowerCase()})` : name);
  return (
    <section class="bsx-memory" aria-label="Working memory inspector">
      <div class="bs-card-title">Working memory{entries.length ? <span class="muted">{entries.length} key{entries.length === 1 ? "" : "s"}</span> : null}</div>
      {failed !== undefined ? <LoadFailed what={`what ${conv.title} keeps`} reason={failed} onRetry={() => setRetry((n) => n + 1)} /> : !doc ? <div class="muted" role="status">Loading…</div> : entries.length ? (
        <ul ref={kept} class="bsx-mem-list">
          {rows.map(({ key: k, entry: e, slot, label }) => (
            <li class="bsx-mem-row" key={rowId({ key: k, slot })} data-flip-key={rowId({ key: k, slot })} data-key={k}>
              <div class="bsx-mem-head">
                <code class="bsx-mem-key">{k}</code>
                {e.kind && <Chip>{KINDS.find((x) => x.value === e.kind)?.label ?? e.kind}</Chip>}
                {/* Customs (labs), round sixty-one: written in a Room, so runs elsewhere never read it. An edit keeps it there. */}
                {e.room && <Chip>{e.roomName ? `Kept in ${e.roomName}` : "Kept in one room"}</Chip>}
                {/* Round sixty-three: beside a Room's value of the same key, the one every Room reads. */}
                {slot === "" && <Chip>Shared</Chip>}
                <span class="muted bsx-mem-when">{when(e.updatedAt)}</span>
                <IconButton icon="edit" label={named(`Edit memory key: ${label}`)} disabled={lock} onClick={() => openEdit(k, slot, e)} />
                <IconButton icon="trash" label={named(`Delete memory key: ${label}`)} disabled={lock} onClick={() => setAsking({ botId: conv.id, key: k, entry: JSON.stringify(e), ...(slot !== undefined ? { slot, ...(e.roomName ? { roomName: e.roomName } : {}) } : {}) })} />
              </div>
              {editing === rowId({ key: k, slot }) ? (
                <div class="bsx-mem-edit">
                  <textarea ref={editBox} class="inp bs-payload" rows={3} spellcheck={false} aria-label={`Value of ${label}`} value={draft}
                    onInput={(ev) => setDraft(ev.currentTarget.value)}
                    onCompositionStart={() => composeEdit(true)}
                    onCompositionEnd={(ev) => {
                      if (!composingEdit.current) return;
                      composeEdit(false);
                      setDraft(ev.currentTarget.value);
                    }} />
                  <div class="bs-row">
                    <Button size="sm" kind="primary" disabled={lock || editComposing || !draft.trim()} onClick={() => {
                      const value = editBox.current?.value;
                      if (lock || composingEdit.current || !value?.trim()) return;
                      void act(() => setBotMemory(c, conv.id, k, parseMemoryValue(value), undefined, slot), `Saved “${k}”.`, () => setEditing(undefined));
                    }}>Save value</Button>
                    <Button size="sm" kind="ghost" onClick={() => { composeEdit(false); setEditing(undefined); setNote(undefined); }}>Cancel edit</Button>
                  </div>
                </div>
              ) : <pre class="bsx-mem-value">{show(e.value)}</pre>}
            </li>
          ))}
        </ul>
      ) : <div class="muted">{conv.title} keeps nothing yet. Add a key to give it a starting point.</div>}
      {seen.length > 0 && <div class="hint">Already-seen lists: {seen.map(([n, items]) => `${n} (${items.length})`).join(", ")}.</div>}
      {why && <div class="hint" id={whyId} role="status">{why}.</div>}
      <fieldset class="bs-group bs-add">
        <legend class="lbl">Add or replace a key</legend>
        <div class="bs-fields">
          <div><label class="lbl">Key<input class="inp" value={key} maxLength={120} placeholder="lastCheckedAt" onInput={(e) => setKey(e.currentTarget.value)} /></label></div>
          <Select label="Kind" value={kind} options={KINDS} onChange={setKind} />
        </div>
        <textarea class="inp bs-payload" rows={2} spellcheck={false} aria-label="Memory value" value={value} placeholder={'Text, a number, or JSON such as ["pr-7", "pr-9"]'} onInput={(e) => setValue(e.currentTarget.value)} />
        <div class="bs-row"><Button size="sm" icon="plus" disabled={lock} describedBy={why ? whyId : undefined} onClick={add}>Add key</Button></div>
      </fieldset>
      {asking !== undefined && (
        <Confirm
          title={`Delete the key "${asking.key}"?`}
          body={asking.slot === undefined ? `${conv.title} will forget it. This cannot be undone.` : `Only the value ${asking.slot ? `kept in ${asking.roomName ?? "one room"}` : "every room shares"} goes; the key's other values stay. This cannot be undone.`}
          confirmLabel="Delete key"
          onCancel={() => setAsking(undefined)}
          onConfirm={async () => {
            const k = asking.key;
            setAsking(undefined);
            const shown = asking.slot === undefined ? doc?.keys[k] : botMemorySlots(doc?.keys[k]).find((x) => (x.room ?? "") === asking.slot);
            if (lock || failed !== undefined || asking.botId !== conv.id || JSON.stringify(shown) !== asking.entry) {
              setNote({ ok: false, text: "This memory key changed or is no longer available. Review it before deleting." });
              return;
            }
            await act(() => (asking.slot === undefined ? deleteBotMemory(c, conv.id, k, asking.entry) : deleteBotMemory(c, conv.id, k, asking.entry, asking.slot)).catch((error: unknown) => {
              setRetry((n) => n + 1);
              throw error;
            }), `Deleted “${k}”.`, () => { if (editing === rowId({ key: k, slot: asking.slot })) setEditing(undefined); });
          }}
        />
      )}
      {note && <div class={note.ok ? "bs-ok" : "bs-error"} role={note.ok ? "status" : "alert"}>{note.text}</div>}
    </section>
  );
}
