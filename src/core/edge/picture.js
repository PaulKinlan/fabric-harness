// Pictures get smaller before they go anywhere: models look at about this many pixels, and what the camera wrote into the file, such as the place, goes away.
export const PIXELS = 1344;
const MOST = 700_000;

export const base64Of = (blob) =>
  new Promise((yes, no) => {
    const reader = new FileReader();
    reader.onload = () => yes(reader.result.slice(reader.result.indexOf(",") + 1));
    reader.onerror = () => no(new Error("The file couldn't be read"));
    reader.readAsDataURL(blob);
  });
const blobOf = (canvas, type) => new Promise((yes, no) => canvas.toBlob((blob) => (blob ? yes(blob) : no(new Error("The picture couldn't be read"))), type, 0.85));

/** A picture whose longer side is at most `pixels`. A PNG stays one when it isn't too large, for its clear parts. */
export async function smaller(blob, pixels = PIXELS) {
  const picture = await createImageBitmap(blob),
    scale = Math.min(1, pixels / Math.max(picture.width, picture.height)),
    canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  const on = canvas.getContext("2d");
  on.drawImage(picture, 0, 0, canvas.width, canvas.height);
  if (blob.type !== "image/jpeg") {
    const png = await blobOf(canvas, "image/png");
    if (png.size <= MOST) return png;
    on.globalCompositeOperation = "destination-over";
    on.fillStyle = "#fff";
    on.fillRect(0, 0, canvas.width, canvas.height);
  }
  return blobOf(canvas, "image/jpeg");
}
