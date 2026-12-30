// Counts, for a day, what one visitor or everyone together has done. There is one for each thing that is counted, by name.
import { WithParts } from "./parts.js";

export const dayOf = (time) => new Date(time).toISOString().slice(0, 10);

export class Meter extends WithParts {
  static has = WithParts.parts();
  constructor(ctx, env) {
    super(ctx, env);
    this.makeTables();
  }
  async today() {
    const day = dayOf(Date.now());
    if (this.kept?.day !== day) {
      const saved = await this.ctx.storage.get("day");
      this.kept = saved?.day === day ? saved : { day, counts: {} };
    }
    return this.kept;
  }
  /** `names` is [[name, most, by = 1], ...]. Counts them all, or none when one is full. `by` can hold an amount in advance, and a negative one takes it back. */
  async take(names) {
    const kept = await this.today();
    for (const [name, most, by = 1] of names) if ((kept.counts[name] ?? 0) + by > most) return { full: name };
    for (const [name, , by = 1] of names) kept.counts[name] = (kept.counts[name] ?? 0) + by;
    await this.ctx.storage.put("day", kept);
    return { counts: kept.counts };
  }
}
