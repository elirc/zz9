# Flow Traces

Each flow lists files in execution order with the lines that run, followed by what to notice and what could go wrong. Use them as breakpoints when stepping through with a debugger.

## Flow: Sign in

1. `src/components/auth/LoginForm.tsx:56-61`: form submit calls `login.mutate({ email, password })`.
2. `src/lib/http/client.ts:11-31`: `requestJson("/api/auth/login")`.
3. `src/app/api/auth/login/route.ts:17-27`: parse with `loginSchema`, call `loginUser`.
4. `src/services/authService.ts:19-53`: user lookup, bcrypt verify, session row, cookie.
5. `src/repositories/sessionRepository.ts:14-18`: `createSession` stores the token hash.
6. `src/lib/auth/session.ts:31-41`: `setSessionCookie`.
7. 201 `{ user }`; `LoginForm.tsx:39-42` invalidates `["session"]` and navigates to `/cases`.

What could go wrong: the login route is not rate-limited, and the early return for unknown emails (`authService.ts:22-24`) makes them measurably faster than wrong passwords.

## Flow: Create a case from the queue page

1. `src/app/cases/page.tsx:8-32`: renders `CreateCaseForm` above the table.
2. `src/components/cases/CreateCaseForm.tsx:52-62`: submit calls `useCreateCase().mutate()`.
3. `src/hooks/useCases.ts:37-50`: `POST /api/cases`.
4. `src/lib/middleware/withAuth.ts:32-43`: actor loaded.
5. `src/app/api/cases/route.ts:32-42`: `POST` handler.
6. `src/lib/validation/caseSchemas.ts:16-26`: `createCaseSchema`.
7. `src/lib/validation/parse.ts:14-22`: `parseOrThrow()`.
8. `src/services/caseService.ts:129-196`: permission, team rule, assignee rule, transaction.
9. `src/repositories/caseRepository.ts:192-197`: `createCaseRecord()`.
10. `src/repositories/auditLogRepository.ts:17-22`: `createAuditLog()` for `case.created`.
11. 201; `useCases.ts:46-48` invalidates `["cases"]`.

What to notice: the team dropdown is fed by `/api/reference-data/teams`, which for a `CASE_WORKER` returns only their own team (`src/services/referenceDataService.ts:19-23`). The UI therefore cannot even offer a foreign team, but the API is what enforces it (`caseService.ts:144`).
What could go wrong: a `CASE_WORKER` can set `assignedToId` here even though the role lacks `case:assign` (`src/lib/auth/permissions.ts:71-78`); nothing checks that permission.

## Flow: Add a restricted note

1. `src/app/cases/[caseId]/page.tsx:4-19`: renders `CaseDetailView`.
2. `src/components/cases/CaseDetailView.tsx:120-127`: note form calls `addNote.mutate({ body, isRestricted })`; the "Mark as restricted" checkbox is shown to every role (`:134-137`).
3. `src/hooks/useCaseDetail.ts:48-53`: `POST /api/cases/[caseId]/notes`.
4. `src/lib/middleware/withAuth.ts:32-43`.
5. `src/app/api/cases/[caseId]/notes/route.ts:24-35`: resolves `caseId`, parses.
6. `src/lib/validation/caseSchemas.ts:33-36`: body 5-4000 chars; `isRestricted` defaults to `false`.
7. `src/services/caseService.ts:269-308`, `addCaseNote()`: `note:create` (`:277`), scoped load (`:278`), team rule (`:279`), restricted-note rule (`:281-283`).
8. `src/repositories/caseRepository.ts:209-225`: `createCaseNote()`.
9. `src/repositories/auditLogRepository.ts:17-22`: `case.note_created` with `{ isRestricted }` only, not the body (`caseService.ts:293-302`).
10. 201 with the note; `useCaseDetail.ts:39-44` invalidates the list and detail keys.

What could go wrong: the note form clears its textarea immediately after `mutate` (`CaseDetailView.tsx:124-125`), before the server answers. If the server rejects the note (a `CASE_WORKER` ticking "restricted"), the typed text is already gone.

## Flow: Reject an invalid transition from NEW to CLOSED

1. `src/components/cases/CaseDetailView.tsx:223-230`: transition form submits.
2. `src/hooks/useCaseDetail.ts:69-74`: `POST /api/cases/[caseId]/transition`.
3. `src/app/api/cases/[caseId]/transition/route.ts:24-35`.
4. `src/lib/middleware/withAuth.ts:32-43`.
5. `src/lib/validation/caseSchemas.ts:50-53`: `transitionCaseSchema`.
6. `src/services/caseService.ts:402-406`: permission, scoped load, team rule, then `assertAllowedTransition`.
7. `src/lib/workflow/caseWorkflow.ts:33-40`: `NEW` allows only `TRIAGED` or `CANCELLED` (`:14`), so it throws `InvalidTransitionError`.
8. `src/lib/http/handle-route-error.ts:10-26`: maps it to **422** with message "Cannot move a case from NEW to CLOSED."

