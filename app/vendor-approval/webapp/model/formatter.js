sap.ui.define([], function () {
  "use strict";

  return {
    /** "2026-08-04T09:12:00Z" -> "Aug 4, 2026" */
    formatDate: function (sIsoDate) {
      if (!sIsoDate) {
        return "";
      }
      const oDate = new Date(sIsoDate);
      if (isNaN(oDate.getTime())) {
        return sIsoDate;
      }
      return oDate.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "2-digit" });
    },

    matchState: function (bMatch) {
      return bMatch ? "Success" : "Error";
    },

    matchIcon: function (bMatch) {
      return bMatch ? "sap-icon://accept" : "sap-icon://alert";
    },

    matchText: function (bMatch) {
      return bMatch ? "Match" : "Needs review";
    },

    /** OCR/extraction confidence 0-100 -> ObjectNumber state */
    confidenceState: function (fConfidence) {
      const n = Number(fConfidence) || 0;
      if (n >= 90) {
        return "Success";
      }
      if (n >= 70) {
        return "Warning";
      }
      return "Error";
    },

    mismatchStripType: function (bHasMismatch) {
      return bHasMismatch ? "Warning" : "Success";
    }
  };
});
