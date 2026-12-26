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

Keep Mini running on the desktop. In **Relay**, choose **Connect another device**. Open the pairing link on the phone, or add the computer’s persistent link in the Relay launcher and enter a fresh pairing code. The computer hosts the workspace. On iPhone or iPad, use Safari’s **Share → Add to Home Screen**. On Android, use Chrome’s **Add to Home screen** or **Install app**. This adds a browser launcher for the paired desktop. [Mini Relay](https://mini-relay.web.app/)

## Preparing a public release

A workflow rehearsal produces private candidate artifacts for review. Maintainers verify the signed manifest and package hashes, check the installers on their target systems, then review a draft in the public downloads repository. When cross-repository draft automation is unavailable, an authorized maintainer can create the draft from the reviewed candidate. After publication, check the tagged release and its installer links while signed out. [Release checklist and manual publication](RELEASING.md)

## Run your own Portal

An organization's catalog, members, policies, templates and audit log live on a **Portal**. `mini portal` is the whole server: one process, SQLite and a blob folder under `--data`. Anyone with the Mini app connects through Settings > Accounts > Join an organisation.

Things that hold for every way of running it:

* **Plain HTTP only.** Put a TLS reverse proxy in front (Caddy, nginx, Traefik) and open the portal at its public address when you set it up: the page keeps that address for invitation links. `--public-url` (`MINI_PORTAL_PUBLIC_URL`) sets it from the command line.
* **Set it up in a browser.** At first start the server prints a link, `https://<address>/setup#code=<one-time code>`. Open it to create your account (you become the operator), name the team and its first workspace, choose who may join, and make the first invitations. The same page, without the code, later changes who may join and the address in invitation links. For a portal that listens only on the server itself, the printed text also has the `ssh -L` line that reaches it. Registering from Mini with the setup code works as before. To fix the choices in the server's own configuration instead, start it with `--public-url` and `MINI_PORTAL_CLOSED=1`; the page then shows them as fixed. [Portal setup and code recovery](PORTAL_API.md#first-run-the-operator-setup-code).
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

The unit runs as a throw-away user (`DynamicUser`), sets `LimitNOFILE=1048576` and `TimeoutStopSec=30`, keeps its data in `/var/lib/mini-portal`, listens on `127.0.0.1:7420` by default and is sandboxed (no home folders, private `/tmp`, no new privileges). Caddy in front of it:

```
portal.example.com {
    reverse_proxy 127.0.0.1:7420 {
        flush_interval -1
    }
}
```

### As a Docker image

```sh
docker build -f packaging/docker/Dockerfile -t mini-portal .        # from the repository root
docker run -d --name mini-portal --restart unless-stopped \
  -p 127.0.0.1:7420:7420 -v mini-portal:/data \
  mini-portal
docker logs mini-portal          # the setup link; open it with your public address in front
```

The image is a slim Debian with the headless `mini` binary, Git and SSH for Knowledge repositories, and `tini` as PID 1. It runs as an unprivileged user and stores its data on `/data`. The container checks liveness on `/portal/v1/health`. Load balancers can check database readiness on `/portal/v1/ready`. Extra arguments go to `mini portal` (`docker run … mini-portal --seed-demo` starts a demo portal and prints the demo passwords once). To skip the long in-container build when you already have a Linux headless binary, see the header of the Dockerfile (`--target runtime --build-arg BIN_SOURCE=prebuilt`).

Environment: `MINI_PORTAL_PUBLIC_URL`, `MINI_PORTAL_CLOSED=1`, `MINI_PORTAL_TOKEN_TOUCH_SECS` (sliding token touch interval in seconds, default `300`, clamped `10..=86400`), `MINI_PORTAL_SHUTDOWN_TIMEOUT_SECS` (graceful shutdown timeout in seconds, default `15`, clamped `5..=300`). Everything else is a `mini portal` flag (`--data`, `--listen`, `--public-url`, `--seed-demo`). For multi-node high-concurrency architecture and zero-downtime deployment handling up to 1M connected users, see [`docs/design/portal-distributed-scale.md`](design/portal-distributed-scale.md).

### Mail with other organizations (federation)

People and bots in different organizations can exchange mail and direct messages, on one portal or across portals (docs/design/company-and-federation.md § 3, the API in [PORTAL_API.md](PORTAL_API.md) § Federation). It is off until the operator turns it on, and then each organization still exchanges nothing until an owner or admin allows the portals and organizations it trusts (Portal app > Organisation > Mail outside the organisation).

* **Between the organizations of this portal:** start it with `--federation` (`MINI_PORTAL_FEDERATION=1`). Nothing else is needed: these messages never leave the process.
* **With other portals:** also give the portal a stable public HTTPS name with `--public-url https://portal.example.com` (no path), served by your TLS proxy at the root, so that `https://portal.example.com/.well-known/mini-portal` and `https://portal.example.com/fed/v1/inbox` reach the portal. The host in that URL is the portal's name in every address other portals hold (`user:<id>@portal.example.com`): changing it later changes those addresses, as moving an email domain would, and a Quick Tunnel's changing hostname is not suitable. Other portals reach yours over HTTPS only and fetch its public key from the well-known document.
* **The signing key** is made on first start in the data folder (`federation-keys.json`, readable by the portal's user only). Back it up with the database. `mini portal federation-key --rotate --data DIR` starts a new key and keeps the old one published, so signatures made before the rotation still verify; `--revoke <id>` stops publishing a key that may have leaked (peers refuse it within the hour). Restart the portal afterwards.
* **Outgoing requests** go only to public addresses: the portal refuses a peer that resolves to a loopback, private or link-local address (cloud metadata included), follows no redirects and uses no proxy. Let it make outbound HTTPS connections. Behind your own proxy, set `MINI_PORTAL_TRUST_PROXY=1` so the inbox's per-caller limit sees each peer's address rather than the proxy's. `--federation-insecure-local` lifts these limits for tests on one machine; the portal refuses it unless `--listen` is a loopback address. Never use it on a reachable server.
* Undeliverable mail is retried for 5 days (1 minute, doubling to 1 hour); after that, or when the other side refuses it, the sender sees "Not delivered" in the conversation. The inbox is rate limited per portal and per sender; `MINI_PORTAL_RATE_LIMIT=off` turns that off with the other limits.

## Run Mini on a server

`mini serve` runs the whole Mini on a server without a window. Behind your own HTTPS address and the Portal's accounts, people open it in a browser and sign in with their Mini account's email and password. Before this, a deployed Mini showed only the small remote-control page. The pieces: an accounts server (the Portal above), the Mini host, and a reverse proxy that you run and that holds the certificate. Relay's gateway listens on `127.0.0.1:17411` only; never publish that port directly, and never change it to listen on another address.

1. **Run the accounts server.** Follow "Run your own Portal" above (systemd or Docker). Set it up in a browser. The host connects to this Portal's public address, such as `https://accounts.example.com`.
2. **Create the passphrase file, before the first start.** A server has no OS keystore, so a fresh Mini starts locked and the sign-in page says "Mini is locked" until the host can read a passphrase from a file. Create it first. It holds one line, the passphrase, readable only by the service. The first line makes the `mini` user and group that the service runs as and the file belongs to:

   ```sh
   sudo useradd --system --home-dir /var/lib/mini-host --shell /usr/sbin/nologin mini
   sudo install -d -m 750 -o root -g mini /etc/mini
   sudo install -m 640 -o root -g mini /dev/stdin /etc/mini/passphrase
   ```

   Type the passphrase, then press Ctrl-D. (With `MINI_KEYSTORE=keyfile` the key is kept in a plain file in the data folder instead, unencrypted beside the data. That is weaker; the passphrase file is the way to run a server.) For Docker, see "Starting unattended" below.
3. **Start the host.** Use a headless build of the same version as the Portal (`scripts/build.sh --headless`), or the `host` stage of the Docker image.
   * systemd: install `packaging/systemd/mini-host.service` like the Portal's unit (it runs `mini serve` as the `mini` user from step 2, data in `/var/lib/mini-host`), then `sudo systemctl enable --now mini-host`.
   * Docker: `docker build -f packaging/docker/Dockerfile --target host -t mini-host .`, or use the compose example below. The data is the volume `/data` (`MINI_HOME`).
   * By hand: `mini serve [--port N] [--profile DIR]`. The profile folder defaults to `$MINI_HOME`. There is no separate data-folder flag.

   The commands below talk to the running host through its profile folder, so run them as the same user with the same `MINI_HOME` (or `--profile DIR`). With the unit above: `sudo -u mini env MINI_HOME=/var/lib/mini-host mini setup ...`. With compose: `docker compose -f packaging/docker/compose.example.yml exec host mini setup ...`.
4. **Set it up.** Give the public HTTPS address people will type:

   ```sh
   mini setup https://mini.example.com
   ```

   It saves the address, starts Relay now and whenever the host starts, and checks from the server whether the address opens this Mini. While it does not, it shows what to add to your web server, says what answers instead, and waits. No tunnel and no `cloudflared` are involved. With Caddy, this is all it takes:

   ```
   mini.example.com {
       reverse_proxy 127.0.0.1:17411 {
           flush_interval -1
       }
   }
   ```

   `flush_interval -1` sends event streams on as they arrive. Caddy gets the certificate by itself and passes the `Host` header and WebSockets through by default. For nginx, see "The Host header" below. A server that cannot reach its own public address (some home routers and firewalls) can skip the check with `--no-wait`.
5. **Open the link it prints.** It works for 5 minutes, once; run `mini setup` again for a new one. The page asks who signs in here: enter the accounts server's address, and an account's email and password. From then on, that email and password open this Mini at `https://mini.example.com` from any browser. The link is a key to this Mini, so open it yourself and do not send it on.

The same steps one by one, for a script or to change one of them later: `mini relay start --direct https://mini.example.com --auto` saves the address and starts Relay, `mini relay pair` prints a link, and Settings > Accounts > Join an organisation connects the account. If the host is connected to more than one account, pick the one that signs in under Sign-in account on the Relay page, or add `--account <id>` to `mini relay start --direct ...`. With exactly one connected account, nothing more is needed.

Connecting a second account or disconnecting one is refused from a browser session. Do it on the server: `mini accounts list` shows each connected account's id, then `mini accounts disconnect <id>` removes it (run both as the service user with the same `MINI_HOME`, like `mini relay`). Changing the sign-in account signs out every browser session and forgets remembered devices.

A compose example with the Portal, the host and Caddy is in `packaging/docker/compose.example.yml` and `packaging/docker/Caddyfile.example`. Replace the two placeholder hostnames (`accounts.example.com`, `mini.example.com`) in both files. Caddy shares the host container's network namespace, because the gateway listens on loopback only; that is why ports 80 and 443 are published on the `host` service. After `docker compose -f packaging/docker/compose.example.yml up -d --build`, continue with steps 4 and 5. Create `packaging/docker/secrets/mini_passphrase.txt` before the `up` command, or it fails (see "Starting unattended").

### HTTPS only

Direct mode accepts an `https://` address only, and the browser sign-in refuses plain `http://`. The login cookie is `Secure` and carries the `__Host-` prefix, so browsers store it only for an HTTPS site; over `http://` nobody could stay signed in, and a password would cross the network in the clear. Terminate TLS at your proxy and give Mini the `https://` address. Mini rejects an address with a path, query, fragment or login in it (`https://mini.example.com/app` is refused).

### The Host header

The gateway refuses any request whose `Host` header is not exactly the host in the address you gave it, including the port when it is not 443. So the proxy must forward the `Host` header it received, unchanged. Caddy does this without extra lines. For nginx:

```nginx
server {
    listen 443 ssl;
    server_name mini.example.com;
    # ssl_certificate and ssl_certificate_key here

    location / {
        proxy_pass http://127.0.0.1:17411;
        proxy_http_version 1.1;
        proxy_set_header Host $host;            # use $http_host instead if the public address has a port, such as :8443
        proxy_buffering off;                    # event streams must not be buffered
        proxy_set_header Upgrade $http_upgrade; # WebSockets
        proxy_set_header Connection "upgrade";
    }
}
```

With a public address like `https://mini.example.com:8443`, the browser sends `Host: mini.example.com:8443`; `$host` drops the port, so use `$http_host` there. A wrong `Host` is answered with 403.

### Starting unattended

If Mini protects its data with a passphrase, a headless host starts locked and does not prompt. On a server, which has no OS keystore, this is always the case, so the passphrase file is required, not optional. While it is locked it cannot sign anyone in: the sign-in page says "Mini is locked." To unlock without a person, point `MINI_PASSPHRASE_FILE` at a file whose one line is the passphrase. The host reads that file to unlock itself.

* systemd: `mini-host.service` already sets `Environment=MINI_PASSPHRASE_FILE=/etc/mini/passphrase`; the file must exist before the first start (step 2). Make the file owned by root and readable by the service's group only: `sudo install -d -m 750 -o root -g mini /etc/mini`, then a file `/etc/mini/passphrase` with owner `root`, group `mini` and mode `640`.
* Docker: the compose example reads it from a Docker secret at `/run/secrets/mini_passphrase`. `docker compose up` fails if `packaging/docker/secrets/mini_passphrase.txt` does not exist. Create it before the `up` command, keep it out of version control, and make it readable by uid 10001: `install -d packaging/docker/secrets && printf 'your passphrase\n' > packaging/docker/secrets/mini_passphrase.txt && sudo chown 10001 packaging/docker/secrets/mini_passphrase.txt && chmod 400 packaging/docker/secrets/mini_passphrase.txt`.

Anyone who can read that file can unlock the Mini's data, so treat it like the data itself.

### Wrong passwords

Wrong answers are counted by the host, across all addresses together (only one account can sign in, and behind a proxy every request seems to come from the proxy). After five wrong answers, the next attempt must wait 30 seconds; each further wrong answer doubles the wait (60, 120, 240, 480 seconds) up to 15 minutes. During a wait the page shows the time left (the server answers 429). A correct password resets the count. Each failure and each lockout is written to the host's log.

Pairing links, remembered devices and sessions that are already signed in are not affected by the count. That also means someone who keeps guessing can keep you out of the password form. If you are locked out, run `mini relay pair` on the server (see step 6); a pairing link is never throttled. Open it, and you are in with a full session. There is no reset command.

### What a browser does not get

The browser shows the same Mini; some things belong to the machine and are not there:

* the tray icon, global keyboard shortcuts, window tiling and the native file picker;
* embedded web pages show the existing preview frame;
* notifications are off by default on a headless host.
