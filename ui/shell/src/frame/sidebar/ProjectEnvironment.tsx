// A project's environment (labs.projects; docs/design/projects.md): the question asked once in a new project, the line that says what it
// has, and the sheet where the person reads and saves it. The Agent can fill the sheet in, never save it: a proposal the person pressed on
// opens here (frame/projectEnvFrames.ts). Setup commands run only on the press of a button beside them, in a Terminal the person sees.
import { useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, Segmented, TextArea } from "@mini/kit";
import { ENV_KINDS, type EnvKind, envCommandProblem, parseCommands, parseVars, type ProjectEnv, varsText } from "@mini/types/projectEnv";
import { envSheet, openEnvSheet, projects, saveEnvironment, skipEnvironment } from "../../state/projectsStore";
import { ENV_LABEL, isStarterGuide, likelyKind, starterEnv } from "../../state/projectEnv";
import type { Project } from "../../state/projects";
import { current as device } from "../../state/environments";
import { canAskAboutProject, askAgentForEnvironment } from "./projectAsk";
import { canRunSetup, runSetup } from "./projectSetup";

/** Under a project's heading: asked once, then what it has. */
export function EnvironmentLine({ p }: { p: Project }) {
  if (p.env) {
    const n = p.env.setup.length;
    return (
      <button type="button" class="pj-env" title="Open the environment of this project" onClick={() => openEnvSheet(p.id)}>
        <Icon name={p.env.kind === "development" ? "terminal" : p.env.kind === "research" ? "search" : "settings"} size={12} />
        <span class="t">{ENV_LABEL[p.env.kind] === ENV_LABEL.other ? "Environment" : ENV_LABEL[p.env.kind]}</span>{n > 0 && <span class="pj-env-n">{n === 1 ? "1 setup command" : `${n} setup commands`}</span>}
      </button>
    );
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
    await runSetup(p.name, read());
  };
  const workshop = kind === "development" || more;
  return (
    <Dialog class="pj-env-sheet" width={520} title={`Environment for ${p.name}`} onClose={close}
      sub={fromAgent ? "The Agent proposed this. Read it, change what you like, then save." : `What this project needs to be worked on. It is kept on this device and used on ${device.value.name}.`}
      footer={<>
        {!fromAgent && canAskAboutProject() && <Button kind="ghost" icon="agent" onClick={() => { close(); askAgentForEnvironment(p, read()); }}>Set it up with the Agent</Button>}
        <span class="grow" />
        {workshop && c.setup.length > 0 && canRunSetup() && <Button icon="terminal" disabled={!!problem} onClick={() => void run()}>Save and run setup</Button>}
        <Button kind="primary" disabled={!!problem} onClick={() => { if (save()) close(); }}>Save</Button>
      </>}>
      <div class="pj-env-form">
        <Segmented kind="choice" label="Kind of work" value={kind} onChange={pick} items={ENV_KINDS.map((k) => ({ value: k, label: ENV_LABEL[k] }))} />
        <TextArea label="How the Agent should work here" value={guide} onInput={setGuide} rows={4} maxLength={2000} hint="It gets this when you ask it about the project." />
        {workshop ? <>
          <TextArea label="Setup commands" mono value={setup} onInput={setSetup} rows={4} placeholder={"npm install\nnpm test"} error={c.problem ?? undefined} hint="One a line. Each runs only if the one before it worked, in a Terminal you see." />
          <Field label="Folder" mono value={folder} onInput={setFolder} placeholder="The workspace's folder" error={folderProblem || undefined} />
          <TextArea label="Variables" mono value={vars} onInput={setVars} rows={2} placeholder="PORT=3000" error={v.problem ?? undefined} hint="Set before the setup commands. Passwords and keys belong in Vault." />
        </> : <button type="button" class="pj-link pj-env-more" onClick={() => setMore(true)}>Add a folder, variables or setup commands</button>}
      </div>
    </Dialog>
  );
}

export function EnvironmentSheetMount() {
  const s = envSheet.value;
  const p = s && projects.value.find((x) => x.id === s.id);
  return s && p ? <Sheet key={s.at} p={p} start={s.env ?? p.env ?? starterEnv(likelyKind(p))} fromAgent={!!s.fromAgent} /> : null;
}
