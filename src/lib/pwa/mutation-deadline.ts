/**
 * One-attempt timeout for a financial or operational POST. This helper NEVER
 * retries: aborting the client cannot prove the server did not commit.
 */
export class MutationOutcomeUnknownError extends Error {
  constructor() {
    super(
      "The request timed out after being sent. Its result is unknown; reconcile before retrying."
    );
    this.name = "MutationOutcomeUnknownError";
  }
}

export async function fetchMutationWithDeadline(
  input: RequestInfo | URL,
  init: RequestInit,
  milliseconds = 15_000
): Promise<Response> {
  if (!(milliseconds >= 1000 && milliseconds <= 60_000))
    throw new Error("Invalid mutation deadline");
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new MutationOutcomeUnknownError());
    }, milliseconds);
  });
  try {
    return await Promise.race([fetch(input, { ...init, signal: controller.signal }), deadline]);
  } catch (error) {
    if (controller.signal.aborted) throw new MutationOutcomeUnknownError();
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
