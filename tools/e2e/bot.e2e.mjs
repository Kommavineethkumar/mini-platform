#!/usr/bin/env node
// The Agent's bot end-to-end script, run from here so tools/gate.sh --e2e can list it: a real host, the built Agent,
// Recipes and Notes, and a scripted local model. It creates a bot through the guided flow, chats with it, runs its
// schedule, restarts the host, kills it mid-run and recovers. The script itself lives with the Agent's tests.
import "../../apps/agent/test/e2e/bot.e2e.mjs";
