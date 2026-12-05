/**
 * Bounded, single-flight lane for authoritative GET snapshots only.
 * Never pass a checkout, payment, kitchen command or other mutation here.
 */
export class SnapshotReadLane {
  private generation = 0;
  private active: { controller: AbortController; promise: Promise<void> } | null = null;

  async read(work: (signal: AbortSignal) => Promise<void>, afterCurrent = false): Promise<void> {
    const generation = this.generation;
    const previous = this.active;
    if (previous) {
      if (!afterCurrent) return previous.promise;
      // A post-command read must not be satisfied by a pre-command snapshot.
      await previous.promise.catch(() => undefined);
      if (generation !== this.generation) throw new Error("Snapshot read cancelled");
      if (this.active) return this.active.promise;
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12_000);
    const aborted = new Promise<void>((_, reject) => {
      controller.signal.addEventListener(
        "abort",
        () => reject(new Error("Snapshot read cancelled or timed out")),
        { once: true }
      );
    });
    const promise = Promise.race([
      aborted,
      Promise.resolve().then(() => {
        if (controller.signal.aborted) throw new Error("Snapshot read cancelled");
        return work(controller.signal);
      }),
    ]).finally(() => {
      clearTimeout(timeout);
      if (this.active?.controller === controller) this.active = null;
    });
    this.active = { controller, promise };
    return promise;
  }

  cancel() {
    this.generation++;
    const current = this.active;
    this.active = null;
    current?.controller.abort();
  }
}
