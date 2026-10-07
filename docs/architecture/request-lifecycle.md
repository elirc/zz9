# Request Lifecycle

Four requests traced to the line, plus the shared error path. "Returns" describes what the code would send; these traces were read from source, not captured from a running server.

## Shared plumbing

- Wrapper first: `withAuth(handler)` (`src/lib/middleware/withAuth.ts:32-43`) runs `getSessionActor()` before the handler; a missing session returns 401 directly via `errorResponse` (`src/lib/http/responses.ts:15-25`) without entering the handler's `try`.
- Parsing: `parseOrThrow(schema, data)` (`src/lib/validation/parse.ts:14-22`) throws `RequestValidationError` with `status = 400` and `issues = error.flatten()` (`:3-12`).
- Error mapping: `handleRouteError()` (`src/lib/http/handle-route-error.ts:9-38`) returns `{ error: { message, details } }` with the error's own status for `AuthenticationError` (401), `AuthorizationError` (403), `RequestValidationError` (400), `InvalidTransitionError` (422) and `NotFoundError` (404). Anything else is logged with `console.error` (`:28`) and returned as 500 with a generic message.
- Success helpers return the payload as the whole body: `ok()` 200 (`responses.ts:3-5`), `created()` 201 (`:7-9`), `noContent()` 204 (`:11-13`).
- A malformed JSON body makes `request.json()` throw a `SyntaxError`, which is not one of the five classes, so it becomes a 500 rather than a 400.

## Request 1: Create a case from the queue page

1. `src/components/cases/CreateCaseForm.tsx:52-62`: submit calls `useCreateCase().mutate()` with `owningTeamId: selectedTeamId` (defaulted to the first team returned by `/api/reference-data/teams`, `:35-39`).
2. `src/hooks/useCases.ts:37-50`: `requestJson("/api/cases", { method: "POST" })`; on success invalidates `["cases"]`.
3. `src/lib/middleware/withAuth.ts:32-43`: loads the actor or returns 401.
4. `src/app/api/cases/route.ts:32-42`: `request.json()`, `parseOrThrow(createCaseSchema, body)`.
5. `src/lib/validation/caseSchemas.ts:16-26`: title 5-120, description 20-4000, severity integer 1-5, `owningTeamId` a cuid, optional `assignedToId` cuid; `requesterEmail` and `sourceSystem` accept `""`.
6. `src/services/caseService.ts:129-196`, `createCase()`:
   - `ensurePermission(actor, "case:create")` (`:143`).
   - `assertActorCanMutateTeam(actor, input.owningTeamId)` (`:144`): team-scoped roles may only create cases for their own team.
   - `assertAssignableUser(input.owningTeamId, input.assignedToId)` (`:145`): assignee must exist (404) and be on that team (422).
   - `db.$transaction` (`:147`): generates `caseNumber` (`:149`), `createCaseRecord` with `connect` relations (`:150-178`; `src/repositories/caseRepository.ts:192-197`), `createAuditLog("case.created")` (`:180-190`).
7. `serializeCaseDetail(actor, createdCase)` (`:195`) filters restricted notes (none yet).
8. `route.ts:38`: **201** with the case detail object.

## Request 2: Transition a case

1. `src/components/cases/CaseDetailView.tsx:223-230`: the select offers **all eight** statuses (`:236-240`); the server decides validity.
2. `src/hooks/useCaseDetail.ts:69-74`: POST to `/api/cases/<id>/transition`; on success invalidates `["cases"]` and `["cases", id]` (`:39-44`).
3. `withAuth` (`withAuth.ts:32-43`).
4. `src/app/api/cases/[caseId]/transition/route.ts:24-35`: awaits `context.params`, parses `transitionCaseSchema` (`caseSchemas.ts:50-53`: valid `CaseStatus`, optional comment 5-500 chars).
5. `src/services/caseService.ts:394-456`, `transitionCase()`:
   - `ensurePermission("case:transition")` (`:402`); `CASE_WORKER` and `AUDITOR` stop here with 403.
   - `getCaseForActor` (`:403`): scoped load; out-of-scope → 404.
   - `assertActorCanMutateTeam` (`:404`).
   - `assertAllowedTransition(existing.status, next)` (`:406`; `src/lib/workflow/caseWorkflow.ts:33-40`) → 422 on an illegal edge.
   - `IN_PROGRESS` requires an assignee (`:408-410`); `ESCALATED` requires a comment (`:412-414`); `CLOSED` requires no unresolved escalations (`:416-422`).
   - Transaction (`:424-453`): `updateCaseRecord` sets `status` and `closedAt` (`:425-428`), `createAuditLog("case.transitioned")` with `from`, `to`, `comment` (`:430-441`), and, if a comment was given, a note that is restricted exactly when the target is `ESCALATED` (`:443-450`).
