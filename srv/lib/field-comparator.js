/**
 * Compares the supplier's declared questionnaire answers against the values
 * Document AI extracted from their attachments, and produces the row set the
 * CAPM app displays for the approver to review.
 *
 * Matching is intentionally forgiving (case/whitespace/punctuation-insensitive)
 * since OCR output and manually-typed questionnaire answers rarely line up
 * byte-for-byte even when they mean the same thing.
 */
function normalize(value) {
  if (value === null || value === undefined) return '';
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/[\s\-_.,]/g, '');
}

function fieldsMatch(a, b) {
  const na = normalize(a);
  const nb = normalize(b);
  if (!na || !nb) return false;
  return na === nb;
}

/**
 * @param questionnaireFields [{ fieldKey, label, value }]
 * @param extractedFields     [{ fieldKey, label, value, confidence, sourceAttachment }]
 * @returns FieldComparison[]
 */
function compareFields(questionnaireFields = [], extractedFields = []) {
  const extractedByKey = new Map(extractedFields.map(f => [f.fieldKey, f]));
  const rows = [];

  for (const qField of questionnaireFields) {
    const extracted = extractedByKey.get(qField.fieldKey);
    rows.push({
      fieldKey: qField.fieldKey,
      label: qField.label,
      questionnaireValue: qField.value ?? '',
      extractedValue: extracted?.value ?? '',
      match: extracted ? fieldsMatch(qField.value, extracted.value) : false,
      confidence: extracted?.confidence ?? 0,
      sourceAttachment: extracted?.sourceAttachment ?? ''
    });
    if (extracted) extractedByKey.delete(qField.fieldKey);
  }

  // Any extracted fields that don't correspond to a known questionnaire
  // field still get surfaced — they're often the most useful catch (e.g. an
  // expiry date on the certificate that isn't asked on the form at all).
  for (const extra of extractedByKey.values()) {
    rows.push({
      fieldKey: extra.fieldKey,
      label: extra.label,
      questionnaireValue: '',
      extractedValue: extra.value ?? '',
      match: false,
      confidence: extra.confidence ?? 0,
      sourceAttachment: extra.sourceAttachment ?? ''
    });
  }

  return rows;
}

module.exports = { compareFields, fieldsMatch, normalize };
