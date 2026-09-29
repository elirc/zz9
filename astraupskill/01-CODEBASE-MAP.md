# Codebase map

The update path starts at case routes and reaches src/services/caseService.ts. updateCase calls ensurePermission, retrieves a case through findCaseById using buildCaseAccessWhere, checks team mutation authority, validates assignment, then starts db.$transaction. Inside the transaction it calls updateCaseRecord and createAuditLog; the returned record is serialized with restricted-note filtering.

The field contract is split across two files. src/lib/validation/caseSchemas.ts defines requesterEmail and sourceSystem as optional strings or the literal empty string. prisma/schema.prisma declares both database columns nullable. That combination gives the service three meanings: key omitted means retain, nonempty string means replace, and empty string means clear. The old || undefined collapsed the latter two meanings.

The repository updateCaseRecord passes its data to client.case.update, so the service must produce the right update input before the transaction starts. The runtime fixture records that input and separately makes scoped lookup return null, proving visibility refusal happens before writes. Follow the links while reading; they are the source of each claim in this chapter.
