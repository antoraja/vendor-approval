sap.ui.define([
  "sap/ui/core/mvc/Controller",
  "sap/ui/model/json/JSONModel",
  "sap/m/MessageToast",
  "sap/m/MessageBox",
  "sap/ui/core/Fragment",
  "saudi/vendor/approval/model/formatter"
], function (Controller, JSONModel, MessageToast, MessageBox, Fragment, formatter) {
  "use strict";

  const EMPTY_DETAIL = {
    approvableId: "",
    vendorName: "",
    attachmentCount: 0,
    hasMismatch: false,
    fields: []
  };

  return Controller.extend("saudi.vendor.approval.controller.App", {

    formatter: formatter,

    onInit: function () {
      this.getView().setModel(new JSONModel({
        layout: "OneColumn",
        busy: false
      }), "view");

      this.getView().setModel(new JSONModel(Object.assign({}, EMPTY_DETAIL)), "detail");

      this._pDialog = null;
    },

    /**
     * The list is bound live to the OData V4 service (/approval/PendingApprovals).
     * Comparing documents and submitting a decision are both bound OData
     * actions, but since compareDocuments returns a nested complex type
     * (ComparisonResult, not a queryable entity), we call them directly
     * over fetch() the same way CAP's own action-invocation convention
     * works — POST .../ApprovalService.<action> — and keep the result in a
     * plain JSONModel ("detail") that the comparison table binds to. This
     * keeps the request/response shape simple and predictable while still
     * using genuine SAPUI5/Fiori controls for the whole UI.
     */
    onSelectApproval: function (oEvent) {
      const oItem = oEvent.getParameter("listItem");
      const oContext = oItem && oItem.getBindingContext();
      if (!oContext) {
        return;
      }
      const sApprovableId = oContext.getProperty("approvableId");
      const sVendorName = oContext.getProperty("vendorName");
      this._loadComparison(sApprovableId, sVendorName);
    },

    _loadComparison: async function (sApprovableId, sVendorNameFallback) {
      const oViewModel = this.getView().getModel("view");
      const oDetailModel = this.getView().getModel("detail");

      oViewModel.setProperty("/busy", true);
      oViewModel.setProperty("/layout", "TwoColumnsMidExpanded");

      try {
        const sUrl = `/approval/PendingApprovals('${encodeURIComponent(sApprovableId)}')/ApprovalService.compareDocuments`;
        const oResponse = await fetch(sUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}"
        });
        if (!oResponse.ok) {
          throw new Error(`Request failed with status ${oResponse.status}`);
        }
        const oResult = await oResponse.json();
        oDetailModel.setData(oResult);
      } catch (oError) {
        MessageBox.error(`Could not load the comparison for this vendor.\n${oError.message}`);
        oDetailModel.setData(Object.assign({}, EMPTY_DETAIL, {
          approvableId: sApprovableId,
          vendorName: sVendorNameFallback
        }));
      } finally {
        oViewModel.setProperty("/busy", false);
      }
    },

    onCloseDetail: function () {
      this.getView().getModel("view").setProperty("/layout", "OneColumn");
      this.getView().getModel("detail").setData(Object.assign({}, EMPTY_DETAIL));
      const oList = this.byId("approvalsList");
      if (oList) {
        oList.removeSelections(true);
      }
    },

    onApprove: function () {
      this._openDecisionDialog("Approve");
    },

    onDeny: function () {
      this._openDecisionDialog("Deny");
    },

    onRequestInfo: function () {
      this._openDecisionDialog("DenyWithResubmit");
    },

    _openDecisionDialog: function (sDecision) {
      if (!this._pDialog) {
        this._pDialog = Fragment.load({
          id: this.getView().getId(),
          name: "saudi.vendor.approval.fragment.DecisionDialog",
          controller: this
        }).then((oDialog) => {
          this.getView().addDependent(oDialog);
          return oDialog;
        });
      }
      this._pDialog.then((oDialog) => {
        oDialog.setModel(new JSONModel({ decision: sDecision, comment: "" }), "dialog");
        oDialog.open();
      });
    },

    onDialogSubmit: function () {
      this._pDialog.then(async (oDialog) => {
        const oDialogModel = oDialog.getModel("dialog");
        const sComment = (oDialogModel.getProperty("/comment") || "").trim();
        if (!sComment) {
          MessageToast.show(this._text("msgCommentRequired"));
          return;
        }
        const sDecision = oDialogModel.getProperty("/decision");
        const sApprovableId = this.getView().getModel("detail").getProperty("/approvableId");

        oDialog.setBusy(true);
        try {
          const sUrl = `/approval/PendingApprovals('${encodeURIComponent(sApprovableId)}')/ApprovalService.submitDecision`;
          const oResponse = await fetch(sUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ decision: sDecision, comment: sComment })
          });
          if (!oResponse.ok) {
            const sBody = await oResponse.text();
            throw new Error(sBody || `Request failed with status ${oResponse.status}`);
          }

          oDialog.close();
          MessageToast.show(this._text("msgDecisionSubmitted"));

          const oList = this.byId("approvalsList");
          const oListBinding = oList && oList.getBinding("items");
          if (oListBinding) {
            oListBinding.refresh();
          }
          this.onCloseDetail();
        } catch (oError) {
          MessageBox.error(`Could not submit the decision.\n${oError.message}`);
        } finally {
          oDialog.setBusy(false);
        }
      });
    },

    onDialogCancel: function () {
      this._pDialog.then((oDialog) => oDialog.close());
    },

    _text: function (sKey) {
      return this.getView().getModel("i18n").getResourceBundle().getText(sKey);
    }
  });
});
