# Builder: tests that come with a made app

When Builder writes an app it also writes down what the app is for, as a few short tests of its main jobs: `Add a lead`, `Move a
lead to Won`, `The total adds up`. Mini runs them on the new app and again after every later change, so a change to one part that
breaks another is seen, and mended, before the person meets it.

| Part | Where |
| --- | --- |
| The tests in the page, what is kept across a change, the words for the model | `apps/builder/src/core/app/jobTests.ts` |
| Running them, each in frames of its own | `core/app/jobRun.ts` (order, closing and opening), `core/app/jobFrame.ts` (inside the page) |
| Asking for them, mending what fails | `core/app/engine.ts` (`mendEveryday`, `withOldTests`) |
| After a change made by hand, by style or by fields | `ui/useJobTests.ts` |
| `What it should do` in Test | `ui/TestJobs.tsx` |

## What a test is

```html
<script type="application/json" data-mini-tests>[
  {"job":"Add a lead","steps":["press \"New lead\"","fill \"Company\" with \"Quill Test Ltd\"","press \"Save\"","expect \"Quill Test Ltd\"","reopen","expect \"Quill Test Ltd\""]}
]</script>
```

A step is something a person could do or see: `press`, `fill … with …`, `expect`, `expect no`, `reopen`, each but the last with
`in "words of a row"` when it is about one row or card. A control goes by what is written on it, its label or its `aria-label`; the
whole name wins over a part of one. Text counts only when it can be seen, and a passing message is no proof. `today`, `today+3` and
`today-5` are dates. At most 8 tests of 16 steps.

They stand in the page itself, so each version has the tests that belong to it, and Undo, an earlier version, a copy and a shared app
bring their own. The page does not read them.

A test starts with the app as it opens the first time and nothing saved. It runs out of sight, in Builder's sandbox, with no network
and no permissions. **The person's records are never near it.** One that can't be finished (a computer that is busy, a page that takes
too long) says nothing about the app and is not counted as broken.

## What it costs

**No AI step when they pass.** The tests are asked for in the same request that writes or changes the app, and Mini runs them itself, three at a
time. A failing one is a fault like those of the everyday checks, and shares their two repair steps: so at most two more, and only where
something is wrong. What is still failing after that is said in the chat, with `Fix it`.

A small change (a word, a colour) goes by a request of its own that doesn't mention tests. The tests still run after it.

## Who may change a test

A test is worth having only if it can't be bent to fit a fault.

- **A change** may alter a test when the request itself changes what the test does or a name it goes by, and adds one for a new job. A test that a
  change drops is put back, unless it no longer holds and the change rewrote the others on purpose.
- **A repair** mends the app. It may put right only a test that is new with this change.
- **A look at the design** can't alter one, and is dropped when it breaks one.
- **Words changed on the page by hand** are changed in the tests that go by them.
- **The person** sees them all in Test, under `What it should do`: whether each works, its steps in plain words, `Stop testing this`, and a
  line to add one in their own words. An app from before has `Write tests`.

## What this does not do

- A test sees words, not looks: a wrong colour, an overlap or a chart drawn badly are for the other checks.
- What needs the Agent, a website, a file or another app is not tried, as nothing answers in the sandbox.
- A fault in a job that no test covers is not seen. A change that touches such a job is asked to add a test for it as it works now.
