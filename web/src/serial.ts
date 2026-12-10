// One public read in flight at a time. A slow provider's read is never abandoned for a newer one:
// a timer tick while it runs is skipped, and an explicit request (after a transaction) runs right
// after it. So a read slower than the refresh interval still lands and is shown.
export class SerialRead<T> {
  private inFlight = false;
  private queued = false;
  private gen = 0;
  constructor(private read: () => Promise<T>, private onOk: (v: T) => void, private onError: (e: unknown) => void) {}
  get busy() { return this.inFlight; }
  /** Start a read unless one is running; `again` queues one to run after the current read. */
  async run(again = false): Promise<void> {
    if (this.inFlight) { if (again) this.queued = true; return; }
    this.inFlight = true;
    const gen = this.gen;
    try {
      const v = await this.read();
      if (gen === this.gen) this.onOk(v);
    } catch (e) { if (gen === this.gen) this.onError(e); }
    finally {
      if (gen === this.gen) {
        this.inFlight = false;
        if (this.queued) { this.queued = false; void this.run(); }
      }
    }
  }
  /** Drop results of any read still running (unmount or a new runtime). */
  stop() { this.gen++; this.inFlight = false; this.queued = false; }
}
