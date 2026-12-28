// The talk that the pi agent kept in this browser, for the agent that apps have now (src/features/from-pi).
const textOf = (content) => (typeof content === "string" ? content : (content ?? []).filter((one) => one.type === "text").map((one) => one.text).join(""));

function asChat({ role, content, toolCallId, stopReason }) {
  if (role === "toolResult") return [{ role: "tool", tool_call_id: toolCallId, content: textOf(content) }];
  const text = textOf(content);
  if (role !== "assistant") return [{ role, content: text }];
  const calls = stopReason === "error" || stopReason === "aborted" ? [] : content.filter((part) => part.type === "toolCall");
  if (!text && !calls.length) return [];
  return [
    {
      role,
      content: text || null,
      ...(calls.length && { tool_calls: calls.map(({ id, name, arguments: args }) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } })) }),
    },
  ];
}

/** Gives any other talk back as it is. Only pi kept its notes in a list of their own, each with the number of messages before it. */
export function fromPi(talk) {
  if (!talk?.notes) return talk;
  const { messages, notes, busy } = talk,
    notesAt = (is) => notes.filter((one) => is(one.at)).map(({ content }) => ({ role: "note", content }));
  return { messages: [...messages.flatMap((message, i) => [...notesAt((at) => at === i), ...asChat(message)]), ...notesAt((at) => at >= messages.length)], busy };
}
