# Verification

Executed command: node --experimental-vm-modules --test tests/runtime-case-clearable-fields.test.mjs

Result: 5/5 tests passed. The first executes the real updateCase service and verifies empty optional values become explicit nulls in the repository update payload. The second verifies an omitted optional field remains undefined during a title-only partial update. The third makes scoped lookup return no case and verifies the service rejects before any update write. TAP output is stored at astraupskill/evidence/crud-b08-astra-runtime.log.

The exact pre-change source is astraupskill/snapshots/src-services-caseService.ts.before. The project-local loader and test are included in the staged changed-file set. This harness supplies repository, transaction and audit adapters; the real authorization, workflow and errors execute; it does not execute Prisma, Zod, route parsing, HTTP middleware, or a live database. A follow-up integration check should confirm null persistence and request validation with the project’s normal test setup. The result is evidence for service payload semantics and refusal ordering, not full-stack coverage. Reviewers should rerun from the staged project directory so the relative helper import and source root resolve as delivered.

Additional assertions cover nonempty replacement, real auditor/foreign-team refusals, forwarding the real owningTeamId scope and filtering restricted notes for a CASE_WORKER. Scope arguments are checked, but database filtering itself is not executed.

## Astra execution evidence

The captured focused production-source suite executed 5 tests: all passed, zero failed and zero skipped. Read the [captured output](evidence/crud-b08-astra-runtime.log) and [exact command and limits](evidence/results.json). Earlier check records remain preserved in the workspace.
