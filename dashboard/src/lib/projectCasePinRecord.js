const fields = ['case_id', 'date_raw', 'decade', 'evidence_tier', 'confidence', 'description', 'description_en', 'evidence_type', 'source_family', 'contradictions_or_gaps']
const scalar = (value) => (typeof value === 'string' && !['{', '['].includes(value.trimStart()[0])) || (typeof value === 'number' && Number.isFinite(value))
export function projectCasePinRecord(record) {
  const output = {}
  if (!record || typeof record !== 'object' || Array.isArray(record)) return output
  for (const key of fields) {
    if (Object.hasOwn(record, key) && scalar(record[key])) output[key] = record[key]
  }
  const witness = Object.hasOwn(record, 'witness') ? record.witness : null
  if (witness && typeof witness === 'object' && !Array.isArray(witness)) {
    const projected = {}
    for (const key of ['class', 'count']) {
      if (Object.hasOwn(witness, key) && scalar(witness[key])) projected[key] = witness[key]
    }
    if (Object.keys(projected).length) output.witness = projected
  }
  return output
}
