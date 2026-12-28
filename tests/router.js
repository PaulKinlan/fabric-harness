// Stands in for llmchannel.dev's router.js, with only what src/core/edge/model.js uses. The "account" follows a script.
import { answerTo } from "./script.js";

export async function connect() {
  return {
    model: "Scripted account",
    get ready() {
      return localStorage.testAccount === "yes";
    },
    choose: async () => ((localStorage.testAccount = "yes"), true),
    lend: async () => ({}),
  };
}
export const fromPort = () => ({
  started: Promise.resolve(),
  chat: {
    completions: {
      async create({ messages }) {
        return (async function* () {
          yield* answerTo(messages);
        })();
      },
    },
  },
});
