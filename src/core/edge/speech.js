// Speech to text with the browser's own recognition. Some browsers, such as Chrome, send the sound to their maker for that.
const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
export const canSpeak = Boolean(Recognition);
// On Android, one long session gives the same words again and again. Short ones, one after another, don't.
const SHORT = /Android/i.test(navigator.userAgent);
const PROBLEMS = {
  "not-allowed": "The microphone is blocked here. Allow it in the browser's settings for this site",
  "service-not-allowed": "This browser doesn't allow speech recognition here",
  "audio-capture": "No microphone was found",
  network: "Speech recognition needs a network connection",
  "language-not-supported": "This browser can't recognise your language",
};

/** Whether it can listen while a video is recorded. On a phone, only one of them gets the microphone. */
export const canSpeakAlongside = canSpeak && !/Android|iPhone|iPad/i.test(navigator.userAgent) && !(navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));

/** `sound` is a track to listen to in place of the microphone, where the browser can do that. Listens until stop() or a silence. `heard(text)` gets all that was said so far, and `ended(problem)` comes once, at the end. With `steady`, a silence doesn't end it. */
export function listen({ sound, steady, heard, ended }) {
  let said = "",
    now,
    stopped = false,
    over = false;
  const end = (problem) => {
    if (over) return;
    over = true;
    ended(problem);
  };
  const join = (...parts) => parts.map((part) => part.trim()).filter(Boolean).join(" ");
  function start() {
    let here = "",
      failed = false,
      problem;
    now = new Recognition();
    now.lang = navigator.language;
    now.continuous = !SHORT;
    now.interimResults = true;
    now.onresult = ({ results }) => {
      if (over) return;
      here = join(...[...results].map(([best]) => best.transcript));
      heard(join(said, here));
    };
    now.onerror = ({ error }) => ((failed = error !== "no-speech"), (problem = PROBLEMS[error]));
    now.onend = () => {
      said = join(said, here);
      if (stopped || failed || (!here && !steady)) return end(problem);
      start();
    };
    try {
      if (sound) now.start(sound);
      else now.start();
    } catch (error) {
      end(error.message);
    }
  }
  start();
  return {
    /** Takes in the last words first. */
    stop: () => ((stopped = true), now.stop()),
    /** Ends at once. Nothing more is heard. */
    cancel() {
      stopped = true;
      end();
      now.abort();
    },
  };
}
