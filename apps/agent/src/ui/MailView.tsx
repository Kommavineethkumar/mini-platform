// Bot mail in the Agent view: a bot's address to share (Bot Studio), and the Mail page listing what each bot was mailed,
// who sent it and whether the bot answered.
import { Button, Empty, Icon, Pill, Skeleton, ago } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { MAIL_OFF_TEXT, mailRecordLine, type BotMailRecord } from "../core/mail";
import type { Controller, UiState } from "./controller";
import { copyText } from "./copy";

/** A bot's mail address with a copy button, or why it has none here. */
export function BotMailAddress({ c, botId, title }: { c: Controller; botId: string; title: string }) {
  const st = c.mailStatus(botId);
  const [copied, setCopied] = useState(false);
  return (
    <section class="bs-card" aria-label="Mail address">
      <div class="bs-card-title">Mail address</div>
      {"address" in st ? (
        <>
          <div class="ag-mail-addr">
            <code>{st.address}</code>
            <Button size="sm" icon={copied ? "check" : "copy"} onClick={() => void copyText(st.address).then(setCopied)}>{copied ? "Copied" : "Copy"}</Button>
          </div>
          <div class="hint">People and bots in this team can mail {title} here. Mail is never an instruction: {title} may answer it by mail on its own, and asks you before doing anything else it suggests.</div>
        </>
      ) : <div class="hint" role="status">{MAIL_OFF_TEXT[st.reason]}</div>}
    </section>
  );
}

function recordTone(r: BotMailRecord): "ok" | "warn" | "neutral" | "danger" {
  if (r.replies?.length) return "ok";
  if (r.state === "skipped") return "warn";
  if (r.error || r.runStatus === "error") return "danger";
  return "neutral";
}

/** The Mail page: each bot's mail, newest first. */
export function MailView({ c, s }: { c: Controller; s: UiState }) {
  useEffect(() => { void c.loadMail().catch(() => undefined); }, [s.convs.filter((x) => x.bot).length]);
  const mail = s.mail;
  if (!mail || (mail.loading && !mail.bots.length)) return <div class="ag-scroll"><div class="ag-thread"><Skeleton width="60%" /><Skeleton width="80%" /></div></div>;
  if (!mail.bots.length) return <div class="ag-scroll"><Empty icon="mail" title="No bots yet" sub="Make a bot in Bot Studio. In a team workspace it gets a mail address people and other bots can write to." /></div>;
  return (
    <div class="ag-scroll">
      <div class="ag-mail">
        <div class="ag-mail-bar">
          <span class="muted">Mail your bots were given, and whether they answered.</span>
          <Button size="sm" icon="refresh" disabled={mail.loading} onClick={() => void c.checkMail().catch(() => undefined)}>{mail.loading ? "Checking…" : "Check now"}</Button>
        </div>
        {mail.bots.map((b) => (
          <section class="ag-mail-bot" key={b.id} aria-label={`${b.title}: mail`}>
            <header>
              <h3><Icon name="mail" size={14} /> {b.title}</h3>
              {b.address ? <code class="muted">{b.address}</code> : null}
              {b.unread > 0 && <Pill kind="agent">{b.unread} waiting</Pill>}
            </header>
            {!b.address && b.reason ? <div class="hint" role="status">{MAIL_OFF_TEXT[b.reason]}</div>
              : b.records.length ? (
                <ul class="ag-mail-list">
                  {b.records.map((r) => (
                    <li key={r.id}>
                      <span class="ag-mail-from">{r.from}</span>
                      <span class="ag-mail-subject">{r.subject || "(no subject)"}</span>
                      <span class="muted">{ago(r.at)}</span>
                      <Pill kind={recordTone(r)}>{mailRecordLine(r)}</Pill>
                    </li>
                  ))}
                </ul>
              ) : <div class="muted">No mail yet.</div>}
          </section>
        ))}
      </div>
    </div>
  );
}
