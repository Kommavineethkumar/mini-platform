// A project's environment (labs.projects; docs/design/projects.md): the question asked once in a new project, the line that says what it
// has, and the sheet where the person reads and saves it. The Agent can fill the sheet in, never save it: a proposal the person pressed on
// opens here (frame/projectEnvFrames.ts). Setup commands run only on the press of a button beside them, in a Terminal the person sees.
import * as MINI from "@mini/types/appIds";
import { useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, Segmented, TextArea } from "@mini/kit";
import { ENV_KINDS, type EnvKind, envCommandProblem, parseCommands, parseVars, type ProjectEnv, varsText } from "@mini/types/projectEnv";
import { envSheet, expectMade, openEnvSheet, projects, saveEnvironment, skipEnvironment } from "../../state/projectsStore";
import { ENV_LABEL, isStarterGuide, likelyKind, starterEnv } from "../../state/projectEnv";
import { byId, type Project } from "../../state/projects";
import { appById } from "../../state/store";
import { mayMake } from "../../state/teamWrites";
import { sidebarCreate } from "./commands";
import { canAskAboutProject, askAgentForEnvironment, startChat } from "./projectAsk";
import { canRunSetup, canStartTerminal, runSetup, startTerminal } from "./projectSetup";

const NOTES = MINI.notes;
/** Work started here has the environment without being told: a chat with the project attached, a terminal in its folder, a note in it. */
function StartHere({ p, env }: { p: Project; env: ProjectEnv }) {
  const code = env.kind === "development" || !!env.folder || env.vars.length > 0;
  return (
    // biome-ignore lint/a11y/useSemanticElements: a row of buttons, not a form; a fieldset brings a form's box and disabled semantics
    <div class="pj-start" role="group" aria-label={`Start in ${p.name}`}>
      {canAskAboutProject() && <button type="button" class="pj-put" title="A chat with this project attached" onClick={() => startChat(p)}>New chat</button>}
      {code
        ? canStartTerminal(env) && <button type="button" class="pj-put" title={env.folder ? `A terminal in ${env.folder}` : "A terminal for this project"} onClick={() => void startTerminal(p, env)}>New terminal</button>
        : appById.value.get(NOTES)?.enabled && mayMake(NOTES) && <button type="button" class="pj-put" title="A note in this project" onClick={() => { expectMade(p.id, NOTES); void sidebarCreate(NOTES); }}>New note</button>}
    </div>
  );
}

/** Under a project's heading: asked once, then what it has. */
export function EnvironmentLine({ p }: { p: Project }) {
  if (p.env) {
    const n = p.env.setup.length;
    return (<>
      <button type="button" class="pj-env" title="Open the environment of this project" onClick={() => openEnvSheet(p.id)}>
        <Icon name={p.env.kind === "development" ? "code" : p.env.kind === "research" ? "search" : "gear"} size={12} />
        <span class="t">{ENV_LABEL[p.env.kind] === ENV_LABEL.other ? "Environment" : ENV_LABEL[p.env.kind]}</span>{n > 0 && <span class="pj-env-n">{n === 1 ? "1 setup command" : `${n} setup commands`}</span>}
      </button>
      <StartHere p={p} env={p.env} />
    </>);
  }
  // Asked once, of a project the person made and named, when there is something in it to go by.
  if (p.envAsked || p.team || !p.items.length) return null;
  const first = likelyKind(p), kinds: EnvKind[] = first === "development" ? ["development", "research"] : ["research", "development"];
  return (
    <section class="pj-ask" aria-label="Environment">
      <p>Set up an environment for it?</p>
      <div class="pj-ask-row">
        {kinds.map((k) => <button key={k} type="button" class="pj-put" onClick={() => openEnvSheet(p.id, starterEnv(k))}>{ENV_LABEL[k]}</button>)}
        <button type="button" class="pj-link" onClick={() => skipEnvironment(p.id)}>Not now</button>
      </div>
    </section>
  );
}

