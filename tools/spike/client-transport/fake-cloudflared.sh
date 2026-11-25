#!/bin/sh
# SPIKE ONLY. Stands in for cloudflared so the Relay gateway runs with no tunnel.
# The host reads the connector's JSON log lines for its public address and a registered connection;
# this prints both and then idles. The link itself is tools/spike/client-transport/link.mjs.
[ "$1" = "--version" ] && { echo "cloudflared version spike"; exit 0; }
# The address to announce sits beside this file (host.mjs writes it); the spike's default otherwise.
url=$(cat "$(dirname "$0")/public-url" 2>/dev/null || echo https://mini-spike.trycloudflare.com)
echo "{\"level\":\"info\",\"message\":\"$url\"}" >&2
echo '{"level":"info","message":"Registered tunnel connection","connIndex":0}' >&2
trap 'exit 0' TERM INT
while :; do sleep 3600 & wait $!; done
