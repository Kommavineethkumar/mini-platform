---
name: build-full-app
description: Build a full app for Mini as a project of many files, with a server and a real database behind the screen. Use when someone asks for an app that holds a lot of data, needs a server, another language or packages, or asks for a proper project.
---

Work as you would in any code project: read, write, run, read the errors, fix, run again.

1. Start: `platform.project.new.v1` with a stack. Read the README it returns. It says what the app may do and how its parts talk.
2. Get the packages once with `platform.project.packages.v1`. The person is asked. Add a package only when the app cannot do well without it.
3. Write whole files with the Files tools. Put the rules and the data in the server, keep the screen thin, and keep `src/mini.js`, `src/mini.d.ts` and `build.mjs` as they are.
4. Write tests for what must not go wrong: importing, counts, totals, a wrong value. Run them with `platform.project.run.v1`, then the type check and the build. Fix what fails and run again.
5. Offer the app's useful work as actions in `manifest.json` and `src/worker.js`, so the agent can use the app too.
6. `mini app check dist` until it is ok, then `mini app pack dist --out <name>-<version>.minipkg`.
7. Tell the person where the file is, which permissions it asks for, and what you tested. Adding it to Mini is their decision: they open the file in Mini and read the review.
