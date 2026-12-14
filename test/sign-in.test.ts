import { signInOptions } from "../src/retailers/sign-in";

const storage = (items: Record<string, string>) => ({ getItem: (k: string) => items[k] ?? null });

describe("signInOptions", () => {
  it("needs nothing for Walmart", () => {
    expect(signInOptions("walmart", storage({}))).toEqual([]);
  });

  it("offers Sam's stored token as-is, then with a Bearer prefix", () => {
    expect(signInOptions("samsclub", storage({ authToken: "tok" }))).toEqual(["tok", "Bearer tok"]);
  });

  it("doesn't double a Bearer prefix that's already there", () => {
    expect(signInOptions("samsclub", storage({ authToken: "Bearer tok" }))).toEqual(["Bearer tok"]);
  });

  it("explains a missing Sam's sign-in", () => {
    expect(() => signInOptions("samsclub", storage({}))).toThrow(/Sam's Club sign-in wasn't found on the page/);
  });
});
