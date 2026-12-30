// Videos: recording one from the screen or a camera, and what is taken out of one for the agent. The site's model looks at pictures and
// reads text, so a video goes along as a picture for each second and the words that are said in it.
import { SHEETS, TILES } from "../shared/attached.js";
import { base64Of } from "./picture.js";

const LONGEST = 90, // Seconds.
  PIXELS = 1024, // For the longer side of one moment. The model still reads small text at this size.
  WEIGHT = 220_000, // Bytes for one picture. There can be 23, and they go along with each question.
  SOUND = { most: 100_000_000, minutes: 10, rate: 16_000 }; // The browser unpacks all of a file's sound at once, so a very large file goes without.
const KINDS = ["video/mp4;codecs=avc1.42E01E,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
const media = navigator.mediaDevices;
export const canFilm = Boolean(window.MediaRecorder && media?.getUserMedia);
/** Not on a phone, so far. */
export const canShare = Boolean(canFilm && media.getDisplayMedia);
export const isVideo = (type) => /^video\//.test(type);
export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const problemOf = ({ name, message }, what) =>
  name === "NotAllowedError" ? (what === "screen" ? "Nothing was shared, so nothing was recorded" : "The camera is blocked here. Allow it in the browser's settings for this site") : name === "NotFoundError" ? "No camera was found" : message;

/** Starts to record the "screen" or the "camera", once the person agrees. `ended({ file, seconds } or { problem })` comes once. `most` is in bytes. */
export async function record(what, { most, passed, ended }) {
  let shown, sound;
  try {
    if (what === "screen") {
      shown = await media.getDisplayMedia({ video: { frameRate: 10, width: { max: 1920 } }, audio: false, selfBrowserSurface: "include" });
      sound = await media.getUserMedia({ audio: true }).catch(() => null); // Without a microphone it has no sound.
    } else {
      const video = { facingMode: "environment", width: { ideal: 1280 } };
      shown = await media.getUserMedia({ video, audio: true }).catch((error) => (error.name === "NotFoundError" ? media.getUserMedia({ video }) : Promise.reject(error)));
    }
  } catch (error) {
    throw new Error(problemOf(error, what));
  }
  const tracks = [...shown.getTracks(), ...(sound?.getTracks() ?? [])],
    kind = KINDS.find((one) => MediaRecorder.isTypeSupported(one)),
    parts = [];
  let size = 0,
    timer,
    failed;
  const recorder = new MediaRecorder(new MediaStream(tracks), { mimeType: kind, videoBitsPerSecond: 480_000, audioBitsPerSecond: 32_000 }),
    began = Date.now(),
    seconds = () => (Date.now() - began) / 1000;
  const over = new Promise((done) => {
    const stop = () => recorder.state !== "inactive" && recorder.stop();
    recorder.ondataavailable = ({ data }) => {
      parts.push(data);
      size += data.size;
      if (size > most * 0.93) stop(); // Another second still has to fit.
    };
    recorder.onerror = ({ error }) => ((failed = error?.message ?? "The recording stopped"), stop());
    recorder.onstop = () => {
      clearInterval(timer);
      for (const track of tracks) track.stop();
      const type = (recorder.mimeType || kind).split(";")[0];
      ended(failed || !size ? { problem: failed ?? "Nothing was recorded" } : { file: new File(parts, `${what}.${type === "video/mp4" ? "mp4" : "webm"}`, { type }), seconds: seconds() });
      done();
    };
    // Such as with the browser's own button to stop sharing.
    for (const track of shown.getVideoTracks()) track.addEventListener("ended", stop);
    recorder.start(1000);
    timer = setInterval(() => (passed(`${clock(seconds())} of ${clock(LONGEST)}`), seconds() >= LONGEST && stop()), 250);
  });
  return { stream: shown, stop: () => (recorder.state !== "inactive" && recorder.stop(), over) };
}

const heard = (target, name, ms = 8000) =>
  new Promise((yes, no) => {
    const timer = setTimeout(() => no(new Error("The video took too long")), ms),
      end = (work) => () => (clearTimeout(timer), work());
    target.addEventListener(name, end(yes), { once: true });
    target.addEventListener("error", end(() => no(new Error("This browser can't open that video"))), { once: true });
  });

const jpegOf = (canvas, quality) => new Promise((yes) => canvas.toBlob(yes, "image/jpeg", quality));
const canvasOf = (width, height) => {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  return [canvas, canvas.getContext("2d", { willReadFrequently: true })];
};

/** A video's moments: { seconds, small, stills: [{ at: [second, ...], data }] }. There is one for each second, or fewer when it is long, without those that look
 * like the one before. Models take about 30 pictures at a time, so each still has up to four moments, with the second in the corner. `small` is one to show. */
export async function stillsOf(file, passed = () => {}) {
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
      scale = Math.min(1, PIXELS / Math.max(videoWidth, videoHeight)),
      width = Math.round(videoWidth * scale),
      height = Math.round(videoHeight * scale),
      across = width > height ? 2 : 4,
      [little, onLittle] = canvasOf(240, 135),
      stills = [];
    let small,
      before,
      sheet = null;
    const finish = async () => {
      const { canvas, at } = sheet;
      let blob;
      for (const quality of [0.75, 0.6, 0.45, 0.3]) if ((blob = await jpegOf(canvas, quality)).size <= WEIGHT) break;
      stills.push({ at, data: await base64Of(blob) });
      sheet = null;
    };
    for (let i = 0; i < count; i++) {
      const at = Math.min((i * seconds) / count + 0.5, seconds * ((i + 0.5) / count));
      passed(i + 1, count);
      await to(at);
      onLittle.drawImage(video, 0, 0, 240, 135);
      const now = onLittle.getImageData(0, 0, 240, 135).data;
      if (before && !now.some((value, n) => Math.abs(value - before[n]) > 14)) continue;
      before = now;
      if (!small) {
        const [canvas, on] = canvasOf(Math.round(width / 3), Math.round(height / 3));
        on.drawImage(video, 0, 0, canvas.width, canvas.height);
        small = await base64Of(await jpegOf(canvas, 0.8));
      }
      if (!sheet) {
        const [canvas, on] = canvasOf(width * across, (height * TILES) / across);
        sheet = { canvas, on, at: [] };
      }
      const { on, at: shown } = sheet,
        x = (shown.length % across) * width,
        y = Math.floor(shown.length / across) * height,
        label = `${Math.floor(at)}s`;
      on.drawImage(video, x, y, width, height);
      on.font = "bold 22px sans-serif";
      on.fillStyle = "#000";
      on.fillRect(x, y, on.measureText(label).width + 12, 30);
      on.fillStyle = "#fff";
      on.fillText(label, x + 6, y + 23);
      shown.push(Math.floor(at));
      if (shown.length === TILES) await finish();
    }
    if (sheet) await finish();
    return { seconds: Math.round(seconds * 10) / 10, small, stills };
  } finally {
    URL.revokeObjectURL(video.src);
    video.removeAttribute("src");
  }
}

