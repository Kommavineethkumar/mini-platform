// Bot mail in the Agent view: a bot's address to share and whose mail it accepts (Bot Studio), and the Mail page listing
// what each bot was mailed, who sent it, whether the bot answered, and the mail that waits for its owner to start it.
import type { Address } from "@mini/types";
import { Button, Empty, EmptyPanel, Icon, IconSwapButton, Pill, Skeleton, ago } from "@mini/kit";
import { BotFaceOf } from "./BotFace";
import { useEffect, useState } from "preact/hooks";
import { MAIL_OFF_TEXT, mailRecordLine, parseMailAllow, type BotMailRecord } from "../core/mail";
import type { Controller, UiState } from "./controller";
import { toast, toastError } from "./common";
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
          <textarea id={id} rows={2} placeholder="user:<id> or bot:<ownerId>/<botId>, one per line" value={text} onInput={(e) => { setText((e.target as HTMLTextAreaElement).value); setNote(""); }} />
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

/** Start or ignore one mail that waits for the owner. */
function WaitingActions({ c, botId, r }: { c: Controller; botId: string; r: BotMailRecord }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const act = async (start: boolean) => {
    setBusy(true);
    setNote("");
    try {
      if (!start) await c.declineMail(botId, r.id);
      else {
        const out = await c.approveMail(botId, r.id);
        if (out === "busy") setNote("The bot is busy. Try again when it is done.");
        if (out === "gone") setNote("This mail was already handled.");
      }
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  return (
    <span class="ag-mail-acts">
      <Button size="sm" kind="primary" disabled={busy} onClick={() => void act(true)}>{busy ? "Starting…" : "Start"}</Button>
      <Button size="sm" disabled={busy} onClick={() => void act(false)}>Ignore</Button>
      {note && <span class="muted" role="status">{note}</span>}
    </span>
  );
}

/** The Mail page: each bot's mail, newest first. */
export function MailView({ c, s, onNewBot }: { c: Controller; s: UiState; onNewBot?: () => void }) {
  useEffect(() => { void c.loadMail().catch(() => undefined); }, [s.convs.filter((x) => x.bot).length]);
  const mail = s.mail;
  if (!mail || (mail.loading && !mail.bots.length)) return <div class="ag-scroll"><div class="ag-thread"><Skeleton width="60%" /><Skeleton width="80%" /></div></div>;
  if (!mail.bots.length) return <div class="ag-scroll"><Empty icon="mail" title="No bots yet" sub="This is where each bot's mail shows. In a team workspace a bot gets a mail address people and other bots can write to." action={onNewBot && <Button kind="primary" icon="plus" haspopup="dialog" onClick={onNewBot}>New bot</Button>} /></div>;
  return (
    <div class="ag-scroll">
      <div class="ag-mail">
        <div class="ag-mail-bar">
          <span class="muted">Mail your bots were given, and whether they answered. Mail from anyone but you and your own bots waits for you to start it.</span>
          <Button size="sm" icon="refresh" disabled={mail.loading} onClick={() => void c.checkMail().catch(() => undefined)}>{mail.loading ? "Checking…" : "Check now"}</Button>
        </div>
        {mail.bots.map((b) => {
          const waiting = b.records.filter((r) => r.state === "waiting").length;
          return (
            <section class="ag-mail-bot" key={b.id} aria-label={`${b.title}: mail`}>
              <header>
                <h3><BotFaceOf s={s} id={b.id} size="sm" otherwise={<Icon name="mail" size={14} />} /> {b.title}</h3>
                {b.address ? <code class="muted">{b.address}</code> : null}
                {waiting > 0 && <Pill kind="agent">{waiting} waiting for you</Pill>}
                {b.unread > 0 && <Pill kind="neutral">{b.unread} unread</Pill>}
              </header>
              {!b.address && b.reason ? <div class="hint" role="status">{MAIL_OFF_TEXT[b.reason]}</div>
                : b.records.length ? (
                  <ul class="ag-mail-list">
                    {b.records.map((r) => r.notice ? (
                      // The portal's own line about the bot's mail: never shown as something anyone wrote.
                      <li key={r.id} class="ag-mail-notice" role="note">
                        <span class="ag-mail-from"><Icon name="warn" size={12} /> Portal</span>
                        <span class="ag-mail-subject">{mailRecordLine(r)}</span>
                        <span class="muted">{ago(r.at)}</span>
                      </li>
                    ) : (
                      <li key={r.id}>
                        <span class="ag-mail-from">{r.from}</span>
                        <span class="ag-mail-subject">{r.subject || "(no subject)"}</span>
                        <span class="muted">{ago(r.at)}</span>
                        <Pill kind={recordTone(r)}>{mailRecordLine(r)}</Pill>
                        {r.state === "waiting" && <WaitingActions c={c} botId={b.id} r={r} />}
                      </li>
                    ))}
                  </ul>
                ) : <EmptyPanel size="inline" icon={null} title="No mail yet." />}
            </section>
          );
        })}
      </div>
    </div>
  );
}
