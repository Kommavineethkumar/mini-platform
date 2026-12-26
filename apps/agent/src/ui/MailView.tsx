// Bot mail in the Agent view: a bot's address to share and whose mail it accepts (Bot Studio), and the Mail page listing
// what each bot was mailed, who sent it, whether the bot answered, and the mail that waits for its owner to start it.
// AGT-49: the page has Inbox / Answers / Held tabs with counts; held mail has "Start it", Ignore and Delete (with Undo).
import type { Address } from "@mini/types";
import { Button, Empty, EmptyPanel, Icon, IconSwapButton, Pill, Skeleton, Tabs, ago, useSettle, SETTLE_SM } from "@mini/kit";
import { BotFaceOf } from "./BotFace";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { MAIL_OFF_TEXT, mailRecordLine, mailTabsOf, parseMailAllow, type BotMailRecord, type MailTab } from "../core/mail";
import type { Controller, UiState } from "./controller";
import { toastError } from "./common";
import { copyText } from "./copy";

/** A bot's mail address with a copy button, or why it has none here; and who besides its owner it takes mail from. */
export function BotMailAddress({ c, botId, title, allow = [] }: { c: Controller; botId: string; title: string; allow?: Address[] }) {
  const st = c.mailStatus(botId);
  // Copied shows for a moment and goes back to rest; a copy that did not happen says so instead of looking like one.
  const copy = async (address: string) => {
    const ok = await copyText(address);
    if (!ok) toastError(c, "Could not copy the address. Select it and copy it yourself.");
    return ok;
  };
  const saved = allow.join("\n");
  const [text, setText] = useState(saved);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setText(saved); }, [saved]);
  const save = async () => {
    const parsed = parseMailAllow(text);
    if ("error" in parsed) { setNote(parsed.error); return; }
    setBusy(true);
    try {
      await c.setBotMailAllow(botId, parsed.allow);
      setNote(parsed.allow.length ? "Saved." : "Saved: only you and your own bots.");
    } catch (e) {
      setNote(`Not saved: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(false); }
  };
  const id = `mail-allow-${botId}`;
  return (
    <section class="bs-card" aria-label="Mail address">
      <div class="bs-card-title">Mail address</div>
      {"address" in st ? (
        <>
          <div class="ag-mail-addr">
            <code>{st.address}</code>
            <IconSwapButton class="sm" icon="copy" activeIcon="check" label="Copy address" activeLabel="Copied" size={14} onClick={() => copy(st.address)}>Copy</IconSwapButton>
          </div>
          <div class="hint">People and bots in this team can mail {title} here. Mail from you and your own bots starts {title} at once; anyone else's waits on the Mail page until you start it. Mail is never an instruction: {title} works on it in a chat of its own, without what you said to it here, and asks you before doing anything it suggests or answering anyone but you and your bots.</div>
          <label class="lbl" for={id}>Also accept mail from</label>
          <textarea id={id} class="inp" rows={2} placeholder="user:<id> or bot:<ownerId>/<botId>, one per line" value={text} onInput={(e) => { setText((e.target as HTMLTextAreaElement).value); setNote(""); }} />
          <div class="bs-row">
            <Button size="sm" disabled={busy || text === saved} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</Button>
            {note && <span class="muted" role="status">{note}</span>}
          </div>
        </>
      ) : <div class="hint" role="status">{MAIL_OFF_TEXT[st.reason]}</div>}
    </section>
  );
}

function recordTone(r: BotMailRecord): "ok" | "warn" | "neutral" | "danger" | "agent" {
  if (r.state === "waiting") return "agent";
  if (r.replies?.length) return "ok";
  if (r.state === "skipped") return "warn";
  if (r.error || r.runStatus === "error") return "danger";
  return "neutral";
}

/** A mail just deleted from the page, kept here so Undo can put it back. */
interface Deleted { botId: string; id: string; from: string; subject?: string }

function DeletedMailRow({ c, deleted, onDone, onNote }: {
  c: Controller; deleted: Deleted; onDone: () => void; onNote: (note: string) => void;
}) {
  const current = useRef<Deleted>();
  const restoring = useRef<Deleted>();
  const [pending, setPending] = useState<Deleted>();
  useLayoutEffect(() => {
    current.current = deleted;
    return () => { current.current = undefined; };
  }, [c, deleted]);
  const undo = async () => {
    if (current.current !== deleted || restoring.current === deleted) return;
    restoring.current = deleted;
    setPending(deleted);
    onNote("");
    try {
      const ok = await c.restoreMail(deleted.botId, deleted.id);
      if (current.current !== deleted) return;
      // Keep a confirmed result from being repeated by this row before it leaves the page.
      current.current = undefined;
      onDone();
      if (!ok) onNote("That mail can't be brought back now.");
    } catch (e) {
      if (current.current === deleted) onNote(e instanceof Error ? e.message : String(e));
    } finally {
      if (restoring.current === deleted) {
        restoring.current = undefined;
        if (current.current === deleted) setPending(undefined);
      }
    }
  };
  const name = deleted.subject ? `“${deleted.subject}”` : `the mail from ${deleted.from}`;
  return <span class="ag-mail-undo-row">
    <span>Deleted {name}.</span>
    <Button size="sm" kind="ghost" label={`Undo deleting ${name}`} disabled={pending === deleted} onClick={() => void undo()}>
      {pending === deleted ? "Restoring…" : "Undo"}
    </Button>
  </span>;
}

/** Start, ignore or delete one mail that waits for the owner. */
function WaitingActions({ c, botId, r, onDeleted }: { c: Controller; botId: string; r: BotMailRecord; onDeleted: (d: Deleted) => void }) {
  type Decision = "start" | "ignore" | "delete";
  const [pending, setPending] = useState<Decision>();
  const busy = pending !== undefined;
  const acting = useRef(false);
  const [note, setNote] = useState("");
  const act = async (what: Decision) => {
    if (acting.current) return;
    acting.current = true;
    setPending(what);
    setNote("");
    try {
      if (what === "ignore") await c.declineMail(botId, r.id);
      else if (what === "delete") {
        if (await c.deleteMail(botId, r.id)) onDeleted({ botId, id: r.id, from: r.from, ...(r.subject ? { subject: r.subject } : {}) });
        else setNote("This mail was already handled.");
      } else {
        const out = await c.approveMail(botId, r.id);
        if (out === "busy") setNote("The bot is busy. Try again when it is done.");
        if (out === "gone") setNote("This mail was already handled.");
      }
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally { acting.current = false; setPending(undefined); }
  };
  const what = r.subject ? `“${r.subject}”` : `the mail from ${r.from}`;
  const progress = pending === "start" ? "Starting…" : pending === "ignore" ? "Ignoring…" : pending === "delete" ? "Deleting…" : "";
  return (
    <span class="ag-mail-acts">
      <Button size="sm" kind="primary" disabled={busy} onClick={() => void act("start")}>{pending === "start" ? progress : "Start it"}</Button>
      <Button size="sm" disabled={busy} onClick={() => void act("ignore")}>{pending === "ignore" ? progress : "Ignore"}</Button>
      <Button size="sm" kind="ghost" icon="trash" label={`${pending === "delete" ? "Deleting" : "Delete"} ${what}`} disabled={busy} onClick={() => void act("delete")}>{pending === "delete" ? progress : "Delete"}</Button>
      <span class={note ? "muted" : "visually-hidden"} role="status">{progress || note}</span>
    </span>
  );
}

const MAIL_TABS: { value: MailTab; label: string }[] = [
  { value: "inbox", label: "Inbox" },
  { value: "answers", label: "Answers" },
  { value: "held", label: "Held" },
];

const TAB_EMPTY: Record<MailTab, string> = { inbox: "No mail yet.", answers: "No answers yet.", held: "Nothing held for you." };

const preciseMailTime = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "long" });

/** Keep the row compact while exposing the recorded date and time to assistive tech. */
function MailTime({ at }: { at: number }) {
  const date = new Date(at);
  if (!Number.isFinite(at) || !Number.isFinite(date.getTime())) return <span class="muted">Time unavailable</span>;
  const precise = preciseMailTime.format(date);
  return <time class="muted" dateTime={date.toISOString()} title={precise}>
    <span aria-hidden="true">{ago(at)}</span><span class="visually-hidden">{precise}</span>
  </time>;
}

/** The Mail page: each bot's mail, newest first, under the Inbox, Answers or Held tab. */
export function MailView({ c, s, onNewBot }: { c: Controller; s: UiState; onNewBot?: () => void }) {
  const botIds = new Set(s.convs.filter((bot) => bot.bot).map((bot) => bot.id));
  const rosterKey = JSON.stringify([...botIds].sort());
  useEffect(() => { void c.loadMail().catch(() => undefined); }, [c, rosterKey]);
  const [tab, setTab] = useState<MailTab>("inbox");
  const [deleted, setDeleted] = useState<Deleted[]>([]);
  const [undoNote, setUndoNote] = useState<{ botId: string; text: string }>();
  // Another tab picked: the list below settles into place.
  const panel = useRef<HTMLDivElement>(null);
  useSettle(panel, tab, SETTLE_SM);
  const mail = s.mail;
  if (!mail) return <div class="ag-scroll"><div class="ag-thread"><Skeleton width="60%" /><Skeleton width="80%" /></div></div>;
  if (!botIds.size) return <div class="ag-scroll"><Empty icon="mail" title="No bots yet" sub="This is where each bot's mail shows. In a team workspace a bot gets a mail address people and other bots can write to." action={onNewBot && <Button kind="primary" icon="plus" haspopup="dialog" onClick={onNewBot}>New bot</Button>} /></div>;
  // A held roster read can still return after the view switches to a bot with the same name.
  const bots = mail.bots.filter((bot) => botIds.has(bot.id));
  const missingBots = bots.length < botIds.size;
  const complete = !missingBots && bots.every((bot) => bot.records !== undefined);
  const visibleDeleted = deleted.filter((entry) => botIds.has(entry.botId));
  const visibleNote = undoNote && botIds.has(undoNote.botId) ? undoNote.text : undefined;
  const items = MAIL_TABS.map((t) => {
    const count = complete ? bots.reduce((n, b) => n + (b.records?.filter((r) => mailTabsOf(r).includes(t.value)).length ?? 0), 0) : undefined;
    return { value: t.value, label: <>{t.label}<span class="ag-mail-count num" aria-hidden="true">{count ?? "?"}</span><span class="visually-hidden">, {count ?? "count unavailable"}</span></> };
  });
  return (
    <div class="ag-scroll mini-settle-sm">
      <div class="ag-mail">
        <div class="ag-mail-bar">
          <span class="muted">Mail your bots were given, and whether they answered. Mail from anyone but you and your own bots is held until you start it.</span>
          <Button size="sm" icon="refresh" disabled={mail.loading} onClick={() => void c.checkMail().catch(() => undefined)}>{mail.loading ? "Checking…" : "Check now"}</Button>
        </div>
        <div class="ag-mail-tabs"><Tabs label="Bot mail" items={items} value={tab} onChange={setTab} /></div>
        {(visibleDeleted.length > 0 || visibleNote) && (
          <div class="ag-mail-undo" role="status">
            {visibleDeleted.map((d) => (
              <DeletedMailRow key={`${d.botId}:${d.id}`} c={c} deleted={d} onNote={(text) => setUndoNote(text ? { botId: d.botId, text } : undefined)}
                onDone={() => setDeleted((rows) => rows.filter((row) => row !== d))} />
            ))}
            {visibleNote && <span class="muted">{visibleNote}</span>}
          </div>
        )}
        <div ref={panel} class="ag-mail-panel" role="tabpanel" aria-label={MAIL_TABS.find((t) => t.value === tab)?.label} data-tab={tab}>
          {missingBots && <p class="muted" role="status">{mail.loading ? "Checking mail for the current bots…" : "Mail is not yet available for every current bot."}</p>}
          {bots.map((b) => {
            const waiting = b.records?.filter((r) => r.state === "waiting").length ?? 0;
            const records = b.records?.filter((r) => mailTabsOf(r).includes(tab));
            return (
              <section class="ag-mail-bot" key={b.id} aria-label={`${b.title}: mail`}>
                <header>
                  <h3><BotFaceOf s={s} id={b.id} size="sm" otherwise={<Icon name="mail" size={14} />} /> {b.title}</h3>
                  {b.address ? <code class="muted">{b.address}</code> : null}
                  {waiting > 0 && <Pill kind="agent">{waiting} waiting for you</Pill>}
                  {b.unread > 0 && <Pill kind="neutral">{b.unread} unread</Pill>}
                </header>
                {!records && <div class="hint">
                  <span role="status">{mail.loading ? "Checking saved mail…" : "Could not read saved mail."}</span>{" "}<Button size="sm" disabled={mail.loading} onClick={() => void c.loadMail().catch(() => undefined)}>Retry saved mail</Button>
                </div>}
                {!b.address && b.reason ? <div class="hint" role="status">{MAIL_OFF_TEXT[b.reason]}</div>
                  : records?.length ? (
                    <ul class="ag-mail-list">
                      {records.map((r) => r.notice ? (
                        // The portal's own line about the bot's mail: never shown as something anyone wrote.
                        <li key={r.id} class="ag-mail-notice" role="note">
                          <span class="ag-mail-from"><Icon name="warn" size={12} /> Portal</span>
                          <span class="ag-mail-subject">{mailRecordLine(r)}</span>
                          <MailTime at={r.at} />
                        </li>
                      ) : (
                        <li key={r.id} data-state={r.state}>
                          <span class="ag-mail-from">{r.from}</span>
                          <span class="ag-mail-subject">{r.subject || "(no subject)"}</span>
                          <MailTime at={r.at} />
                          <span class="ag-mail-state"><Pill kind={recordTone(r)}>{mailRecordLine(r)}</Pill></span>
                          {r.state === "waiting" && <WaitingActions c={c} botId={b.id} r={r} onDeleted={(d) => setDeleted((x) => [...x.filter((y) => !(y.botId === d.botId && y.id === d.id)), d].slice(-5))} />}
                        </li>
                      ))}
                    </ul>
                  ) : records && <EmptyPanel size="inline" icon={null} title={TAB_EMPTY[tab]} />}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
