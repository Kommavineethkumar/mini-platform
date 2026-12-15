# Connector integration notes

`TunnelManager` owns exactly one `cloudflared` child. `start` returns Starting;
only a JSON `Registered tunnel connection` event changes it to Running. Losing
the last registered connection changes it to Reconnecting. An unexpected exit
is restarted with backoff; repeated exits without a stable connection (more
than three in a row) or 90 seconds without the initial connection change it to
Failed. A connection that stays up for 60 seconds refills the three restarts.
Both `stop` and Drop kill and wait for that child; they do not signal other
installations.
The parent owns the authenticated loopback gateway and its provisioning proxy.
Stop the connector before shutting down those listeners.

Quick mode targets the supplied gateway port, discovers the generated HTTPS
hostname, and explicitly sets auto/quic/http2. Quick Tunnels **do not support
SSE**, even when HTTP/2 is selected; they also have a 200 in-flight request limit
and no uptime guarantee. See [Cloudflare Quick Tunnel limitations](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/#limitations).

Named mode sends the token only through the child environment (`TUNNEL_TOKEN`).
It does not persist credentials. Configure the Cloudflare dashboard's public
hostname ingress to `http://127.0.0.1:<originPort>` using the parent's stable
dedicated port. Remotely managed ingress overrides `--url`; the token alone
cannot change that remote configuration. An observed remote route to a different
service marks the connector Failed and stops it. This log check diagnoses
configuration mistakes; it is not the security boundary. On macOS the named
connector runs under the built-in Seatbelt process sandbox: outbound sockets
can reach only the dedicated localhost gateway and non-loopback port 7844.
Remote ingress cannot bypass this restriction to reach Mini's main port or
another local service. Other platforms reject named mode until an equivalent
process sandbox is implemented. Named tunnels support HTTP, WebSockets and
SSE; account policies, timeouts and origin behavior still apply. Connector
protocol auto/quic/http2 describes the edge connection, not the browser protocol.

## DNS scope

The installed 2026.10.0 CLI exposes `--dns-resolver-addrs` only under `tunnel run`.
Official [configuration source](https://github.com/cloudflare/cloudflared/blob/b0297f0b24c60a4cef743b7b878e2da3798cb839/cmd/cloudflared/tunnel/configuration.go#L219)
feeds it to the virtual private DNS service, not the connector's own resolver.
We intentionally do not use it or claim that `GODEBUG` changes resolver servers.

The parent resolves connector edge addresses through its scoped DNS engine and
passes explicit IP:7844 endpoints using `--edge`. For Quick Tunnels it also
resolves `api.trycloudflare.com` and starts `ProvisioningProxy`. The connector's
`--quick-service` points to that loopback listener, which forwards only empty
`POST /tunnel` requests to the official HTTPS hostname using the supplied IPs,
normal TLS verification, no redirects and no environment proxy. Requests are
limited to 4 KiB, responses to 1 MiB, two simultaneous forwards, and 15 seconds.
Shutdown cancels forwards and drains/closes Axum connections.

These mechanisms cover data transport and Quick Tunnel provisioning. Cloudflared
still performs ancillary feature/management/diagnostic DNS lookups through its
own system resolver. Bootstrap HTTPS also uses the default resolver. This is
not full process DNS interception, WARP, a VPN or a system DNS change.

## Native bootstrap

Discovery prefers an explicitly supplied bundled executable, a private profile
copy, an executable beside the app, then an existing PATH/common installation.
Existing installations are read/executed only. Otherwise the bootstrap downloads
the official `2026.11.0` release, verifies a pinned SHA-256 and atomically installs
under `<profile>/bin/cloudflared-2026.11.0/`. It never runs brew or an installer.
Unix directories/executables use mode 0700; the empty per-run config uses 0600.
macOS archives are read natively, extracting only the expected regular file.

Hashes come from [official asset metadata](https://github.com/cloudflare/cloudflared/releases/expanded_assets/2026.11.0).
The release-body macOS hashes describe the extracted executable, whereas the
asset metadata hashes describe the `.tgz`; bootstrap pins the latter. The
arm64 archive was downloaded and independently checked during implementation.

Parent dependencies: `reqwest` 0.12 with `rustls-tls`, `http2`, `stream`;
`flate2` 1; `tar` 0.4. Other dependencies already exist in mini-host.
