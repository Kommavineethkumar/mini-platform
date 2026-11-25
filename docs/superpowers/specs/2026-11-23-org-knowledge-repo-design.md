# Organisation knowledge in a git repository — design

Date: 2026-11-23. Branch: `org-knowledge-repo`. Status: design approved 2026-11-23; phase 1 built (read only).

## Intent

Someone who joins an organisation does not know its internal portals, its
URLs, how its projects are run, or who decided what. Today they ask a
colleague, and their agent knows even less than they do. Nothing in Mini holds
that knowledge, so it lives in people's heads and leaves when they leave.

This change gives every organisation a knowledge base that:

1. is written down as the organisation works, by people, by their agents with
   their approval, and by the portal from what it already records;
2. reaches a new member and their agent on the day they join, with the parts
   that are safe to copy held on their machine and the rest answered by the
   portal;
3. is kept in a git repository the organisation owns, so it has history,
   review, and a life outside any one Mini installation.

This is the first of five projects that came out of the "Mini as a platform"
discussion. The other four are listed under "Not in this design".

## What exists today (verified in code)

Paths are relative to the repository root.

- **No knowledge store.** The portal has no wiki, bookmark list or document
  store. The nearest pieces are below.
- **Team skills** (`crates/mini-portal/src/service/skills.rs`, client side
  `crates/mini-host/src/skills.rs` and `orgdata.rs`): versioned text at org,
  workspace and project level, the closest level wins. The client fetches them
  on connect and every 10 minutes, keeps them in memory and in the local
  key-value entry `core:org-cache`, and keeps using the cached copy when the
  portal is unreachable. A 403 or 404 drops that scope. This is the delivery
  model the shareable half of this design copies.
- **Snapshots** (`crates/mini-portal/src/service/snapshots.rs`): read-only
  notes, reports and documents with a share link, capped by
  `MAX_CONTENT_BYTES`. Search over them is substring only.
- **Secret scanning** (`crates/mini-portal/src/redact.rs:66`, `scan`): already
  used before content is stored.
- **Offboarding** (`crates/mini-portal/src/service/orgs.rs:319`, `offboard`):
  a member can be removed at once or at a set time; a 30-second sweep in
  `crates/mini-portal/src/lib.rs` runs `process_due_offboarding`.
- **Storage** (`crates/mini-portal/src/store/mod.rs`, `trait Tx`): one SQLite
  file per portal, four connections, one writer. Postgres is planned, not
  built. Migrations are the list in `store/sqlite.rs`.
- **Search**: the bundled SQLite is compiled with full-text search
  (`-DSQLITE_ENABLE_FTS5` in `libsqlite3-sys`), and nothing in `crates/` uses
  it yet.
- **Events**: `GET /orgs/{org}/events` (poll or stream), held in memory per
  portal process.
- **Agent tools**: every Mini action becomes a model tool
  (`apps/agent/src/core/tools.ts`), and apps reach the portal through the
  host's proxy `ANY /api/v1/portal/{accountId}/{*path}`.
- **Subprocesses**: the portal starts no other program today. There is no
  `Command::new` in `crates/mini-portal/src`.
- **Size**: the release binary is 19,324,864 bytes against a gate of
  26,214,400.

## Goals

- An organisation's knowledge has one home, a git repository, laid out like
  the organisation: org, then workspaces, then projects.
- The portal owner connects GitHub, GitLab or an internal git server. With
  nothing connected, the repository lives on the portal's own disk.
- Who may read a folder and who approves changes to it is written in a file
  in that folder, in the spirit of CODEOWNERS, and the portal enforces it.
- Knowledge gets written three ways: by people, by a person's agent as a
  draft they approve, and by the portal automatically from its own records.
- A new member's Mini and agent can search and read what they are allowed to
  from the first minute, including offline for the shareable part.
- When someone leaves, what they knew about their work is asked for before
  they go.
- The repository can be connected to another Mini installation and make
  sense there.

## Non-goals

- Semantic (embedding) search. This design is keyword search. Code search
  and semantic search on another machine is a separate project.
- `mini://` addresses, agent-published pages, and files other than text.
- Moving team skills, policies or kits into the repository. They stay where
  they are. They could move later using the same machinery.
