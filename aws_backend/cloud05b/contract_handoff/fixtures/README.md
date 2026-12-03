Fixtures are synthetic and derived from the existing full.json test fixture and current builders.
The valid Cloud envelope passes exporter.contracts.validate_cloud_event and Draft 2020-12.
Invalid expected outcomes: digest mismatch, ID/generation/cursor relation, missing field, unknown field, duplicate JSON key.
ACK examples show implemented emitted fields/status values. ack-invalid-response.json is a shape example only: it demonstrates the invalid response branch and is not an assertion that the matching Cloud fixture is invalid to the current code.
ACK has no formal JSON Schema. conflict is a response to an existing event_id with a different stored digest; the ACK echoes the request digest.
