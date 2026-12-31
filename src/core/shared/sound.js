// The one kind of sound that goes to the site to be turned into words: a WAV file with 16,000 samples a second, of two bytes, in one channel.
// The page makes it, and the server takes nothing else, because it counts the cost by the length.
export const RATE = 16_000,
  AT_A_TIME = 60; // Seconds.
const HEAD = 44;

/** The start of such a file, for this many bytes of samples. */
export function wavHead(size) {
  const bytes = new DataView(new ArrayBuffer(HEAD)),
    put = (at, text) => [...text].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)));
  put(0, "RIFF");
  put(8, "WAVEfmt ");
  put(36, "data");
  for (const [at, value] of [[4, size + HEAD - 8], [16, 16], [24, RATE], [28, RATE * 2], [40, size]]) bytes.setUint32(at, value, true);
  for (const [at, value] of [[20, 1], [22, 1], [32, 2], [34, 16]]) bytes.setUint16(at, value, true);
  return new Uint8Array(bytes.buffer);
}
/** How many seconds such a file has, given in Base64. 0 when it is anything else. */
export function secondsOf(audio) {
  if (typeof audio !== "string" || audio.length % 4 || audio.length <= 60) return 0;
  const size = (audio.length / 4) * 3 - (audio.endsWith("==") ? 2 : audio.endsWith("=") ? 1 : 0) - HEAD;
  let start;
  try {
    start = atob(audio.slice(0, 60));
  } catch {
    return 0;
  }
  return wavHead(size).every((byte, i) => byte === start.charCodeAt(i)) ? size / RATE / 2 : 0;
}
