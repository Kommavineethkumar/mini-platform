import { useEffect, useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, Pill, Toggle } from "@mini/kit";
import { api, type Channel, type ChannelAccount } from "../../api/client";
import { useAction, useNow, useRowMotion } from "../common/hooks";
import { Code, ConfirmDialog, ErrorState, Loading } from "../common/ui";
import { MoreOptions, SectionHead, Setting, SettingGroup } from "../settings/SettingsUi";
import { useChannels } from "./useChannels";
import "../settings/settingsPages.css";

// Its name, the credentials it needs, how to get them, what it calls an account's id and whether it can run on this computer all
// come from the host (`Channel`), so a new platform needs no change here. Only the order, and which ones start on a developer
// site, are said below.
const STATES: Record<Channel["state"], { label: string; kind: "neutral" | "progress" | "ok" | "danger" }> = {
  off: { label: "Off", kind: "neutral" },
  connecting: { label: "Connecting…", kind: "progress" },
  on: { label: "On", kind: "ok" },
  error: { label: "Error", kind: "danger" },
};
/** Platforms where the person first makes an app of their own on the platform's developer site (their adapters' setup help says how). */
const DEVELOPER_SITE: ReadonlySet<string> = new Set(["discord", "slack", "whatsapp"]);
/** How long a code is good for when the host's expiry cannot be read (the spec's nine minutes). */
const CODE_MS = 9 * 60_000;

const at = (handle: string) => (handle.startsWith("@") ? handle : `@${handle}`);
const who = (account: ChannelAccount) => account.name || (account.handle ? at(account.handle) : "Unnamed account");
const when = (since: string) => new Date(since).toLocaleString();
/**
 * What tells one account from another: its handle if it has one beside a name, then the platform's own id for it. The
 * name and the handle are whatever the sender chose, so two accounts can show the same ones; the id is the platform's.
 */
const identity = (channel: Channel, account: ChannelAccount) =>
  `${account.name && account.handle ? `${at(account.handle)} · ` : ""}${channel.accountLabel} ${account.id}`;
