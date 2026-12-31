// Videos: recording one from the screen or a camera, and what is taken out of one for the agent. The site's model looks at pictures and
// reads text, so a video goes along as a picture for each second and the words that are said in it.
import { SECONDS, SHEETS, TILES } from "../shared/attached.js";
import { AT_A_TIME, RATE, wavHead } from "../shared/sound.js";
import { base64Of } from "./picture.js";

const MOMENT = 1024, // Pixels for the longer side of one moment. The model still reads small text at this size.
  WEIGHT = 130_000, // Bytes for one still. There can be 23, and they go along with each step of the agent.
  SOUND = { most: 60_000_000, minutes: 10, together: 2 }; // The browser unpacks all of a file's sound at once, so a very large file goes without.
const KINDS = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
const media = navigator.mediaDevices;
export const canFilm = Boolean(window.MediaRecorder && media?.getUserMedia);
/** Not on a phone, so far. */
export const canShare = Boolean(canFilm && media.getDisplayMedia);
export const isVideo = (type) => /^video\//.test(type);

const PROBLEMS = {
  screen: { NotAllowedError: "Nothing was shared, so nothing was recorded", AbortError: "Nothing was shared, so nothing was recorded", NotFoundError: "There is nothing here to share" },
  camera: { NotAllowedError: "The camera is blocked here. Allow it in the browser's settings for this site", NotFoundError: "No camera was found", NotReadableError: "Another program is using the camera. Close it, and try again" },
};
const problemOf = (error, what) => new Error(PROBLEMS[what][error.name] ?? "This browser couldn't start the recording", { cause: error });

/** Starts to record the "screen" or the "camera", once the person agrees. `passed(seconds)` comes as it goes on. `ended` comes once, with { problem }, or { file, silent, full }: `full` when it
 * stopped because it can't be longer. `most` is in bytes. Gives { stream, silent, stop }. */
export async function record(what, { most, passed, ended }) {
  const tracks = [],
    parts = [],
    end = () => tracks.forEach((track) => track.stop()),
    kind = KINDS.find((one) => MediaRecorder.isTypeSupported(one));
  let shown, recorder;
  try {
    if (what === "screen") {
      shown = await media.getDisplayMedia({ video: { frameRate: 10, width: { max: 1920 } }, audio: false, selfBrowserSurface: "include" });
      tracks.push(...shown.getTracks());
      const sound = await media.getUserMedia({ audio: true }).catch(() => null); // Without a microphone it has no sound.
      tracks.push(...(sound?.getTracks() ?? []));
    } else {
      const video = { facingMode: "environment", width: { ideal: 1280 } };
      shown = await media.getUserMedia({ video, audio: true }).catch((error) => (error.name === "NotFoundError" ? media.getUserMedia({ video }) : Promise.reject(error)));
      tracks.push(...shown.getTracks());
    }
    recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: kind, videoBitsPerSecond: 480_000, audioBitsPerSecond: 32_000 });
    recorder.start(1000);
  } catch (error) {
    end(); // Or the camera stays on.
    throw problemOf(error, what);
  }
  const began = Date.now(),
    silent = !tracks.some((track) => track.kind === "audio");
  let size = 0,
    full = false,
    timer,
    failed;
  const stop = () => recorder.state !== "inactive" && recorder.stop();
  const over = new Promise((done) => {
    recorder.ondataavailable = ({ data }) => {
      parts.push(data);
      size += data.size;
      if (size > most * 0.93) (full = true), stop(); // Another second still has to fit.
    };
    recorder.onerror = () => ((failed = "The recording stopped by itself. Try it again"), stop());
    recorder.onstop = () => {
      clearInterval(timer);
      end();
      const type = (recorder.mimeType || kind).split(";")[0];
      ended(failed || !size ? { problem: failed ?? "Nothing was recorded" } : { file: new File(parts, `${what}.${type === "video/mp4" ? "mp4" : "webm"}`, { type }), silent, full });
      done();
    };
    // Such as with the browser's own button to stop sharing.
    for (const track of shown.getVideoTracks()) track.addEventListener("ended", stop);
    timer = setInterval(() => {
      const seconds = (Date.now() - began) / 1000;
      passed(seconds);
      if (seconds >= SECONDS) (full = true), stop();
    }, 250);
  });
  return { stream: shown, silent, stop: () => (stop(), over) };
}

function heard(target, name, ms = 8000) {
  const off = new AbortController(),
    { signal } = off;
  return new Promise((yes, no) => {
    const timer = setTimeout(() => no(new Error("The video took too long to open")), ms);
    signal.addEventListener("abort", () => clearTimeout(timer));
    target.addEventListener(name, yes, { signal });
    target.addEventListener("error", () => no(new Error("This browser can't open that video. Try it as an MP4")), { signal });
  }).finally(() => off.abort());
}

const jpegOf = (canvas, quality) => new Promise((yes) => canvas.toBlob(yes, "image/jpeg", quality));
const canvasOf = (width, height) => {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  return [canvas, canvas.getContext("2d", { willReadFrequently: true })];
};

/** A video's moments: { seconds, small, stills: [{ at: [second, ...], data }] }. There is one for each second, or fewer when it is long, without those that look
 * like the one before. Models take about 30 pictures at a time, so each still has up to four moments, with the second in the corner. `small` is one to show. */
