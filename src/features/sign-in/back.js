// The address of one of the server's own pages that signing in comes back to, or null. Only a path under /_fabric/, with letters, digits
// and the punctuation of a query in it. Nothing else: signing in must not become a way to send someone to another site.
const BACK = /^\/_fabric\/[\w/-]+(\?[\w=&%:./-]*)?$/;
export const backTo = (value) => BACK.exec(String(value ?? ""))?.[0] ?? null;
