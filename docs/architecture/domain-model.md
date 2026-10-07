# Domain Model

Schema: `prisma/schema.prisma` (208 lines, 9 models, 5 enums, PostgreSQL).

```mermaid
erDiagram
  Team ||--o{ User : has_members
  Team ||--o{ Case : owns
  User ||--o{ Session : authenticates
  User ||--o{ Case : creates
  User ||--o{ Case : assigned_to
  Case ||--o{ CaseNote : contains
  Case ||--o{ Attachment : contains
  Case ||--o{ Deadline : tracks
  Case ||--o{ Escalation : raises
  Case ||--o{ AuditLog : records
  User ||--o{ CaseNote : writes
  User ||--o{ Attachment : uploads
  User ||--o{ Deadline : creates
  User ||--o{ Escalation : raises
  User ||--o{ AuditLog : acts
  Deadline o|--|| Escalation : triggers
```

## Entities and ownership

| Model | Schema lines | Written by | Read by |
|---|---|---|---|
| `Team` | `:49-58` | seed only (`prisma/seed.ts:7-23`) | `referenceDataService.getTeamOptions()` |
| `User` | `:60-80` | seed only (`seed.ts:27-83`) | `authService.loginUser()`, `findUserById()` |
| `Session` | `:82-92` | `authService.loginUser()` via `createSession()` | `findSessionByToken()` on every request |
| `Case` | `:94-124` | `caseService.createCase/updateCase/transitionCase`, `escalationService` | list, detail, reports |
| `CaseNote` | `:126-138` | `caseService.addCaseNote()`, `transitionCase()` (comment) | case detail |
| `Attachment` | `:140-154` | `caseService.addCaseAttachment()` (metadata only) | case detail |
| `Deadline` | `:156-172` | `caseService.addCaseDeadline()`, `escalationService` (marks `MISSED`) | detail, list (`take: 1`), reports, sweep |
| `Escalation` | `:174-192` | `escalationService.runEscalationSweep()` only | detail, list (unresolved), reports, `transitionCase` |
| `AuditLog` | `:194-208` | every service write via `createAuditLog()` | case detail (newest 20) |

There is no API to create teams or users, change roles, acknowledge or resolve escalations, or update deadlines manually. Those are all seed-time or not-yet-built operations.

## Key columns

- `Case.owningTeamId` (`:105`, required) is the visibility key used by `buildCaseAccessWhere()` (`src/lib/auth/authorize.ts:55-57`). Indexed with status as `@@index([owningTeamId, status])` (`:122`), which matches both the team-scoped list filter and the report `groupBy` by status.
- `Case.caseNumber` (`:96`, `@unique`) is generated as `CAS-<UTC year>-<first 8 hex chars of a UUID, upper-cased>` (`src/services/caseService.ts:149`). Eight hex characters is 32 bits; a collision throws Prisma `P2002`, which `handleRouteError` reports as a generic 500 (`src/lib/http/handle-route-error.ts:28-37`).
- `Case.severity` (`:101`) is a plain `Int`; the 1-5 range lives only in Zod (`src/lib/validation/caseSchemas.ts:20`).
- `Case.closedAt` (`:108`) is set only by `transitionCase` when moving to `CLOSED` and reset to `null` on every other transition (`caseService.ts:427`).
- `User.teamId` (`:66`) is optional; team-scoped roles without a team are rejected by `buildCaseAccessWhere` (`authorize.ts:49-52`).
- `Session.tokenHash` (`:84`, `@unique`) stores SHA-256 of the cookie value, never the raw token (`src/lib/auth/session.ts:19-21`).
- `CaseNote.isRestricted` (`:131`) drives read filtering in `serializeCaseDetail` (`caseService.ts:51`).
- `Escalation.triggeredByDeadlineId` (`:179`, `@unique`) guarantees at most one escalation per deadline at the database level.
- `AuditLog.caseId` and `actorId` use `onDelete: SetNull` (`:204-205`), so audit rows survive deletion of their case or actor. `metadata` is a required `Json` (`:201`).

## Enums and who moves them

| Enum | Values | Moved by |
|---|---|---|
| `UserRole` (`:10-16`) | 5 roles | nothing at runtime |
| `CaseStatus` (`:18-27`) | 8 states | `transitionCase` (validated by `caseWorkflow.ts:13-22`) and the escalation sweep (not validated) |
| `CasePriority` (`:29-34`) | 4 levels | create/update |
| `DeadlineStatus` (`:36-41`) | `OPEN`, `MET`, `MISSED`, `WAIVED` | only `MISSED` is ever written (`src/services/escalationService.ts:39-42`) |
| `EscalationStatus` (`:43-47`) | `OPEN`, `ACKNOWLEDGED`, `RESOLVED` | only the default `OPEN` is ever written |

`MET`, `WAIVED`, `ACKNOWLEDGED` and `RESOLVED` are unreachable through the code in this clone. Because `transitionCase` blocks `CLOSED` while any escalation is not `RESOLVED` (`caseService.ts:416-422`), an escalated case cannot be closed.

## Relationship notes

- Team ownership drives visibility; assignment is constrained to the owning team at write time (`caseService.ts:76-91`) but not re-checked when the team changes without a new assignee (`:215`, `:223`).
- Restricted notes are children of `Case` like any other note; the restriction is applied after the scoped case load.
- The one-to-one `Deadline` ↔ `Escalation` link (`:168`, `:179`, `:189`) is what lets `findOverdueDeadlinesWithoutEscalation()` filter with `escalation: { is: null }` (`src/repositories/caseRepository.ts:292-294`). Re-running the sweep sequentially does not duplicate escalations. Running two sweeps concurrently makes the second insert fail on the unique constraint, and because the sweep loop has no per-item `try/catch` (`escalationService.ts:29-65`), the second request ends in a 500 after whatever it had already committed.
- Deletes cascade from `Case` to notes, attachments, deadlines and escalations (`:134`, `:150`, `:166`, `:186`), but no code deletes cases.

## Seed data you can rely on

- Teams `OPS`, `BILL`, `RISK` (`seed.ts:7-23`).
- Users, all with password `ChangeMe123!` (`:25`): admin (OPS), ops manager (OPS), team lead (BILL), case worker (BILL), auditor (RISK) (`:27-83`).
- One case `CAS-2026-SEED0001`, `IN_PROGRESS`, owned by Billing, assigned to the case worker (`:87-105`).
- Two notes on it, the manager's marked restricted (`:107-123`).
- One deadline due 24 hours after seeding (`:125-135`). Run the sweep a day later and it becomes the first escalation.
- Every upsert uses `update: {}`, so re-seeding never resets data you changed.

## Exercises

1. **Goal:** find unreachable enum values. **Check:** grep `src/` for each `DeadlineStatus` and `EscalationStatus` value. Only `OPEN` (as a query filter), `MISSED` and the string `"RESOLVED"` used in filters should appear; none of `MET`, `WAIVED`, `ACKNOWLEDGED` appear in a write.
2. **Goal:** reproduce the closing dead end. **Check:** set the seed deadline's `dueAt` to the past, run the sweep as `admin@corp.local`, then transition the case `ESCALATED → RESOLVED` (allowed) and `RESOLVED → CLOSED`. Expect 422 "Resolve open escalations before closing the case." with no way to resolve the escalation through the API.
3. **Goal:** design the missing escalation endpoint. **Check:** write the route path, Zod schema, permission (`escalation:manage` is already in the matrix), audit action name, and the two status edges (`OPEN → ACKNOWLEDGED`, `ACKNOWLEDGED → RESOLVED`) you would allow.
</content>
