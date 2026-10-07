# Testing Rationale

There are five test files: four Vitest files under `src/` (one of them a route-level test) and one Node built-in test runner file under `tests/`. This document explains what each protects, how it isolates the code, and what it cannot see. Outcomes described here are what the assertions expect; the suite was not re-run for this document.

## How the runners are wired

- `npm test` runs `vitest run` (`package.json:11`).
- `vitest.config.ts:5-10` sets `environment: "jsdom"`, `globals: true`, a setup file that loads `@testing-library/jest-dom` (`vitest.setup.ts:1`), and **`include: ["src/**/*.test.ts", "src/**/*.test.tsx"]`**. Files under `tests/` are therefore never collected by `npm test`.
- `tests/runtime-case-clearable-fields.test.mjs` uses `node:test` and the loader in `tests/helpers/load-typescript.mjs`, whose header says to run it with `node --experimental-vm-modules --test <file>` (`load-typescript.mjs:2`). The loader strips TypeScript with `stripTypeScriptTypes` from `node:module` (`:6`, `:38`), which needs a recent Node release.
- The jsdom environment applies to server-side tests too. That works for these pure-function and mocked tests but would be the wrong environment for anything touching real `fetch` or Node streams.

## `src/app/api/admin/escalation-sweeps/route.test.ts` — rejects a case worker with 403

- What it does: mocks `@/lib/auth/session` so `getSessionActor` resolves to a `CASE_WORKER` (`:4-8`, `:18-24`), dynamically imports the real route (`:26`), calls `POST` (`:27-32`) and expects status 403 (`:34`).
- What runs for real: `withAuth`, the route body, `runEscalationSweep`'s permission check, `ensurePermission`, `handleRouteError`. The database is never touched because the permission check is the first line of the service (`src/services/escalationService.ts:24`).
- Why it matters: the sweep mutates many cases at once; exposing it to every role is an org-wide integrity bug.
- Blind spots: no admin happy path; no assertion on the response body; nothing about idempotency or partial failure. A second test with an `ADMIN` actor would need `@/repositories/caseRepository` and `@/lib/db` mocked too.

## `src/lib/validation/caseSchemas.test.ts` — rejects a known-bad case payload

- What it does: one `safeParse` with seven simultaneously invalid fields (`:9-17`) and asserts `success === false` (`:19`).
- Why it matters: create-case input defines queue quality.
- Blind spots: because every field is wrong at once, the test would still pass if six of the seven rules were deleted. It also does not cover `updateCaseSchema` (`src/lib/validation/caseSchemas.ts:28-31`), whose `.refine` rejects `{}`, or the `"" | email` union on `requesterEmail` (`:22`) that the clearable-fields test depends on.

## `src/lib/workflow/caseWorkflow.test.ts` — rejects `NEW → CLOSED`

- What it does: asserts `assertAllowedTransition(NEW, CLOSED)` throws `InvalidTransitionError` (`:10-12`).
- Why it matters: the edge table (`src/lib/workflow/caseWorkflow.ts:13-22`) is the only thing preventing workflow shortcuts in `transitionCase`.
- Blind spots: one forbidden edge out of 64 pairs, no allowed edges, and none of the extra guards in `transitionCase` (assignment required for `IN_PROGRESS`, comment required for `ESCALATED`, no open escalations for `CLOSED`, `src/services/caseService.ts:408-422`). It also cannot notice that the escalation sweep bypasses this table entirely (`escalationService.ts:44-48`).

## `src/services/caseService.test.ts` — scopes a case worker to their team

- What it does: replaces `listCases` with a spy while keeping the rest of the real repository module (`:6-15`), calls `listVisibleCases` for a `CASE_WORKER` on `team_billing` with `{ status: NEW }` (`:28-39`), and asserts the spy received `owningTeamId: "team_billing"` and the status (`:41-46`).
- Why it matters: it pins the service-to-repository seam where scope becomes a real `where`.
- Blind spots: it never passes an `owningTeamId` filter, so it cannot detect that a client filter replaces the scope (`caseService.ts:96-100`). Adding `owningTeamId: "team_other"` to the filters in this exact test makes `expect.objectContaining({ owningTeamId: "team_billing" })` fail on the current code.

## `tests/runtime-case-clearable-fields.test.mjs` — `updateCase` clearable fields and scope

Five `node:test` cases built on a `makeHarness()` that stubs Prisma enums, `db.$transaction`, the audit repository, the case repository and the user repository (`:9-24`):

1. `""` for `requesterEmail` and `sourceSystem` becomes an explicit `null` write (`:26-33`). This is the behavior the astraupskill worked change introduced (`src/services/caseService.ts:232-233`).
2. Omitted fields stay `undefined`, so Prisma leaves them unchanged (`:35-42`).
3. A `null` scoped lookup rejects with "not found" and performs no write (`:44-50`).
4. Non-empty values pass through; a `CASE_WORKER` on a foreign team and an `AUDITOR` are both refused with status 403 before any write (`:51-55`).
5. The real `buildCaseAccessWhere` produces `{ owningTeamId: "team-1" }` for a team-scoped worker, and the returned case has its restricted note filtered out (`:56-61`).

Why it matters: it exercises the real `caseService.ts`, `authorize.ts` and `permissions.ts` together, with only persistence stubbed. Each case builds a fresh harness, so there is no order dependence.
Blind spots: not run by `npm test`; no coverage of `transitionCase`, `addCaseNote` or `createCase`.

## What the suite does not cover at all

- Login, session lookup, expiry and logout (`authService.ts`, `session.ts`, `sessionRepository.ts`).
- Reports scope, including the `teamId` override in `src/services/reportService.ts:19-22`.
- The audit-log side channel for restricted comments (`caseService.ts:436-440`).
- Concurrency: two simultaneous transitions; two simultaneous sweeps.
- UI: no component test, although `@testing-library/react` is installed (`package.json:33`). `CaseDetailView` never renders mutation errors (it only reads `caseDetail.error`, `src/components/cases/CaseDetailView.tsx:52-55`), which a component test would catch quickly.

## Exercises

1. **Goal:** expose the scope override with a one-line test change. **Check:** copy the case in `src/services/caseService.test.ts`, add `owningTeamId: "ckteamother000000000000000"` to the filters, and keep the `owningTeamId: "team_billing"` expectation. It fails today; it passes after spreading `accessWhere` last in `buildCaseListWhere`.
2. **Goal:** make the schema test diagnostic. **Check:** split it into one test per field, each starting from a valid payload and breaking one field. All seven should fail validation for the right field name in `error.flatten().fieldErrors`.
3. **Goal:** run the `.mjs` suite. **Check:** add a script such as `"test:runtime": "node --experimental-vm-modules --test tests/*.test.mjs"` (or run the command directly) and confirm five passing cases; then decide whether to add the folder to CI.
4. **Goal:** cover the audit side channel. **Check:** in a new test, call `transitionCase` to `ESCALATED` with a comment for a `TEAM_LEAD`, then `getCaseDetail` for a `CASE_WORKER`; assert that no element of `auditLogs` has `metadata.comment`. It fails until the comment is removed from audit metadata or audit rows are filtered for unprivileged readers.
</content>
