// The chat on the page. Delete this file and the chat is gone. /_fabric/edit always has one.
import { makeChat } from "../chat.js";

export function apply(ctx, agent) {
  ctx.effect(() => {
    const chat = makeChat(agent.api.root, { onSend: (text) => agent.send(text), onStop: () => agent.stop(), inBar: agent.api.about.safe });
    agent.chat = chat;
    const show = () => chat.show(agent.messages, { busy: agent.busy, live: agent.live });
    show();
    agent.showChat = show;
    return () => chat.remove();
  });
  ctx.on("talk/changed", () => agent.showChat());
}
