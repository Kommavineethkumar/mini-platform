// "Send to…" for several picked things, in the window that has the workspace (groupRun.ts calls it). On the press each is read from
// its own app as one thing is (sendContent.ts); one that is private, gone or too long stays, by name, and the others can still go.
// The chooser says what goes, what stays and how each app gets it: an app that opens on what it is given gets one text made of
// them, one that does something at once gets them one by one, each as the app it is from.
import type { ActionInfo, IntentHandler } from "@mini/types";
import { api } from "../../api/client";
import type { CrossHit } from "../../state/crossSearch";
import { fitting as fittingHandlers } from "../../state/intents";
import { protection, showsLock } from "../../state/lock";
import { appById, contexts, openView, toast } from "../../state/store";
import { focusAppView, focusFrontView } from "../focusReturn";
import { askWhich, hand, handlersFor } from "../IntentChooser";
import { undoOf } from "./barUndo";
import type { Ran } from "./groupRun";
import { forEach, run, stopped, takeBack, tell } from "./groupRun";
import { gatherHit, sendSource } from "./sendContent";
import { asIntent, countedEach, fitting, howWords, leftLines, nameLines, oneText, type Left, type Part } from "./severalText";

const NONE = { typed: "", selection: null };
/** Asked at once: a list of fifty is not fifty calls in the same moment. */
const AT_ONCE = 6;
const nameOf = (id: string): string => appById.peek().get(id)?.manifest.name ?? "another app";
/** Why one stays, without its name, which is said before it. */
const reason = (message: string): string => message.replace(/^Mini could not send “.*?”\. /s, "");

/** Each as its own app holds it now. */
async function readAll(hits: readonly CrossHit[], actions: readonly ActionInfo[]): Promise<{ parts: Part[]; out: Left[] }> {
  const deps = { actions, invoke: api.invoke, context: () => contexts.peek()?.active };
  const one = async (hit: CrossHit): Promise<Part | Left> => {
    if (hit.facts?.private) return { hit, why: "It is private." };
    if (!sendSource({ id: hit.id, kind: hit.kind, title: hit.title, data: hit }, NONE, actions)) return { hit, why: "There is nothing in it to send." };
    const got = await gatherHit(hit, deps);
    return got.ok ? { hit, got: { intent: got.intent, data: got.data } } : { hit, why: reason(got.message) };
  };
  const all: (Part | Left)[] = [];
  for (let i = 0; i < hits.length; i += AT_ONCE) all.push(...await Promise.all(hits.slice(i, i + AT_ONCE).map(one)));
  return { parts: all.filter((x): x is Part => "got" in x), out: all.filter((x): x is Left => "why" in x) };
}

/** The apps that can take them: every one that takes a text, and for pages alone those that save each address at once. `from`: the one app they are all from. */
async function takers(parts: readonly Part[], from: string | undefined): Promise<IntentHandler[]> {
  const text = fittingHandlers(await handlersFor("share.text", from), {});
  if (!parts.every((p) => p.got.intent === "share.url")) return text;
  const pages = (await handlersFor("share.url", from)).filter((h) => h.kind === "action" && !text.some((t) => t.appId === h.appId) && parts.every((p) => fittingHandlers([h], p.got.data).length));
  return [...text, ...pages];
}

/** One text, to an app that opens on it. As the app they are all from; from several, the shell opens the view itself, as for the person's own words. */
async function asOne(h: IntentHandler, parts: readonly Part[], title: string, from: string | undefined): Promise<void> {
  const no = parts.map((p) => stopped(p.hit)).find(Boolean);
  if (no) { toast(no, { icon: "warn" }); return; }
  const data = { title, text: oneText(parts, h.appId, nameOf) };
  if (from) {
    const r = await hand(from, "share.text", data, h);
    if (!r.ok) { toast(r.error?.message ?? `${h.appName} could not take it.`, { icon: "warn" }); return; }
  } else if (openView({ appId: h.appId, ...(h.view ? { viewId: h.view } : {}), params: { intent: "share.text", data } }) === null) { toast(`${h.appName} could not take it.`, { icon: "warn" }); return; }
  focusAppView(h.appId);
}

/** Each by itself, to an app that does something with it at once. One notice, and one Undo when every one of them has a way back. */
async function oneByOne(h: IntentHandler, parts: readonly Part[], actions: readonly ActionInfo[]): Promise<void> {
  const backs: { hit: CrossHit; back: () => Promise<Ran> }[] = [];
  const t = await forEach(parts, async (p): Promise<Ran> => {
    if (p.hit.appId === h.appId) return { is: "out", why: `It is in ${h.appName} already.` };
    const data = asIntent(p, h.intent);
    if (!data) return { is: "out", why: `${h.appName} does not take it.` };
    const r = await hand(p.hit.appId, h.intent, data, h);
    if (!r.ok) return r.status === "pending" ? { is: "waiting", request: r.request ?? "" } : { is: "out", why: r.error?.message ?? `${h.appName} could not take it.` };
    const u = undoOf(r.output), by = u && actions.find((a) => a.id === u.action && a.appId === h.appId && a.sideEffect === "local");
    if (u && by) backs.push({ hit: p.hit, back: () => run(by, u.input, false) });
    return { is: "ok", output: r.output };
  });
  tell(t, { said: t.ok.length ? `Sent ${countedEach(t.ok)} to ${h.appName}.` : null }, backs.length > 0 && backs.length === t.ok.length ? { label: "Undo", undo: true, run: () => takeBack(backs) } : undefined);
}

/** Read them, ask which app, and send. Always asks, as "Send to…" on one thing does. */
export async function sendGroup(hits: readonly CrossHit[], actions: readonly ActionInfo[]): Promise<void> {
  const read = await readAll(hits, actions);
  if (showsLock(protection.peek())) return; // locked while the apps were answering: nothing is shown or sent
  const { parts, out: long } = fitting(read.parts), out = [...read.out, ...long];
  if (!parts.length) { tell({ waiting: [], out }, { said: null }); return; }
  const apps = [...new Set(parts.map((p) => p.hit.appId))], from = apps.length === 1 ? apps[0] : undefined;
  const handlers = await takers(parts, from);
  if (!handlers.length) { toast("No app here takes text yet. Get one in the Library.", { icon: "warn" }); return; }
  const kept = parts.map((p) => p.hit), title = countedEach(kept);
  const [h] = await askWhich(apps.map(nameOf).join(", "), "share.text", { title, text: oneText(parts, "", nameOf) }, handlers, true, false, undefined,
    { names: nameLines(kept), left: leftLines(out), how: (x) => howWords(x, parts.length) });
  if (!h) return;
  if (h.kind === "action") { await oneByOne(h, parts, actions); focusFrontView(); }
  else await asOne(h, parts, title, from);
}
