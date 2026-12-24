# Calls this page makes

A Labs switch of the Browser (`labsPageCalls`, off by default, code in `apps/browser/src/pagecalls`). For people who build, test and
support web software: which call failed, what did my press send, and how do I repeat it.

## What it shows

- One plain line first: "2 calls failed and 1 was slow since the page opened." Slow is a second or more.
- The page's own calls (what its code asks for, and forms it sends), each as how, where and how it went, with a bar on one time axis.
  Time in which nothing was under way is left out of the axis. The same call again is one row that says how often.
- Pictures, styles, scripts, fonts and known trackers folded into one line, with what is missing.
- **Watch what this does**: press it, do one thing on the page, press Done. Only the calls sent in between are left, also when the
  page changed. A call that already came at an even pace before is left out, and that is said.
- For one call: Open in Tests, Copy address, Copy as curl. For all: Copy for a bug report.

## Where it comes from, and what it can't know

The engine's own `network` list (CONTRACT section 3.1.1): how, where, status, kind, time, size. No headers and no bodies, so the panel says
that they must be added. A call shows once it has ended. "Failed, no answer" may be a blocker, the page itself or the network: the
engine does not say which. An engine that gives times only is said to, and nothing is called failed or fine there.
The built-in engine on Linux and Mac notes when a call ended, the others when it was sent; `endStamped` in `live.ts` levels that.

## What is never kept

Nothing is stored, sent, or given to a model or an agent. The list lives in memory while the panel is open and the engine is asked
only then, with the Browser on screen. It works in private tabs for that reason. Keys in addresses are covered in the panel, in
the report and in what Tests gets (`{{token}}`). Only Copy address and Copy as curl give the address as it is, and say so.

## Page checks

With both switches on, a run's result names the calls that failed during it, with a way to this panel, and its report lists them. That
list is in memory until the Browser closes. "No call may fail" is a step of its own at the end of a check (`must: {is: "calls"}`); it
fails when the engine can't say how a call went. A call cut off because the page moved on does not count.
