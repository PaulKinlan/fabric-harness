// A model that follows a script: the first message that names a script picks it, and each answer is the next line of it.
import { WorkerEntrypoint } from "cloudflare:workers";
export class Model extends WorkerEntrypoint {
  async run(_model, { messages }) {
    const from = messages.findLastIndex((one) => one.role === "user"),
      text = messages[from].content,
      script = /```script\n([\s\S]*?)```/.exec(typeof text === "string" ? text : "")?.[1],
      steps = script ? JSON.parse(script) : [`You said: ${text}`],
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