/** What the channel keeps in the keystore, as a sentence names it: its one field ("bot token"), or "credentials". */
const secret = (channel: Channel) => (channel.credentials.length === 1 ? (channel.credentials[0]?.label ?? "credential").toLowerCase() : "credentials");
const helpText = { whiteSpace: "pre-line" } as const;
const stepList = { margin: 0, paddingLeft: "var(--sp-4)", lineHeight: "var(--lh)" } as const;
const stacked = { flexDirection: "column", alignItems: "stretch", gap: "var(--sp-2)" } as const;
const side = { display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap", justifyContent: "flex-end" } as const;

export function ChannelsPanel() {
  const load = useChannels();
  const data = load.data;
  const ready = data?.channels.filter((c) => !waiting(c)) ?? [];
  // The quickest to set up first, then the ones that start on a developer site; the host's order otherwise.
  const rank = (c: Channel) => (c.id === "telegram" ? 0 : DEVELOPER_SITE.has(c.id) ? 2 : 1);
  const rest = (data?.channels.filter(waiting) ?? []).sort((a, b) => rank(a) - rank(b));
  const head = <SectionHead title="Channels" sub="Chat with Mini from another app. Sending, paying and deleting still need your OK in Mini." />;
  if (!data) return <>{head}{load.error ? <ErrorState title="Channels are unavailable" error={load.error} cause={load.cause} onRetry={load.reload} safe="No channel, token or account was changed." /> : <Loading />}</>;
  return <>
    {head}
    <ErrorNote error={load.error} />
    {data.channels.length === 0 && <SettingGroup><div class="set-row muted" style={{ fontSize: "var(--fs-sm)" }}>No channels are available on this Mini.</div></SettingGroup>}
    {/* A platform that is set up (or holds something) keeps its own card, first. The rest are one card of calm rows, each
        opening its setup in place, so the page never shows every form at once (docs/dev/SIMPLE_FIRST.md). */}
    {ready.map((channel) => <ChannelCard key={channel.id} channel={channel} reload={load.reload} blocked={!!load.error} />)}
    {rest.length > 0 && <SettingGroup id="channels-add" title={ready.length ? "Add another chat app" : "Chat apps"}>
      {rest.map((channel) => <ChannelCard key={channel.id} channel={channel} reload={load.reload} blocked={!!load.error} />)}
    </SettingGroup>}
  </>;
}

/** Whether a channel still holds something: a saved credential, a webhook, an account, or its switch on. */
const holds = (c: Channel) => c.enabled || (c.credentials.length > 0 && c.hasToken) || !!c.webhook || c.accounts.length > 0;
/** Drawn as a row under "Chat apps": nothing kept, and either not set up yet or not able to run here. */
const waiting = (c: Channel) => !holds(c) && (!c.available || !c.hasToken);

/** The one sentence for a platform that cannot run here. The host's reason is a phrase with no full stop. */
export const unavailableText = (reason: string | undefined): string =>
  reason === "Needs macOS" ? "Works only on a Mac."
    : reason === "Sign in to a portal first" ? "Join an organisation first, in Settings › Accounts › Accounts and organisations."
    : `Not available on this computer${reason ? `: ${reason}` : ""}`;

function ChannelCard({ channel, reload, blocked }: { channel: Channel; reload: () => Promise<void>; blocked: boolean }) {
  const act = useAction();
  const [values, setValues] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState(false);
  const [open, setOpen] = useState(false);
  // The code comes once, from the pair call, and is in no later list: it lives here and nowhere else.
  const [pair, setPair] = useState<{ code: string; until: number; seen: string[] }>();
  const now = useNow(1000, !!pair);
  const pending = channel.accounts.filter((a) => a.state === "pending");
  const connected = channel.accounts.filter((a) => a.state === "connected");
  useEffect(() => {
    if (!pair) return;
    const timer = setTimeout(() => setPair(undefined), Math.max(0, pair.until - Date.now()));
    return () => clearTimeout(timer);
  }, [pair]);
  // Used: an account that was not waiting when the code was made is waiting now. Gone too with the channel's token.
  useEffect(() => {
    if (pair && (!channel.hasToken || pending.some((a) => !pair.seen.includes(a.id)))) setPair(undefined);
  }, [pair, channel]);

  // An account connected moves from the ones that wait to the ones that are in; one disconnected leaves.
  const box = useRef<HTMLDivElement>(null);
  useRowMotion(box, [...pending, ...connected].map((a) => a.id));

  const disabled = act.busy || blocked;
  const run = (fn: () => Promise<unknown>) => act.run(async () => { try { await fn(); } finally { await reload(); } });
  const fields = channel.credentials;
  const typed = (key: string) => (values[key] ?? "").trim();
  const filled = fields.length > 0 && fields.every((f) => typed(f.key));
  const save = () => {
    // Out of the fields before the request leaves: a credential is never kept, whether or not the host takes it.
    const credentials = Object.fromEntries(fields.map((f) => [f.key, typed(f.key)]));
    const only = fields.length === 1 ? fields[0] : undefined;
    setValues({});
    return run(() => api.setChannel(channel.id, only ? { token: typed(only.key) } : { credentials }));
  };
  const pairUp = () => run(async () => {
    setPair(undefined);
    const made = await api.pairChannel(channel.id);
    const until = Date.parse(made.expiresAt);
    setPair({ code: made.code, until: Number.isFinite(until) ? until : Date.now() + CODE_MS, seen: pending.map((a) => a.id) });
  });
  const remove = () => { setAsking(false); return run(() => api.removeChannel(channel.id)); };

  // Setup that runs to several lines is a numbered list, so each step reads on its own; one line stays a plain hint.
  const steps = (channel.setupHelp ?? "").split("\n").map((l) => l.trim().replace(/^\d+\.\s+/, "")).filter(Boolean);
  const setupHelp = channel.setupHelp && (steps.length > 1
    ? <ol class="hint" style={stepList}>{steps.map((l, i) => <li key={i}>{l}</li>)}</ol>
    : <div class="hint" style={helpText}>{channel.setupHelp}</div>);
  const credentialFields = <>
    {setupHelp}
    {fields.map((f) => (
      <Field key={f.key} label={f.label} type="password" value={values[f.key] ?? ""} disabled={disabled}
        onInput={(value) => setValues((all) => ({ ...all, [f.key]: value }))} onEnter={() => { if (filled) void save(); }}
        hint={f.help || (channel.setupHelp ? undefined : `Paste the ${f.label.toLowerCase()} for ${channel.name} here`)} />
    ))}
    <div style={side}><Button kind="primary" disabled={disabled || !filled} onClick={() => void save()}>Save</Button></div>
  </>;

  const usable = channel.available;
  const notice = !usable && <div class="set-row muted" style={{ fontSize: "var(--fs-sm)" }} role="note">
    {unavailableText(channel.unavailableReason)}
  </div>;
  // A platform can stop being available after it was set up (a permission withdrawn, a portal signed out of).
  // What it still holds can be taken away from here; nothing can be turned on, saved or connected.
  const kept = holds(channel);
  if (!usable && !kept) return <Setting id={`channel-${channel.id}`} title={channel.name} sub={unavailableText(channel.unavailableReason)} />;

  const confirm = asking && (
    <ConfirmDialog title={`Remove ${channel.name}?`} sub={fields.length === 0 ? "This disconnects every account and ends their conversations." : `This deletes the ${secret(channel)} from this computer, disconnects every account and ends their conversations.`} confirm={`Remove ${channel.name}`} danger busy={act.busy}
      onClose={() => setAsking(false)} onConfirm={() => void remove()} />
  );

  if (usable && !channel.hasToken && !kept) {
    return <div class="chan-add" data-setting={`channel-${channel.id}`}>
      <details open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
        <summary>
          <span class="tx"><span class="ti">{channel.name}</span><span class="su">{DEVELOPER_SITE.has(channel.id) ? `Needs an app you make on ${channel.id === "whatsapp" ? "Meta" : channel.name}’s developer site. ` : ""}{steps.length > 1 ? `Set up in ${steps.length} steps, most of them in ${channel.name}.` : `Needs a ${secret(channel)} from ${channel.name}.`}</span></span>
          <span class="btn sm chan-open" aria-hidden="true">{open ? "Close" : "Set up"}</span>
        </summary>
        <div class="chan-form">
          {credentialFields}
          <ErrorNote error={act.error} />
        </div>
      </details>
    </div>;
  }

  if (usable && !channel.hasToken) {
    return <SettingGroup id={`channel-${channel.id}`} title={channel.name}>
      {/* No credential and still something kept: a removal that could not finish (the portal was out of reach). */}
      {kept && <Setting id={`channel-${channel.id}-unfinished`} title={`Removing ${channel.name} did not finish`}
        sub="Something made for it is still kept outside this computer. Remove it again to finish."
        control={<Button disabled={disabled} onClick={() => setAsking(true)}>Remove</Button>} />}
      <div class="set-row" style={stacked}>
        {credentialFields}
        <ErrorNote error={act.error} />
      </div>
      {confirm}
    </SettingGroup>;
  }

  const state = STATES[channel.state];
  const left = pair ? pair.until - Math.max(now, Date.now()) : 0;
  const minutes = Math.ceil(left / 60_000);
  return <SettingGroup boxRef={box} id={`channel-${channel.id}`} title={channel.name}>
    {notice}
    <Setting id={`channel-${channel.id}-on`} title={channel.bot ? at(channel.bot.handle) : `${channel.name} bot`}
      sub={!usable ? "It can be turned off or removed, not turned on." : channel.enabled ? "Messages from connected accounts reach Mini’s agent." : "Off: the bot does not answer anyone."}
      control={<div style={side}>
        <span role="status" aria-live="polite"><Pill dot kind={state.kind}>{state.label}</Pill></span>
        <Toggle label={channel.name} on={channel.enabled} disabled={disabled || (!usable && !channel.enabled)} onChange={(on) => void run(() => api.setChannel(channel.id, { enabled: on }))} />
        <Button disabled={disabled} onClick={() => setAsking(true)}>Remove</Button>
      </div>} />
    {(act.error || channel.error) && <div class="set-row" style={stacked}>
      <ErrorNote error={channel.error} />
      <ErrorNote error={act.error} />
    </div>}
    {/* The error says to paste a new one: this is where. A platform with nothing to paste shows its setup steps until it runs. */}
    {usable && fields.length > 0 && channel.state === "error" && <div class="set-row" style={stacked}>{credentialFields}</div>}
    {usable && fields.length === 0 && channel.state !== "on" && setupHelp && <div class="set-row" style={stacked}>{setupHelp}</div>}
    {/* A platform that delivers by webhook: what the owner pastes into the platform's own settings. It is needed once, so it
        waits under a fold that opens by itself until the channel is on. */}
    {usable && channel.webhook && <MoreOptions name={`channel-${channel.id}-webhook`} summary={`What to paste into ${channel.name}'s settings`} open={channel.state !== "on"}>
      <div class="set-row" style={stacked}>
        <div class="hint">Give {channel.name} this callback URL and verify token, so messages can reach Mini. Keep both private.</div>
        <Code copy>{channel.webhook.url}</Code>
        <Code copy>{channel.webhook.verifyToken}</Code>
      </div>
    </MoreOptions>}
    {usable && <Setting id={`channel-${channel.id}-pair`} title="Connect your account"
      sub={channel.enabled ? "Make a one-time code, then send it to your bot from the account you want to connect." : `Turn ${channel.name} on to connect an account.`}
      control={<Button disabled={disabled || !channel.enabled} onClick={() => void pairUp()}>Connect an account</Button>} />}
    {usable && pair && left > 0 && <div class="set-row" style={stacked}>
      <div role="status">Send this code to your bot in {channel.name}. It works once, for 9 minutes.</div>
      <Code>{pair.code}</Code>
      <div class="hint">Expires in {minutes} {minutes === 1 ? "minute" : "minutes"}.</div>
    </div>}
    {pending.map((account) => (
      <Setting key={account.id} flipKey={account.id} title={<>{who(account)} <Pill kind="warn">Waiting for you</Pill></>}
        sub={<>{identity(channel, account)} · Sent your code {when(account.since)}<br />Connect it only if this account is yours: its {channel.accountLabel} must match the one your bot sent you in the chat.</>}
        control={<div style={side}>
          {usable && <Button kind="primary" disabled={disabled} onClick={() => void run(() => api.connectChannelAccount(channel.id, account.id))}>Connect</Button>}
          <Button disabled={disabled} onClick={() => void run(() => api.disconnectChannelAccount(channel.id, account.id))}>Don't connect</Button>
        </div>} />
    ))}
    {connected.map((account) => (
      <Setting key={account.id} flipKey={account.id} title={<>{who(account)} <Pill kind="ok">Connected</Pill></>}
        sub={<>{identity(channel, account)} · Connected {when(account.since)}</>}
        control={<Button disabled={disabled} onClick={() => void run(() => api.disconnectChannelAccount(channel.id, account.id))}>Disconnect</Button>} />
    ))}
    {confirm}
  </SettingGroup>;
}
