// A model that follows a script: the last message that has one picks it, and each answer is the next line of it.
// Gives the chunks of one answer, in the shape of Chat Completions.
export function answerTo(messages) {
  const from = messages.findLastIndex((one) => one.role === "user"),
    given = messages[from].content,
    // Pictures come as parts of their own.
    text = typeof given === "string" ? given : given.map((part) => (part.type === "image_url" ? `<${part.image_url.url.slice(0, 22)}>` : part.text)).join("\n"),
    script = /```script\n([\s\S]*?)```/.exec(typeof text === "string" ? text : "")?.[1],
    steps = script ? JSON.parse(script) : [`You said: ${text}`],
    step = steps[messages.slice(from).filter((one) => one.role === "assistant").length] ?? "Done.";
  const chunk = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] });
  const calls = typeof step === "string" ? null : [step].flat();
  return [
    ...(calls
      ? [...calls.map(({ name, ...args }, index) => chunk({ tool_calls: [{ index, id: `call-${from}-${index}-${crypto.randomUUID().slice(0, 8)}`, type: "function", function: { name, arguments: JSON.stringify(args) } }] })), chunk({}, "tool_calls")]
      : [...step.split(/(?<= )/).map((content) => chunk({ content })), chunk({}, "stop")]),
    // "Take 1000 tokens" makes an answer that long, for the count of the cost.
    { choices: [], usage: { prompt_tokens: 100, prompt_tokens_details: { cached_tokens: 50 }, completion_tokens: Number(/^Take (\d+) tokens/.exec(text)?.[1] ?? 10) } },
  ];
}
