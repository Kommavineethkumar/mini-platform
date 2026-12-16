# Packaging and publishing

A Mini app ships as one file. This page covers building that file, what a person sees when they install it, who an app can be published to, and who has to approve it.

## Build and pack

```sh
pnpm --filter @mini-app/water build        # -> apps/water/dist: manifest.json, icon.svg, ui/, worker.js
node tools/pack-apps.mjs --apps water      # -> packages/.local/dev.acme.water.minipkg + packages/.local/catalog.json
```

A `.minipkg` is a zip with `manifest.json` at the root, `ui/` (your static files), an optional `worker.js` and an icon. `pack-apps.mjs` validates it and is **deterministic**: the same `dist/` gives the same bytes and the same sha-256 on any machine and in any time zone. Limits: 50 MB per package, relative paths only, no `..`, no symlinks. The sha-256 identifies one exact version, and the host verifies it on download.

Before you pack:

1. Bump `version` in `manifest.json` (semver). A package with the same id and version is a conflict; installing a changed package under an old version is how people end up debugging the wrong build.
2. Keep `id` stable forever. It names your grants, your data and your listings.
3. Set `publisher` to `{ "id": "acme", "name": "Acme" }` (your real, stable name).
4. Read the permissions you ask for once more. Remove any you no longer use.

## What a person sees when they install

Installing runs a **permission review** for every capability that is not granted automatically. Each line is the capability's plain-language label, your constraints and your `reason`. This is the Capability Tour, installed from the command line without `--yes`:

```text
Capability Tour 0.1.0 by ? asks for:
  • Read and change files in ["${workspace}"] — Write a small file into your workspace folder
  • Run programs on this Mac — Run echo to show how commands work
  • Connect to ["127.0.0.1"] — Read Mini's own status page
  • Use your AI models — Ask your configured model a question
  • Run its own actions on a schedule while Mini is open — Run the counter on a timer
  • Can use actions of other apps — Call this app's own counter action
mini: this app needs permissions; run again with --yes, or install it from the Mini window
```

The review is the most important text you write. Good reasons say what the person gets, not what the app does technically: "Save your notes as files in your workspace" beats "File access". `storage.kv`, `notify` and `shell.sidebar` are granted automatically and do not appear. `vault` is marked per use: accepting it only lets the app ask, and each use raises a request.

An app with a different publisher or source for an id that is already installed is refused (`app_id_taken`) unless the person chooses to **replace** it, in which case the review warns that the old app and all its data will be removed. An app that declares an action id another installed app declares is refused too (`action_id_taken`), which is one more reason to prefix action ids with your own name.

## Signing: what Mini checks at install