## Flow: Reject a non-admin escalation sweep

1. `src/components/reports/QueueSummary.tsx:63-70`: sweep button (visible to all signed-in users).
2. `src/hooks/useReports.ts:25-40`: `POST /api/admin/escalation-sweeps`.
3. `src/app/api/admin/escalation-sweeps/route.ts:16-23`.
4. `src/lib/middleware/withAuth.ts:32-43`.
5. `src/services/escalationService.ts:24`: `ensurePermission(actor, "admin:run-escalation")`.
6. `src/lib/auth/authorize.ts:32-36`: throws `AuthorizationError`.
7. `src/lib/http/handle-route-error.ts`: **403**.

## Flow: Auto-create escalations for overdue deadlines

1. `src/app/api/admin/escalation-sweeps/route.ts:16-23`: calls `runEscalationSweep(actor)`.
2. `src/services/escalationService.ts:23-25`: permission check, then load candidates.
3. `src/repositories/caseRepository.ts:285-306`: `findOverdueDeadlinesWithoutEscalation()` returns deadlines that are `OPEN`, past due, have no escalation, and whose case is not `CLOSED` or `CANCELLED`. This query runs outside any transaction and has no `take`.
4. `escalationService.ts:29-31`: for each deadline, a separate `db.$transaction`.
5. `caseRepository.ts:263-270`: `createEscalationRecord()` with `triggeredByDeadlineId`.
6. `caseRepository.ts:272-283`: `updateDeadlineRecord()` → `MISSED`, `resolvedAt` now.
7. `caseRepository.ts:199-207`: `updateCaseRecord()` → `ESCALATED` when the case is not already escalated (`escalationService.ts:44-48`).
8. `auditLogRepository.ts:17-22`: `case.escalation_auto_created` with `{ deadlineId }`.
9. Returns `{ createdCount, escalations }` with 200 (`escalationService.ts:67-70`).

What could go wrong:
- Step 7 ignores `allowedTransitions`: a `NEW`, `TRIAGED` or `RESOLVED` case jumps to `ESCALATED`.
- The case status used in step 7 comes from step 3's snapshot (`deadline.case.status`), not a fresh read inside the transaction.
- A failure on deadline N (for example a unique-constraint violation from a concurrent sweep) propagates out of the loop: deadlines 1..N-1 stay escalated, N+1.. are skipped, and the caller gets a 500 with no `createdCount`.
- Two overdue deadlines on the same case produce two escalations; only the first changes the case status.

## Flow: Team-scoped list (and how the scope can be replaced)

1. `src/hooks/useCases.ts:30-35`: `GET /api/cases` with no query string (the UI never sends filters).
2. `src/app/api/cases/route.ts:18-30`: `parseOrThrow(caseListQuerySchema, searchParams)`; `owningTeamId` is an optional cuid (`caseSchemas.ts:56-61`).
3. `src/services/caseService.ts:113-120`: `ensurePermission("case:view")`, then `buildCaseListWhere`.
4. `caseService.ts:93-111`: `{ ...accessWhere, ...(filters.owningTeamId ? { owningTeamId } : {}) }`.
5. `src/repositories/caseRepository.ts:171-180`: `findMany` with that `where`, newest-updated first.

What could go wrong: if the caller supplies `owningTeamId`, step 4's second spread overwrites the scope key. See `docs/architecture/auth-and-permissions.md` section 5.

## Exercises

1. **Goal:** see the sweep skip the workflow table. **Check:** create a deadline in the past on a `TRIAGED` case, run the sweep as admin, and read the case: `status` is `ESCALATED` although `TRIAGED → ESCALATED` is not in `caseWorkflow.ts:15`.
2. **Goal:** make the sweep resilient. **Check:** wrap each iteration in `try/catch`, collect failures, and return `{ createdCount, failed: [deadlineId...] }`. Then simulate a failure by temporarily throwing for one deadline id; the response must be 200 and list exactly that id under `failed`.
3. **Goal:** confirm the lost-note UX bug. **Check:** sign in as `case.worker@corp.local`, tick "Mark as restricted", type a note and submit. The network tab shows a 403 "Your role cannot create restricted notes.", no message appears on screen because `CaseDetailView` never renders `addNote.error`, and the textarea is already empty.
</content>
