#!/usr/bin/env node
// Every action a real host offers, called once on a throwaway profile with harmless inputs: first the ones a
// headless host answers, then the ones that need their app's view, opened in headless Chrome. Each must answer, or
// refuse with the reason its list names. An action without a planned input is called with one made from its schema
// (host-tools-plan.mjs) and must do its work or say what to put right. No model is involved.
// The scripts live with the Agent's tests (apps/agent/test/e2e/host-tools-*.mjs); this runs them in order.
await import("../../apps/agent/test/e2e/host-tools-exercise.mjs");
await import("../../apps/agent/test/e2e/host-tools-views.mjs");
