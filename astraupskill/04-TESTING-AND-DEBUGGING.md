# Testing and debugging

Run node --experimental-vm-modules --test tests/runtime-case-clearable-fields.test.mjs from the staged zz9 root. The test uses tests/helpers/load-typescript.mjs to execute the actual TypeScript service. Stubs supply Prisma enums, auth functions, scoped lookup, transaction execution, update repository, audit logger, workflow helpers, and user lookup. The update stub records the data object, so assertions distinguish null, undefined, and replacement values.

A useful debugging sequence is to inspect property presence rather than only its printed value: Object.hasOwn(data, requesterEmail) and data.requesterEmail === null. If a clear test fails with undefined, the service still collapses empty input. If the title-only test fails with null, the ternary is checking truthiness instead of key presence. If the hidden-case test records a write, the scope lookup or transaction placement moved. If module loading fails, inspect the explicit stub map before changing production imports.

The three passing cases exercise the service branch and write ordering. They do not run Zod, Prisma, route parsing, or a live database. A complementary integration test should verify null persistence and that the HTTP handler forwards empty input unchanged.
