// A bot's working memory (`bot-mem:<id>`), key by key: see what it keeps, correct it, add to it, remove from it.
import { Button, Chip, IconButton, Select } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { BotMemoryDoc, BotMemoryEntry, Conversation } from "../../core/types";
import type { Controller } from "../controller";
import { Confirm } from "./Confirm";
import { LoadFailed } from "./LoadFailed";
import { deleteBotMemory, errText, parseMemoryValue, readBotMemory, setBotMemory } from "./actions";

type Kind = NonNullable<BotMemoryEntry["kind"]> | "";
const KINDS: { value: Kind; label: string }[] = [{ value: "", label: "Plain value" }, { value: "cursor", label: "Cursor" }, { value: "seen", label: "Seen list" }, { value: "summary", label: "Summary" }, { value: "note", label: "Note" }];
const show = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2) ?? String(v));
const when = (ms: number) => (ms > 0 ? new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "");

export function MemoryInspector({ c, conv, running, rev = 0, onChanged }: { c: Controller; conv: Conversation; running: boolean; rev?: number; onChanged?: () => void }) {
  const [doc, setDoc] = useState<BotMemoryDoc | undefined>();
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  const [kind, setKind] = useState<Kind>("");
  const [editing, setEditing] = useState<string | undefined>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | undefined>();
  const [retry, setRetry] = useState(0);
  const [asking, setAsking] = useState<{ botId: string; key: string; entry: string }>();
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
  const entries = Object.entries(doc?.keys ?? {}).sort((a, b) => a[0].localeCompare(b[0]));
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
        <ul class="bsx-mem-list">
          {entries.map(([k, e]) => (
            <li class="bsx-mem-row" key={k} data-key={k}>
              <div class="bsx-mem-head">
                <code class="bsx-mem-key">{k}</code>
                {e.kind && <Chip>{KINDS.find((x) => x.value === e.kind)?.label ?? e.kind}</Chip>}
                {/* Customs (labs), round sixty-one: written in a Room, so runs elsewhere never read it. An edit keeps it there. */}
                {e.room && <Chip>{e.roomName ? `Kept in ${e.roomName}` : "Kept in one room"}</Chip>}
                <span class="muted bsx-mem-when">{when(e.updatedAt)}</span>
                <IconButton icon="edit" label={named(`Edit memory key: ${k}`)} disabled={lock} onClick={() => { setEditing(k); setDraft(show(e.value)); setNote(undefined); }} />
                <IconButton icon="trash" label={named(`Delete memory key: ${k}`)} disabled={lock} onClick={() => setAsking({ botId: conv.id, key: k, entry: JSON.stringify(e) })} />
              </div>
              {editing === k ? (
                <div class="bsx-mem-edit">
                  <textarea class="inp bs-payload" rows={3} spellcheck={false} aria-label={`Value of ${k}`} value={draft} onInput={(ev) => setDraft(ev.currentTarget.value)} />
                  <div class="bs-row">
                    <Button size="sm" kind="primary" disabled={lock || !draft.trim()} onClick={() => void act(() => setBotMemory(c, conv.id, k, parseMemoryValue(draft)), `Saved “${k}”.`, () => setEditing(undefined))}>Save value</Button>
                    <Button size="sm" kind="ghost" onClick={() => setEditing(undefined)}>Cancel edit</Button>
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
          body={`${conv.title} will forget it. This cannot be undone.`}
          confirmLabel="Delete key"
          onCancel={() => setAsking(undefined)}
          onConfirm={async () => {
            const k = asking.key;
            setAsking(undefined);
            if (lock || failed !== undefined || asking.botId !== conv.id || JSON.stringify(doc?.keys[k]) !== asking.entry) {
              setNote({ ok: false, text: "This memory key changed or is no longer available. Review it before deleting." });
              return;
            }
            await act(() => deleteBotMemory(c, conv.id, k, asking.entry).catch((error: unknown) => {
              setRetry((n) => n + 1);
              throw error;
            }), `Deleted “${k}”.`, () => { if (editing === k) setEditing(undefined); });
          }}
        />
      )}
      {note && <div class={note.ok ? "bs-ok" : "bs-error"} role={note.ok ? "status" : "alert"}>{note.text}</div>}
    </section>
  );
}
