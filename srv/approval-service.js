const cds = require('@sap/cds');
const AribaApprovalClient = require('./external/ariba-approval-client');
const AribaSupplierClient = require('./external/ariba-supplier-client');
const DocumentAIClient = require('./external/document-ai-client');
const { compareFields } = require('./lib/field-comparator');

// Only the entity types this process cares about — sourcing/contract
// approvals flowing through the same pendingApprovables endpoint are ignored.
const SLP_ENTITY_TYPES = ['SupplierRegistration', 'SupplierQualification'];
const SAUDI_COUNTRY_CODE = 'SA';

module.exports = cds.service.impl(async function () {
  const { PendingApprovals } = this.entities;

  const approvalClient = new AribaApprovalClient();
  const supplierClient = new AribaSupplierClient();
  const docAI = new DocumentAIClient();

  // PendingApprovals is @cds.persistence.skip — there's no database row
  // behind an approvableId, so bound actions (which only receive the entity
  // key + their own parameters, not sibling fields) need a way to look the
  // rest of the context back up. A short-lived in-memory cache, populated on
  // every READ and rebuilt on a miss, keeps this stateless enough for a
  // single-instance deployment. For multi-instance production deployments,
  // replace this with a shared cache (e.g. Redis) keyed by approvableId.
  const contextCache = new Map();

  // In MOCK_MODE (and, realistically, briefly even against the real Ariba
  // API right after an action) `getPendingApprovables` doesn't reflect a
  // just-submitted decision yet, since it's a static fixture / not
  // synchronously consistent. Tracking decided ids here keeps the list this
  // process serves accurate without needing that round trip — same
  // single-instance caveat as contextCache above.
  const decidedIds = new Set();

  async function loadSaudiApprovals() {
    const approvables = await approvalClient.getPendingApprovables({ entityTypes: SLP_ENTITY_TYPES });

    const enriched = await Promise.all(
      approvables
        .filter(item => !decidedIds.has(item.id))
        .map(async (item) => {
          const supplier = await supplierClient.getSupplierBySmVendorId(item.smVendorId);
          return { item, supplier };
        })
    );

    return enriched.filter(({ supplier }) => supplier?.country === SAUDI_COUNTRY_CODE);
  }

  async function resolveContext(approvableId) {
    if (contextCache.has(approvableId)) return contextCache.get(approvableId);
    // Cache miss (e.g. process restarted) — reload the list and try again.
    const saudiApprovals = await loadSaudiApprovals();
    for (const { item, supplier } of saudiApprovals) {
      contextCache.set(item.id, {
        entityType: item.entityType,
        entityId: item.entityId,
        smVendorId: item.smVendorId,
        vendorName: supplier.name,
        questionnaireId: item.questionnaireId
      });
    }
    if (!contextCache.has(approvableId)) {
      throw new Error(`Approvable ${approvableId} is no longer pending or is not a Saudi vendor task.`);
    }
    return contextCache.get(approvableId);
  }

  // ---- READ PendingApprovals: list pending Saudi vendor approvals -------
  this.on('READ', PendingApprovals, async () => {
    const saudiApprovals = await loadSaudiApprovals();

    return saudiApprovals.map(({ item, supplier }) => {
      contextCache.set(item.id, {
        entityType: item.entityType,
        entityId: item.entityId,
        smVendorId: item.smVendorId,
        vendorName: supplier.name,
        questionnaireId: item.questionnaireId
      });
      return {
        approvableId: item.id,
        entityType: item.entityType,
        entityId: item.entityId,
        smVendorId: item.smVendorId,
        vendorName: supplier.name,
        country: supplier.country,
        questionnaireId: item.questionnaireId,
        submittedAt: item.submittedAt,
        status: item.status
      };
    });
  });

  // Bound-action key predicates arrive as { approvableId: '...' } in some
  // CDS versions and as the raw string in others — normalize both.
  function keyFrom(req) {
    const key = req.params[0];
    return typeof key === 'object' && key !== null ? key.approvableId : key;
  }

  // ---- compareDocuments: OCR the attachments, diff vs questionnaire -----
  this.on('compareDocuments', PendingApprovals, async (req) => {
    const approvableId = keyFrom(req);
    const ctx = await resolveContext(approvableId);

    const [attachments, questionnaire] = await Promise.all([
      approvalClient.getAttachments(ctx.entityType, ctx.entityId),
      supplierClient.getQuestionnaireDetails(ctx.smVendorId, ctx.questionnaireId)
    ]);

    const { fields: extractedFields } = await docAI.extractFields(attachments);
    const comparison = compareFields(questionnaire.fields, extractedFields);

    return {
      approvableId,
      vendorName: ctx.vendorName,
      attachmentCount: attachments.length,
      fields: comparison,
      hasMismatch: comparison.some(f => !f.match),
      generatedAt: new Date().toISOString()
    };
  });

  // ---- submitDecision: Approve / Deny / DenyWithResubmit ----------------
  this.on('submitDecision', PendingApprovals, async (req) => {
    const approvableId = keyFrom(req);
    const { decision, comment } = req.data;

    if (!comment || !comment.trim()) {
      return req.reject(400, 'A comment is required for every approval decision.');
    }

    const ctx = await resolveContext(approvableId);
    await approvalClient.postAction(ctx.entityType, ctx.entityId, decision, comment);
    decidedIds.add(approvableId); // stop showing it as pending, even if the source list hasn't caught up yet
    contextCache.delete(approvableId); // it's no longer pending once actioned
    return `${decision} submitted for approvable ${approvableId}`;
  });
});
