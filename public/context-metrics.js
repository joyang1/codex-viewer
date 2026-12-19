const size = (value) => (JSON.stringify(value) ?? '').length;

export function measureContextRecord(record, itemSizes = new Map()) {
  const sent = record.body.input ?? record.body.messages;
  // Shared history can include large data URLs. Count each item's encoding
  // once per inspection, preserving the original array punctuation exactly.
  let inputSize = 2 + Math.max(0, record.linked.length - 1);
  for (const { value } of record.linked) {
    if (!itemSizes.has(value)) itemSizes.set(value, JSON.stringify(value)?.length ?? 4);
    inputSize += itemSizes.get(value);
  }
  return {
    unit: 'serialized-json-utf16-code-units',
    sent_input_items: Array.isArray(sent) ? sent.length : sent == null ? 0 : 1,
    wire_request_characters: size(record.body),
    context_input_items: record.linked.length,
    context_input_characters: inputSize,
    reference_chain_resolved: record.snapshotIssues.length === 0
  };
}