const wavOf = (samples) => {
  const bytes = new DataView(new ArrayBuffer(44 + samples.length * 2)),
    put = (at, text) => [...text].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0))),
    { rate } = SOUND;
  put(0, "RIFF");
  bytes.setUint32(4, bytes.byteLength - 8, true);
  put(8, "WAVEfmt ");
  for (const [at, value] of [[16, 16], [24, rate], [28, rate * 2], [40, samples.length * 2]]) bytes.setUint32(at, value, true);
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) bytes.setUint16(at, value, true);
  put(36, "data");
  samples.forEach((sample, i) => bytes.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true));
  return new Blob([bytes]);
};

/** What is said in a video: [{ at, text }], in order. The site turns the sound into text, a minute at a time. */
export async function wordsOf(file) {
  if (file.size > SOUND.most) throw new Error("The file is too large to listen to");
  let sound;
  try {
    sound = await new OfflineAudioContext(1, 1, SOUND.rate).decodeAudioData(await file.arrayBuffer());
  } catch {
    return []; // It has none.
  }
  const minute = SOUND.rate * 60,
    tracks = Array.from({ length: sound.numberOfChannels }, (_, n) => sound.getChannelData(n)),
    all = tracks.length === 1 ? tracks[0] : tracks[0].map((sample, i) => (sample + tracks[1][i]) / 2),
    parts = [];
  for (let from = 0; from < Math.min(all.length, minute * SOUND.minutes); from += minute) {
    const samples = all.subarray(from, from + minute);
    if (samples.some((sample) => Math.abs(sample) > 0.01)) parts.push({ from: from / SOUND.rate, samples });
  }
  const said = await Promise.all(
    parts.map(async ({ from, samples }) => {
      const response = await fetch("/_fabric/api/hear", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ audio: await base64Of(wavOf(samples)) }) }),
        answer = await response.json();
      if (!response.ok) throw new Error(answer.error);
      return answer.said.map(({ at, text }) => ({ at: Math.round(from + at), text }));
    }),
  );
  return said.flat();
}
