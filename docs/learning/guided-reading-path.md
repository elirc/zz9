# Guided Reading Path

Fourteen stops in order. Each gives the reason to read, what to look for (with lines), what to trace, what a junior would likely miss, and a Goal/**Check** to do before moving on. Stops 7 and 10 deserve the most time.

## Step 1 — src/app/api/cases/route.ts
**Why read this:** The canonical route pattern for list and create.
**What to look for:** `GET` (`:18-30`) parses query params with `caseListQuerySchema`; `POST` (`:32-42`) parses the body with `createCaseSchema`. Both are wrapped in `withAuth` and both end in `handleRouteError`.
**What to trace:** `withAuth()` (`src/lib/middleware/withAuth.ts:32-43`), `parseOrThrow()` (`src/lib/validation/parse.ts:14-22`), `listVisibleCases()` / `createCase()` in `src/services/caseService.ts`.
**What a junior would likely miss:** No permission check appears here; it lives in the service. Reading routes alone cannot tell you who may call them.
**Goal/Check:** Goal: compare with the session route. **Check:** open `src/app/api/auth/session/route.ts:14-18` and explain why it does not use `withAuth` (it must return `{ user: null }` for signed-out visitors instead of 401).

## Step 2 — src/lib/middleware/withAuth.ts
**Why read this:** Every protected request passes through it.
**What to look for:** The generic `Handler<Context>` type (`:26-30`) and the early 401 return (`:36-39`) before `handler(request, actor, context)` (`:41`).
**What to trace:** Wraps 10 of the 13 route files; calls `getSessionActor()` (`src/lib/auth/session.ts:54-64`).
**What a junior would likely miss:** `AuthenticationError` is defined here (`:17-24`) but `withAuth` itself never throws it; it returns a response. The class is thrown by `loginUser` (`src/services/authService.ts:23`, `:29`) and mapped by `handleRouteError`.
**Goal/Check:** Goal: list the unwrapped routes. **Check:** grep `src/app/api` for `export async function`; you should find exactly the three auth routes.

## Step 3 — src/lib/auth/session.ts
**Why read this:** The cookie and token boundary.
**What to look for:** `hashToken` (`:19-21`), raw token generation (`:23-25`), cookie flags (`:34-40`), and the lookup by hash (`:63`).
**What to trace:** Called by `withAuth.ts:34`, the logout route, the session route, and `authService.ts:13`; calls `src/repositories/sessionRepository.ts`.
**What a junior would likely miss:** A database leak exposes only hashes, which cannot be replayed as cookies. Also, `getSessionActor` reads cookies from `next/headers`, so it ignores the `request` object entirely.
**Goal/Check:** Goal: verify no raw token is persisted. **Check:** after signing in, compare the cookie value with the `Session.tokenHash` column. They must differ, and `sha256(cookie)` must equal the column.

## Step 4 — src/lib/auth/permissions.ts
**Why read this:** The full RBAC matrix in one screen.
**What to look for:** `Permission` union (`:13-25`), `permissionMap` (`:29-80`), `visibilityMap` (`:82-88`).
**What to trace:** Read by `src/lib/auth/authorize.ts:13`.
**What a junior would likely miss:** `AUDITOR` has `all` visibility but only three permissions; `TEAM_LEAD` has eleven permissions but `team` visibility. Action and scope are independent axes.
**Goal/Check:** Goal: build the matrix. **Check:** draw a 12 × 5 grid. `ADMIN` and `OPERATIONS_MANAGER` columns should be identical; `CASE_WORKER` should have 6 ticks.

## Step 5 — src/lib/auth/authorize.ts
**Why read this:** Policy becomes executable guards here.
**What to look for:** `ensurePermission` (`:32-36`), `buildCaseAccessWhere` (`:42-58`) and its fail-closed branch (`:49-52`), `canViewRestrictedNotes` (`:60-62`).
**What to trace:** Called by `caseService.ts`, `reportService.ts`, `escalationService.ts`, `referenceDataService.ts`.
**What a junior would likely miss:** The scope it returns is only safe if callers spread it *last*. Two callers do not (Step 7 and Step 11).
**Goal/Check:** Goal: predict outputs. **Check:** write the return value for an `AUDITOR` (`{}`), a `TEAM_LEAD` on team `T` (`{ owningTeamId: "T" }`), and a `CASE_WORKER` with `teamId: null` (throws 403).

## Step 6 — src/lib/validation/caseSchemas.ts
**Why read this:** The HTTP contract for case endpoints.
**What to look for:** Per-endpoint schemas (`:16-61`), the `"" | email` union (`:22`) that lets a client clear a field, and the non-empty refine on updates (`:28-31`).
**What to trace:** Used by the six case route files.
**What a junior would likely miss:** `updateCaseSchema` is derived from the create schema, so every create field (including `owningTeamId` and `assignedToId`) is updatable by `PATCH`.
**Goal/Check:** Goal: find what you cannot express. **Check:** try to write a `PATCH` body that unassigns a case. You cannot: `assignedToId` must be a cuid when present, and the service ignores it when absent (`caseService.ts:243-251`).

## Step 7 — src/services/caseService.ts
**Why read this:** The product's main business file.
**What to look for:** Serialization (`:39-53`), team rule (`:55-63`), scoped load (`:65-74`), assignee rule (`:76-91`), list filter builder (`:93-111`), and the six public functions (`:113-456`).
**What to trace:** Called by the six case routes; calls `authorize.ts`, `caseWorkflow.ts`, `caseRepository.ts`, `auditLogRepository.ts`, `userRepository.ts`, `db.ts`.
**What a junior would likely miss:** The spread order in `buildCaseListWhere` (`:96-100`) lets a client `owningTeamId` replace the access scope. Also, two lines (`:50`, `:420`) contain mojibake in their comments and the file starts with a byte-order mark; harmless at runtime but a sign the file was re-encoded during an edit.
**Goal/Check:** Goal: list the guards per function. **Check:** produce a table of function → (permission, scoped load?, team rule?, extra guards). `transitionCase` should show the most rows.

## Step 8 — src/lib/workflow/caseWorkflow.ts
**Why read this:** The status graph, isolated from HTTP and Prisma.
**What to look for:** `allowedTransitions` (`:13-22`), `InvalidTransitionError` with status 422 (`:24-31`), `assertAllowedTransition` (`:33-40`).
**What to trace:** Called only by `transitionCase` (`caseService.ts:406`).
**What a junior would likely miss:** "Only called by `transitionCase`" means the escalation sweep, which also changes status, skips it.
**Goal/Check:** Goal: draw the graph. **Check:** 8 nodes and the edges from `:14-21`; count them (expect 17). Mark `RESOLVED → IN_PROGRESS` as the only way back from a resolved state.

## Step 9 — src/repositories/caseRepository.ts
**Why read this:** One home for Prisma case queries.
**What to look for:** `caseListSelect` (`:15-61`; next deadline only via `take: 1`, unresolved escalations only), `caseDetailInclude` (`:63-165`; audit capped at 20, everything else unbounded), `findCaseById` (`:182-190`), `findOverdueDeadlinesWithoutEscalation` (`:285-306`).
**What to trace:** Called by `caseService.ts` and `escalationService.ts`.
**What a junior would likely miss:** `findCaseById` puts `id` first and spreads the scope after it; that order is fine here because the scope never contains an `id` key, but it is the same pattern that is unsafe in Step 7.
**Goal/Check:** Goal: predict the payload. **Check:** list which relations the detail page receives that the list page does not (`createdBy`, `notes`, `attachments`, full `deadlines`, full `escalations`, `auditLogs`).

## Step 10 — src/services/escalationService.ts
**Why read this:** The batch workflow.
**What to look for:** Permission first (`:24`), one up-front query (`:25`), per-deadline transactions (`:29-62`), direct status write (`:44-48`).
**What to trace:** Called by `src/app/api/admin/escalation-sweeps/route.ts:18`.
**What a junior would likely miss:** Per-item transactions protect each item, but without a per-item `try/catch` one failure still ends the whole request with a 500.
**Goal/Check:** Goal: reason about re-runs. **Check:** explain why running the sweep twice in a row creates no duplicates (the candidate query excludes deadlines that already have an escalation, `caseRepository.ts:292-294`) but running it twice *concurrently* can fail (`Escalation.triggeredByDeadlineId @unique`, `prisma/schema.prisma:179`).

## Step 11 — src/services/reportService.ts
**Why read this:** Reporting is supposed to reuse CRUD scope.
**What to look for:** `ensurePermission("report:view")` (`:15`), the base scope (`:16`), and the merge (`:19-22`).
**What to trace:** Called by `src/app/api/reports/queue-summary/route.ts:24`; calls `src/repositories/reportRepository.ts:15-53`.
**What a junior would likely miss:** The comment on `:18` says client filters are additive, but `{ ...baseScope, owningTeamId: input.teamId }` replaces the team key. A `TEAM_LEAD` can read another team's aggregates.
**Goal/Check:** Goal: fix it. **Check:** rewrite the merge so `baseScope` wins, and confirm that a `TEAM_LEAD` passing another team's id now receives zero counts.

## Step 12 — src/components/cases/CaseDetailView.tsx
**Why read this:** A thin frontend over a complex backend.
**What to look for:** Five hooks (`:26-30`), the all-statuses select (`:236-240`), the restricted checkbox shown to everyone (`:134-137`), and the audit trail (`:257-264`).
**What to trace:** Rendered by `src/app/cases/[caseId]/page.tsx:16`; calls `src/hooks/useCaseDetail.ts`.
**What a junior would likely miss:** None of the four mutations renders its error; only the initial load error is shown (`:52-55`). A rejected transition looks like nothing happened.
**Goal/Check:** Goal: surface server decisions. **Check:** render `transitionCase.error?.message` under the transition button; an illegal transition should now display "Cannot move a case from ... to ...".

## Step 13 — src/hooks/useCaseDetail.ts
**Why read this:** The client request map for case detail.
**What to look for:** The shared mutation factory (`:30-46`) and its two invalidations (`:40-43`).
**What to trace:** Used by `CaseDetailView.tsx`; calls the four detail sub-routes.
**What a junior would likely miss:** The list key `["cases"]` is a prefix of the detail key `["cases", id]`, so invalidating `["cases"]` alone would already refetch both; the second call is redundant but harmless.
**Goal/Check:** Goal: confirm the prefix rule. **Check:** remove the second `invalidateQueries` call, add a note, and confirm the detail view still refreshes.

## Step 14 — prisma/schema.prisma
**Why read this:** Constraints that outlive any route.
**What to look for:** `Case.owningTeamId` and its index (`:105`, `:122`), `Session.tokenHash @unique` (`:84`), `Escalation.triggeredByDeadlineId @unique` (`:179`), `AuditLog` `SetNull` relations (`:204-205`).
**What to trace:** Every repository via `src/lib/db.ts:8-16`.
**What a junior would likely miss:** Enum values with no writer (`MET`, `WAIVED`, `ACKNOWLEDGED`, `RESOLVED` for escalations) describe features that do not exist yet.
**Goal/Check:** Goal: list unreachable states. **Check:** grep `src/` for each enum value and mark which ones are only ever *read*.
</content>
