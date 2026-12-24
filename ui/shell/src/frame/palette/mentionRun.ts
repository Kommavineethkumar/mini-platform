// Reads what goes with a question asked from the launcher with "@" (mention.ts), on the person's press and not before, and
// opens the Agent with it. Each thing is read as "Send to…" reads it (sendContent.ts `gatherHit`): from its own app, by actions
// that only read, in the workspace it was found in. When one cannot be read nothing is sent, and the reason is said.
import type { ActionInfo } from "@mini/types";
import { api } from "../../api/client";
import { personSaid } from "../../state/agentHandoff";
import { AGENT_APP, type CrossHit } from "../../state/crossSearch";
import { protection, showsLock } from "../../state/lock";
import { agentApp, contexts, failToast, openView, toast } from "../../state/store";
import { hitForPayload } from "./hitRun";
import { MENTIONS_MAX, asksSomething, attachmentsOf, nameOf, type Given, type Mention } from "./mention";
import { gatherHit, sendSource } from "./sendContent";

export type Read = { ok: true; given: Given[] } | { ok: false; message: string };
const NOTHING_SENT = "Nothing was sent.";

export async function readMentions(held: readonly Mention[], actions: readonly ActionInfo[]): Promise<Read> {
  const deps = { actions, invoke: api.invoke, context: () => contexts.peek()?.active };
  const all = await Promise.all(held.map(async (m) => {
    // Asked again here: the floating launcher names things to this window, and what may be handed on is decided where it is read.
    if (m.hit.facts?.private || !sendSource({ id: m.hit.id, kind: m.hit.kind, title: m.hit.title, data: m.hit }, { typed: "", selection: null }, actions)) return { m, got: { ok: false as const, message: `“${nameOf(m)}” cannot be sent with a question.` } };
    return { m, got: await gatherHit(m.hit, deps) };
  }));
  if (showsLock(protection.peek())) return { ok: false, message: `Mini is locked. ${NOTHING_SENT}` };
  const given: Given[] = [];
  for (const { m, got } of all) {
    if (!got.ok) return { ok: false, message: `${got.message} ${NOTHING_SENT}` };
    const { url, text } = got.data as { url?: string; text?: string };
    given.push({ name: nameOf(m), kind: m.hit.kind, ...(m.hit.ref ? { ref: m.hit.ref } : {}), ...(url ? { url } : { text: text ?? "" }) });
  }
  return { ok: true, given };
}

/** The Agent, beside, with the things attached. A question is sent, as "Ask the agent" sends it; without one it is a draft. */
export function openWith(text: string, held: readonly Mention[], given: readonly Given[]): void {
  const asks = asksSomething(text, held), attachments = attachmentsOf(given);
  openView({ appId: AGENT_APP, params: asks ? personSaid({ prompt: text.trim(), source: "palette", attachments }) : { source: "launcher", attachments }, placement: "beside" });
}

/** What the floating launcher tells the main window: which things, never what is in them. */
export const mentionPayload = (text: string, held: readonly Mention[]): Record<string, unknown> => ({ kind: "about", text, things: held.map((m) => ({ label: m.label, hit: hitForPayload(m.hit) })) });

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** In the main window: everything is read here, and only what the message names. */
export async function runMentionPayload(p: Record<string, unknown>): Promise<void> {
  if (showsLock(protection.peek()) || agentApp.peek()?.id !== AGENT_APP || typeof p.text !== "string" || !Array.isArray(p.things)) return;
  const held = p.things.flatMap((t): Mention[] => {
    const h = isObj(t) ? t.hit : null;
    return isObj(t) && typeof t.label === "string" && t.label.startsWith("@") && isObj(h) && [h.id, h.kind, h.appId, h.title].every((x) => typeof x === "string") ? [{ label: t.label, hit: h as unknown as CrossHit }] : [];
  }).slice(0, MENTIONS_MAX);
  if (!held.length || held.length !== p.things.length) return;
  try {
    const r = await readMentions(held, await api.actions());
    if (r.ok) openWith(p.text, held, r.given); else toast(r.message, { icon: "warn" });
  } catch (e) { failToast(e); }
}
