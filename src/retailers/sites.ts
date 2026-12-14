/**
 * Built-in request settings per site, captured 2026-12-11. The extension learns fresher values
 * by watching the site's own requests when you visit the orders page; these are only the fallback.
 */
import type { Retailer } from "../core/types";

export type QueryName = "purchaseHistory" | "getOrder";

export interface QueryConfig {
  /** Persisted-query path, e.g. /orchestra/cph/graphql/PurchaseHistoryV3/<hash>. */
  path: string;
  /** The variables the site itself sends; we only change the cursor or order id. */
  variables: Record<string, unknown>;
}

export interface SiteConfig {
  origin: string;
  headers: Record<string, string>;
  queries: Record<QueryName, QueryConfig>;
}

const eligible = (sams: boolean) => ({
  isEbtEligible: sams,
  isLotOnOdpEnable: !sams,
  isSolutranEligible: false,
  enable3pReshop: !sams,
  enableTeenAccounts: false,
  enableAgenticBanner: !sams,
});

const historyVariables = (sams: boolean, limit: number) => ({
  input: {
    cursor: "",
    search: "",
    filterIds: [],
    limit,
    type: null,
    minTimestamp: null,
    maxTimestamp: null,
    ...(sams ? {} : { filters: { minTimestamp: null, maxTimestamp: null, filterIds: [] }, isStrictSearch: false, searchItemIdentifierId: "" }),
    enabledFeatures: [],
    eligibleFeatures: { ...eligible(sams), enablePhFiltersEnhancement: !sams, isBnbEligible: sams, isWcpAccEligible: sams },
  },
  platform: "WEB",
  enableIsWcpOrder: sams,
  enableWcpPhaseOrder: sams,
  enableReturnStatusTracker: false,
});

const orderVariables = (sams: boolean) => ({
  orderId: "",
  orderIsInStore: false,
  enableIsWcpOrder: sams,
  enableWcpPhaseOrder: sams,
  enableUniquePaymentIdentifier: false,
  enabledFeatures: sams ? ["csc", "SUPPORTS-EBT", "SUPPORTS-BNB", "SUPPORTS-ACC"] : ["csc", "csat-northstar-v1"],
  enableSignOnDelivery: !sams,
  enableVolumePricing: false,
  enableCancelFix: false,
  enableGroupBannerMessages: !sams,
  eligibleFeatures: { ...eligible(sams), isEbtEligible: false, isLmdReturnsBarcodeDisabled: !sams, enableReportSeller: false },
});

export const SITES: Record<Retailer, SiteConfig> = {
  walmart: {
    origin: "https://www.walmart.com",
    headers: { "x-o-bu": "WALMART-US", "tenant-id": "elh9ie", "x-o-mart": "B2C", "x-o-platform": "rweb", wm_mp: "true" },
    queries: {
      purchaseHistory: {
        path: "/orchestra/cph/graphql/PurchaseHistoryV3/375c87a7adcdf7b108f405505fcd714a11ca7357fee8b82190568c0bc7d2b527",
        variables: historyVariables(false, 5),
      },
      getOrder: {
        path: "/orchestra/orders/graphql/getOrder/4dd5a959e8398f727c46aac6bc4c461d2ca27d0ec8eac372ba21652f7526f4c8",
        variables: orderVariables(false),
      },
    },
  },
  samsclub: {
    origin: "https://www.samsclub.com",
    headers: { "x-o-bu": "SAMS-US", "tenant-id": "gj9b60", "x-o-mart": "B2C", "x-o-platform": "rweb", wm_mp: "true" },
    queries: {
      purchaseHistory: {
        path: "/orchestra/cph/graphql/PurchaseHistoryV3/8b5daee146fae4fe37c6abeee7ba468dd4f5f0f47664b4d62851a4be29a552c0",
        variables: historyVariables(true, 10),
      },
      getOrder: {
        path: "/orchestra/cph/graphql/getOrder/4dd5a959e8398f727c46aac6bc4c461d2ca27d0ec8eac372ba21652f7526f4c8",
        variables: orderVariables(true),
      },
    },
  },
};