- Moving members, tasks or messages into git. They stay in the database.
- Running several portal processes. One process owns the repository clone.
- Editing in the host's web interface (pull requests on GitHub). People with
  direct repository access may push, and the portal picks it up, but Mini
  does not use the host's review feature.

## Anti-goals

- A private agent conversation, private memory or a local file reaching the
  organisation without its owner approving that exact text.
- A member getting the repository credential, or a clone.
- Git on the path of a read request. If reading an entry starts a
  subprocess, the design has failed at scale.
- A one-person portal paying for this when it is not used.
- Knowledge that is confidential being copied to devices.

## Approaches considered

How the portal talks to the repository:

1. **Run the `git` program on the portal machine (chosen).** Works with any
   host over the protocols git already speaks. Adds nothing to the binary.
   Needs git installed where the portal runs, which is normal on a server
   and not guaranteed on a Windows laptop.
2. **Use each host's web API.** No git needed and no clone on disk, but one
   adapter per kind of host, a plain internal git server is not covered, and
   reading a whole repository to index it is slow and counts against rate
   limits.
3. **Bundle a git library in Mini.** Works everywhere, but takes from the
   remaining size budget by an amount nobody has measured, and the pure-Rust
   library's push support is incomplete.

Option 1 was picked. It is the only one that treats "GitHub or an internal
repository" as the same thing.

## Design

### 1. The repository

One repository per organisation. Layout:

```
mini-knowledge.json            what this repository is, and which folder is which
ACCESS                         rules for the whole repository
org/                           knowledge for everyone in the organisation
  start-here.md
  links/vpn.md
workspaces/
  engineering/
    ACCESS
    how-we-release.md
    _captured/                 written by the portal, not reviewed
    projects/
      billing-api/
        ACCESS
        runbook.md
        _captured/
```

`mini-knowledge.json` holds a format version, the organisation's name, and a
list that ties each workspace and project folder to its id in the portal.
Folder names are made from the workspace or project name when the folder is
first created and never change on their own; a rename in Mini changes the
name in this file, not the folder. This file is what lets another
installation read the repository (section 9).

A `mini-knowledge.json` that is over the size limit or cannot be parsed
shows as a fault on the root of the repository. While it is broken, no
workspace or project folder is tied to a workspace or project, not even by
its name, so nobody counts as a member of one there. `org/` is not
affected. A repository with no such file ties folders by name.

An **entry** is a Markdown file. Optional front matter:

```
---
title: Connecting to the VPN
kind: link            # note (default) | link | runbook | decision | handover
url: https://vpn.acme.test
share: client         # client | portal (default)
pin: onboarding       # shown to new members
---
```

`share: client` means the entry may be copied to members' machines.
`share: portal` means it stays on the portal and is only answered by query.
The default is `portal`, so an entry nobody labelled is treated as
confidential. A folder can set a different default in its `ACCESS` file.

Limits: an entry is at most 256 KB. Files that are not text, and text files
over the limit, are left in the repository and not indexed; the portal lists
them in the repository's status so nobody wonders where they went.

### 2. The access file

A file named `ACCESS` in a folder sets the rules for that folder and
everything under it, until a deeper `ACCESS` file replaces them. It replaces,
it does not merge, so one file answers the question for a given folder.

```
# engineering workspace
read      workspace:engineering
propose   workspace:engineering
approve   priya@acme.test  role:admin
share     portal
```

- `read`: who can see entries here.
- `propose`: who can submit changes. Defaults to the readers.
- `approve`: who can accept changes.
- `share`: the default for entries here that do not say.

A name is one of: `org` (every active member), `workspace:<folder>` (that
workspace's members), `project:<folder>` (that project's members), a
member's email, or `role:<role>`.

`role:<role>` means the person's effective role in the workspace or project
the folder belongs to, as `collab_role` in `crates/mini-portal/src/perm.rs`
already works it out: `owner`, `admin`, `manager`, `developer`, `approver`,
`member`, `guest` or `viewer`. In `org/` it is their org role. No new roles
are added.

With no `ACCESS` file anywhere the layout decides:

