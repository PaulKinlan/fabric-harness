// A Durable Object that features add to (features.js).
import { DurableObject } from "cloudflare:workers";

export class WithParts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
  }
  /** Each kind of object has its own. */
  static parts = () => ({ tables: [], states: [], listeners: [] });

  makeTables(own = "") {
    for (const tables of [own, ...this.constructor.has.tables]) if (tables) this.sql.exec(tables);
  }
  stateOf(given) {
    return Object.assign({}, ...this.constructor.has.states.map((state) => state.call(this, given)));
  }
  /** Lets features know that something happened: those with `on: { [name](what) {} }` for this object. Gives what they say to it. */
  tell(name, what) {
    return this.constructor.has.listeners.map((on) => on[name]?.call(this, what));
  }
}
