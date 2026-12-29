// Videos: recording one from the screen or a camera, and what is taken out of one for the agent. Models look at pictures and not at videos,
// so a few stills go along with it.
import { base64Of } from "./picture.js";

const LONGEST = 90, // Seconds.
  STILLS = 12,
  PIXELS = 1024;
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
  return { stream: shown, sound: [...(sound ?? shown).getAudioTracks()][0], stop: () => (recorder.state !== "inactive" && recorder.stop(), over) };
}

const heard = (target, name, ms = 8000) =>
  new Promise((yes, no) => {
    const timer = setTimeout(() => no(new Error("The video took too long")), ms),
      end = (work) => () => (clearTimeout(timer), work());
    target.addEventListener(name, end(yes), { once: true });
    target.addEventListener("error", end(() => no(new Error("This browser can't open that video"))), { once: true });
  });

/** Stills from a video, in order, where the picture changes most: { seconds, stills: [{ at, data }] }. They are JPEGs, in Base64. */
export async function stillsOf(file) {
  const video = Object.assign(document.createElement("video"), { muted: true, playsInline: true, preload: "auto" }),
    canvas = document.createElement("canvas"),
    small = Object.assign(document.createElement("canvas"), { width: 32, height: 18 }),
    on = canvas.getContext("2d"),
    onSmall = small.getContext("2d", { willReadFrequently: true });
  const loaded = heard(video, "loadeddata", 20_000);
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
      count = Math.min(36, Math.max(1, Math.ceil(seconds * 2))),
      scale = Math.min(1, PIXELS / Math.max(video.videoWidth, video.videoHeight));
    if (!video.videoWidth) throw new Error("That video has no picture");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const all = [];
    let before = null;
    for (let i = 0; i < count; i++) {
      const at = ((i + 0.5) * seconds) / count;
      await to(at);
      onSmall.drawImage(video, 0, 0, 32, 18);
      const now = onSmall.getImageData(0, 0, 32, 18).data;
      all.push({ at, change: before ? now.reduce((sum, value, n) => sum + Math.abs(value - before[n]), 0) / now.length : Infinity });
      before = now;
    }
    all.at(-1).change = Infinity; // How it ends is always of use.
    const picked = all
      .filter(({ change }) => change > 0.3)
      .sort((a, b) => b.change - a.change)
      .slice(0, STILLS)
      .sort((a, b) => a.at - b.at);
    const stills = [];
    for (const { at } of picked) {
      await to(at);
      on.drawImage(video, 0, 0, canvas.width, canvas.height);
      stills.push({ at: Math.round(at * 10) / 10, data: await base64Of(await new Promise((yes) => canvas.toBlob(yes, "image/jpeg", 0.75))) });
    }
    return { seconds: Math.round(seconds * 10) / 10, stills };
  } finally {
    URL.revokeObjectURL(video.src);
    video.removeAttribute("src");
  }
}
