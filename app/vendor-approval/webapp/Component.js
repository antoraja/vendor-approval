sap.ui.define([
  "sap/ui/core/UIComponent",
  "sap/ui/Device"
], function (UIComponent, Device) {
  "use strict";

  return UIComponent.extend("saudi.vendor.approval.Component", {
    metadata: {
      manifest: "json"
    },

    init: function () {
      UIComponent.prototype.init.apply(this, arguments);
      this.getRootControl().addStyleClass(Device.support.touch ? "sapUiSizeCozy" : "sapUiSizeCompact");
    }
  });
});
