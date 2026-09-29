# Concepts: omitted versus null

Partial update APIs need a tri-state model. Undefined means the caller did not supply a field, so the update should leave the stored value alone. A nonempty string is a replacement. Null means the caller intentionally removed the value from a nullable column. An empty form field is often the transport representation of that third state, but Prisma does not infer it from undefined.

In the source, requesterEmail: input.requesterEmail || undefined turned both an empty string and an omitted property into undefined. The schema made this subtle because z.string().email().optional().or(z.literal("")) intentionally permits empty input. The fix checks for undefined first and otherwise converts empty input to null, applying the same rule to sourceSystem. A reviewer should preserve this distinction when adding another nullable editable field.

The change does not weaken tenant or team boundaries. getCaseForActor still performs the scoped lookup, ensurePermission still runs first, and assertActorCanMutateTeam still guards mutation. The runtime tests use doubles and cannot establish middleware or database configuration. They do prove that a missing scoped record never reaches updateCaseRecord.
