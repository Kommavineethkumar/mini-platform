// Phones paired with a real Mini, straight and through a real relay (tools/e2e/two-people.ts): what breaks off on the way, what is
// answered in two places, and what a phone may still do once it was disconnected. Skipped without MINI_E2E_BINARY.
import { connect, createServer, type Server } from "node:net";
import { networkInterfaces } from "node:os";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { createLinkSource, displayedActionContext, type LinkSource } from "../src/client";
import type { PairingStatus, RemoteCommandResult, RemoteSnapshot } from "../src/protocol";
import { cameThere, pairProblem } from "../src/model";

type T = Awaited<ReturnType<typeof team>>;

/** This computer's own address in its network: a phone is given no other, and Mini shares through none that only it can reach. */
const LAN = Object.values(networkInterfaces()).flat().find((a) => a?.family === "IPv4" && !a.internal)?.address;
/** The Portal, which listens for this computer alone, as others in the network would see it. */
const seenFromOutside = (portal: string) => new Promise<{ url: string; server: Server }>((ok) => {
  const server = createServer((near) => {
    const far = connect(Number(new URL(portal).port), "127.0.0.1");
    for (const [a, b] of [[near, far], [far, near]]) { a.pipe(b); a.on("error", () => b.destroy()); a.once("close", () => b.destroy()); }
  });
  server.listen(0, LAN, () => { ok({ server, url: `http://${LAN}:${(server.address() as { port: number }).port}` }); });
});

/** A phone on the code of `at`. `lose`: what happens on the way to the next commands, in turn. */
async function phone(at: PairingStatus) {
  const direct = at.mode === "direct", url = new URL((direct ? at.directPairingUrl : at.pairingUrl) ?? ""), store = new Map<string, string>();
  const { origin } = url, id = at.sessionId ?? "", lose: ("answer" | "all")[] = [];
  let snap: RemoteSnapshot | null = null;
  const heard: [string, string | undefined][] = [];
  const source: LinkSource = createLinkSource({ sessionId: id, apiBase: direct ? `${origin}/api/v1/remote/client/${id}` : `${origin}/portal/v1/relay/sessions/${id}`, via: direct ? "direct" : "relay" }, {
    fetch: async (to, init) => {
      const next = to.endsWith("/command") ? lose.shift() : undefined;
      if (next === "all") throw new TypeError("Load failed");
      const r = await fetch(to, init);
      if (next === "answer") throw new TypeError("Load failed");
      return r;
    },
    location: { pathname: url.pathname, search: "", hash: url.hash }, storage: [{ getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) }], userAgent: "iPhone",
  });
  const stop = source.start({ snapshot: (s) => { snap = s; }, state: (s, why) => { heard.push([s, why]); } });
  await until("the phone to be connected", () => snap && heard.at(-1)?.[0] === "live");
  const run = (action: string, input: unknown = {}): Promise<RemoteCommandResult> => source.send({ op: "invoke_action", action, input }, snap && displayedActionContext(snap));
  return { source, stop, lose, heard, run, now: () => heard.at(-1)?.[0], snap: () => snap };
}

