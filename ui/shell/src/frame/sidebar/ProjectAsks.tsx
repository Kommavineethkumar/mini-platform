// The projects one project may ask, and that may ask it (labs.projects; docs/design/projects.md, "One project asking another"). The yes is
// given in a chat, on the Agent's card, once for two projects; here it is seen and taken back.
import { Button, Dialog } from "@mini/kit";
import { labProjects } from "../../state/labSignals";
import { byId, type Project } from "../../state/projects";
import { onlyYou, pairedWith, pairSheet, pairUp, projects } from "../../state/projectsStore";
import { ProjectTile } from "./Projects";

const close = () => { pairSheet.value = null; };

function Pairs({ p }: { p: Project }) {
  const list = pairedWith(p);
  return (
    <Dialog width={420} title={`Projects ${p.name} can ask`} onClose={close}
      sub={list.length ? "You allowed each of these once, in a chat. They can ask it too." : "None now. A chat asks you first, once for each two projects."}
      footer={<><span class="grow" /><Button kind="primary" onClick={close}>Done</Button></>}>
      {list.length > 0 && (
        <ul class="pj-pairs">
          {list.map((x) => (
            <li key={x.id}>
              <ProjectTile p={x} />
              <span class="t">{x.name}</span>
              <Button size="sm" label={`Stop ${p.name} and ${x.name} asking each other`} onClick={() => pairUp(p.id, x.id, false)}>Stop</Button>
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  );
}

/** Mounted once, in FrameOverlays. Not up while someone else may be looking. */
export function ProjectAsksMount() {
  const p = pairSheet.value && labProjects.value && onlyYou.value ? byId(projects.value, pairSheet.value) : undefined;
  return p ? <Pairs key={p.id} p={p} /> : null;
}
