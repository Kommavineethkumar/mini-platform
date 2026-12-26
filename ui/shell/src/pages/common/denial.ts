// Pre-mended, STA-07 "Permission denied for an action" (design hub settings.html#flow=STA-07; settings-looks.md). Three
// ways an action is stopped, each said plainly: a rule blocked it (which rule, whose, and since when), someone said no to
// the request, or nobody answered it in time. ① what happened, ② what is safe, ③ the one thing to do, and at most one
// button: open that rule in the Trust ledger (Settings, Agent and access), or ask again where the caller can.
//
// What the host sends (crates/mini-host/src/dispatch.rs `evaluate_call`): a rule's refusal is `denied_by_rule` with
// `detail.rule` (the rule's id) and the words "A rule blocks <action>." or, for an organisation's rule, "Your
// organization's policy blocks <action>.". The activity log keeps the same error on an `action.denied` event. A refusal by
// an organisation's policy key (`detail.policy`) or by the agent's mode is not a rule in the ledger, so it keeps its own
// words here (STA-08 is its flow).
//
// Never a way around: no "allow anyway", and nothing changes a rule. "Open the rule" only shows the line, where the person
// can change it with their own press; "Ask again" runs the caller's own retry, which raises a new request for the person to
// answer. Pure: no preact, no store.
import type { OrgPolicyInfo, Rule } from "@mini/types";
import { HostError } from "../../api/client";
import { numbersMasked } from "../../state/stainNumber";
import { lineFromRule } from "../../state/trustModel";

export type DenialKind = "rule" | "declined" | "expired" | "policy" | "mode" | "setting";

export interface Denial {
  kind: DenialKind;
  /** The rule's id (`detail.rule`), when the host named it. */
  ruleId?: string;
  /** The action the rule blocked, from the host's words ("notes.delete.v1"). For Details only. */
  action?: string;
  /** The host said the organisation's rule stopped it. */
  org?: boolean;
  /** The note the person who said no left, when there is one. */
  note?: string;
  /** An organisation's policy key (`detail.policy`, "agent.domains"), or your own setting's key ("privacy.release.cli"). */
  policy?: string;
  /** The host's own sentence, kept as it is said (policy and setting refusals). */
  said?: string;
  /** The channel your own setting keeps private content from (`detail.via`: "cli", "mcp", "integration"). */
  via?: string;
}