describe.skipIf(!process.env.MINI_E2E_BINARY || !LAN)("phones and a real Mini", () => {
  let t: T, outside: Awaited<ReturnType<typeof seenFromOutside>> | undefined;
  beforeAll(async () => { t = await team({ people: ["Asha"], apps: ["dev.mini.platform"] }); }, 120_000);
  afterAll(async () => { outside?.server.close(); await t?.end(); });
  const asha = () => t.of("Asha");
  const share = async (mode: "direct" | "relay"): Promise<PairingStatus> => {
    const of = await asha().call("GET", "/accounts"), [account] = of.accounts ?? of;
    if (mode === "relay") outside ??= await seenFromOutside(account.portalUrl);
    return asha().call("POST", "/remote/pairing/start", { mode, scope: "full", ...(mode === "relay" ? { relayUrl: outside?.url } : {}) });
  };
  const reminders = async () => (await asha().action("platform.reminder.list.v1")) as { reminders: { id: string; text: string }[] };

  it.each(["relay", "direct"] as const)("over a %s link: an answer that is lost, a press that never came, a reminder put off, a request answered in two places, and a phone that is disconnected", async (mode) => {
    const pairing = await share(mode), one = await phone(pairing), two = await phone(pairing);
    const text = `Call Ada ${mode}`, at = new Date(Date.now() + 3_600_000).toISOString();

    one.lose.push("answer");
    const lost = await one.run("platform.reminder.set.v1", { text, at });
    if (mode === "relay") expect(lost.ok).toBe(true); else expect(lost.error?.message).toMatch(/^The connection broke off before your computer answered\. It may have done it/);
    expect((await reminders()).reminders.filter((r) => r.text === text)).toHaveLength(1);

    one.lose.push("all");
    expect((await one.run("platform.reminder.set.v1", { text: `${text} again`, at })).ok).toBe(mode === "relay");
    expect((await reminders()).reminders.filter((r) => r.text === `${text} again`)).toHaveLength(mode === "relay" ? 1 : 0);

    // What the phone reads before it puts one off: the real answer, with what it opens in it.
    const about = { app: "dev.mini.notes", params: { note: "n1" } };
    await asha().action("platform.reminder.set.v1", { id: "r1", text: "Read this", at, about });
    await one.run("platform.reminder.done.v1", { id: "r1" });
    const there = cameThere((await two.run("platform.reminder.list.v1")).output, "r1");
    expect(there).toMatchObject({ waits: false, done: { text: "Read this", about } });
    expect((await two.run("platform.reminder.restore.v1", { id: "r1", came: { id: "r1", at: Date.now(), ...there.done } })).output).toMatchObject({ restored: true });
    expect((await two.run("platform.reminder.move.v1", { id: "r1", to: "soon" })).ok).toBe(true);
    expect((await reminders()).reminders.find((r) => r.id === "r1")).toMatchObject({ about });

    const { request } = await asha().asAgent("Claude", "platform.reminder.remove.v1", { id: "r1" });
    expect(request).toBeTruthy();
    const answers = await Promise.all([one, two].map((p) => p.source.send({ op: "decide_request", requestId: request, decision: "deny" })));
    expect(answers.filter((a) => a.ok)).toHaveLength(1);
    expect(answers.find((a) => !a.ok)?.error?.message).toMatch(/^this request is already denied/i);

    // The first phone is disconnected on the computer, with a press on its way.
    const gone = (await asha().call("GET", "/remote/pairing") as PairingStatus).devices.find((d) => d.id === one.source.deviceId());
    await asha().call("DELETE", `/remote/pairing/devices/${gone?.id}`);
    expect((await one.run("platform.reminder.set.v1", { text: "Too late", at })).ok).toBe(false);
    await until("the phone to hear of it", () => one.now() === "unpaired");
    expect((await reminders()).reminders.some((r) => r.text === "Too late")).toBe(false);
    expect((await two.run("platform.reminder.list.v1")).ok).toBe(true);

    // Sharing stops: the other phone's page belongs to a session that is over, and a new code does not work on it.
    const refused = async (code: string) => pairProblem(await two.source.pair(code).then(() => new Error("It was taken."), (e: unknown) => e));
    expect(await refused("AAAA-AAAA")).toMatch(/^That code is not right\. Check it on your computer\./);
    for (let i = 0; i < 12; i++) await refused("AAAA-AAAA");
    expect(await refused(pairing.pairCode ?? "")).toMatch(/^Too many wrong codes were tried\./);
    await asha().call("POST", "/remote/pairing/stop", {});
    if (mode === "relay") {
      await two.source.refresh();
      expect(two.heard.at(-1)).toEqual(["unpaired", expect.stringMatching(/^Sharing has ended on your computer\./)]);
      expect(await refused((await share("relay")).pairCode ?? "")).toMatch(/^This page is from an earlier connection/);
    }
    one.stop(); two.stop();
  }, 60_000);
});