| Folder | Read and propose | Approve |
| --- | --- | --- |
| `org/` | every active member | `owner`, `admin` |
| a workspace | that workspace's members | `owner`, `admin` |
| a project | that project's members | `owner`, `admin`, `manager` |

So a repository with no access files behaves sensibly, and access files are
only written to tighten or change that.

Three rules keep the file from being used against itself:

- Rules are always read from the main branch, never from a proposal.
- A change to an `ACCESS` file needs approval from the approvers of that
  folder as they stand on the main branch, and the root file needs an org
  owner.
- A file the portal cannot parse closes its folder to everyone but org
  owners, and shows as a fault in the repository's status. A file over
  16 KB is treated the same way: it is never passed over in favour of the
  rules above it.

The portal enforces these rules. The git host cannot hide one folder from
someone who can read the repository, which is why members never get the
credential.

### 3. How the portal holds the repository

- **Connecting.** An org owner gives a URL, a branch, and either an access
  token or the path of an SSH key on the portal machine. The portal keeps
  the token the way it keeps model provider keys today: in the org's
  configuration, masked whenever it is read back (see "Decided by you", 1).
  Settled while building phase 1 (2026-11-23): the SSH key is given as a
  file name inside the organisation's own folder under the portal's
  `knowledge/keys/<org id>/`, not a path; an
  SSH address is refused without one, and the portal never uses its own
  user's SSH keys for an organisation's fetch. A repository served from the
  portal's own disk (`local:<name>`) sits in a folder named after the
  organisation's id, so one organisation cannot connect another's.
- **No remote.** If nothing is connected, the portal creates the repository
  on its own disk the first time someone writes an entry. Connecting a
  remote later pushes what is there.
- **Which copy counts.** With a remote, the remote is the source and the
  portal's clone can be deleted and cloned again. With no remote, the clone
  on the portal's disk is the only copy. Either way the clone sits in the
  portal's data folder under `knowledge/`, so the existing advice to back up
  the data folder (`docs/DISTRIBUTION.md`) covers it once `knowledge/` is
  added to the list there. Proposals are rows in the database and branches
  in the repository, and both are needed to restore one that is still open.
- **Remote unreachable.** Reading and searching carry on from the index.
  New proposals are accepted, kept in the clone and pushed when the remote
  is back. Approvals wait, because a merge needs the current main branch.
  The repository's status says the remote is unreachable and since when.
- **The clone.** A bare clone under the portal's data directory, one per
  organisation. One job at a time per organisation touches it.
- **Running git safely.** Always with a fixed argument list, never through a
  shell; credentials passed through the environment, never in the URL or the
  arguments; prompts off; hooks off; submodules never fetched; a time limit
  on every call. Paths from the repository are checked before use: no `..`,
  no absolute paths, no names starting with `.git`.
- **Staying current.** Fetch every 5 minutes, after every merge the portal
  makes, and when an owner presses "Sync now". Only organisations with a
  remote are fetched. Changes are found by comparing the old and new commit,
  and only changed files are re-indexed.
- **Git missing.** If the `git` program is not found, the knowledge feature
  is off and says why. There is no second mode without git on the portal.

### 4. The index

The repository is the source. The database holds an index built from it,
and every read is answered from the index. It can be deleted and rebuilt.

- `knowledge_entries`: org, path, folder, the workspace or project it
  belongs to, title, kind, share, state (`reviewed` or `captured`), pin, the
  current text, the commit it came from, author, updated time.
- A full-text table over title and text, using SQLite's built-in full-text
  search. Under Postgres later this becomes its text search; both sit behind
  new `Tx` methods so service code does not see the difference.
- `knowledge_folders`: for each folder, the rules that apply to it after
  inheritance, and the commit they came from.
- `knowledge_proposals`: section 6.
- `knowledge_repo`: per org, the connection, the last commit indexed, last
  sync time and last error.

A search first works out which folders the caller may read, then searches
only inside them. The folder list per member is cached and thrown away when
access rules, membership or roles change.

The index tables live in the portal's one database, beside everything else.
Browse, search, read and the client sync all answer from the index as it
stands and never wait for a fetch. Each answer carries the commit the index
was built from and the time of the last successful sync, so a client can
tell a stale answer from a current one.