export interface DenialWords {
  kind: DenialKind;
  /** ① What happened. */
  happened: string;
  /** ② What is safe. True for every refusal: a refused action never ran. */
  safe: string;
  /** ③ The one thing to do. */
  todo?: string;
  /** Open this line in the Trust ledger (`line`: "rule:<id>", or none to open Agent and access at the ledger), or a
   *  Settings row (`to`: your own mode or Privacy and data setting). Only shows it: the person changes it with their own press. */
  open?: { label: string; line?: string; to?: { section: string; row: string } };
  /** The caller's retry is the right button ("Ask again", or "Try again" for a rule that is gone). */
  again?: { label: string };
  /** Technical words for Details. */
  details?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

const RULE_SAID = /^A rule blocks (\S+)\.$/;
const ORG_SAID = /^Your organi[sz]ation'?s policy blocks (\S+)\.$/;
const DECLINED_SAID = /^The request was declined\.$/;
const EXPIRED_SAID = /^(?:The request expired before anyone (?:answered it|answered|decided)|That request expired|Nobody answered the (?:approval )?request in time)\b/;
const NOTE_SAID = /^(?:The person denied it|Denied): (.+)$/;
const MODE_SAID = /^Agents are in read-only mode, so (\S+) was not run\.$/;
const PRIVATE_SAID = /^Mini does not hand your private content to (.+?) \(Settings(?:, | › Privacy and security › )Privacy and data\)\.$/;
const ORG_OWN_SAID = /^Your organi[sz]ation\b/;

/** The refusal in `e` (a HostError, an `{ code, message, detail }` such as an activity event's `detail.error`, or the
 *  shell's own sentence for one), or undefined when it is not one of the three. */
export function readDenial(e: unknown): Denial | undefined {
  let code: string | undefined;
  let message = "";
  let detail: Record<string, unknown> | undefined;
  if (e instanceof HostError) { code = e.code; message = e.message ?? ""; detail = isRecord(e.detail) ? e.detail : undefined; }
  else if (isRecord(e) && typeof e.code === "string") { code = e.code; message = typeof e.message === "string" ? e.message : ""; detail = isRecord(e.detail) ? e.detail : undefined; }
  else if (typeof e === "string") message = e;
  else if (e instanceof Error) message = e.message;
  else return undefined;
  const msg = message.trim();

  // STA-08: the agent's mode, your own Privacy and data choice, or an organisation's policy key. None is a ledger line.
  const mode = MODE_SAID.exec(msg);
  if (mode && (code === "denied_by_rule" || !code)) return { kind: "mode", action: mode[1] };
  // Your own limit on the app (Settings › Agent). The host's sentence names the app and what was not done.
  const limited = detail?.reason === "app_limit" ? /^(Agents may (?:only read|not use) .+ \(Settings › Agent\)), so (\S+)/.exec(msg) : null;
  if (limited) return { kind: "rule", said: limited[1]?.replace(/ \(Settings › Agent\)$/, ""), action: limited[2] };
  const policy = typeof detail?.policy === "string" && detail.policy ? detail.policy : undefined;
  const via = typeof detail?.via === "string" && detail.via ? detail.via : undefined;
  if (code === "denied_by_rule" && (policy?.startsWith("privacy.release.") || (!policy && via && PRIVATE_SAID.test(msg)))) {
    const v = via ?? policy?.slice("privacy.release.".length);
    return { kind: "setting", policy: policy ?? `privacy.release.${v}`, ...(v ? { via: v } : {}), ...(msg ? { said: msg } : {}) };
  }
  if (code === "denied_by_rule" && (policy || (!(detail && "rule" in detail) && ORG_OWN_SAID.test(msg) && !ORG_SAID.test(msg)))) {
    const m = ORG_SAID.exec(msg);
    return { kind: "policy", ...(policy ? { policy } : {}), ...(msg ? { said: msg } : {}), ...(m ? { action: m[1] } : {}) };
  }

  if (code === "denied_by_rule" || (!code && (RULE_SAID.test(msg) || ORG_SAID.test(msg)))) {
    const ruleId = typeof detail?.rule === "string" && detail.rule ? detail.rule : undefined;
    const m = RULE_SAID.exec(msg) ?? ORG_SAID.exec(msg);
    if (!ruleId && !m) return undefined;
    return { kind: "rule", ...(ruleId ? { ruleId } : {}), ...(m ? { action: m[1] } : {}), ...(ORG_SAID.test(msg) ? { org: true } : {}) };
  }
  if (code === "request_denied" || (!code && DECLINED_SAID.test(msg))) {
    const n = NOTE_SAID.exec(msg)?.[1]?.trim();
    return { kind: "declined", ...(n ? { note: n } : {}) };
  }
  if (code === "request_expired" || (!code && EXPIRED_SAID.test(msg))) return { kind: "expired" };
  return undefined;
}

/** The day a rule was set, as people say it: "Oct 3", or "Oct 3, 2025" in another year. */
export function setOnWords(at: number, now: number, locale?: string): string {
  const d = new Date(at);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(locale, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

export interface DenialOptions {
  /** The rule `ruleId` names: the rule, `null` when the rules were read and it is no longer there, undefined when unknown. */
  rule?: Rule | null;
  now?: number;
  orgNameOf?: (id: string) => string | undefined;
  /** The caller can do the same thing again (its retry raises a new request, or meets the rules as they are now). */
  canRetry?: boolean;
  /** How a day is said (tests pass a fixed one). */
  day?: (at: number, now: number) => string;
  /** The organisation whose policy is in force where it was refused (policy and mode refusals), by id. */
  orgId?: string;
  /** Mode refusals: your default agent mode (`agent.mode`), when it was read. */
  mode?: string;
  /** Mode refusals: the policy where it was refused, once read (does an organisation keep the agent to Read?); undefined
   *  while unknown or when it could not be read. */
  orgPolicy?: Pick<OrgPolicyInfo, "org" | "role" | "policy">;
}

const SAFE = "Nothing was done, so nothing changed.";

/**
 * The three sentences and the one button for a refusal, as the card and the error toast draw them. Round two hundred and
 * eighty-four: the words can carry what the person did not type (a rule's place, which an organisation or the agent may
 * have set, the note someone left when they said no, an organisation's own sentence), so each card or routing number in
 * ①, ③ and Details is masked (../../state/stainNumber.ts `numbersMasked`: "•••• 4242", "routing •••••• 021"). Only these
 * shown words: the refusal, the rule, the line `open` goes to and the caller's retry are as they were.
 */
export function denialWords(d: Denial, o: DenialOptions = {}): DenialWords {
  const w = wordsFor(d, o);
  const shown: DenialWords = { ...w, happened: numbersMasked(w.happened) };
  if (typeof w.todo === "string") shown.todo = numbersMasked(w.todo);
  if (typeof w.details === "string") shown.details = numbersMasked(w.details);
  return shown;
}

/** The words for a refusal as the refusal, the rule and the policy say them (`denialWords` masks them for showing). */
function wordsFor(d: Denial, o: DenialOptions): DenialWords {
  const now = o.now ?? Date.now();
  const day = o.day ?? ((at: number, n: number) => setOnWords(at, n));
  const details = d.action ? `Blocked action: ${d.action}` : undefined;
  switch (d.kind) {
    case "rule": {
      if (d.said) {
        return {
          kind: "rule", safe: SAFE, details,
          happened: `${withStop(d.said)} You chose that.`,
          todo: "Change it if you meant to allow this.",
          open: { label: "Open agent access" },
        };
      }
      const r = o.rule && (!d.ruleId || o.rule.id === d.ruleId) ? o.rule : undefined;
      if (r) {
        const line = lineFromRule(r, now, { orgNameOf: o.orgNameOf });
        const open = { line: `rule:${r.id}` };
        if (line.locked) {
          const org = line.locked.orgName;
          return {
            kind: "rule", safe: SAFE, details,
            happened: `${cap(org)}’s rule “${line.sentence}” stopped it.`,
            todo: `If you think it’s wrong, ask ${org}.`,
            open: { label: "See the rule", ...open },
          };
        }
        return {
          kind: "rule", safe: SAFE, details,
          happened: `The rule “${line.sentence}” (you set it on ${day(r.createdAt, now)}) stopped it.`,
          todo: "Change the rule if you meant to allow it.",
          open: { label: "Open the rule", ...open },
        };
      }
      if (o.rule === null && d.ruleId) {
        // The rules were read and this one is gone: changed or struck since. The rules as they are now may let it through.
        return {
          kind: "rule", safe: SAFE, details,
          happened: "A rule stopped it, and that rule is no longer in Settings › Agent › Access.",
          todo: o.canRetry ? "Try again if you still want it done." : "It may work if you do it again.",
          ...(o.canRetry ? { again: { label: "Try again" } } : {}),
        };
      }
      return {
        kind: "rule", safe: SAFE, details,
        happened: d.org ? "A rule your organisation set stopped it." : "A rule you set stopped it.",
        todo: d.org ? "If you think it’s wrong, ask your organisation." : "Change the rule if you meant to allow it.",
        open: d.ruleId ? { label: d.org ? "See the rule" : "Open the rule", line: `rule:${d.ruleId}` } : { label: "Open agent access" },
      };
    }
    case "declined": return {
      kind: "declined", safe: SAFE,
      happened: d.note ? `The request was declined, with the note “${d.note}”.` : "The request was declined.",
      ...(o.canRetry ? { todo: "Ask again if you meant to allow it.", again: { label: "Ask again" } } : {}),
    };
    case "expired": return {
      kind: "expired", safe: SAFE,
      happened: "Nobody answered the request in time, so it expired.",
      todo: o.canRetry ? "Ask again, then answer it when you are ready." : "Ask for it again when you are ready.",
      ...(o.canRetry ? { again: { label: "Ask again" } } : {}),
    };
    case "policy": {
      // STA-08: the organisation's own words, whose policy and which area, and who to ask. No button: no way around it.
      const org = orgWords(o);
      const area = d.policy ? policyArea(d.policy) : undefined;
      const happened = d.said && plainSaid(d.said)
        ? `${withStop(d.said)}${area ? ` This is ${org.possessive} policy for ${area}.` : ""}`
        : `${cap(org.possessive)} policy${area ? ` for ${area}` : ""} does not allow this.`;
      return {
        kind: "policy", safe: SAFE, happened,
        todo: `If you think it’s wrong, ask ${org.name}.`,
        details: [d.policy ? `Policy: ${d.policy}` : undefined, details].filter(Boolean).join(" · ") || undefined,
      };
    }
    case "setting": {
      // Your own choice in Privacy and data: say it is yours and open that row, where you change it with your own press.
      const who = viaWords(d.via, d.said);
      return {
        kind: "setting", safe: "Nothing was handed over.",
        happened: `You chose never to hand your private content to ${who}, so Mini did not.`,
        todo: "Change it in Privacy and data if you meant to allow it.",
        open: { label: "Open the setting", to: { section: "privacy", row: d.via ? `release-${d.via}` : "release" } },
        details: d.policy ? `Setting: ${d.policy}` : undefined,
      };
    }
    case "mode": {
      // Read mode: you chose it, this task ran in it, or the organisation keeps the agent to it. Only your own choice opens a
      // setting, and only to show it; nothing here changes a mode.
      const what = "so the agent looked but did not do this.";
      const yours = o.mode !== undefined ? asModeName(o.mode) : undefined;
      if (yours && yours !== "read" && o.orgPolicy && keepsToRead(o.orgPolicy, yours)) {
        const org = orgWords({ ...o, orgId: o.orgPolicy.org ?? o.orgId });
        return {
          kind: "mode", safe: SAFE, details,
          happened: `${cap(org.name)} lets the agent only read here, ${what} This is ${org.possessive} policy for Agent, modes.`,
          todo: `If you think it’s wrong, ask ${org.name}.`,
        };
      }
      if (yours === "read") return {
        kind: "mode", safe: SAFE, details,
        happened: `The agent may only look, which you chose in Settings › Agent › Access, ${what}`,
        todo: "Choose something else if you meant to let it act.",
        open: { label: "See what it may do", to: { section: "agent", row: "agent-mode" } },
      };
      // "This task ran in Read" only once the policy where it ran was read and does not keep the agent to Read.
      if (yours && o.orgPolicy) return {
        kind: "mode", safe: SAFE, details,
        happened: `This task was set to only look, ${what}`,
        todo: "Start it again with “Ask first” if you meant to let it act.",
      };
      return {
        kind: "mode", safe: SAFE, details,
        happened: `The agent was set to only look, ${what}`,
        todo: "You can see what the agent may do in Settings › Agent › Access.",
        open: { label: "See what it may do", to: { section: "agent", row: "agent-mode" } },
      };
    }
  }
}

/** Where an `open` goes in Settings: a ledger line (Agent and access, at the ledger) or a Settings row. */
export function denialTarget(open: { line?: string; to?: { section: string; row: string } } | undefined): { section: string; row?: string; line?: string } {
  return open?.to ? { section: open.to.section, row: open.to.row } : ledgerParams(open?.line);
}

/** The area of an organisation's policy a key sits under, as the Portal names it ("Agent, sites the agent may work on"). */
export function policyArea(key: string): string | undefined {
  if (KEY_AREA[key]) return KEY_AREA[key];
  const area = AREA_NAME[key.split(".")[0] ?? ""];
  return area;
}

const AREA_NAME: Record<string, string> = {
  agent: "Agent", browser: "Browser", data: "Data and sync", models: "Models", devices: "Devices", publishing: "Publishing",
  dashboard: "Dashboard", background: "Background", topbar: "Top bar", services: "Services", notifications: "Notifications", apps: "Apps",
};
const KEY_AREA: Record<string, string> = {
  "agent.highRisk": "Agent, high-risk actions",
  "agent.domains": "Agent, sites the agent may work on",
  "agent.stain": "Agent, text from web pages",
  "agent.allowRead": "Agent, modes", "agent.allowAsk": "Agent, modes", "agent.allowFull": "Agent, modes", "agent.fullModeForGuests": "Agent, modes",
  "models.allowedProviders": "Models, providers", "models.allowOwnKeys": "Models, your own keys", "models.gatewayAllowedModels": "Models, gateway models",
  "services.allowThirdParty": "Services, services from outside Mini",
  "background.allow": "Background",
  "dashboard.startPage": "Dashboard, start page",
};

/** The host's sentence is fit to lead when it names no action id ("notes.delete.v1") and reads as a sentence. */
const plainSaid = (s: string) => !/\b[a-z][\w-]*\.[a-z][\w.-]*\.v\d+\b/.test(s) && !/\b[a-z]+\.[a-z]+[A-Z]\w*\b/.test(s) && /^[A-Z]/.test(s);
const withStop = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`);

function orgWords(o: DenialOptions): { name: string; possessive: string } {
  const n = o.orgId ? o.orgNameOf?.(o.orgId) : undefined;
  return n ? { name: n, possessive: `${n}’s` } : { name: "your organisation", possessive: "your organisation’s" };
}

const VIA: Record<string, string> = { cli: "the command line", mcp: "external agents", integration: "other apps" };
function viaWords(via: string | undefined, said: string | undefined): string {
  if (via && VIA[via]) return VIA[via];
  const m = said ? PRIVATE_SAID.exec(said) : null;
  return m?.[1] && m[1] !== "this channel" ? m[1] : "this channel";
}

type ModeName = "read" | "ask" | "full";
const asModeName = (m: string): ModeName | undefined => (m === "read" || m === "ask" || m === "full" ? m : undefined);

/** Does the organisation's policy bring `mode` down to Read (the host's `limit_mode`: a mode switched off becomes the next
 *  stricter one that is on, Full, then Ask, then Read)? */
export function keepsToRead(p: Pick<OrgPolicyInfo, "org" | "role" | "policy">, mode: ModeName): boolean {
  if (!p.org) return false;
  const agent = (p.policy?.agent ?? {}) as Record<string, unknown>;
  const allowed = (m: ModeName) => {
    if (agent[{ full: "allowFull", ask: "allowAsk", read: "allowRead" }[m]] === false) return false;
    return !(m === "full" && p.role === "guest" && agent.fullModeForGuests === false);
  };
  const order: ModeName[] = ["read", "ask", "full"];
  for (let i = order.indexOf(mode); i > 0; i--) {
    const m = order[i];
    if (m && allowed(m)) return false;
  }
  return true;
}

/** The rule a refusal names, from the rules as read: the rule, `null` when it is gone, undefined when not known. */
export function ruleFor(d: Denial | undefined, rules: readonly Rule[] | undefined): Rule | null | undefined {
  if (!d?.ruleId || !rules) return undefined;
  return rules.find((r) => r.id === d.ruleId) ?? null;
}

/** The Settings params that open a ledger line (as a pane's leash mark does, state/paneLeash.ts). */
export const ledgerParams = (line?: string) => ({ section: "agent", row: "trust", ...(line ? { line } : {}) });

const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
