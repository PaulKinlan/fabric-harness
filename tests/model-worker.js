// The site's model, in tests. It follows a script.
import { WorkerEntrypoint } from "cloudflare:workers";
import { answerTo } from "./script.js";
export class Model extends WorkerEntrypoint {
  async run(_model, { messages }) {
    return new Blob([...answerTo(messages).map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`), "data: [DONE]\n\n"]).stream();
  }
}
export default { fetch: () => new Response("A scripted model") };
