// An environment the Agent proposes for a project (Labs: Projects; docs/design/projects.md), drawn in the answer as what it would set. The
// button hands it to the shell, which opens that project's own sheet filled in with it: the person reads, changes and saves it there.
// Nothing is saved or run from the chat, and the Agent has no way to do either.
import { useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { ENV_PROPOSED, type EnvProposal } from "@mini/types/projectEnv";

const KIND = { research: "Research environment", development: "Development environment", other: "Environment" } as const;
const tellShell = (msg: Record<string, unknown>) => { try { if (window.parent !== window) window.parent.postMessage({ mini: 1, ...msg }, "*"); } catch { /* the shell is gone */ } };

export function EnvironmentCard({ proposal, post = tellShell }: { proposal: EnvProposal; post?: (msg: Record<string, unknown>) => void }) {
  const [sent, setSent] = useState(false);
  const { project, env } = proposal;
  return (
    <section class="env-card" aria-label={KIND[env.kind]}>
      <h4><Icon name={env.kind === "development" ? "code" : env.kind === "research" ? "search" : "gear"} size={14} />{KIND[env.kind]}</h4>
      {env.guide && <p class="env-guide">{env.guide}</p>}
      {env.folder && <p class="env-row"><span>Folder</span><code>{env.folder}</code></p>}
      {env.vars.length > 0 && <div class="env-row"><span>Variables</span><pre>{env.vars.map((v) => `${v.name}=${v.value}`).join("\n")}</pre></div>}
      {env.setup.length > 0 && <div class="env-row"><span>Setup commands</span><pre>{env.setup.join("\n")}</pre></div>}
      <div class="env-foot">
        <Button size="sm" kind="primary" onClick={() => { post({ type: ENV_PROPOSED, project, ...env }); setSent(true); }}>Review and save</Button>
        <span class="env-note" role="status">{sent ? "Opened in the project." : "Nothing is saved or run yet."}</span>
      </div>
    </section>
  );
}
