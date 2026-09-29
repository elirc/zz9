# Trace lab

Trace an admin updating case case-1, which stores old@example.com and legacy.

| phase | input or observation | service value | side effect |
| permission | actor has case:update | allowed | no write |
| scoped read | case is visible | existing record | no write |
| payload | email and source are empty | null and null | update receives clear values |
| audit | mutation succeeds | input metadata | one audit call |
| response | repository returns record | filtered detail | serialized result |

Now trace a title-only request. The service sends undefined for both optional fields; Prisma ignores those properties and keeps the old nullable columns. Trace a hidden id next: scoped lookup returns null, the service throws before transaction, and update and audit counters remain zero.

Lab exercise: instrument the repository double to record Object.keys(data) and each value. Predict whether keys exist for omitted fields, then verify. Next make findCaseById return a restricted note and compare serialization; that is a separate visibility concern from nullable updates. Evidence is at evidence/crud-b08-astra-runtime.log, which confirms the three core branches.
