const size = value => (JSON.stringify(value) ?? '').length;

export function measureContextRecord(record) {
  const sent = record.body.input ?? record.body.messages;
  return {
    unit: 'serialized-json-utf16-code-units',
    sent_input_items: Array.isArray(sent) ? sent.length : sent == null ? 0 : 1,
    wire_request_characters: size(record.body),
    context_input_items: record.linked.length,
    context_input_characters: size(record.linked.map(entry => entry.value)),
    reference_chain_resolved: record.snapshotIssues.length === 0,
  };
}