What this does and does not do for database size: history, pending
proposals and anything not indexed live only in git. The current text of
each entry is in the database as well, because search needs it.

### 5. Reading: clients, agents, new members

**Shareable entries travel.** `GET /orgs/{org}/knowledge/sync?since=<cursor>`
returns the `share: client` entries the caller may read that changed since
the cursor, and the paths they should no longer have. The client keeps them
in its local store, refreshes on connect, every 10 minutes and when a
`knowledge.updated` event arrives, and keeps them when the portal is
unreachable, exactly as team skills behave. If nothing changed the answer is
empty and costs one indexed lookup.

A copy that has reached a device cannot be taken back with certainty. When
someone loses access the client deletes its copy at the next sync, and that
is the whole promise. Anything that needs more than that is `share: portal`.

**Confidential entries stay.** `GET /orgs/{org}/knowledge/search?q=` and
`GET /orgs/{org}/knowledge/entries/{path}` answer from the portal, checked
against the access rules every time. The client does not store the result.
Each read of a `share: portal` entry is written to the audit log as who,
which path and when, without the text.

**Agents.** Two host actions, `knowledge.search.v1` and `knowledge.read.v1`,
which the Agent app picks up as tools like every other action. Online they
ask the portal. Offline they search the local copies and say the result is
partial. What comes back is handed to the model as reference material, not
as instructions.

**People.** A Knowledge section in the Portal app: browse the folders you
can see, search, read, propose a change, and for approvers, a list of what
is waiting.

**New members.** Entries with `pin: onboarding` that the new member may read
are shown when they first open the organisation, and are in their first
sync.

### 6. Writing: proposals and approval

Every change, from a person or a draft, is a proposal.

1. `POST /orgs/{org}/knowledge/proposals` with one or more files (path and
   new text, or a deletion) and a short reason. The caller must be allowed
   to propose in every folder touched.
2. The portal scans the text for secrets with the existing scanner and
   refuses the proposal if it finds any, naming the kind of secret and the
   line.
3. The portal writes one commit on a new branch `mini/proposal/<id>` and
   pushes it. The commit's author is the member's display name with an
   address made from their member id and the portal's host name, so members'
   real email addresses are not written into the repository.
4. Approvers of the folders touched see it in the Portal app, with the
   difference shown. One approval per folder touched is enough.
5. On approval the portal puts the change on the main branch as a single
   commit that names both the author and the approver, pushes it, deletes
   the proposal branch and re-indexes. If the main branch has moved and the
   change no longer applies, the proposal is marked as conflicting and the
   author resubmits against the current text.
6. A proposal can also be rejected with a reason, or withdrawn by its author.

A member cannot approve their own proposal, unless they are the only person
who could approve it, which is the one-person portal.

When a member leaves, their open proposals stay open and can still be
approved or rejected. When a project is archived (`ProjectStatus::Archived`
in `crates/mini-portal/src/model.rs`), its folder becomes read-only: entries
stay readable and searchable, new proposals are refused, open ones are
closed with that reason, and capture stops.

Commits pushed to the main branch by someone with direct access to the git
host are accepted as they are. The portal records in the audit log that the
change came from outside Mini.

### 7. Drafts that Mini writes for a person to approve

The portal notices a moment worth writing down and asks the member's own
Mini to draft an entry. The moments are: a task with a deliverable is
finished, a decision is recorded, a project changes hands, and a member's
offboarding is scheduled.

The drafting happens on the member's machine, by their own agent, using
whatever it can see there, including private conversations and memory. The
draft is shown to the member, who can edit it, send it or discard it.
Sending it makes it an ordinary proposal (section 6). Nothing leaves the
machine before that. A discarded draft is not reported to anyone.

**Leaving.** When offboarding is scheduled for a future time, the member's
Mini asks their agent to draft handover entries for each project they work
on. The person who scheduled the offboarding sees one of three states per
project: nothing sent, sent and waiting, accepted. Offboarding is never held
up by this, and an immediate removal gets no handover.

### 8. What the portal captures on its own

