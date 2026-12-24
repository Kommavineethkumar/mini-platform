// A run Mini's Agent asks for (Labs, `labsAgentRuns`). The person is asked before every one, by the host, in the words made here:
// what is sent, to which servers, and what is left out. Everything comes from what the person saved, nothing from the Agent.
//
// `plan` holds everything that decides what will run. The host binds the person's yes to it and hands it back with the run, which
// goes ahead only when the plan is still the same. The host also holds the run to the servers named here, redirects included.
import { labelOf, ownNetwork, splitUrl, takeSignIn, tidyUrl, withScheme } from "./address";
import { changesData } from "./compare";
import { build } from "./request";
import type { Outcome } from "./run";
import type { RowsResult } from "./rows";
import { rowState } from "./rows";
import { type Table, rowLook } from "./table";
import type { Collection, Req, ValueSet } from "./types";
import { fill, lookIn, type Lookup, namesIn } from "./values";

/** What a run reads, all of it loaded before anything is said or sent. */
export interface Loaded { c: Collection; set?: ValueSet; /** Its name, when there is more than one to tell apart. */ setName?: string; table?: Table; fillChecks: boolean }
/** What the host shows, and what the yes is bound to (CONTRACT § 4.2). */
export interface Described { title: string; what: string; lists: { title: string; lines: string[]; more: number }[]; notes: string[]; servers: string[]; plan: string }

const no = (message: string, code = "forbidden"): Error => Object.assign(new Error(message), { code });
export const OFF = "Running tests from a chat is switched off. The person can turn on “Let the Agent run your tests” in Settings › Advanced › Labs, or run them in Tests.";
export const CHANGED = "The tests were changed after the person was asked, so nothing was sent. Ask again to run them as they are now.";
export const LEFT_OUT = "Only you can start a page check, not the Agent.";
export const noneCalled = (said: string): Error => no(`There is no saved collection called “${said.replace(/\s+/g, " ").trim().slice(0, 80)}”. Ask the person for its name.`, "not_found");

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;
/** “A”, “B” and 4 more. */
export function few(names: readonly string[], most = 3): string {
  const quoted = names.slice(0, most).map((n) => `“${n}”`), left = names.length - quoted.length;
  if (left > 0) return `${quoted.join(", ")} and ${left} more`;
  return quoted.length < 2 ? quoted.join("") : `${quoted.slice(0, -1).join(", ")} and ${quoted[quoted.length - 1]}`;
}

