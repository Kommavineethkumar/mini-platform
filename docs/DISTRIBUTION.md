# Distributing Mini

The public download site is live. As of 18 November 2026, the first public desktop beta is forthcoming. The Releases index is the canonical list of published builds, including prereleases. When the beta appears, use its version-specific release notes and attached packages. [Mini downloads](https://mini-platform-downloads.web.app/) · [Public Releases](https://github.com/Kommavineethkumar/mini-releases/releases)

## Desktop downloads

The free direct-download route uses a project-signed checksum manifest. The following packages are planned for the beta. Check its release notes for the actual files and platform signing status.

| System | Package and requirements | What to expect |
| --- | --- | --- |
| macOS 13+, Apple silicon or Intel | Universal DMG or ZIP. The window uses the system WKWebView. | Drag Mini Platform.app into Applications after verification. The no-fee build uses an ad hoc or self-signed identity and lacks Apple notarization. Gatekeeper may block first launch. |
| Windows 10 or 11, x64 | Per-user setup EXE or portable ZIP. The desktop window requires the WebView2 Evergreen Runtime. Setup can install the runtime if missing. | The direct beta installer is unsigned. Windows may report an unknown publisher, and SmartScreen or device policy may block launch. |
| Linux x64 | Debian package for Ubuntu 24.04 or compatible systems. The tarball and AppImage also require GTK 3, glibc 2.39+ and the WebKitGTK 4.1 runtime (2.42+). | Use apt to install the verified local Debian package and resolve its dependencies. Check the release notes before choosing an alternative format. |

### Verify before installing

1. From **one tagged public release**, save the package, `SHA256SUMS`, and `SHA256SUMS.minisig` in the same directory.
2. Save the public key from the production downloads site as `mini.pub`. Its file SHA-256 is `2fdfe0b47e9cba1ffad73362ec8e612a3cef487f87b1928b75299ecf52109659`. Use the command for your system below to hash the key file, and confirm the expected digest through a separately controlled project channel. [Mini public key](https://mini-platform-downloads.web.app/mini.pub)
3. From the download directory, authenticate the checksum manifest with Minisign.

   ```sh
   minisign -Vm SHA256SUMS -p mini.pub
   ```

4. Once the signature verifies, compute the package digest. Replace `FILENAME` with the exact filename. Match the entire digest to that file’s entry in the authenticated manifest before opening it.

   | System | SHA-256 command |
   | --- | --- |
   | macOS | `shasum -a 256 "FILENAME"` |
   | Windows (PowerShell) | `Get-FileHash -Algorithm SHA256 -LiteralPath "FILENAME"` |
   | Linux | `sha256sum "FILENAME"` |

If verification fails or the operating system blocks installation, stop and report the release tag, filename, OS version and warning text. Remove personal details and pairing links before posting. [Public release issues](https://github.com/Kommavineethkumar/mini-releases/issues)

Mini updates are manual. Verify each new version before installing it. For a command-line install or upgrade, save the installer script attached to the chosen release, verify its checksum in the signed manifest, then follow that version’s instructions. Homebrew, Scoop and winget have packaging templates. Each channel needs a published, tested package before it can be offered to users.

## Windows Store rehearsal

The public Windows route is the direct installer or portable ZIP. On a Windows SDK machine, maintainers can exercise MSIX packaging with `-StoreRehearsal` using a synthetic identity and no developer account. The rehearsal packs and unpacks the MSIX, checks its payload hashes and runs the unpacked CLI. Keep the unsigned MSIX as a private review artifact.

A submission candidate requires an authorized publisher, a reserved Partner Center identity, matching publisher and display names, and a valid increasing Store version. Use `-Store` only with those values configured. Store activation, updates and certification need separate checks. A public Store install link depends on approval and publication by the publisher. [Windows Store packaging](../packaging/windows/STORE.md)

## Mobile Relay

Keep Mini running on the desktop. In **Relay**, choose **Pair another device**. Open the pairing link on the phone, or add the computer’s persistent link in the Relay launcher and enter a fresh pairing code. The computer hosts the workspace. On iPhone or iPad, use Safari’s **Share → Add to Home Screen**. On Android, use Chrome’s **Add to Home screen** or **Install app**. This adds a browser launcher for the paired desktop. [Mini Relay](https://mini-relay.web.app/)

## Preparing a public release

A workflow rehearsal produces private candidate artifacts for review. Maintainers verify the signed manifest and package hashes, check the installers on their target systems, then review a draft in the public downloads repository. When cross-repository draft automation is unavailable, an authorized maintainer can create the draft from the reviewed candidate. After publication, check the tagged release and its installer links while signed out. [Release checklist and manual publication](RELEASING.md)

## Run your own Portal

An organization's catalog, members, policies, templates and audit log live on a **Portal**. `mini portal` is the whole server: one process, SQLite and a blob folder under `--data`. Anyone with the Mini app connects through Settings > Accounts > Connect a portal.

Things that hold for every way of running it:

* **Plain HTTP only.** Put a TLS reverse proxy in front (Caddy, nginx, Traefik) and give the portal its public address with `--public-url` (`MINI_PORTAL_PUBLIC_URL`), or invite links point at the wrong place.
* **Register the operator with the one-time setup code** printed on the server console at first start. The portal starts with no organisation and no workspace; Mini asks the operator to name a team and a first workspace right after the account is created (Settings › Workspaces offers the same form later). For an invitation-only organization, start with `MINI_PORTAL_CLOSED=1`, register the operator, create the organization and invite members. [Portal setup and code recovery](PORTAL_API.md#first-run-the-operator-setup-code).
* **Back up the data folder** (`portal.db` and `blobs/`). Stop the portal, or use SQLite's online backup, before copying a live database.
* **Back up `knowledge/keys/` and `knowledge/local/` too**, if the organisation connects a repository to its Knowledge page. They sit in the data folder. `knowledge/keys/<org id>/` holds the SSH key files an organisation names, and `knowledge/local/<org id>/` holds repositories served from the portal's own disk (`local:<name>`). Each organisation has its own folder in both. `knowledge/known_hosts` is where the ssh run by the portal records the hosts it has connected to (`StrictHostKeyChecking=accept-new`); if it is lost, the next fetch accepts the host's key as new again. `knowledge/clones/` need not be backed up: the portal fetches it again. The repository token is kept as plain text in the `config_json` column of the `knowledge_repo` table in `portal.db`, as a model provider key is kept in the gateway config, so a backup of `portal.db` holds it. The repository itself is on its own git host; the portal keeps a copy and an index.
* **Git 2.31 or newer is optional on the portal machine.** Without it the portal runs as before; the repository status answers `available: false` and connecting a repository is refused. The portal looks for git once, when it starts, so restart it after installing or upgrading git. With it, the portal fetches each connected repository every five minutes. An SSH address needs a key file in `knowledge/keys/<org id>/`. The short form `user@host:path` is stored as `ssh://user@host/path`, so its path starts at the root of the host, not in the home folder. See [Organisation knowledge](PORTAL_API.md#organisation-knowledge-repository).
* `GET /portal/v1/health` answers 200 when it is up. Logs go to stderr and to `portal.log` in the log folder (Linux `~/.local/state/mini/logs/`, set `MINI_LOG_DIR` to move it; seven daily files, 50 MB at most); `MINI_LOG=debug` for more (`RUST_LOG` also works). See [dev/LOGS.md](dev/LOGS.md).
* Upgrade by replacing the binary or the image and restarting. Back up first, and run the same Mini version on the portal and the clients unless the release notes say otherwise.

### As a systemd service

Use a headless build of the same version as your clients (`scripts/build.sh --headless` gives `target/release/mini`; it needs no WebKit).

```sh
sudo install -m 755 target/release/mini /usr/local/bin/mini
sudo install -m 644 packaging/systemd/mini-portal.service /etc/systemd/system/
sudo install -m 600 packaging/systemd/mini-portal.env.example /etc/mini-portal.env   # edit it
sudo systemctl daemon-reload
sudo systemctl enable --now mini-portal
journalctl -u mini-portal -f
```

The unit runs as a throw-away user (`DynamicUser`), keeps its data in `/var/lib/mini-portal`, listens on `127.0.0.1:7420` by default and is sandboxed (no home folders, private `/tmp`, no new privileges). Caddy in front of it:

```
portal.example.com {
    reverse_proxy 127.0.0.1:7420
}
```

### As a Docker image

```sh
docker build -f packaging/docker/Dockerfile -t mini-portal .        # from the repository root
docker run -d --name mini-portal --restart unless-stopped \
  -p 127.0.0.1:7420:7420 -v mini-portal:/data \
  -e MINI_PORTAL_CLOSED=1 -e MINI_PORTAL_PUBLIC_URL=https://portal.example.com \
  mini-portal
docker logs -f mini-portal
```

The image is a slim Debian with the headless `mini` binary, Git and SSH for Knowledge repositories, and `tini` as PID 1. It runs as an unprivileged user and stores its data on `/data`. The container checks liveness on `/portal/v1/health`. Load balancers can check database readiness on `/portal/v1/ready`. Extra arguments go to `mini portal` (`docker run … mini-portal --seed-demo` starts a demo portal and prints the demo passwords once). To skip the long in-container build when you already have a Linux headless binary, see the header of the Dockerfile (`--target runtime --build-arg BIN_SOURCE=prebuilt`).

Environment: `MINI_PORTAL_PUBLIC_URL`, `MINI_PORTAL_CLOSED=1`. Everything else is a `mini portal` flag (`--data`, `--listen`, `--public-url`, `--seed-demo`).

### Mail with other organizations (federation)

People and bots in different organizations can exchange mail and direct messages, on one portal or across portals (docs/design/company-and-federation.md § 3, the API in [PORTAL_API.md](PORTAL_API.md) § Federation). It is off until the operator turns it on, and then each organization still exchanges nothing until an owner or admin allows the portals and organizations it trusts (Portal app > Organisation > Mail outside the organisation).

* **Between the organizations of this portal:** start it with `--federation` (`MINI_PORTAL_FEDERATION=1`). Nothing else is needed: these messages never leave the process.
* **With other portals:** also give the portal a stable public HTTPS name with `--public-url https://portal.example.com` (no path), served by your TLS proxy at the root, so that `https://portal.example.com/.well-known/mini-portal` and `https://portal.example.com/fed/v1/inbox` reach the portal. The host in that URL is the portal's name in every address other portals hold (`user:<id>@portal.example.com`): changing it later changes those addresses, as moving an email domain would, and a Quick Tunnel's changing hostname is not suitable. Other portals reach yours over HTTPS only and fetch its public key from the well-known document.
* **The signing key** is made on first start in the data folder (`federation-keys.json`, readable by the portal's user only). Back it up with the database. `mini portal federation-key --rotate --data DIR` starts a new key and keeps the old one published, so signatures made before the rotation still verify; `--revoke <id>` stops publishing a key that may have leaked (peers refuse it within the hour). Restart the portal afterwards.
* **Outgoing requests** go only to public addresses: the portal refuses a peer that resolves to a loopback, private or link-local address (cloud metadata included), follows no redirects and uses no proxy. Let it make outbound HTTPS connections. Behind your own proxy, set `MINI_PORTAL_TRUST_PROXY=1` so the inbox's per-caller limit sees each peer's address rather than the proxy's. `--federation-insecure-local` lifts these limits for tests on one machine; the portal refuses it unless `--listen` is a loopback address. Never use it on a reachable server.
* Undeliverable mail is retried for 5 days (1 minute, doubling to 1 hour); after that, or when the other side refuses it, the sender sees "Not delivered" in the conversation. The inbox is rate limited per portal and per sender; `MINI_PORTAL_RATE_LIMIT=off` turns that off with the other limits.
