// Connects pi's loop to the model. pi asks for a stream of its own events, and the model answers in the shape of Chat Completions.
import { createAssistantMessageEventStream } from "/_fabric/lib/pi.js";

const usage = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } });
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).filter((one) => one.type === "text").map((one) => one.text).join(""));

/** pi's messages, as Chat Completions has them. The chat draws these too. */
export function asChat(messages) {
  return messages.flatMap((one) => {
    if (one.role === "toolResult") return [{ role: "tool", tool_call_id: one.toolCallId, content: textOf(one.content) }];
    if (one.role !== "assistant") return [{ role: one.role, content: textOf(one.content) }];
    const failed = one.stopReason === "error" || one.stopReason === "aborted",
      calls = failed ? [] : one.content.filter((part) => part.type === "toolCall"),
      text = textOf(one.content);
    if (!text && !calls.length) return [];
    return [
      {
        role: "assistant",
        content: text || null,
        ...(calls.length && { tool_calls: calls.map(({ id, name, arguments: args }) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } })) }),
      },
    ];
  });
}

/** now() gives { system, tools }, as they are when the model is asked. */
export const makeStream = (api, now) => (model, context, { signal } = {}) => {
  const stream = createAssistantMessageEventStream(),
    message = { role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id, usage: usage(), stopReason: "stop", timestamp: Date.now() };
  (async () => {
    const calls = [];
    let text = null,
      reason = null;
    try {
      stream.push({ type: "start", partial: message });
      const { system, tools: all } = now(),
        messages = [{ role: "system", content: system }, ...asChat(context.messages).filter((one) => one.role !== "system")];
      const tools = all.map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } }));
      for await (const { choices, usage: spent } of api.ask({ messages, tools }, { signal })) {
        if (spent) Object.assign(message.usage, { input: spent.prompt_tokens ?? 0, output: spent.completion_tokens ?? 0, totalTokens: spent.total_tokens ?? 0 });
        const choice = choices?.[0];
        if (!choice) continue;
        reason = choice.finish_reason ?? reason;
        const more = choice.delta?.content;
        if (more) {
          if (!text) {
            message.content.push((text = { type: "text", text: "" }));
            stream.push({ type: "text_start", contentIndex: message.content.indexOf(text), partial: message });
          }
          text.text += more;
          stream.push({ type: "text_delta", contentIndex: message.content.indexOf(text), delta: more, partial: message });
        }
        for (const part of choice.delta?.tool_calls ?? []) {
          const call = (calls[part.index ?? 0] ??= { id: "", name: "", text: "" });
          call.id ||= part.id ?? "";
          call.name += part.function?.name ?? "";
          call.text += part.function?.arguments ?? "";
        }
      }
      if (text) stream.push({ type: "text_end", contentIndex: message.content.indexOf(text), content: text.text, partial: message });
      for (const [i, call] of calls.filter(Boolean).entries()) {
        let args;
        try {
          args = JSON.parse(call.text || "{}");
        } catch {
          // The tool then says what went wrong, and the model tries again.
          args = { unreadable: reason === "length" ? "Your answer was cut off before the call was complete. Write the file in smaller pieces" : "The arguments aren't JSON" };
        }
        const made = { type: "toolCall", id: call.id || `call-${Date.now()}-${i}`, name: call.name, arguments: args };
        message.content.push(made);
        const contentIndex = message.content.length - 1;
        stream.push({ type: "toolcall_start", contentIndex, partial: message });
        stream.push({ type: "toolcall_end", contentIndex, toolCall: made, partial: message });
      }
      message.stopReason = calls.length ? "toolUse" : reason === "length" ? "length" : "stop";
      stream.push({ type: "done", reason: message.stopReason, message });
    } catch (error) {
      message.stopReason = signal?.aborted ? "aborted" : "error";
      message.errorMessage = signal?.aborted ? "Stopped" : error.message;
      stream.push({ type: "error", reason: message.stopReason, error: message });
    }
    stream.end();
  })();
  return stream;
};
