import { learnFromRequest } from "../src/retailers/learn";

const vars = { orderId: "123", orderIsInStore: false, enabledFeatures: ["csc"] };
const url = (host: string, path: string, v: object) => `https://${host}${path}?variables=${encodeURIComponent(JSON.stringify(v))}`;

describe("learnFromRequest", () => {
  it("learns the query path, variables and site headers from the site's own request", () => {
    const learned = learnFromRequest(url("www.samsclub.com", "/orchestra/cph/graphql/getOrder/abc123", vars), [
      { name: "x-o-bu", value: "SAMS-US" },
      { name: "tenant-id", value: "zz9" },
      { name: "x-o-platform-version", value: "sams-1.2.3" },
      { name: "Cookie", value: "secret" },
      { name: "x-apollo-operation-name", value: "getOrder" },
    ]);
    expect(learned).toEqual({
      retailer: "samsclub",
      query: "getOrder",
      config: { path: "/orchestra/cph/graphql/getOrder/abc123", variables: vars },
      headers: { "x-o-bu": "SAMS-US", "tenant-id": "zz9", "x-o-platform-version": "sams-1.2.3" },
    });
  });

  it("recognizes the order history query on walmart.com", () => {
    const learned = learnFromRequest(url("www.walmart.com", "/orchestra/cph/graphql/PurchaseHistoryV3/f00", { input: {} }), []);
    expect(learned).toMatchObject({ retailer: "walmart", query: "purchaseHistory", config: { path: "/orchestra/cph/graphql/PurchaseHistoryV3/f00" } });
  });

  it.each([
    "https://www.walmart.com/orchestra/cph/graphql/ItemHistory/abc?variables=%7B%7D",
    "https://www.example.com/orchestra/cph/graphql/getOrder/abc?variables=%7B%7D",
    "https://www.walmart.com/orchestra/cph/graphql/getOrder/abc",
  ])("ignores unrelated or incomplete requests: %s", (u) => {
    expect(learnFromRequest(u, [])).toBeNull();
  });
});

describe("sign-in privacy", () => {
  it("is never kept by the settings learner", () => {
    const learned = learnFromRequest(url("www.samsclub.com", "/orchestra/cph/graphql/getOrder/abc", vars), [
      { name: "authorization", value: "Bearer tok123" },
    ]);
    expect(JSON.stringify(learned)).not.toContain("tok123");
  });
});
