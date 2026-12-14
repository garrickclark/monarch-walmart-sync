import { describeRequest } from "../src/retailers/diagnose";

describe("describeRequest", () => {
  it("keeps method, path shape, status and header names, never values, IDs or query strings", () => {
    const entry = describeRequest({
      url: "https://www.samsclub.com/orchestra/cph/graphql/PurchaseHistoryV3/8b5daee146fae4fe37c6abeee7ba468dd4f5f0f47664b4d62851a4be29a552c0?variables=%7B%22cursor%22%3A%22abc%22%7D",
      method: "GET",
      statusCode: 200,
      requestHeaders: [
        { name: "Cookie", value: "session=secret" },
        { name: "authorization", value: "Bearer secret" },
        { name: "x-o-bu", value: "SAMS-US" },
      ],
    });
    expect(entry).toEqual({
      host: "www.samsclub.com",
      method: "GET",
      path: "/orchestra/cph/graphql/PurchaseHistoryV3/<hash>",
      status: 200,
      headerNames: ["authorization", "cookie", "x-o-bu"],
    });
    expect(JSON.stringify(entry)).not.toContain("secret");
  });

  it("masks order numbers and other long numbers in paths", () => {
    expect(
      describeRequest({ url: "https://www.samsclub.com/api/orders/800000000000123/details", method: "POST", statusCode: 401 }).path,
    ).toBe("/api/orders/<n>/details");
  });
});
