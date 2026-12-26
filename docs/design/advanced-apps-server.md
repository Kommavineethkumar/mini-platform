# Apps on a server: one copy of an app for a whole team

24 December 2026. The fourth way in `advanced-apps.md`. A design with a working proof on the branch `proof/advanced-apps-server`.
Nothing here is in Mini's main version, nothing was bought, and nothing runs outside this computer.

## Short answer

Your team's **Portal can run the app**. The Portal already is the one server a team has: it knows the people, the workspaces, the
roles and which apps are approved. In the proof it also starts an app's own server (Python or Node with SQLite), once for a
workspace, and passes each member's requests to it. Everyone sees the same data.

- **It can be tried today for nothing.** Start the Portal on any Linux computer you have. No hosting, no account.
- **The app does not change.** The same package runs on one person's computer or on the Portal. An admin decides.
- **Hosting, when you want it:** about 15 dollars a month for a server in India that carries a team of 10, about 26 to 31 dollars for a team
  of 100. That is one price for all the apps, not a price per app.
- **It is safe enough for code your own team wrote.** It is not enough for code from strangers. That needs a stronger wall, see Security.

## How it works

```
Ana's Mini  ─┐  own sign-in   ┌────────── the team's Portal ──────────┐
Ben's Mini  ─┼──────────────▶ │ who is it, may they, which role       │
Ana's phone ─┘ (through her   │   └▶ the app's server, one a workspace │
                own Mini)     │        └▶ its own folder and database  │
                              └────────────────────────────────────────┘
```

| Question | Answer |
| --- | --- |
| Who may turn it on? | An owner or admin of the organisation, for one workspace, with a version that is already approved there. Whoever runs the Portal must first allow it at all (`MINI_PORTAL_APP_SERVERS=1`). It is off otherwise |
| How does a screen reach it? | Through the member's own Mini, which holds the sign-in. The app never sees that sign-in and never gets an open port |
| How does the server know who asks? | The Portal checks the sign-in on every request and writes four headers: `X-Mini-User`, `X-Mini-User-Name`, `X-Mini-Role`, `X-Mini-Workspace`. It passes on no header of the sender but `Content-Type`, so nobody can pose as someone else. The e-mail address is not given |
| Roles | Guests and viewers may only read. The Portal refuses the rest before the app hears of it. Finer rules ("only a manager may delete") are the app's to keep, from the role it is told |
| Data | One database for each workspace, as on a member's computer. A project uses its workspace's |
| Starting and stopping | The first request starts it, in about a fifth of a second in the trial. After ten minutes without a request it stops. A request that is still running is never cut off. A crash is mended by the next request |
| Limits | 512 MB of memory for each process, 1 GB of data for each app and workspace, 20 servers at a time, 16 requests at a time for each app, 2 MB in and 32 MB out for each request, 30 seconds. Lowest share of the processor, so the Portal itself goes first |
| Full disk | The app can still be read and things can be deleted. Adding is refused, with the reason |
| Updating | An admin picks the new version. The app stops, its data is copied, the new version starts. If it does not start, the old version comes back with its data. The three newest copies stay |
| Going back | An admin picks the earlier version and, if wanted, the copy to go back to. Today's data is kept as a copy first |
| Different versions | A member whose Mini has another version than the team is told so, and how to mend it. A screen never talks to another version's server |
| Turning it off | It stops for everyone. The data stays until an admin also deletes it, copies included |
| Logs | The last 16 KB the server printed, for admins only, because an app may print the team's data. Turning on, off and updating are in the audit log |
| What an admin sees | For each app: version, running or not, when last used, size, limit, copies, who turned it on. In the proof as data, without a screen |
| Offline | The app says that the team's Portal cannot be reached. It never opens an empty private copy instead. Nothing waits to be sent later |
| Data someone already had | Stays on that person's computer, untouched and not sent. Moving it to the team is not built |
| Phones | A phone reaches it through the member's own Mini (Mini Relay), so that computer must be on. This was not tried |

