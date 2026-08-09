namespace saudi.vendor.approval;

/**
 * PendingApprovals is a "virtual" entity: it is never persisted in a local
 * database table. Every row is fetched live from the Ariba External Approval
 * API (pendingApprovables) and enriched with country data from the Ariba
 * Supplier Data API. @cds.persistence.skip tells CAP not to generate or
 * expect a database table for it — all CRUD is handled by custom handlers
 * in srv/approval-service.js.
 */
entity PendingApprovals {
  key approvableId   : String(100);  // Ariba approvable / task id
      entityType     : String(60);   // e.g. SupplierRegistration, SupplierQualification
      entityId       : String(100);  // Ariba entity id behind the approvable
      smVendorId     : String(40);   // SM vendor id used by the Supplier Data API
      vendorName     : String(200);
      country        : String(2);    // ISO country code, filtered to "SA"
      questionnaireId: String(60);
      submittedAt    : DateTime;
      status         : String(30);
} annotate PendingApprovals with @cds.persistence.skip;

/** One extracted-vs-declared field comparison row. */
type FieldComparison {
  fieldKey           : String(80);
  label              : String(120);
  questionnaireValue : String(500);
  extractedValue     : String(500);
  match              : Boolean;
  confidence         : Decimal(5,2);  // OCR/extraction confidence, 0-100
  sourceAttachment   : String(200);
}

/** Result of comparing one vendor's questionnaire answers against the
 *  values a Document AI service extracted from the attached documents. */
type ComparisonResult {
  approvableId    : String(100);
  vendorName      : String(200);
  attachmentCount : Integer;
  fields          : many FieldComparison;
  hasMismatch     : Boolean;
  generatedAt     : DateTime;
}
