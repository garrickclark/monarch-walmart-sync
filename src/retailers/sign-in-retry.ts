/**
 * The sites' pages keep a short-lived sign-in that they renew each time they load. A page left open goes stale,
 * so a refused capture gets one page reload and one more try before we conclude the person is signed out.
 */

/** Thrown when the page is still refused after a reload: only signing in again (by the person) can fix it. */
export class SignedOutError extends Error {
  constructor(cause: unknown) {
    super("signed out", { cause });
    this.name = "SignedOutError";
  }
}

export function isSignInError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.message.includes("UNAUTHENTICATED") || error.message.includes("sign-in wasn't found");
}

export async function withSignInRetry<T>(attempt: () => Promise<T>, refresh: () => Promise<void>): Promise<T> {
  try {
    return await attempt();
  } catch (first) {
    if (!isSignInError(first)) throw first;
  }
  await refresh();
  try {
    return await attempt();
  } catch (second) {
    throw isSignInError(second) ? new SignedOutError(second) : second;
  }
}