### Why the Portal, and not the other ways

| Way | Why not first |
| --- | --- |
| A `mini serve` beside the Portal | It belongs to one person. Members, roles, approved apps and removal of people would have to be built a second time |
| Each app at a hosting platform | Each app needs its own container, address, password and deployment, and the Portal still has to say who may enter. It costs per app. It has the strongest walls, so it is the way for strangers' code |
| Shared records (`builder-team-data.md`) | Already there and works offline. Right for small apps: 2,000 records a table, no server of your own |

## Security

These servers run code that members wrote, on the computer that holds the team's data. So:

**What the system enforces, and what was tried**

- A server reads its own program and the system's own files, and writes only its own data. In the tests it was refused the Portal's database, other apps' folders and
  the Portal's own environment.
- It reaches no network but its own port: no internet, no other app, no Unix sockets.
- It cannot end other programs. This needs Linux 6.12, so the Portal refuses to run apps on anything older, and on Mac and Windows.
- The Portal refuses to start this when its data lies in a folder every program may read, such as `/opt`.
- Nobody outside the workspace gets in, not even a member of another workspace of the same organisation. Someone taken out is out at the next request.
- It works only on a Portal that people join by invitation.

**Where this is enough:** one organisation, its own server, apps its own people wrote and an admin approved.

**Where it is not enough:** all apps share one Linux kernel with the Portal. A fault in the kernel would open every wall at once.
Use separate small virtual machines (micro VMs such as Firecracker, or one server for each organisation), when any of these is true:

- the Portal hosts organisations that do not trust each other, or anyone can sign up
- apps come from outside the company
- the data is of a kind where one mistake is too many, such as health or payroll

A plain container adds a private view of files and a firm limit on memory and processor. It still shares the kernel, so it does not answer the first two.

**Known gaps in the proof**

- Memory is limited for each process, not for the whole app. An app that starts many processes can use more. Until each app gets a
  firm limit (Linux control groups), give the Portal's own service a limit, so the computer stays up.
- `/etc` and the list of running programs can be read, as on a member's computer. Keep no secrets there.
- Any other program on that computer could call an app's port and claim to be someone. Run nothing else there.
- The files are not encrypted by the Portal. Whoever runs the server can read all of it.
- The server may connect to its own port number on other computers. This is an old gap of the limits on members' computers too.

## What was tried

All of it on Linux 6.18, in this branch.

- **Portal, 4 tests** (`crates/mini-portal/tests/integration/app_servers.rs`): two members with their own sign-ins add and see the same rows, and the server
  knows who added which. A member of another workspace, a wrong sign-in and a guest who tries to change something are refused. A forged name is ignored. An idle server
  stops and starts again with its data, and so does one that was killed. An update copies first, and a version that empties the table and then fails brings the old one
  back with every row. A full app is refused more. Off by default, and refused with open sign up.
- **Both sides, 1 test** (`crates/mini-host/tests/integration/team_server.rs`): a real Portal and two members' Minis. The same app call that starts a private server now reaches the team's.
  Private data stays where it was. Different versions and a Portal that is away are said plainly, and after a restart the data is there.
- **The real program:** `mini portal`, two `mini serve`, and the two starters from `mini app new`, unchanged. 800 requests from two members, eight at a time, took
  about 50 milliseconds each at the middle, in an unoptimised build with everything on one computer. The Python server used 25 MB of memory, the Node one 72 MB, an empty Portal 80 MB. An agent
  action read the team's data. Nothing kept running after the Portal stopped.

**Not tried:** a real screen in a window (the calls it makes were), a phone, a real server on the internet, many people, days of use.

### Try it yourself, on one Linux computer

1. `MINI_PORTAL_APP_SERVERS=1 mini portal --data /srv/mini-portal --closed`, then open the link it prints and make the team.
2. Make an app with `mini app new stock --stack react-python`, build and pack it, and share it with the workspace.
3. As an admin: `PUT /portal/v1/workspaces/{workspace}/app-servers/{app}` with `{"version": "0.1.0"}`. There is no button yet.
4. Everyone adds the app in their Mini and opens it in that workspace.

