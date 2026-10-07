# Auth And Permissions

This document follows identity from the login form to the database filter, naming the exact lines where each decision is made.

## 1. Login

1. `src/components/auth/LoginForm.tsx:33-43`: posts `{ email, password }` to `/api/auth/login`; on success invalidates `["session"]` and pushes `/cases`. The form pre-fills `maya.manager@corp.local` / `ChangeMe123!` (`:30-31`) and lists every seeded credential on screen (`:19-25`).
2. `src/app/api/auth/login/route.ts:17-27`: `request.json()`, `parseOrThrow(loginSchema, body)`, `loginUser(input)`, `created(session)` (201).
3. `src/lib/validation/authSchemas.ts:13-16`: `email` must be an email; `password` at least 8 characters.
4. `src/services/authService.ts:19-53`, `loginUser()`:
   - `findUserByEmail(input.email)` (`:20`; `src/repositories/userRepository.ts:13-19`) does an exact, case-sensitive match. `Admin@corp.local` will not find `admin@corp.local`.
   - Unknown email → `AuthenticationError("Invalid email or password.")` (`:22-24`).
   - `verifyPassword` (bcrypt compare, `src/lib/auth/password.ts:7-9`) → same message on mismatch (`:26-30`).
   - Creates a 32-byte random token (`src/lib/auth/session.ts:23-25`), stores only its SHA-256 hash with a 7-day expiry (`authService.ts:33-40`), then sets the raw token as the cookie (`:42`).
   - Returns `{ user: { id, email, name, role, teamId } }` (`:44-52`).
5. Cookie: `case_mgmt_session` (`session.ts:17`), `httpOnly`, `sameSite: "lax"`, `secure` in production, `expires` = session expiry (`:31-41`).

The identical error message is good, but the *timing* differs: an unknown email returns immediately, while a known email pays for a bcrypt compare at cost 12 (`password.ts:4`). Response time therefore still reveals which emails exist.

## 2. Every later request

- `withAuth(handler)` (`src/lib/middleware/withAuth.ts:32-43`) calls `getSessionActor()` (`:34`). A `null` actor returns `401 { error: { message: "Authentication is required." } }` immediately (`:36-39`), so the handler body never runs.
- `getSessionActor()` (`src/lib/auth/session.ts:54-64`) reads the cookie via `next/headers` (not from the `request` argument), hashes it, and calls `findSessionByToken()`.
- `findSessionByToken()` (`src/repositories/sessionRepository.ts:20-42`) loads the session with its user by hash. A missing or expired session returns `null` (`:30-32`). Otherwise it returns a narrow `AuthenticatedActor` `{ id, email, name, role, teamId }` (`:35-41`), built from the **current** user row, so a role or team change applies on the next request.

Expired sessions are never deleted; they are only ignored. There is no sliding expiry, no session-per-user cap, and no "log out everywhere".

## 3. Logout

`POST /api/auth/logout` (`src/app/api/auth/logout/route.ts:15-22`) calls `clearSessionCookie()` (`session.ts:43-52`), which deletes the matching `Session` row by hash (`sessionRepository.ts:44-50`) and then the cookie, returning 204. The route is not wrapped in `withAuth`; calling it without a cookie is a harmless no-op.

## 4. Permission matrix

`permissionMap` (`src/lib/auth/permissions.ts:29-80`) and `visibilityMap` (`:82-88`):

| Role | Permissions | Visibility |
|---|---|---|
| `ADMIN` (`:30-43`) | all 12 | `all` |
| `OPERATIONS_MANAGER` (`:44-57`) | all 12 | `all` |
| `TEAM_LEAD` (`:58-70`) | all except `admin:run-escalation` | `team` |
| `CASE_WORKER` (`:71-78`) | `case:create`, `case:view`, `case:update`, `note:create`, `attachment:create`, `deadline:manage` | `team` |
| `AUDITOR` (`:79`) | `case:view`, `note:view:restricted`, `report:view` | `all` |

`ensurePermission()` (`src/lib/auth/authorize.ts:32-36`) throws `AuthorizationError` (status 403, `:23-30`). Services call it as their first line, for example `caseService.ts:114`, `:123`, `:143`, `:213`, `:277`, `:320`, `:360`, `:402`, `reportService.ts:15`, `escalationService.ts:24`, `referenceDataService.ts:16`, `:27`.

Two permissions are granted but never required: `case:assign` and `escalation:manage`. As a result a `CASE_WORKER`, who lacks `case:assign`, can still assign a case by sending `assignedToId` to `POST /api/cases` or `PATCH /api/cases/[caseId]`; the only check is that the assignee is on the owning team (`caseService.ts:76-91`).

