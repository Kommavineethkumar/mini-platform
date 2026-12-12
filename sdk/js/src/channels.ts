// mini.channels (docs/superpowers/specs/2026-12-10-channels-design.md): the owner's connected chat channels (Telegram and others),
// through the host's /api/v1/channels routes. `list` needs the `channels.read` capability and `send` needs
// `channels.send`. Everything else about a channel (its bot and credentials, pairing, who is connected) is the owner's, in
// Settings.

/** A connected account as an app sees it: that one is connected and since when (RFC 3339), never whose it is. */
export interface ChannelAccount { state: "connected"; since: string }

/** One chat platform the owner can connect. */
export interface Channel {
  /** The platform's id, e.g. `"telegram"`. */
  id: string;
  /** The platform's name, e.g. `"Telegram"`. */
  name: string;
  /** `on` once the bot is answering; `error` until the owner fixes it in Settings (`error` says what is wrong). */
  state: "off" | "connecting" | "on" | "error";
  error?: string;
  /** Nothing more has to be saved before the owner can turn it on: its credentials are stored, or it needs none. */
  hasToken: boolean;
  enabled: boolean;
  /** False when the platform cannot run on this computer (iMessage away from a Mac): it stays off. */
  available: boolean;
  /** The connected accounts: a message reaches each of them while the channel is turned on. */
  accounts: ChannelAccount[];
}

/** What `mini.channels` needs from its surroundings. `createMini` supplies it; tests pass a fake. */
export interface ChannelsHost {
  request<R = unknown>(method: string, path: string, body?: unknown): Promise<R>;
}

export interface MiniChannels {
  /** The chat channels and whether each is connected. Needs `channels.read`. */
  list(): Promise<Channel[]>;
  /**
   * Send the owner a message through their connected chat channels: all that are turned on, or only `opts.channel`.
   * `text` is 1 to 4,000 characters and arrives as written, under a first line that names your app
   * (`From the app <name>:`). Text too long for one message of the chat platform arrives as several, each under that
   * line. `sent` is how many connected accounts it reached, which is 0 when none is connected. At most 10 a minute;
   * past that the call rejects with `rate_limited` and `retryAfterMs`. Needs `channels.send`.
   */
  send(text: string, opts?: { channel?: string }): Promise<{ sent: number }>;
}

export function makeChannels(host: ChannelsHost): MiniChannels {
  return {
    async list() {
      const answer = await host.request<{ channels?: unknown } | null>("GET", "/api/v1/channels");
      return Array.isArray(answer?.channels) ? (answer.channels as Channel[]) : [];
    },
    send(text, opts) {
      return host.request<{ sent: number }>("POST", "/api/v1/channels/send", opts?.channel ? { text, channel: opts.channel } : { text });
    },
  };
}
