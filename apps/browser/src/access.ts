// Asking the person once per run before the agent uses one of their own tabs (B21b), and remembering the answer.
// The pure rules (what counts as "the same run", when a yes goes stale) are in core/access.ts; the question is drawn by ui/ControlBar.tsx.
import { signal } from "@preact/signals";
import { MiniApiError } from "@mini/sdk";
import { active, allowed, grant, revoke, revokeAll, runKey, touch, type Grants } from "./core/access";
import type { Tab } from "./core/types";
import { hostOf } from "./core/url";
import { mini } from "./mini";

export interface AccessRequest { id: string; tabId: string; title: string; host: string; run: string; at: number }

export const grants = signal<Grants>({});
export const accessRequests = signal<AccessRequest[]>([]);
/**
 * How long the person has to answer before the agent is told nobody did. The host stops waiting for the Browser after 30 s and
 * reports only "Browser did not answer", and a yes after that would carry out the action the agent was told had failed. So the
 * question ends first, with words that say what to do.
 */
export const ACCESS_WAIT_MS = 25_000;
export const accessTuning = { waitMs: ACCESS_WAIT_MS };

const waiting = new Map<string, { promise: Promise<boolean | "expired">; settle(v: boolean): void }>();
let n = 0;

/** Throws unless the person has said yes (now or earlier in this run) to the agent using their own tab. */
export async function requirePersonalAccess(tab: Tab, run: string | undefined): Promise<void> {
  const key = runKey(run);
  const now = Date.now();
  if (allowed(grants.value, key, now)) { grants.value = touch(grants.value, key, now); return; }
  let w = waiting.get(key);
  if (!w) {
    const id = `acc_${++n}`;
    let settle!: (v: boolean) => void;
    const promise = new Promise<boolean | "expired">((resolve) => {
      settle = (v) => { clearTimeout(timer); resolve(v); };
      const timer = setTimeout(() => resolve("expired"), accessTuning.waitMs);
    });
    w = { promise, settle };
    waiting.set(key, w);
    accessRequests.value = [...accessRequests.value, { id, tabId: tab.id, title: tab.title || hostOf(tab.url), host: hostOf(tab.url), run: key, at: now }];
    void mini.cap("notify", "toast", { text: `The agent is asking to use your tab ${hostOf(tab.url) || "in the Browser"}. Open the Browser to answer.` }).catch(() => {});
  }
  const answer = await w.promise;
  waiting.delete(key);
  accessRequests.value = accessRequests.value.filter((r) => r.run !== key);
  if (answer === true) { grants.value = grant(grants.value, key, Date.now()); return; }
  if (answer === "expired") throw new MiniApiError("request_expired", "The person hasn't answered the Browser's question about using their own tab. Ask them to open the Browser and choose Allow for this task, then try again. To keep out of their tabs, use an agent tab (browser.navigate.v1) instead.");
  throw new MiniApiError("request_denied", "The person doesn't want the agent to use their own tabs. Use an agent tab (browser.navigate.v1) instead, and don't ask again for this task.");
}

/** The person's answer to the question in the control bar. */
export function answerAccess(requestId: string, allow: boolean) {
  const r = accessRequests.value.find((x) => x.id === requestId);
  if (r) waiting.get(r.run)?.settle(allow);
}

/** The person takes back the yes (control bar) or presses Stop. Questions still open are answered no. */
export function revokeAccess(run?: string) {
  grants.value = run ? revoke(grants.value, run) : revokeAll();
  for (const [key, w] of waiting) if (!run || key === run) w.settle(false);
}

export const accessGranted = () => active(grants.value, Date.now()).length > 0;
