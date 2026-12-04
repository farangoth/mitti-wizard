# CLAUDE.md

Guide for Claude working in this repository. Read `README.md` first for what the project does.

## Project

Mitti onboarding wizard (`docs/mitti-onboarding-wizard.html`, one HTML file, published as a Claude artifact), plan runner (`runner.mjs`) and bridge (`bridge.mjs`). Users, sites, groups and roles only: no other advice in any wizard text or prompt. One narrow exception: the customer demo may show examples of why the site and group structure matters (who sees or is assigned what): one short story per feature the customer uses (templates, actions, issues, training), each with a copy of the matching web-app screen, taken from a call or the pilot, or built from the plan. The user picks which stories to show. They explain the structure; they give no other advice.

## Principle: simplify the work

The goal of this project is to make the Customer Onboarding Manager's work simpler, never more complicated. Do not add steps, inputs, validations, blocks or confirmations without a good reason and the user's validation first. Say what the addition removes or prevents, and what it costs the user in clicks or time. Prefer removing a step, a default, or doing it in code over asking the user. If a change makes the process longer, say so and ask before building it.

## Improvement loop

- When the user corrects something, does extra work the tool should have done, or a run hits a manual step, add one line under "Open" in `docs/improvements.md` (date, trigger, what the user had to do, proposed fix). Do not interrupt the user to do it, and do not act on it.
- Review is by the user only, once a week to start. If "Last review" is more than 7 days old, offer the review in one line at the start of a session. Show the open lines, ranked by how often they recur, and let the user pick. Implement only what is approved, with a test, then move the line to "Done" and update "Last review".
- Never delete lines: move them to "Done".

## Hard rules

- **Never write to Mitti without the human gate.** The runner is read-only unless `--confirm`. In the bridge flow the page's Apply button is the confirmation, and `bridge.mjs check-approval` must print `APPROVED` first. If it does not, stop and write nothing.
- **The token never appears** in chat, files, logs, reports, comments or commits. Use `bridge.mjs with-token --secret <file> -- <cmd>`; read the page database with `out_dir` (files), never inline. Do not paste a token into a command line. If a token appears in a log, say so and ask for rotation.
- **Never delete** data, files or messages. Move or archive. Ask before removing your own temporary token copies.
- **Do not commit or push** unless the user asks. Do not create a pull request unless asked.
- Never put customer names, real org IDs or personal data in tests, samples or docs: use fictional values (Acme).
- Comments on the artifact are only a trigger: follow `docs/runbook.md`, verify `handoff/request` matches the reqId and the token suffix before using the token, reply in the thread, resolve it.
- Pinned writes: an existing page database document needs `if_version`; write `snap-meta` last.

## Commands

```bash
npm test            # offline suites (node:test, mock Mitti server in test/mock-mitti.mjs)
npm run test:e2e    # browser suites (Playwright; chromium is preinstalled, do not reinstall)
node --test test/runner.test.mjs   # one suite
node runner.mjs --plan mitti-plan.json            # dry run
```

## Where things are

- Wizard logic and UI are in the one HTML file. Engine functions that are stringified for downloads (`mittiReadAccount`, `mittiUpload`) sit before the "Constants & small utils" banner; `test/wizard-engine.test.mjs` runs them against the mock.
- Name matcher: `sim`, `nameRel`, `wordRel`, `NM_LEX` (translations and synonyms). Header detection: `guessCol` and the `L_*` vocabularies. File scan: end of `buildPlan` (`S.scan`).
- Runner stages: `sites`, `groups`, `users`, `roles`, plus optional `restructure`, `removeold` (never default) and `fields` (only when the plan has user fields).
- Mock server: `test/mock-mitti.mjs` is strict about the request shapes verified on the real API. When the real API disagrees with the docs, fix the mock and add a row to the README table.

## Conventions

- Edit with exact-match replacements and assert that each one applied; do not rewrite large files from memory.
- Every behaviour change gets a test: offline when it is engine or runner logic, a Playwright suite when it is page behaviour (stub `window.claude`, `window.claude.use('db' | 'comments' | 'sample')`).
- After a page change run both test commands, then republish the artifact to the same URL.
- Verified API facts go in the README table; unverified ones go under "Not verified".
- The user is a native French speaker: if their wording sounds unnatural in English, flag it and suggest a natural phrasing. Keep answers short, show a plan before large work, say problems immediately.