export async function stillsOf(file, { passed = () => {}, signal } = {}) {
  const video = Object.assign(document.createElement("video"), { muted: true, playsInline: true, preload: "auto" }),
    loaded = heard(video, "loadeddata", 20_000);
  video.src = URL.createObjectURL(file);
  try {
    await loaded;
    const to = async (at) => {
      const there = heard(video, "seeked");
      video.currentTime = at;
      await there;
    };
    // What a browser recorded may not say how long it is, until someone goes to its end.
    if (!Number.isFinite(video.duration) || video.duration === 0) await to(1e7);
    const seconds = Number.isFinite(video.duration) ? video.duration : video.currentTime,
      { videoWidth, videoHeight } = video;
    if (!videoWidth) throw new Error("That video has no picture");
    const count = Math.min(SHEETS * TILES, Math.max(1, Math.ceil(seconds))),
      scale = Math.min(1, MOMENT / Math.max(videoWidth, videoHeight)),
      width = Math.round(videoWidth * scale),
      height = Math.round(videoHeight * scale),
      across = width > height ? 2 : 4,
      [little, onLittle] = canvasOf(240, 135),
      [canvas, on] = canvasOf(width * across, (height * TILES) / across), // One for all stills.
      qualities = [0.7, 0.5, 0.35, 0.2],
      stills = [];
    let small,
      before,
      shown = [];
    const finish = async () => {
      // A quality that was too good for one is too good for the next, so it isn't tried again.
      let blob = await jpegOf(canvas, qualities[0]);
      while (blob.size > WEIGHT && qualities.length > 1) blob = await jpegOf(canvas, (qualities.shift(), qualities[0]));
      stills.push({ at: shown, data: await base64Of(blob) });
      shown = [];
    };
    for (let i = 0; i < count; i++) {
      const at = Math.min((i * seconds) / count + 0.5, seconds * ((i + 0.5) / count));
      signal?.throwIfAborted();
      passed(i + 1, count);
      await to(at);
      onLittle.drawImage(video, 0, 0, 240, 135);
      const now = onLittle.getImageData(0, 0, 240, 135).data;
      if (before && !now.some((value, n) => Math.abs(value - before[n]) > 14)) continue;
      before = now;
      if (!small) {
        const [one, onOne] = canvasOf(Math.max(1, Math.round(width / 3)), Math.max(1, Math.round(height / 3)));
        onOne.drawImage(video, 0, 0, one.width, one.height);
        small = await base64Of(await jpegOf(one, 0.8));
      }
      if (!shown.length) on.fillRect(0, 0, canvas.width, canvas.height); // Black, over the one before.
      const x = (shown.length % across) * width,
        y = Math.floor(shown.length / across) * height,
        label = `${Math.floor(at)}s`;
      on.drawImage(video, x, y, width, height);
      on.font = "bold 22px sans-serif";
      on.fillStyle = "#000";
      on.fillRect(x, y, on.measureText(label).width + 12, 30);
      on.fillStyle = "#fff";
      on.fillText(label, x + 6, y + 23);
      on.fillStyle = "#000";
      shown.push(Math.floor(at));
      if (shown.length === TILES) await finish();
    }
    if (shown.length) await finish();
    return { seconds: Math.round(seconds * 10) / 10, small, stills };
  } finally {
    URL.revokeObjectURL(video.src);
    video.removeAttribute("src");
  }
}

/** What is said in a video of this many seconds: [{ at, text }], in order. The site turns the sound into text, a minute at a time. The message of an error says why it couldn't. */
export async function wordsOf(file, seconds, signal) {
  // Unpacked sound needs much room, so this comes first.
  if (file.size > SOUND.most) throw new Error(`The file is over ${SOUND.most / 1e6} MB, which is too large to listen to`);
  if (seconds > SOUND.minutes * 60 + 1) throw new Error(`The video is over ${SOUND.minutes} minutes, which is too long to listen to`);
  let sound;
  try {
    sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
  } catch (error) {
    throw new Error("The video has no sound that this browser can read", { cause: error });
  }
  const tracks = Array.from({ length: Math.min(2, sound.numberOfChannels) }, (_, n) => sound.getChannelData(n)),
    step = RATE * AT_A_TIME,
    said = [];
  /** A part of the sound as a file, or null when it is silent. */
  const partAt = (from) => {
    const samples = new Int16Array(Math.min(step, sound.length - from));
    let loud = false;
    for (let i = 0; i < samples.length; i++) {
      let sample = 0;
      for (const track of tracks) sample += track[from + i] / tracks.length;
      loud ||= Math.abs(sample) > 0.01;
      samples[i] = Math.max(-1, Math.min(1, sample)) * 32767; // In the order of bytes that a WAV file has, as on every device that runs a browser.
    }
    return loud ? new Blob([wavHead(samples.byteLength), samples]) : null;
  };
  let next = 0;
  const listen = async () => {
    while (next < sound.length) {
      signal?.throwIfAborted();
      const from = next;
      next += step;
      const part = partAt(from);
      if (!part) continue;
      const response = await fetch("/_fabric/api/hear", { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify({ audio: await base64Of(part) }) }),
        answer = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(answer.error ?? `The server answered ${response.status}`);
      said.push(...answer.said.map(({ at, text }) => ({ at: Math.round(from / RATE + at), text })));
    }
  };
  await Promise.all(Array.from({ length: SOUND.together }, listen));
  return said.sort((a, b) => a.at - b.at);
}