/** The part of a written address that says which server it is: up to the first `/`, `?` or `#` that is not inside a name. */
export const headOf = (url: string): string => /^(?:(?:[a-z][\w+.-]*|\{\{[^{}]*\}\}):\/\/)?(?:\{\{[^{}]*\}\}|[^/?#])*/i.exec(url.trim())?.[0] ?? "";

/**
 * The server a request goes to. "later": it takes it from an earlier answer, so nobody can say it now. Null: it cannot be sent at
 * all, because a value in its address is missing or there is no site in it.
 */
export function serverOf(r: Req, look: Lookup, kept: ReadonlySet<string>): string | "later" | null {
  if (namesIn(headOf(r.url)).some((n) => kept.has(n))) return "later";
  const missing: string[] = [], whole = fill(r.url.trim(), look, missing);
  if (namesIn(headOf(r.url)).some((n) => missing.includes(n))) return null;
  // The same steps as the request that is sent (request.ts `build`), so both name the same server.
  const { scheme, authority } = splitUrl(tidyUrl(withScheme(takeSignIn(whole)?.url ?? whole)));
  return (scheme === "http" || scheme === "https") && authority && !/[\s{}]/.test(authority) ? `${scheme}://${authority}` : null;
}

/** Says what a run would do, or throws why the Agent may not start it. */
export function describeRun({ c, set, setName, table, fillChecks }: Loaded): Described {
  const name = c.name.trim() || "Collection", pages = c.requests.filter((r) => r.page), requests = c.requests.filter((r) => !r.page), n = requests.length;
  if (!c.requests.length) throw no(`${name} has no requests yet. The person can add one in Tests.`, "invalid_input");
  if (!n) throw no(`${name} only has page checks, and only the person can start those. Ask them to run it in Tests.`);
  if (requests.some((r) => (r.signIn.as !== "none" && r.signIn.item) || r.options.ownCertificate)) throw no(`${name} uses a key from Vault, or accepts a certificate a server made itself. Only the person can send that. Ask them to run it in Tests.`);
  const looks = table ? table.rows.map((row) => rowLook(table, row, lookIn(set, {}), {})) : [lookIn(set, {})], servers: string[] = [], goes = new Set<string>();
  for (const look of looks) {
    const kept = new Set<string>();
    for (const r of requests) {
      const at = serverOf(r, look, kept);
      if (at === "later") throw no(`${name} finds out during the run which server to send a request to, so nobody can agree to it beforehand. Ask the person to run it in Tests.`);
      // Something it needs was never kept, or has no value: it stays where it is, and the person is told.
      const ready = !!at && build(r, (name) => look(name) ?? (kept.has(name) ? "1" : undefined)).ok;
      if (ready) goes.add(r.id);
      if (ready && !servers.includes(at)) servers.push(at);
      for (const k of r.keeps) kept.add(k.name);
    }
  }
  if (!servers.length) throw no(`Nothing in ${name} can be sent yet, because something is missing. Ask the person to open it in Tests.`, "invalid_input");
  if (servers.some((s) => ownNetwork(s) && !/^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(s))) throw no(`${name} goes to a server on the person's own network, and only they can reach that. Ask them to run it in Tests.`);
  const change = requests.filter((r) => changesData(r) && goes.has(r.id)), held = requests.filter((r) => !goes.has(r.id)), rows = table ? `, once for each of ${count(table.rows.length, "row")}` : "";
  const names = requests.map(labelOf), shown = names.length > 7 ? 6 : names.length;
  return {
    title: `Run “${name}”`,
    what: `${count(n, "request")}${change.length ? `, ${change.length} ${change.length === 1 ? "changes" : "change"} data` : ""}`,
    lists: [{ title: `Sends ${count(n, "request")}${rows}`, lines: names.slice(0, shown), more: names.length - shown }],
    notes: [
      ...(change.length ? [`${change.length === n ? (n === 1 ? "It changes" : "All of them change") : `${change.length} of them ${change.length === 1 ? "changes" : "change"}`} data on the server${change.length === n ? "." : `: ${few(change.map(labelOf), 5)}.`}`] : []),
      ...(held.length ? [`${few(held.map(labelOf))} will not be sent, because something in ${held.length === 1 ? "it" : "them"} is missing.`] : []),
      ...(setName ? [`Uses the values in “${setName}”.`] : []),
      ...(pages.length ? [`${pages.length === 1 ? "1 page check is" : `${pages.length} page checks are`} left out. Only you can start ${pages.length === 1 ? "it" : "those"}.`] : []),
    ],
    servers, plan: JSON.stringify([1, c, set ?? null, setName ?? null, table ?? null, fillChecks]),
  };
}

/** What a request is called for the Agent: its name. One without a name is called by its place, because its path is part of an address. */
export const nameFor = (c: Collection) => (id: string): string => { const i = c.requests.findIndex((r) => r.id === id); return c.requests[i]?.name.trim() || `Request ${i + 1}`; };

/** The result in a line: how many passed and what did not, never why. Why is in Tests, for the person. */
export function sayRun(c: Collection, outcomes: readonly Outcome[], grid?: Pick<RowsResult, "cells">): string {
  const name = nameFor(c), of = (...s: Outcome["state"][]) => outcomes.filter((o) => s.includes(o.state)).map((o) => name(o.id)), bad = of("failed", "error"), held = of("blocked"), un = of("notrun").length, good = of("passed").length, left = c.requests.length - outcomes.length;
  const rows = grid?.cells.map(rowState), ok = rows?.filter((s) => s === "passed").length ?? 0;
  const head = rows ? (ok === rows.length ? `All ${count(ok, "row")} passed.` : `${ok} of ${count(rows.length, "row")} passed.`)
    : good === c.requests.length ? (good === 1 ? "The one request passed." : `All ${good} passed.`) : `${good} of ${c.requests.length} passed.`;
  return [head, ...(bad.length ? [`${few(bad)} failed.`] : []), ...(held.length ? [`${few(held)} could not be sent.`] : []), ...(un ? [`${count(un, "page check")} ${un === 1 ? "was" : "were"} left out.`] : []), ...(left > 0 ? [`${left} not run.`] : [])].join(" ");
}
