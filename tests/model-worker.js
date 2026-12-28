// A model that follows a script: the first message that names a script picks it, and each answer is the next line of it.
import { WorkerEntrypoint } from "cloudflare:workers";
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
  async run(model, { messages }) {
    if (model === "@cf/test/other-shape") return new Blob(['data: {"response":"ready"}\n\n', "data: [DONE]\n\n"]).stream();
    const from = messages.findLastIndex((one) => one.role === "user"),
      text = messages[from].content,
      script = /```script\n([\s\S]*?)```/.exec(typeof text === "string" ? text : "")?.[1],
      steps = text === "Which model?" ? [model] : script ? JSON.parse(script) : [`You said: ${text}`],
      step = steps[messages.slice(from).filter((one) => one.role === "assistant").length] ?? "Done.";
    const chunk = (delta, finish_reason = null) => `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
    const calls = typeof step === "string" ? null : [step].flat();
    const lines = calls
      ? [...calls.map(({ name, ...args }, index) => chunk({ tool_calls: [{ index, id: `call-${from}-${index}-${crypto.randomUUID().slice(0, 8)}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] })), chunk({}, "tool_calls")]
      : [...step.split(/(?<= )/).map((content) => chunk({ content })), chunk({}, "stop")];
    // "Take 1000 tokens" makes an answer that long, for the count of the cost.
    lines.push(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 50 }, completion_tokens: Number(/^Take (\d+) tokens/.exec(text)?.[1] ?? 10) } })}\n\n`);
    return new Blob([...lines, "data: [DONE]\n\n"]).stream();
  }
}
export default { fetch: () => new Response("A scripted model") };
