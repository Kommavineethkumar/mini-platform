import { useEffect, useState } from "preact/hooks";
import { Icon, Section, Segmented, Select } from "@mini/kit";
import * as api from "../portal";
import { Async, Note, Page, SearchBox, useResource, PageHead } from "../kitx";
import { ORG_ROLES, ROLE_BLURB, ROLE_LABEL, can, permissionGroups, type Cell, type Permission } from "../perms";
import { useSession } from "../session";
import { bare, workspaceDisplayNames } from "../util";
import { MembershipEditor } from "./Memberships";
import "./admin.css";
import { Panel } from "../moves";

function CellView({ cell, role, perm }: { cell: Cell; role: string; perm: string }) {
  const label = `${ROLE_LABEL[role as keyof typeof ROLE_LABEL]}: ${cell === "yes" ? "allowed" : cell === "no" ? "not allowed" : cell === "scoped" ? "allowed in the places they manage" : "allowed if the organisation policy says so"} for ${perm}`;
  if (cell === "yes") return <span role="img" aria-label={label} style={{ color: "var(--ok)", display: "inline-flex" }}><Icon name="check" size={14} /></span>;
  if (cell === "no") return <span role="img" aria-label={label} style={{ color: "var(--faint)" }}>—</span>;
  return <span role="img" aria-label={label} class="chip" style={{ height: 18, fontSize: "var(--fs-micro)", padding: "0 var(--sp-15)" }}>{cell === "scoped" ? "Some places" : "By policy"}</span>;
}

/** The permission groups whose name, permission label or note holds `query` (case ignored). A group named by the query
 *  keeps all its rows; otherwise only the matching rows stay, and a group left empty drops out. */
export function filterPermissions(groups: readonly { group: string; items: Permission[] }[], query: string): { group: string; items: Permission[] }[] {
  const q = query.trim().toLowerCase();
  if (!q) return groups.map((g) => ({ ...g }));
  return groups.flatMap((g) => {
    if (g.group.toLowerCase().includes(q)) return [{ ...g }];
    const items = g.items.filter((p) => p.label.toLowerCase().includes(q) || (p.note ?? "").toLowerCase().includes(q));
    return items.length ? [{ group: g.group, items }] : [];
  });
}

export function Groups() {
  const s = useSession();
  const [q, setQ] = useState("");
  const groups = filterPermissions(permissionGroups(), q);
  const found = groups.reduce((n, g) => n + g.items.length, 0);
  return (
    <Page>
      <PageHead title="Groups and roles" sub="Roles decide what people can do; workspace and project memberships decide where." />
      <div class="adm-roles">
        <Section title="Role permissions" sub="Built-in roles">
          <div style={{ maxWidth: 300, marginBottom: "var(--sp-3)" }}>
            <SearchBox value={q} onInput={setQ} placeholder="Find a permission" page />
          </div>
          {q.trim() !== "" && <p class="muted" role="status" style={{ margin: "0 0 var(--sp-3)", fontSize: "var(--pt-fs-sm)" }}>
            {groups.length === 0 ? <>No permissions match “{q.trim()}”.</> : <><span class="num">{found}</span> {found === 1 ? "permission matches" : "permissions match"}</>}
          </p>}
          <div style={{ overflow: "auto" }} hidden={groups.length === 0}>
            <table class="tbl" aria-label="Role permission matrix">
              <thead>
                <tr>
                  <th scope="col">Permission</th>
                  {ORG_ROLES.map((r) => <th scope="col" key={r} title={ROLE_BLURB[r]} style={{ textAlign: "center", color: r === s.role ? "var(--ink)" : undefined }}>{ROLE_LABEL[r]}{r === s.role ? " (you)" : ""}</th>)}
                </tr>
              </thead>
              <tbody>
                {groups.flatMap((g) => [
                  <tr key={g.group}><td colSpan={ORG_ROLES.length + 1} class="cap" style={{ background: "var(--wash)", height: 28 }}><span>{g.group}</span></td></tr>,
                  ...g.items.map((p) => (
                    <tr key={p.id}>
                      <th scope="row" class="adm-role-perm" style={{ fontWeight: "var(--fw-regular)", textTransform: "none", letterSpacing: 0, fontSize: "var(--pt-fs-sm)", color: "var(--ink)", whiteSpace: "normal", padding: "var(--sp-15) var(--sp-25)", height: 40 }}>
                        {p.label}{p.note && <span class="muted" style={{ display: "block", fontSize: "var(--pt-fs-sm)" }}>{p.note}</span>}
                      </th>
                      {ORG_ROLES.map((r) => <td key={r} style={{ textAlign: "center" }}><CellView cell={p.who[r]} role={r} perm={p.label} /></td>)}
                    </tr>
                  )),
                ])}
              </tbody>
            </table>
          </div>
          <Note>Roles are built in; they cannot be edited or copied yet. Approving a public listing is only for the portal operator, so no organisation role has it.</Note>
        </Section>

        <Section title="Workspace and project memberships" sub="Where people work">
          <MembershipPanel editable={can(s.role, "members.manage")} />
        </Section>
      </div>
    </Page>
  );
}

function MembershipPanel({ editable }: { editable: boolean }) {
  const s = useSession();
  const org = bare(s.org.id);
  const wsRes = useResource(() => api.workspaces(org), [org]);
  const labels = workspaceDisplayNames(wsRes.data ?? []);
  const [ws, setWs] = useState("");
  const [level, setLevel] = useState<"workspace" | "project">("workspace");
  const [project, setProject] = useState("");
  useEffect(() => { if (wsRes.data && !wsRes.data.some((w) => bare(w.id) === ws)) setWs(bare(wsRes.data[0]?.id)); }, [wsRes.data]);
  const loaded = useResource(async () => ({ workspace: ws, rows: (await api.projects(ws)).filter((p) => !p.sharedFrom) }), [ws], !ws);
  const projects = { ...loaded, data: loaded.data?.workspace === ws ? loaded.data : undefined };
  const rows = projects.data?.rows;
  const selected = rows?.find(p => bare(p.id) === project), at = wsRes.data?.find(w => bare(w.id) === ws);
  useEffect(() => { if (rows && !selected) setProject(bare(rows[0]?.id)); }, [rows, selected]);

  return (
    <Async res={wsRes} rows={3} isEmpty={(d) => d.length === 0} empty={<div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>There are no workspaces yet. Create one under Workspaces.</div>}>
      {(list) => (
        <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
          <Select label="Workspace" value={ws} options={list.map((w) => ({ value: bare(w.id), label: labels.get(w.id) ?? w.name }))} onChange={(v) => { setWs(v); setProject(""); }} />
          <Segmented label="Level" value={level} onChange={setLevel} items={[{ value: "workspace", label: "Workspace members" }, { value: "project", label: "Project members" }]} />
          <Panel shows={level}>
          {level === "project" && (
            <Async res={projects} rows={1} isEmpty={({ rows }) => rows.length === 0} empty={<div class="muted" style={{ fontSize: "var(--pt-fs-sm)" }}>This workspace has no projects.</div>}>
              {({ rows }) => <Select label="Project" value={project} options={rows.map((p) => ({ value: bare(p.id), label: p.name }))} onChange={setProject} />}
            </Async>
          )}
          {level === "workspace" && ws && <MembershipEditor key={ws} kind="workspace" id={ws} editable={editable} />}
          {level === "project" && selected && <MembershipEditor key={project} kind="project" id={project} workspace={at && { id: ws, name: at.name }} editable={editable} />}
          </Panel>
        </div>
      )}
    </Async>
  );
}