An app made earlier needs one line more in `manifest.json`, beside `confined`: `"team": {"args": [...]}`, how its server starts. New ones have it.

## What it would cost

Read on 24 December 2026 on the providers' own pages. Prices are without tax and can change. All pages opened through a reading
service. The copies it had were a day or less old, except Lightsail's traffic page (19 December), Fly.io's list of regions (27 October) and two pages whose copy has no date
(Fly.io's prices, Hetzner's price change). I could not look at Hetzner's or Fly.io's pages directly.

What I counted with: an app uses 25 to 75 MB of memory while someone uses it, under 1 GB of data, and up to three copies. "10 people" means 5 apps, "100 people" means 20.

| Option | 10 people, a month | 100 people, a month | Where | What grows |
| --- | --- | --- | --- | --- |
| **A computer you already have in the office** | No hosting cost | No hosting cost | With you | Electricity, and your own time for backups. Reaching it from outside needs a tunnel or a fixed address |
| **DigitalOcean**, one server | **$14.40**: 2 GB, 50 GB disk, $12, weekly backup $2.40 | **$31.20**: 4 GB, 80 GB disk, $24, daily backup $7.20 | Bangalore | Traffic over 2,000 or 4,000 GiB: $0.01 a GiB |
| **AWS Lightsail**, one server | **About $13**: 2 GB, 60 GB disk, $12, 20 GB of snapshots $1 | **About $26**: 4 GB, 80 GB disk, $24, 40 GB of snapshots $2 | Mumbai | Traffic over 1.5 or 2 TB (half the usual amount in Mumbai): $0.13 a GB |
| **Hetzner**, one server | **About €7**: CX23, 4 GB, 40 GB disk, €5.99, backups €1.10 | **About €11**: CX33, 8 GB, 80 GB disk, €8.99, backups about €1.70 | Germany or Finland, far from India | The page showed every one of its servers as unavailable that day. In Singapore: €15.99 for 2 GB, €26.99 for 4 GB |
| **Railway**, per app | **$5** (Hobby, includes $5 of use) | **$20** (Pro, includes $20 of use) | Singapore is nearest | Memory $10 a GB, processor $20 a core, disk $0.15 a GB, traffic $0.05 a GB |
| **Fly.io**, per app | **About $12**: 5 times 256 MB $2.19 and 1 GB disk $0.15 | **About $47**: 20 times the same | Mumbai was not in the list I read | Each app. Traffic in India $0.12 a GB. Less if apps sleep |
| **Render**, per app | **$36**: 5 times 512 MB $7 and 1 GB disk $0.25 | **$170**: 20 times the same, and the Pro plan $25 | Singapore is nearest | Each app. Traffic over 5 or 25 GB: $0.15 a GB |
| **Google Cloud Run**, per app | Likely nothing for the running itself | A few dollars | Mumbai | **Does not fit as it is:** it keeps no local file and its storage folder has no locking, so these apps' databases would be lost or damaged. They would need a database service, which costs extra |

- The per app prices are for the apps alone. The Portal itself still needs a place, and none of the work to run apps there is built.
- The Railway figures assume little processor use: 20 apps of 35 MB are about $7 of memory and $3 of disk.
- Traffic will hardly matter. 100 people with 200 requests a day of 20 KB are about 12 GB a month.
- Disk is what grows. 20 full apps with three copies each would be 80 GB. That is the time for the next size up.
- A name such as `portal.yourcompany.com` costs extra. The certificate for it can be free.

