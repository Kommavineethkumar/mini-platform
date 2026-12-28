// What the window for a copy of an app (CustomiseApp.tsx) reads of the app here: its records, whom of the team the app itself names, and
// whether the organisation lets records out of a workspace.
import { useEffect, useRef, useState } from "preact/hooks";
import type { Context } from "@mini/types";
import { api } from "../api/client";
import { appCollabMode, scopeFor } from "../state/collabScope";
import { type CopyRecords, namedIn, readForCopy } from "../state/copyRecords";
import { parseInstalledSource } from "../state/customiseApp";
import { peopleOf } from "../state/firstDayStore";
import { activeContext, contexts } from "../state/store";

export interface CopyRead { records: CopyRecords; exportOff: string }

/** `app`: null while the window is not about a copy. `keeps`: it has records to look for. */
export function useCopyRecords(app: string | null, keeps: boolean): { records: CopyRecords | null; names: readonly string[]; exportOff: string; read: () => Promise<CopyRead> } {
  const [got, setGot] = useState<CopyRead | null>(null), [names, setNames] = useState<readonly string[]>([]), asked = useRef(0);
  const read = async (): Promise<CopyRead> => {
    const n = ++asked.current, now = await look(app ?? "");
    if (asked.current === n) setGot(now);
    return now;
  };
  useEffect(() => {
    if (!app) return;
    if (keeps) void read();
    let gone = false;
    // Nobody could be asked who is here: then there is nothing to say of it.
    void namesHere(app).then((all) => { if (!gone) setNames(all); }, () => undefined);
    return () => { gone = true; asked.current++; };
  }, [app]);
  return { records: got?.records ?? null, names, exportOff: got?.exportOff ?? "", read };
}

/** The workspace in front, also with a project open: a made app shares with the whole workspace. */
function here(app: string) {
  const tree = contexts.peek(), at = activeContext.peek();
  if (!tree || !at) return null;
  const context: Context = { workspace: at.workspace, ...(at.account ? { account: at.account } : {}), ...(at.org ? { org: at.org } : {}) };
  return { context, scope: scopeFor({ ...tree, active: context }, appCollabMode.peek()[app]) };
}
async function look(app: string): Promise<CopyRead> {
  const at = here(app);
  if (!at) return { records: { state: "failed" }, exportOff: "" };
  // The shell's list of apps leaves out what an action answers, and that is where an app says what its records are.
  const read = async (): Promise<CopyRecords> => {
    const [whole, source] = await Promise.all([api.app(app).catch(() => null), api.appSource(app).catch(() => null)]);
    return whole ? readForCopy({ app, actions: whole.manifest.actions, teamKey: source?.teamKey, ...at }) : { state: "failed" };
  };
  const [records, exportOff] = await Promise.all([read(), exportWords(at.context)]);
  return { records, exportOff };
}
/** An organisation that turned off "Allow export" keeps its records where they are. A policy that can't be read counts as one that says so. */
async function exportWords(from: Context): Promise<string> {
  if (!from.org) return "";
  const org = contexts.peek()?.accounts.find((a) => a.id === from.account)?.orgs.find((o) => o.id === from.org)?.name;
  try { return (await api.policyIn(from)).policy?.data?.allowExport === false ? `${org ?? "This organisation"} doesn’t let records be copied out of a workspace.` : ""; }
  catch { return `Mini could not check what ${org ?? "this organisation"} allows, so the records stay here.`; }
}
async function namesHere(app: string): Promise<string[]> {
  const scope = here(app)?.scope;
  if (!scope || scope.kind === "personal") return [];
  const [raw, people] = await Promise.all([api.appSource(app), peopleOf(scope, scope.self?.id ?? "")]);
  const source = parseInstalledSource(raw?.source);
  return source ? namedIn([source.html, source.name, source.about, JSON.stringify(source.header)], people.map((p) => p.name)) : [];
}
