# Worked change

Before, caseService built requesterEmail and sourceSystem with input.field || undefined. After the change it uses input.field === undefined ? undefined : input.field || null. Consider a case storing old@example.com and legacy. A form submits both fields as empty strings to clear them. Before the patch, the repository receives undefined and Prisma omits both columns; after the patch, it receives null and clears them. A title-only update still receives undefined for both, so existing values remain untouched.

This is a narrow payload fix. It does not convert arbitrary whitespace to null because trimming policy belongs to validation and could change user data semantics. It also does not alter the audit metadata, transaction wrapper, or response DTO. The first runtime case captures the exact data object sent to the real service repository import. The second protects partial-update behavior, and the third ensures visibility failure remains a zero-write path.

Read the exact pre-change file at astraupskill/snapshots/src-services-caseService.ts.before. During review, ask whether the expression distinguishes key absence from a present empty value. That question is more useful than merely checking the final serialized response.
