"use client";

/**
 * Shrink a phone photo to a JPEG small enough to upload quickly on a weak mobile connection
 * (about 200-500 KB) while keeping printed text on a bill readable. Returns base64 without the
 * "data:" prefix.
 */
export async function photoToJpegBase64(file: File, maxSide = 1600, quality = 0.82): Promise<string> {
  const { source, done } = await decode(file);
  try {
    const w = "naturalWidth" in source ? source.naturalWidth : source.width;
    const h = "naturalHeight" in source ? source.naturalHeight : source.height;
    if (!w || !h) throw new Error("empty image");
    const scale = Math.min(1, maxSide / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no canvas");
    ctx.fillStyle = "#fff"; // transparent PNGs would turn black in JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", quality).split(",")[1];
  } finally {
    done();
  }
}

async function decode(file: File): Promise<{ source: ImageBitmap | HTMLImageElement; done: () => void }> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    return { source: bmp, done: () => bmp.close() };
  } catch {
    // Older Safari: fall back to an <img>.
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch (e) {
      URL.revokeObjectURL(url);
      throw e;
    }
    return { source: img, done: () => URL.revokeObjectURL(url) };
  }
}
