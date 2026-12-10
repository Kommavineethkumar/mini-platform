import { useEffect, useState } from "preact/hooks";
import { Button, ErrorNote, Field, Pill, Toggle } from "@mini/kit";
import { api, type Channel, type ChannelAccount } from "../../api/client";
import { useAction, useNow } from "../common/hooks";
import { Code, ConfirmDialog, ErrorState, Loading } from "../common/ui";
import { SectionHead, Setting, SettingGroup } from "../settings/SettingsUi";
import { useChannels } from "./useChannels";

/** Where a platform's bot token comes from, by channel id. A platform not listed here gets the neutral line. */
const TOKEN_HINTS: Record<string, string> = {
  telegram: "Create a bot with @BotFather in Telegram and paste its token here",
};
const STATES: Record<Channel["state"], { label: string; kind: "neutral" | "progress" | "ok" | "danger" }> = {
  off: { label: "Off", kind: "neutral" },
  connecting: { label: "Connecting…", kind: "progress" },
  on: { label: "On", kind: "ok" },
  error: { label: "Error", kind: "danger" },
};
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
  `${account.name && account.handle ? `${at(account.handle)} · ` : ""}${channel.name} ID ${account.id}`;
const stacked = { flexDirection: "column", alignItems: "stretch", gap: "var(--sp-2)" } as const;
const side = { display: "flex", alignItems: "center", gap: "var(--sp-2)", flexWrap: "wrap", justifyContent: "flex-end" } as const;

export function ChannelsPanel() {
  const load = useChannels();
  const data = load.data;
  if (!data) return load.error ? <ErrorState title="Channels are unavailable" error={load.error} cause={load.cause} onRetry={load.reload} safe="No channel, token or account was changed." /> : <Loading />;
  return <>
    <SectionHead title="Channels" sub="Talk to Mini’s agent from a chat app. A chat is a remote, never a key: anything that sends, pays or deletes still opens Mini." />
    <ErrorNote error={load.error} />
    {data.channels.length === 0 && <SettingGroup><div class="set-row muted" style={{ fontSize: "var(--fs-sm)" }}>No channels are available on this Mini.</div></SettingGroup>}
    {data.channels.map((channel) => <ChannelCard key={channel.id} channel={channel} reload={load.reload} blocked={!!load.error} />)}
  </>;
}

function ChannelCard({ channel, reload, blocked }: { channel: Channel; reload: () => Promise<void>; blocked: boolean }) {
  const act = useAction();
  const [token, setToken] = useState("");
  const [asking, setAsking] = useState(false);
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

  const disabled = act.busy || blocked;
  const run = (fn: () => Promise<unknown>) => act.run(async () => { try { await fn(); } finally { await reload(); } });
  const save = () => {
    // Out of the field before the request leaves: a token is never kept, whether or not the host takes it.
    const value = token.trim();
    setToken("");
    return run(() => api.setChannel(channel.id, { token: value }));
  };
  const pairUp = () => run(async () => {
    setPair(undefined);
    const made = await api.pairChannel(channel.id);
    const until = Date.parse(made.expiresAt);
    setPair({ code: made.code, until: Number.isFinite(until) ? until : Date.now() + CODE_MS, seen: pending.map((a) => a.id) });
  });
  const remove = () => { setAsking(false); return run(() => api.removeChannel(channel.id)); };

  const tokenField = <>
    <Field label="Bot token" type="password" value={token} disabled={disabled} onInput={setToken} onEnter={() => { if (token.trim()) void save(); }}
      hint={TOKEN_HINTS[channel.id] ?? `Paste the bot token for ${channel.name} here`} />
    <div style={side}><Button kind="primary" disabled={disabled || !token.trim()} onClick={() => void save()}>Save</Button></div>
  </>;

  if (!channel.hasToken) {
    return <SettingGroup id={`channel-${channel.id}`} title={channel.name}>
      <div class="set-row" style={stacked}>
        {tokenField}
        <ErrorNote error={act.error} />
      </div>
    </SettingGroup>;
  }

  const state = STATES[channel.state];
  const left = pair ? pair.until - Math.max(now, Date.now()) : 0;
  const minutes = Math.ceil(left / 60_000);
  return <SettingGroup id={`channel-${channel.id}`} title={channel.name}>
    <Setting id={`channel-${channel.id}-on`} title={channel.bot ? at(channel.bot.handle) : `${channel.name} bot`}
      sub={channel.enabled ? "Messages from connected accounts reach Mini’s agent." : "Off: the bot does not answer anyone."}
      control={<div style={side}>
        <span role="status" aria-live="polite"><Pill dot kind={state.kind}>{state.label}</Pill></span>
        <Toggle label={channel.name} on={channel.enabled} disabled={disabled} onChange={(on) => void run(() => api.setChannel(channel.id, { enabled: on }))} />
        <Button disabled={disabled} onClick={() => setAsking(true)}>Remove</Button>
      </div>} />
    {(act.error || channel.error) && <div class="set-row" style={stacked}>
      <ErrorNote error={channel.error} />
      <ErrorNote error={act.error} />
    </div>}
    {/* The error says to paste a new token: this is where. */}
    {channel.state === "error" && <div class="set-row" style={stacked}>{tokenField}</div>}
    <Setting id={`channel-${channel.id}-pair`} title="Connect your account"
      sub={channel.enabled ? "Make a one-time code, then send it to your bot from the account you want to connect." : `Turn ${channel.name} on to pair an account.`}
      control={<Button disabled={disabled || !channel.enabled} onClick={() => void pairUp()}>Pair an account</Button>} />
    {pair && left > 0 && <div class="set-row" style={stacked}>
      <div role="status">Send this code to your bot in {channel.name}. It works once, for 9 minutes.</div>
      <Code>{pair.code}</Code>
      <div class="hint">Expires in {minutes} {minutes === 1 ? "minute" : "minutes"}.</div>
    </div>}
    {pending.map((account) => (
      <Setting key={account.id} title={<>{who(account)} <Pill kind="warn">Waiting for you</Pill></>}
        sub={<>{identity(channel, account)} · Sent your code {when(account.since)}<br />Connect it only if this account is yours: its {channel.name} ID must match the one your bot sent you in the chat.</>}
        control={<div style={side}>
          <Button kind="primary" disabled={disabled} onClick={() => void run(() => api.connectChannelAccount(channel.id, account.id))}>Connect</Button>
          <Button disabled={disabled} onClick={() => void run(() => api.disconnectChannelAccount(channel.id, account.id))}>Don't connect</Button>
        </div>} />
    ))}
    {connected.map((account) => (
      <Setting key={account.id} title={<>{who(account)} <Pill kind="ok">Connected</Pill></>}
        sub={<>{identity(channel, account)} · Connected {when(account.since)}</>}
        control={<Button disabled={disabled} onClick={() => void run(() => api.disconnectChannelAccount(channel.id, account.id))}>Disconnect</Button>} />
    ))}
    {asking && (
      <ConfirmDialog title={`Remove ${channel.name}?`} sub="This deletes the bot token from this Mac, disconnects every account and ends their conversations." confirm={`Remove ${channel.name}`} danger busy={act.busy}
        onClose={() => setAsking(false)} onConfirm={() => void remove()} />
    )}
  </SettingGroup>;
}
