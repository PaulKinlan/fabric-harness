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
    const day = dayOf(Date.now()),
      kept = await this.ctx.storage.get("day");
    return kept?.day === day ? kept : { day, counts: {} };
  }
  /** `names` is [[name, most, by = 1], ...]. Counts them all, or none when one is full. */
  async take(names) {
    const kept = await this.today();
    for (const [name, most] of names) if ((kept.counts[name] ?? 0) >= most) return { full: name };
    for (const [name, , by = 1] of names) kept.counts[name] = (kept.counts[name] ?? 0) + by;
    await this.ctx.storage.put("day", kept);
    return {};
  }
}
