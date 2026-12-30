// The site's model, in tests. It follows a script.
import { WorkerEntrypoint } from "cloudflare:workers";
import { answerTo } from "./script.js";
export class Model extends WorkerEntrypoint {
  async models() {
    const price = (input, output) => [{ unit: "per M input tokens", price: input }, { unit: "per M output tokens", price: output }],
      about = (tools, price) => [{ property_id: "function_calling", value: String(tools) }, ...(price ? [{ property_id: "price", value: price }] : [])];
    return [
      { name: "@cf/deepseek-ai/deepseek-v4.1-flash-1214", created_at: "2026-12-14 12:00:00", properties: about(true, price(0.3, 1.2)) },
      { name: "@cf/deepseek-ai/deepseek-v4.2-flash-0110", created_at: "2027-01-10 12:00:00", properties: about(true, price(100, 100)) },
      { name: "@cf/test/other-shape", created_at: "2026-01-01 12:00:00", properties: about(true, price(1, 1)) },
      { name: "@cf/test/no-tools", created_at: "2026-01-01 12:00:00", properties: about(false, price(1, 1)) },
      { name: "@cf/test/no-price", created_at: "2026-01-01 12:00:00", properties: about(true) },
    ];
  }
  async run(model, { messages, audio }) {
    if (audio) return { text: "Make it blue.", segments: [{ start: 1.2, end: 2, text: " Make it blue." }] };
    if (model === "@cf/test/other-shape") return new Blob(['data: {"response":"ready"}\n\n', "data: [DONE]\n\n"]).stream();
    const asked = messages.at(-1).content === "Which model?" ? [{ role: "user", content: `I am ${model}` }] : messages;
    return new Blob([...answerTo(asked).map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`), "data: [DONE]\n\n"]).stream();
  }
}
/** The site's mail, in tests. It goes to the log. */
export class Mail extends WorkerEntrypoint {
  async send(mail) {
    console.log(`MAIL ${JSON.stringify(mail)}`);
  }
}
export default { fetch: () => new Response("A scripted model") };
