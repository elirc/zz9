# Load-Bearing Files

The files where a small mistake has the largest blast radius. Each entry: what it does, callers, callees, what breaks if it is wrong, what a junior would likely miswrite, and one weakness already present in this clone.

## src/services/caseService.ts
- What it does: permissions, scoped reads, child-record writes, state transitions and audit logging for cases (`:113-456`).
- What calls it: `src/app/api/cases/route.ts`, `src/app/api/cases/[caseId]/route.ts`, and the `notes`, `deadlines`, `attachments`, `transition` sub-routes.
- What it calls: `src/lib/auth/authorize.ts`, `src/lib/workflow/caseWorkflow.ts`, `src/repositories/caseRepository.ts`, `src/repositories/auditLogRepository.ts`, `src/repositories/userRepository.ts`, `src/lib/db.ts`.
- What breaks if it is wrong: team scoping, restricted-note visibility and workflow integrity fail together.
- What a junior would likely miswrite: audit logging after the transaction, or mutating before the scoped lookup.
- Weakness present today: client `owningTeamId` replaces the access scope in `buildCaseListWhere` (`:96-100`); restricted escalation comments are copied into audit metadata (`:439`); changing a case's team without reassigning leaves a foreign-team assignee (`:215`, `:223`).

## src/lib/auth/authorize.ts
- What it does: runtime permission checks and the case visibility filter (`:32-62`).
- What calls it: `caseService.ts`, `reportService.ts`, `escalationService.ts`, `referenceDataService.ts`.
- What it calls: `src/lib/auth/permissions.ts`.
- What breaks if it is wrong: cross-team reads or wrong-role writes everywhere at once.
- What a junior would likely miswrite: returning `{}` when a team-scoped user has no `teamId`. This file correctly throws instead (`:49-52`).
- Weakness present today: none inside the file. The risk is in how callers merge its result (see `caseService.ts:96-100`, `reportService.ts:19-22`); a helper like `scopedWhere(actor, filters)` that always applies the scope last would remove that footgun.

## src/lib/middleware/withAuth.ts
- What it does: gates 10 of 13 route files behind a session (`:32-43`).
- What calls it: every case, reference-data, report and admin route.
- What it calls: `src/lib/auth/session.ts`, `src/lib/http/responses.ts`.
- What breaks if it is wrong: every protected endpoint at once.
- What a junior would likely miswrite: letting the handler run before the null check.
- Weakness present today: the actor is resolved from `next/headers` cookies, not from the `request` argument, so the wrapper cannot be exercised with a hand-built `NextRequest` carrying a cookie; tests must mock `@/lib/auth/session` instead (as `src/app/api/admin/escalation-sweeps/route.test.ts:6-8` does).

## src/lib/auth/session.ts and src/repositories/sessionRepository.ts
- What they do: token generation and hashing, cookie management, session lookup with expiry check, deletion on logout.
- What calls them: `withAuth.ts`, `authService.ts`, the logout and session routes.
- What they call: `node:crypto`, `next/headers`, Prisma.
- What breaks if wrong: account takeover or sessions that never end.
- What a junior would likely miswrite: storing the raw token, or trusting a cookie without an expiry check.
- Weakness present today: expired rows are ignored but never deleted (`sessionRepository.ts:30-32`); there is no way to revoke all of a user's sessions.

## src/repositories/caseRepository.ts
- What it does: all Prisma case queries and write helpers (`:15-306`).
- What calls it: `caseService.ts`, `escalationService.ts`.
- What it calls: `src/lib/db.ts`.
- What breaks if it is wrong: include graphs drift, writes become inconsistent, or scope assumptions are bypassed.
- What a junior would likely miswrite: duplicating include graphs in services.
- Weakness present today: `updateCaseRecord` matches on `id` only (`:199-207`), so correctness depends entirely on the service having loaded the case through the scope first; `listCases` and the detail include have no pagination.

## src/lib/workflow/caseWorkflow.ts
- What it does: allowed status edges and the 422 error (`:13-40`).
- What calls it: `transitionCase()` only (`caseService.ts:406`).
- What it calls: nothing.
- What breaks if it is wrong: cases skip required states; audits and reports lie.
- What a junior would likely miswrite: validating the target status without the current one.
- Weakness present today: the table is not consulted by the escalation sweep, which is the other writer of `Case.status`.

## src/services/escalationService.ts
- What it does: the overdue-deadline sweep (`:23-71`).
- What calls it: `src/app/api/admin/escalation-sweeps/route.ts:18`.
- What it calls: `authorize.ts`, `caseRepository.ts`, `auditLogRepository.ts`, `db.ts`.
- What breaks if it is wrong: duplicate escalations, half-updated deadlines, or unauthorized batch writes.
- What a junior would likely miswrite: one giant transaction, or none.
- Weakness present today: no per-item error handling; direct `ESCALATED` writes from any non-terminal state; escalations it creates can never be resolved through the API.

## src/services/reportService.ts
- What it does: scoped queue summary (`:14-23`).
- What calls it: `src/app/api/reports/queue-summary/route.ts:24`.
- What it calls: `authorize.ts`, `src/repositories/reportRepository.ts`.
- What breaks if it is wrong: aggregates bypass row-level limits.
- What a junior would likely miswrite: replacing auth scope with a user-selected team filter.
- Weakness present today: exactly that mistake, at `:19-22`, under a comment that says the opposite (`:18`).

## prisma/schema.prisma
- What it does: domain shape, enums, relations (`:1-208`).
- What calls it: Prisma generation and every repository via `src/lib/db.ts`.
- What it calls: nothing.
- What breaks if it is wrong: ownership, workflow state and audit relationships become ambiguous.
- What a junior would likely miswrite: omitting `owningTeamId` and recovering access control in code later.
- Weakness present today: `AuditLog` is indexed only on `[caseId, createdAt]` (`:207`), so an "everything user X did" query has no supporting index. (The sweep's candidate query is served by `Deadline @@index([status, dueAt])`, `:171`.)

## Exercises

1. **Goal:** rank by blast radius. **Check:** order the nine entries by number of routes affected. `withAuth.ts` (10 route files) and `session.ts` (all of those plus three auth routes) should lead; `reportService.ts` (1 route) should trail.
2. **Goal:** add the safe-merge helper. **Check:** implement `scopedCaseWhere(actor, filters)` in `authorize.ts` that spreads filters first and scope last; replace both unsafe merges with it; the scope test with a foreign `owningTeamId` must pass.
3. **Goal:** add a session purge. **Check:** in `findSessionByToken`, delete the row when it is expired, or add a periodic `deleteMany({ where: { expiresAt: { lt: new Date() } } })`; after an expired-cookie request, the row count for that user drops by one.
</content>
