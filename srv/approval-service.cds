using { saudi.vendor.approval as db } from '../db/schema';

/**
 * ApprovalService is what the CAPM app (or Postman, or any client) talks to.
 * It never calls Ariba directly from the UI — everything goes through this
 * service so credentials, OAuth tokens, and comparison logic stay server-side.
 */
service ApprovalService @(path: '/approval') {

  @readonly
  @Common.Label: 'Pending Saudi vendor approvals'
  entity PendingApprovals as projection on db.PendingApprovals actions {

    /**
     * Downloads the questionnaire attachments for this approvable, runs them
     * through Document AI, pulls the declared questionnaire field values from
     * the Supplier Data API, and returns a side-by-side comparison.
     */
    action compareDocuments() returns db.ComparisonResult;

    /**
     * Approve, Deny, or DenyWithResubmit — mirrors the actions the External
     * Approval API supports for Supplier Management approval tasks.
     */
    action submitDecision(
      decision : String enum { Approve; Deny; DenyWithResubmit; },
      comment  : String
    ) returns String;
  };
}