Signing is optional. `mini app sign <file.minipkg> --key key.pem` puts your signature into the package (see [the CLI page](cli.md#sign)). When a package is installed, Mini looks at that signature before anything is stored or unpacked:

| The package | What Mini does | What the person reads |
| --- | --- | --- |
| Has no signature | Installs it as before | From a file: "Not signed. Mini cannot check who made it." |
| Is signed by a key this Mini knows as your publisher id's key, and the files match | Installs it as before | "Signed with the key this Mini has for the publisher your.id." |
| Is signed by a key this Mini knows, tied to no publisher, and the files match | Installs it as before; the publisher's name stays "not verified" | "Signed with a key this Mini knows (keyid). The key is not tied to a publisher, so Mini did not check the publisher named here." |
| Is signed by a key this Mini knows as another publisher's key | Refuses it | "This package is signed with the key this Mini has for the publisher their.id, but it names the publisher …, so it was not installed." |
| Would replace an app that was installed signed, and is unsigned or signed with another key | Always asks first, whatever else is true | "The … you have was signed with a key this Mini knows (keyid). This package is not signed, so Mini cannot tell that it comes from the same publisher. Install it only if you know where it came from." |
| Is signed by a key this Mini does not know | Always asks first, even when the app needs no permission | "Signed by an unknown publisher. Mini cannot check who made it." |
| Carries a known key's id, but the files do not match the signature | Refuses it | "This package was changed after it was signed, or was not signed by the publisher it names, so it was not installed." |
| Has a signature file Mini cannot read, or more than one | Refuses it | "The signature in this package cannot be read…" or "This package has more than one signature file…" |

**Where the keys Mini knows come from.** From the build, and nowhere else. A Mini knows the publisher keys that were compiled into it: the build variable `MINI_PUBLISHER_KEYS`, a comma-separated list of `keyid=publickey@publisher.id` (the key id you sign with, the public key `mini app sign` prints, in hex, and the `publisher.id` of the manifests that key may sign). The older form `keyid=publickey` is still read: such a key checks a package's files and says nothing about its publisher, and Mini's words say so. It is set where Mini's release key (`MINI_MINISIGN_PUBKEY`) is set, by whoever builds that Mini. A key is never taken from the package, from a catalog entry, from a Portal or from a profile folder, and a key id names exactly one key. The check itself is the one `mini-trust` makes for a catalog key: an Ed25519 signature over the package's content digest.

What this means today:

* The release builds set no publisher key yet, so every signed package from a file is shown as signed by an unknown publisher, and Mini asks. Someone who builds their own Mini (an organisation, a distribution) can list the keys they trust.
* A signature by an unknown key proves nothing: Mini cannot check it, so it cannot tell whether such a package was changed. Tampering is detected only for keys the Mini knows.
* A signature does not replace the review. The permissions are still shown and still yours to allow.
* Installs from the bundled catalog and from a Portal are checked against the catalog's checksum as before. A signature in such a package is still checked: one that does not match is refused, and an unknown signer does not add a question, because the catalog already vouched for those exact bytes.
* A listing does not show the signature yet, and an update is not required to be signed by the key that signed the installed version.

## Scopes: who is it for

An **install scope** says who gets the app. A **publish scope** says who may find it, and who must approve it.

| Scope | Who sees it | Who approves |
| --- | --- | --- |
| `user` (also called personal) | Only you | Nobody; it is approved at once |
| `project` | Members of one project | A project manager, workspace admin, or org owner or admin |
| `workspace` | Members of one workspace | A workspace admin, or an org owner or admin |
| `org` | The whole organisation | An org owner or admin (an `approver` if the org's policy allows it) |
| `public` | Everyone using the catalog | The portal operator |

A listing also has an **availability**: `available` (people can choose to install it) or `required` (it is installed for everyone in the scope, which is how an organisation puts its tools on every device).

## Install locally

```sh
mini app install packages/.local/dev.acme.water.minipkg            # for you, with the review
mini app install packages/.local/dev.acme.water.minipkg --yes      # skip the review (CI, scripts)
mini app install packages/.local/dev.acme.water.minipkg --scope workspace --yes
```

`--scope` is `user` (default) or `workspace`; the host also accepts `project`. Anyone can run the same command with your file, so for a small group you can simply send the `.minipkg`; they see the same review.

## Publish to an organisation or the public

Today you publish from inside Mini: **Library › Publish** in the desktop app or `mini serve`, choosing the file, the scope and the availability. The same operation is the host's `POST /api/v1/packages/publish` (a `path` to the `.minipkg`, a `scope` and `availability`), which forwards to your portal. `mini app publish` does not exist yet.

What happens next:

1. The portal **verifies** the zip, the manifest, the paths, the size and the sha-256.
2. It **scans** the manifest and records findings. `block` findings refuse the upload; `warn` findings are shown to the approver:

| Code | Level | Meaning |
| --- | --- | --- |
| `not_a_zip`, `too_large` (50 MB), `too_large_unpacked` (200 MB), `too_many_files` (10,000), `unsafe_path`, `symlink`, `encrypted`, `bad_entry` | block | The archive cannot be trusted or unpacked |
| `missing_manifest`, `invalid_manifest`, `missing_entry` | block | No valid manifest, or `entry` points at a file that is not there |
| `invalid_org_settings` | block | Admins could not configure the app |
| `net_fetch_wide` | warn | `net.fetch` may reach any host |
| `sensitive_capability` | warn | `host.fs` read-write, `host.process`, `vault` or `portal.api` |
| `native_code` | warn | The package contains binary or native files |
| `icon_missing`, `icon_not_svg` | warn | The icon will not be shown |
| `org_settings`, `net_fetch`, `capability`, `files`, `no_icon` | info | What the package declares and contains |

3. A listing is created: `approved` straight away for `user` scope, otherwise `pending` and **auto-approved if the publisher can approve that scope** (an org admin publishing to their own org).
4. An approver sees the listing in **Pending approvals** with the manifest, your reasons and the scan, and chooses **Approve**, **Reject** (with a note) or **Block**. Blocking applies to that listing only; only the portal operator can block a version everywhere.
5. Approved listings appear in the Library for people in that scope. If it is `required`, it installs for them.

**First look (Labs, off by default).** An app published to an organisation can carry an `intro`: a short note each member sees once, the first time they open that version (see [the manifest reference](manifest.md#intro-labs-first-look)). With **Labs › First look** on, Builder has an editor for it in **Ship** and in the **Workshop**, with a preview of the card, and the Workshop review shows the note to the maintainer as new, changed or unchanged against the approved version (or removed). The note grants nothing, so it needs no acknowledgement, but it is part of the approved package: changing it means a new version and a new review.

A package id belongs to its **first publisher**: nobody else can publish a version of it or list it elsewhere. If the first listing was in an organisation, the package is organisation-owned, and any active member with publish rights can publish new versions, with the usual approval for each scope. Organisations can restrict publishing to the `developer` role and above. Only members, not guests, can submit.

## Updates

Publish a higher `version`; the Library marks installed apps that have a newer approved version. Installing it goes through the same install path and review as a first install, so what the new version asks for is in front of the person again. Avoid asking for more with each release: every new permission is a reason for someone to say no, and in an organisation an approver sees the change.

## Writing a good listing

* **Name**: two words at most; what it is, not a slogan.
* **Description**: one sentence saying what it does for the person, written like a button label would be.
* **Category**: one of the catalog categories (`productivity`, `developer`, ...). Pick the nearest.
* **Icon**: `icon.svg` on a 16-pixel grid, strokes only, `stroke="currentColor"` so it follows the theme. Test it on dark and light backgrounds.
* **Reasons** for each capability, as above.
* **`listing/listing.json`** (optional) carries what the Library shows before anyone installs: `summary`, `keywords`, `homepage`, `support`, `license`, `whatsNew` and `screenshots`. The packer and the host check it the same way.
* **`needs`**: the programs on the person's computer your app runs, such as `"needs": ["python3", "npx"]`. List what you start through the `host.process` capability, so people find out before the install, not after the first failure. A name is lower case with no path (`python3`, not `/usr/bin/python3`), at most 8, none twice; a bad one fails the pack. The Library checks the person's computer when they go to install and says which are missing. It is information only: it never blocks the install, and the list changes nothing about what your app may do, so it still needs the capability.

## Checklist before you publish

1. Version bumped; the id unchanged.
2. Every capability is needed, narrowly constrained, and has a clear reason.
3. Tests pass (see [Testing](testing.md)), including a run against the real host and an install with the review read.
4. Light and dark, narrow and wide, keyboard only, Reduce Motion (see [UI guidelines](ui-guidelines.md)).
5. Nothing secret in the package; your `.minipkg` is public to anyone who can install it.
6. The [security](security.md) page, read once more, for what you are about to put in front of other people's data.