Pages: [DigitalOcean servers](https://www.digitalocean.com/pricing/droplets), [its traffic](https://docs.digitalocean.com/platform/billing/bandwidth/) and [its regions](https://docs.digitalocean.com/products/droplets/details/availability/).
[Lightsail](https://aws.amazon.com/lightsail/pricing/) and [its traffic](https://docs.aws.amazon.com/lightsail/latest/userguide/amazon-lightsail-faq-data-transfer-allowance.html).
Hetzner's [cheaper](https://www.hetzner.com/cloud/cost-optimized) and [regular](https://www.hetzner.com/cloud/regular-performance) servers.
[Railway](https://docs.railway.com/pricing/plans) and [its regions](https://docs.railway.com/deployments/regions). [Fly.io](https://docs.fly.io/about/pricing) and [its regions](https://docs.fly.io/reference/regions).
[Render](https://render.com/pricing), [its disks](https://render.com/docs/disks) and [its regions](https://render.com/docs/regions).
[Cloud Run](https://cloud.google.com/run/pricing) and [its storage](https://docs.cloud.google.com/run/docs/configuring/services/cloud-storage-volume-mounts).

**What I would do:** try it on an office computer first. When people outside the office need it, take one server in Bangalore or Mumbai with 2 GB, and a system with Linux 6.12 or newer
(check that before you order). Move to 4 GB when it is needed. That takes minutes and changes nothing in the apps.

## What is left

In the order it matters:

1. **A screen.** In the Portal app: "Run for the whole team" with version, use, copies and log. In the app: a line that Mini draws and says "Everyone in this workspace sees this data". Until then people are not told, so it should not go to real users.
2. **Backups off the computer.** The copies lie on the same disk. The Portal's own backup tool (`tools/portal-drill/backup.py`) takes the apps' data only while the Portal is stopped, not with `--online`.
3. **Export** of an app's data to one file, and moving someone's private data to the team.
4. **Firm limits for each app** on memory, processor and number of processes.
5. **Live updates.** The Portal passes plain requests only, no WebSockets. An app sees a teammate's change when it asks again.
6. **Installing it on a server:** a service file, a certificate, and languages. The Portal uses the Python or Node the computer has and downloads none.
7. **Cleaning up** when a workspace is deleted. Its data stays on the disk today.
8. **Stronger walls** (micro VMs), only if outsiders' code should run.

## Choices that are yours

1. **Is this for your own team's apps only?** Then the walls here are enough. If other organisations or outside makers should run code on your server, number 8 above comes first.
2. **Where should it run:** an office computer for nothing, or a rented server in India for about 15 dollars a month? A rented one means company data leaves your building, and you need an account there.
3. **Who looks after it?** Someone has to install updates and check that backups work.
4. **Who may turn an app on:** admins of the organisation only (as built), or also admins of a workspace?
5. **May guests look at all?** Today they can read what the app shows. The safer choice is no.

## For developers

| Piece | Where |
| --- | --- |
| Turning on, running, passing requests | `crates/mini-portal/src/app_servers.rs` |
| The member's side of `host.service` | `crates/mini-host/src/team_server.rs`, called from `service.rs` |
| Limits for a program that serves others | `hold_down`, `holds_fully` and `open_to_all` in `crates/mini-caps/src/confine.rs` |
| How a server starts for a team | `team.args` beside `confined: true` in the manifest |

- What is on is one JSON object for each workspace in `portal_settings`, so the proof needs no database change. Give it a table when it leaves the proof.
- Files: `<data>/app-servers/w/<workspace>/<app>/{data,copies}`, code in `<data>/app-servers/code/<sha256>`.
- Calls, all under `/portal/v1/workspaces/{ws}/app-servers`: `GET` list, `PUT /{app}` `{version, dataFrom?}`, `DELETE /{app}?deleteData=`, `GET /{app}/log`, any `/{app}/ask/...`.
- An answer of the app carries `x-mini-from-app`, so its own 401 does not sign the member out.
- A `GET` counts as reading. An app that changes data on a `GET` breaks the rule for guests, and one that searches with a `POST` shuts them out. The starters' README says the first.
- Tests: `cargo test -p mini-portal --test integration app_servers`, `cargo test -p mini-host --test integration team_server`, `cargo test -p mini-caps confine`.
