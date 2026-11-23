#!/bin/sh
# SPIKE ONLY. Stands in for cloudflared so the Relay gateway runs with no tunnel.
# The host reads the connector's JSON log lines for its public address and a registered connection;
# this prints both and then idles. The link itself is tools/spike/client-transport/link.mjs.
[ "$1" = "--version" ] && { echo "cloudflared version spike"; exit 0; }
echo '{"level":"info","message":"https://mini-spike.trycloudflare.com"}' >&2
echo '{"level":"info","message":"Registered tunnel connection","connIndex":0}' >&2
trap 'exit 0' TERM INT
while :; do sleep 3600 & wait $!; done