6. **200** with the serialized case.

Note the timing: every read and guard in step 5 before the transaction runs outside it, and the update inside the transaction uses `where: { id }` only (`caseRepository.ts:199-207`). A concurrent writer can change the status between validation and write.

## Request 3: A non-admin tries to run the escalation sweep

1. `src/components/reports/QueueSummary.tsx:63-70`: the button is rendered for every signed-in user.
2. `src/hooks/useReports.ts:25-40`: POST `/api/admin/escalation-sweeps`.
3. `withAuth` loads the actor.
4. `src/app/api/admin/escalation-sweeps/route.ts:16-23`: calls `runEscalationSweep(actor)`.
5. `src/services/escalationService.ts:24`: `ensurePermission(actor, "admin:run-escalation")`; only `ADMIN` and `OPERATIONS_MANAGER` hold it (`src/lib/auth/permissions.ts:42`, `:56`).
6. `src/lib/auth/authorize.ts:32-36` throws `AuthorizationError`.
7. `handleRouteError` maps it to **403** `{ error: { message: "You do not have permission to perform this action." } }`.

This path is asserted by `src/app/api/admin/escalation-sweeps/route.test.ts:15-35`.

## Request 4: An invalid create-case payload

1. `withAuth` passes.
2. `src/app/api/cases/route.ts:34-35`: `parseOrThrow(createCaseSchema, body)`.
3. `src/lib/validation/parse.ts:17-19`: wraps the `ZodError`.
4. `handleRouteError` returns **400** with `details` = `{ formErrors, fieldErrors }` from `flatten()`.

The service never runs, so no audit row is written for rejected input.

## Senior-review notes

- **Status-code semantics drift.** A team mismatch on assignment is reported as 422 `InvalidTransitionError` (`caseService.ts:88-90`) though it is not a transition; an unparseable deadline date would also be a 422 (`:365-367`), but `createDeadlineSchema` already requires an ISO datetime (`caseSchemas.ts:14`, `:47`), so that branch is unreachable.
- **No pagination.** `listCases` has no `take` (`caseRepository.ts:171-180`); the detail include loads every note, attachment and deadline (`:86-127`) and only caps audit rows at 20 (`:163`).
- **Past deadlines are accepted.** Nothing checks `dueAt > now` in `addCaseDeadline` (`caseService.ts:352-392`), so a deadline can be born overdue and escalated by the next sweep.

## Exercises

1. **Goal:** see malformed JSON become a 500. **Check:** `curl -X POST /api/cases -H 'Content-Type: application/json' --data '{bad'` with a valid cookie. Predict 500 from `handle-route-error.ts:28-37`, then confirm and propose the fix (catch `SyntaxError` in the route or in `parseOrThrow`'s caller and return 400).
2. **Goal:** walk the transition guards in order. **Check:** as `liam.lead@corp.local`, try `IN_PROGRESS → CLOSED` on the seed case (expect 422 illegal edge), then `IN_PROGRESS → ESCALATED` with no comment (expect 422 "Escalations require a reason"), then with a comment (expect 200 and a new restricted note).
3. **Goal:** confirm the comment duplication. **Check:** after step 2, `GET /api/cases/<id>` as `case.worker@corp.local`. The restricted note is absent from `notes`, but the newest `auditLogs` entry's `metadata.comment` contains the same text.
</content>
