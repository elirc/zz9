# Practice

1. State table, 2 points. For each input {}, { requesterEmail: '' }, and { requesterEmail: 'a@b.test' }, write the repository value and stored result when the old value is old@example.com.
2. Source system, 2 points. Repeat the table for sourceSystem, whose empty value is also schema-valid. Explain why the fields share a mapping but may have different UI labels.
3. Boundary, 2 points. Replace the repository double with one that rejects undefined keys. Which test exposes an accidental always-null implementation?
4. Authorization, 2 points. Make findCaseById return null and assert no update or audit call. Explain why checking permissions after lookup changes the observable boundary.
5. Review, 2 points. Propose a whitespace policy for a single space and identify whether it belongs in schema, handler, or service. Cite the existing files first.

Answers must show the exact payload shape, not only a final database value. Run the production-source test after each change. Keep limits visible: a passing VM fixture does not prove route parsing, database persistence, or concurrent update behavior. Notice that empty requesterEmail is accepted by the current schema while malformed nonempty email is rejected before this service.
