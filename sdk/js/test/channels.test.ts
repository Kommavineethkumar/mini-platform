// mini.channels: the two host calls an app may make about the owner's connected chat channels.
import { describe, expect, it } from "vitest";
import { makeChannels, type Channel } from "../src/channels";
import { MiniApiError } from "../src/errors";

/** A host that records each request and answers from `answer`. */
function fakeHost(answer: (method: string, path: string, body: unknown) => unknown) {
  const calls: { method: string; path: string; body: unknown }[] = [];
  const channels = makeChannels({
    async request<R>(method: string, path: string, body?: unknown) {
      calls.push({ method, path, body });
      return answer(method, path, body) as R;
    },
  });
  return { calls, channels };
}

const TELEGRAM: Channel = {
  id: "telegram", name: "Telegram", state: "on", hasToken: true, enabled: true, bot: { handle: "mini_bot" },
  accounts: [{ state: "connected", since: "2026-12-10T09:30:05Z" }],
};

describe("mini.channels", () => {
  it("lists the channels the host returns", async () => {
    const { calls, channels } = fakeHost(() => ({ channels: [TELEGRAM] }));
    expect(await channels.list()).toEqual([TELEGRAM]);
    expect(calls).toEqual([{ method: "GET", path: "/api/v1/channels", body: undefined }]);
  });

  it("lists nothing when the host's answer has no channels", async () => {
    for (const answer of [{}, null, { channels: "telegram" }]) {
      expect(await fakeHost(() => answer).channels.list()).toEqual([]);
    }
  });

  it("sends the text as written, to every channel unless one is named", async () => {
    const { calls, channels } = fakeHost(() => ({ sent: 2 }));
    const text = "  Your export is ready.\n";
    expect(await channels.send(text)).toEqual({ sent: 2 });
    expect(await channels.send(text, {})).toEqual({ sent: 2 });
    expect(await channels.send(text, { channel: "telegram" })).toEqual({ sent: 2 });
    expect(calls).toEqual([
      { method: "POST", path: "/api/v1/channels/send", body: { text } },
      { method: "POST", path: "/api/v1/channels/send", body: { text } },
      { method: "POST", path: "/api/v1/channels/send", body: { text, channel: "telegram" } },
    ]);
  });

  it("passes the host's refusal on", async () => {
    const refused = new MiniApiError("capability_not_granted", "Exporter has not been allowed to use channels.send.", 403);
    const { channels } = fakeHost(() => { throw refused; });
    await expect(channels.send("hello")).rejects.toBe(refused);
    await expect(channels.list()).rejects.toBe(refused);
  });
});
