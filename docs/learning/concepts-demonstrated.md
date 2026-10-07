# Concepts Demonstrated

For each concept: where it lives (with lines), what the code actually does, the risk if it were wrong, and, where the code shows one, a gap worth studying.

## Service layer
Where to look: `src/services/caseService.ts` — `createCase()` (`:129-196`), `addCaseNote()` (`:269-308`), `transitionCase()` (`:394-456`). Thinner example: `src/services/reportService.ts:14-23`.
What the code does: every service function starts with `ensurePermission`, then loads the case through the visibility scope, then applies business guards, then opens a transaction for the writes and the audit row.
Risk if wrong: invariants drift across routes and become impossible to review.
Gap: the load-and-validate part runs outside the transaction, and the update matches on `id` only (`src/repositories/caseRepository.ts:199-207`), so concurrent requests can both pass the same guard.

## Repository pattern
Where to look: `src/repositories/caseRepository.ts` — shared `caseListSelect` (`:15-61`) and `caseDetailInclude` (`:63-165`), `listCases()` (`:171-180`), `findCaseById()` (`:182-190`), write helpers (`:192-283`). Aggregates: `src/repositories/reportRepository.ts:15-53`.
What the code does: one include graph per screen shape, typed with `Prisma.validator` so `CaseDetailRecord` (`:168`) always matches what the detail page receives. Write helpers accept either the root client or a transaction client (`DatabaseClient`, `:169`).
Risk if wrong: duplicated include graphs drift, scope gets applied inconsistently.
Gap: `listCases` trusts its caller to have applied scope (the comment at `:172` says so) and has no pagination.

## Zod validation boundary
Where to look: `src/lib/validation/caseSchemas.ts:16-61`, `src/lib/validation/parse.ts:14-22`.
What the code does: separate schemas for create, update (`createCaseSchema.partial()` plus a non-empty refine, `:28-31`), note, attachment, deadline, transition and list query; `parseOrThrow` turns failures into 400 with flattened issues.
Risk if wrong: partially trusted data reaches services and persistence.
Gap: `updateCaseSchema` inherits `owningTeamId` and `assignedToId` from the create schema, so a general update can move teams and reassign; the extra checks for those live in the service, not the schema.

## Auth/session flow
Where to look: `src/services/authService.ts:19-53`, `src/lib/auth/session.ts:19-64`, `src/repositories/sessionRepository.ts:14-50`.
What the code does: random 32-byte token in an httpOnly cookie, SHA-256 hash in the database, actor rebuilt from the user row on every request, session row deleted on logout.
Risk if wrong: session theft, fixation, or enumeration.
Gap: timing difference between unknown email and wrong password; no expired-session cleanup; case-sensitive email lookup.

## Role-based access control
Where to look: `src/lib/auth/permissions.ts:29-80` (`permissionMap`), `:82-88` (`visibilityMap`); `src/lib/auth/authorize.ts:32-36` (`ensurePermission`).
What the code does: permissions answer "may this role do X"; visibility answers "which cases may it see". Both are looked up per call, so role changes apply immediately.
Risk if wrong: unauthorized reads or writes become systemic.
Gap: `case:assign` and `escalation:manage` are granted but never required anywhere.

## Status and state transitions
Where to look: `src/lib/workflow/caseWorkflow.ts:13-40`; extra guards in `src/services/caseService.ts:408-422`.
What the code does: an explicit edge table (8 states; `CLOSED` and `CANCELLED` terminal) plus three business guards: assignee before `IN_PROGRESS`, reason before `ESCALATED`, no unresolved escalations before `CLOSED`.
Risk if wrong: cases skip work states and reports lie.
Gap: the escalation sweep writes `ESCALATED` without consulting the table (`src/services/escalationService.ts:44-48`), and no code can resolve an escalation, so the `CLOSED` guard can never be satisfied once a case has been escalated.

## Audit logging
Where to look: `src/repositories/auditLogRepository.ts:17-22`; call sites in `caseService.ts` (`:180`, `:254`, `:293`, `:334`, `:377`, `:430`) and `escalationService.ts:50`.
What the code does: each audit row is written with the same transaction client as the business write, so rollbacks remove both.
Risk if wrong: investigations lose the timeline.
Gap: `case.updated` stores the raw input as metadata (`caseService.ts:260`), and `case.transitioned` stores the comment (`:439`), which for escalations is restricted text. Audit rows are returned to every viewer of the case.

## Background job design
Where to look: `src/services/escalationService.ts:23-71`; entry point `src/app/api/admin/escalation-sweeps/route.ts:16-23`.
What the code does: an operator-triggered batch (no scheduler) that processes each overdue deadline in its own transaction, so one bad record does not roll back the others.
Risk if wrong: half-applied batches, duplicates, or privileged work exposed.
Gap: the loop has no per-item error handling, so the first failure aborts the remainder and returns 500; the candidate query runs once up front without a lock.

## Data isolation by ownership scope
Where to look: `src/lib/auth/authorize.ts:42-58` (`buildCaseAccessWhere`); uses in `caseService.ts:65-74`, `:93-111` and `reportService.ts:14-23`.
What the code does: converts the actor into a Prisma `where`; fails closed for team-scoped users without a team.
Risk if wrong: one team quietly sees another team's cases.
Gap: in both list and report paths the client's `owningTeamId`/`teamId` is spread after the scope and replaces it.

## Restricted child-record visibility
Where to look: `src/services/caseService.ts:47-53` (`serializeCaseDetail`), `:281-283` (write-side rule); `src/lib/auth/authorize.ts:60-62`.
What the code does: parent visibility and child visibility are separate decisions; restricted notes are filtered after the scoped load.
Risk if wrong: manager-only notes reach case workers.
Gap: the filter covers `notes` but not `auditLogs`, which can carry the same text.

## Exercises

1. **Goal:** connect each concept to a failure. **Check:** for every "Gap" above, write the HTTP request (method, path, body, role) that would demonstrate it. You should end with at least six distinct requests.
2. **Goal:** count transactional writes. **Check:** list every `db.$transaction` in `src/services` (expect 6 in `caseService.ts` and 1 per deadline in `escalationService.ts`) and confirm each one includes a `createAuditLog` call.
3. **Goal:** spot policy inconsistencies between sibling endpoints. **Check:** compare the role lists in the two reference-data functions and name the role treated differently. (Answer: `getAssignableUserOptions` lets `AUDITOR` query only their own team while `getTeamOptions` shows them every team, `src/services/referenceDataService.ts:19-21` vs `:29-36`; decide which behavior is intended and make the two consistent.)
</content>