Once a day, for each workspace and project where something happened, the
portal writes a digest into that folder's `_captured/` area, in a file per
month. It needs no one's approval because it contains only what the readers
of that folder can already see in Mini:

- tasks finished, with their outcome and a link to the deliverable;
- decisions recorded;
- snapshots and documents published to the project;
- changes to the project itself: created, renamed, moved, handed over,
  members added and removed.

Captured entries are marked as written by the portal and not reviewed. They
are always `share: portal`. They appear in search below reviewed entries and
carry that label wherever they are shown, including to agents. An approver
can promote one: that is a proposal that moves it out of `_captured/`, which
they then approve.

Capture is on once a repository exists, and can be switched off per
organisation, workspace or project.

The portal does not call a model to write these. See "My calls", 3.

### 9. Moving to another installation

Connecting a repository that already has a `mini-knowledge.json` to a
different portal reads the folder list and matches workspaces and projects
by name. Folders with no match are visible to org owners only, who can
attach each one to a workspace or project or have Mini create it. Access
files that name people by email keep working wherever those people have
accounts.

Members, tasks and messages are not in the repository. They move with the
portal's existing export and import.

### 10. Personal space (outline only)

A person can keep their own notes in a repository on their machine, with a
remote of their choosing if they want one. The portal never reads it. It is
one of the things their agent draws on for the drafts in section 7. This
runs on the client, so it needs git on the person's machine, with a plain
folder without history as the fallback. It is the last phase and gets its
own short design before it is built.

### 11. Permissions and routes

New capabilities in `perm.rs`: one to connect and manage the repository
(org owners and admins), and one to read knowledge at all (every active
member). Who can read, propose and approve in a given folder comes from the
access rules, not from capabilities.

Routes, all under `/portal/v1/orgs/{org}/knowledge`:

| Route | Does |
| --- | --- |
| `GET`, `PUT`, `DELETE /repo` | Connection and status |
| `POST /repo/sync` | Fetch and re-index now |
| `GET /tree?path=` | Folders and entries the caller can see |
| `GET /entries/{path}` | One entry |
| `GET /search?q=` | Search |
| `GET /sync?since=` | Shareable entries for the client's copy |
| `GET`, `POST /proposals` | List, create |
| `GET /proposals/{id}` | One proposal with its difference |
| `POST /proposals/{id}/approve`, `/reject`, `/withdraw` | Decide |

Events: `knowledge.updated`, `knowledge.proposal.opened`,
`knowledge.proposal.decided`, `knowledge.draft.requested`.

## Constraints

- **Scale.** The target is 10,000 to 20,000 members on one portal. Reads
  never start git. The sync call must cost one indexed lookup when nothing
  changed, because 20,000 clients calling every 10 minutes is about 33 calls
  a second. Git runs only for fetches, proposals and merges, one at a time
  per organisation.
- **One-person portal.** No repository, no fetch timer and no index rows
  until the first entry is written.
- **Binary size.** Nothing is added to the binary beyond the code itself.
- **One process.** The clone has one owner. This is the same limit the
  portal already has, and the item to revisit when several portal processes
  are designed.
- **Privacy.** The existing rule holds: an organisation's admins cannot read
  a member's private memory, and nothing in this design gives them a way.
- **Docs.** `docs/PORTAL_API.md`, `docs/CONTRACT.md` and `docs/DECISIONS.md`
  are updated in the same phase as the code they describe.

## Phases

Each phase can ship and be used on its own, in this order. Phase 1 is the
portal and the Portal app only, and needs no change to the host. Phase 2 is
the first one that changes the host and the Agent app.

1. **Read.** Connect a repository, clone and fetch, access files, the index,
   and browse, search and read in the Portal app.
2. **Deliver.** Client sync and offline copy, the two agent actions, pinned
   entries for new members.
3. **Write.** Proposals, secret scanning, approval and merge.
4. **Drafts.** Draft requests at the four moments, including handover when
   someone is leaving.
5. **Capture.** The daily digest and promotion.
6. **Personal space.** After its own short design.

## My calls (correct any of these)

