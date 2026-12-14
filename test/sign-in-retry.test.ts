import { describe, expect, it, vi } from "vitest";
import { isSignInError, SignedOutError, withSignInRetry } from "../src/retailers/sign-in-retry";

describe("isSignInError", () => {
  it("recognizes a refused order history", () => {
    expect(isSignInError(new Error("order history came back empty (UNAUTHENTICATED)"))).toBe(true);
  });
  it("recognizes a missing sign-in on the page", () => {
    expect(isSignInError(new Error("Sam's Club sign-in wasn't found on the page"))).toBe(true);
  });
  it("leaves other failures alone", () => {
    expect(isSignInError(new Error("Walmart is limiting requests (HTTP 429)"))).toBe(false);
    expect(isSignInError("order history came back empty (no error given)")).toBe(false);
  });
});

describe("withSignInRetry", () => {
  it("returns the first result without refreshing", async () => {
    const refresh = vi.fn();
    await expect(withSignInRetry(async () => "ok", refresh)).resolves.toBe("ok");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("refreshes the page once and tries again after a sign-in failure", async () => {
    const attempt = vi
      .fn()
      .mockRejectedValueOnce(new Error("order history came back empty (UNAUTHENTICATED)"))
      .mockResolvedValueOnce("ok");
    const refresh = vi.fn(async () => undefined);
    await expect(withSignInRetry(attempt, refresh)).resolves.toBe("ok");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("reports signed out when the refreshed page is still refused", async () => {
    const refused = new Error("order history came back empty (UNAUTHENTICATED)");
    const attempt = vi.fn().mockRejectedValue(refused);
    const refresh = vi.fn(async () => undefined);
    const failure = withSignInRetry(attempt, refresh);
    await expect(failure).rejects.toBeInstanceOf(SignedOutError);
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("does not refresh for other failures", async () => {
    const refresh = vi.fn();
    const limited = new Error("Walmart is limiting requests (HTTP 429)");
    await expect(withSignInRetry(async () => Promise.reject(limited), refresh)).rejects.toBe(limited);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("passes on a different failure from the second try unchanged", async () => {
    const limited = new Error("Walmart is limiting requests (HTTP 429)");
    const attempt = vi
      .fn()
      .mockRejectedValueOnce(new Error("order history came back empty (UNAUTHENTICATED)"))
      .mockRejectedValueOnce(limited);
    await expect(withSignInRetry(attempt, async () => undefined)).rejects.toBe(limited);
  });
});