## 5. Visibility scope

`buildCaseAccessWhere(actor)` (`src/lib/auth/authorize.ts:42-58`):

- Scope `all` → `{}` (`:45-47`).
- Scope `team` with no `teamId` → throws 403 (`:49-52`). This fails closed: a team-scoped user with no team sees nothing rather than everything.
- Otherwise → `{ owningTeamId: actor.teamId }` (`:55-57`).

Where it is used:

- Lists: `buildCaseListWhere()` (`src/services/caseService.ts:93-111`) → `listCases()` (`src/repositories/caseRepository.ts:171-180`).
- Single case: `getCaseForActor()` (`caseService.ts:65-74`) → `findCaseById(caseId, accessWhere)` (`caseRepository.ts:182-190`). An out-of-scope id yields 404, not 403, so callers cannot probe for existence.
- Reports: `getScopedQueueSummary()` (`src/services/reportService.ts:14-23`).

**The scope is not authoritative in two places.** In `buildCaseListWhere` the access filter is spread first and the client's `owningTeamId` second (`caseService.ts:96-100`); in `getScopedQueueSummary` the base scope is spread first and `input.teamId` second (`reportService.ts:19-22`). Both write the same `owningTeamId` key, so the client value replaces the scope. The fix is to spread client filters first and the access scope last, or to reject a filter that differs from the actor's team.

## 6. Mutation rules

- `assertActorCanMutateTeam(actor, teamId)` (`caseService.ts:55-63`): `ADMIN` and `OPERATIONS_MANAGER` pass; everyone else must be on `teamId`. `AUDITOR` never reaches it because every mutating service checks a permission auditors lack first.
- `updateCase` checks the **current** owning team (`:217`) and blocks `CASE_WORKER` from changing teams (`:219-221`). A `TEAM_LEAD` may move a case to any team.
- `assertAssignableUser(teamId, assignedToId)` (`:76-91`) requires the assignee to belong to the owning team. In `updateCase` it runs only when `assignedToId` is in the body (`:223`); moving a case to another team without reassigning leaves the old assignee in place, breaking the "assignee is on the owning team" rule.

## 7. Restricted notes

- Read side: `serializeCaseDetail()` filters out `isRestricted` notes unless `canViewRestrictedNotes(actor)` (`caseService.ts:47-53`; `authorize.ts:60-62`).
- Write side: `addCaseNote` rejects `isRestricted: true` from roles without `note:view:restricted` (`caseService.ts:281-283`). `CASE_WORKER` is the only note-creating role without it.
- Side channel: escalation comments are stored as restricted notes (`:443-450`) **and** as `metadata.comment` on the `case.transitioned` audit row (`:436-440`). Audit rows are returned unfiltered (`caseRepository.ts:150-164`).

## Senior-review findings

1. Client filters override team scope in lists and reports (section 5). Highest priority: it is a cross-team read for any team-scoped user who learns another team's id.
2. Restricted escalation comments readable via `auditLogs[].metadata` (section 7).
3. Login timing reveals account existence; email lookup is case-sensitive (section 1).
4. `case:assign` is unenforced (section 4).
5. No session cleanup (section 2). The `Session` table grows by one row per login forever; `@@index([userId])` (`prisma/schema.prisma:91`) exists, but nothing uses it for cleanup or listing.

## Exercises

1. **Goal:** see revocation take effect. **Check:** sign in as `liam.lead@corp.local`, then change that user's `role` to `CASE_WORKER` in the database. The next `POST /api/admin/escalation-sweeps` still returns 403 (lead never had it), but `POST /api/cases/<id>/transition` now returns 403 as well, without signing out.
2. **Goal:** measure the timing gap. **Check:** time 10 logins with an unknown email and 10 with `admin@corp.local` plus a wrong password. Record the median of each; the known-email median should be noticeably larger (bcrypt cost 12). Then fix by calling `verifyPassword` against a fixed dummy hash when the user is missing.
3. **Goal:** close the scope override. **Check:** change `caseService.ts:96-100` so `...accessWhere` is spread last. Re-run exercise 2 from `docs/architecture/README.md`; the response must now be `{ "items": [] }`. Add a unit test that passes `owningTeamId: "other"` for a `CASE_WORKER` and asserts the repository received `owningTeamId: "team_billing"`.
4. **Goal:** enforce assignment permission. **Check:** add `ensurePermission(actor, "case:assign")` when `input.assignedToId` is present in `createCase` and `updateCase`. A `CASE_WORKER` posting a case with `assignedToId` must then get 403 and no `Case` row.
</content>