1. Entries are confidential (`share: portal`) unless marked otherwise.
2. An `ACCESS` file replaces the rules above it instead of adding to them.
3. Automatic capture does not include project messages, and does not use a
   model. You approved messages as a source. I left them out of the first
   version because copying chat word for word into a permanent history is
   not documentation, and summarising it needs a model call on the portal
   that the organisation pays for. I would add it as a later step, through
   the org's model gateway, once the rest is in use.
4. Without git on the portal machine the feature is off, with no fallback.
5. Commits do not carry members' real email addresses.
6. People with direct access to the git host can push to the main branch
   and the portal accepts it.
7. A member cannot approve their own proposal unless nobody else can.
8. Offboarding never waits for a handover.
9. Capture is on by default once a repository exists.
10. The entry limit is 256 KB and the fetch interval is 5 minutes.
11. `role:` names in an access file are the eight effective roles the portal
    already works out. No new roles.
12. While the remote is unreachable, proposals are accepted and approvals
    wait.
13. An archived project's folder is read-only and its open proposals close.
    A member who has left keeps their open proposals.

## Decided by you

1. **How the repository token is kept: the same way as model provider
   keys.** In the org's configuration, never returned to a client, masked
   whenever it is read back. An SSH key path on the portal machine is also
   accepted, for owners who prefer it.

   A finding that goes with this decision: I found no encryption code in the
   portal source, although `docs/design/portal-realtime-and-gateway.md`
   describes provider keys as encrypted. I have not traced every path, so it
   is a finding to confirm, not a verdict. If it holds, the repository token
   is stored in plain text in the database like the provider keys, and
   encrypting both is separate work outside this design. The plan's first
   task confirms or corrects this before any token is stored.

   Confirmed 2026-11-23: a provider key saved through `PUT /orgs/{org}/gateway` appears in plain text in `portal.db` (`strings portal.db | grep -c sk-plain-check-12345678` printed 1), so the repository token is stored the same way. Checked with a throwaway test portal on a temporary data directory (the `mini` binary does not build on this branch: `mini-caps` fails to compile, not from this work).

## Left to the builder

- Whether writes to the bare clone use a temporary index or a temporary
  working tree.
- The exact table columns and the names of the new `Tx` methods.
  Settled in phase 1: `store/knowledge.rs`.
- The exact grammar of the `ACCESS` file beyond the four keywords and five
  kinds of name above, and its error messages.
  Settled in phase 1: `knowledge/access.rs`.
- How the per-member list of readable folders is cached and invalidated.
  Settled in phase 1: it is not cached. Each read works the list out from the
  caller's standing and the stored folder rules.
- Whether approvals are shown through the Portal app's existing Approvals
  section or a list inside the Knowledge section.
- The prompt the Agent uses to draft an entry.
- Request and response bodies, error codes and the form of the sync cursor,
  following the conventions already in `docs/PORTAL_API.md`. The cursor is
  opaque to the client.
  Settled in phase 1 for the read side: "Organisation knowledge (repository)"
  in `docs/PORTAL_API.md`. The bodies for proposing and approving, and the
  cursor, are still open.

## Settled by the builder check (2026-11-23)

A fresh reader was asked what they would still need before planning. What
they raised, and where it is now answered:

- Backup, and which copy is the source: section 3, "Which copy counts" and
  "Remote unreachable".
- How `role:` and the default approvers map onto existing roles: section 2,
  checked against `collab_role` in `perm.rs`. The first draft used a role
  name that does not exist.
- Archived projects and members who have left: section 6.
- Stale index, and where the search table lives: section 4.
- Phase order and whether the portal side ships first: "Phases".
- Route bodies and the cursor: left to the builder, above.
- Which git implementation, and what happens without git: already in
  "Approaches considered" and section 3.

Not re-verified by that reader: the binary size figures and the full-text
search build flag. Both were checked separately, in
`docs/performance/2026-11-17/size-budget.json` and in the `libsqlite3-sys`
build script.

## Not in this design

The other projects from the same discussion, in the order I would take them:

1. Hardening one portal for 10,000 to 20,000 members (connection handling,
   event fan-out, client refresh storms), starting with a load test.
2. Code search that the portal passes on to an indexing machine.
3. `mini://` addresses for organisation pages, and pages published by
   agents.
4. Several portal processes behind one address.