function Sheet({ p, start, fromAgent }: { p: Project; start: ProjectEnv; fromAgent: boolean }) {
  const [kind, setKind] = useState<EnvKind>(start.kind);
  const [guide, setGuide] = useState(start.guide ?? "");
  const [folder, setFolder] = useState(start.folder ?? "");
  const [vars, setVars] = useState(varsText(start.vars));
  const [setup, setSetup] = useState(start.setup.join("\n"));
  // Kept open once shown: a project that has commands shows them whatever its kind.
  const [more, setMore] = useState(!!(start.folder || start.vars.length || start.setup.length));
  const busy = useRef(false);
  const close = () => { envSheet.value = null; };
  const v = parseVars(vars), c = parseCommands(setup);
  const folderProblem = folder.trim() ? envCommandProblem(folder.trim()) && "That folder has characters that can't be shown." : null;
  const problem = v.problem ?? c.problem ?? folderProblem;
  const read = (): ProjectEnv => ({ kind, ...(guide.trim() ? { guide: guide.trim() } : {}), ...(folder.trim() ? { folder: folder.trim() } : {}), vars: v.vars, setup: c.setup });
  const pick = (k: EnvKind) => { setKind(k); if (isStarterGuide(guide)) setGuide(starterEnv(k).guide ?? ""); if (k === "development") setMore(true); };
  const save = (): boolean => !problem && saveEnvironment(p.id, read());
  const run = async () => {
    if (busy.current || !save()) return;
    busy.current = true;
    close();
    await runSetup(p, read());
  };
  const workshop = kind === "development" || more;
  return (
    <Dialog class="pj-env-sheet" width={520} title={`Environment for ${p.name}`} onClose={close}
      sub={fromAgent ? "The Agent proposed this. Read it, change what you like, then save." : "What this project needs to be worked on. It stays on this device."}
      footer={<>
        {!fromAgent && canAskAboutProject() && <Button kind="ghost" icon="agent" onClick={() => { close(); askAgentForEnvironment(p, read()); }}>Set it up with the Agent</Button>}
        <span class="grow" />
        {workshop && c.setup.length > 0 && canRunSetup() && <Button icon="code" disabled={!!problem} onClick={() => void run()}>Save and run setup</Button>}
        <Button kind="primary" disabled={!!problem} onClick={() => { if (save()) close(); }}>Save</Button>
      </>}>
      <div class="pj-env-form">
        <Segmented kind="choice" label="Kind of work" value={kind} onChange={pick} items={ENV_KINDS.map((k) => ({ value: k, label: ENV_LABEL[k] }))} />
        <TextArea label="How the Agent should work here" value={guide} onInput={setGuide} rows={4} maxLength={2000} hint="It gets this in every chat you start from the project." />
        {workshop ? <>
          <TextArea label="Setup commands" mono value={setup} onInput={setSetup} rows={4} placeholder={"npm install\nnpm test"} error={c.problem ?? undefined} hint="One a line. Each runs only if the one before it worked, in a Terminal you see." />
          <Field label="Folder" mono value={folder} onInput={setFolder} placeholder="The workspace's folder" error={folderProblem || undefined} />
          <TextArea label="Variables" mono value={vars} onInput={setVars} rows={2} placeholder="PORT=3000" error={v.problem ?? undefined} hint="Set in terminals you start from the project. Passwords and keys belong in Vault." />
        </> : <button type="button" class="pj-link pj-env-more" onClick={() => setMore(true)}>Add a folder, variables or setup commands</button>}
      </div>
    </Dialog>
  );
}

export function EnvironmentSheetMount() {
  const s = envSheet.value;
  const p = s && byId(projects.value, s.id);
  return s && p ? <Sheet key={s.at} p={p} start={s.env ?? p.env ?? starterEnv(likelyKind(p))} fromAgent={!!s.fromAgent} /> : null;
}
