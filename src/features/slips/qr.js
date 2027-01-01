// Reads the QR code on a slip picture on our own machine (free), before any paid API call.
const jsQR = require("jsqr");
const jpeg = require("jpeg-js");
const { PNG } = require("pngjs");

const MAX_PIXELS = 40_000_000;

function pngSize(buffer) {
  // IHDR width/height at bytes 16..23.
  if (buffer.length < 24 || buffer.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function decode(buffer) {
  if (buffer[0] === 0x89 && buffer[1] === 0x50) {
    const size = pngSize(buffer);
    if (!size || size.width * size.height > MAX_PIXELS) return null;
    const png = PNG.sync.read(buffer);
    return { data: png.data, width: png.width, height: png.height };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8) {
    const image = jpeg.decode(buffer, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 40, maxMemoryUsageInMB: 512 });
    return { data: image.data, width: image.width, height: image.height };
  }
  return null;
}

/** Nearest-neighbour shrink; slips are big flat images, this is enough for the QR. */
function shrink(image, width) {
  if (image.width <= width) return image;
  const scale = image.width / width;
  const height = Math.max(1, Math.round(image.height / scale));
  const out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(image.height - 1, Math.floor(y * scale));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(image.width - 1, Math.floor(x * scale));
      const from = (sy * image.width + sx) * 4;
      const to = (y * width + x) * 4;
      out[to] = image.data[from];
      out[to + 1] = image.data[from + 1];
      out[to + 2] = image.data[from + 2];
      out[to + 3] = 255;
    }
  }
  return { data: out, width, height };
}

/** Returns the QR text, or null when there is none (an admin then checks by hand). */
function readQr(buffer) {
  let image;
  try {
    image = decode(Buffer.from(buffer));
  } catch {
    return null;
  }
  if (!image) return null;
  const sizes = [...new Set([Math.min(image.width, 1600), 1000, 640].filter((w) => w <= image.width))];
  for (const width of sizes) {
    const scaled = shrink(image, width);
    const pixels = scaled.data instanceof Uint8ClampedArray
      ? scaled.data
      : new Uint8ClampedArray(scaled.data.buffer, scaled.data.byteOffset, scaled.data.length);
    const hit = jsQR(pixels, scaled.width, scaled.height, { inversionAttempts: "attemptBoth" });
    const text = hit?.data?.trim();
    if (text) return text;
  }
  return null;
}

/**
 * Thai bank slip QR starts with tag 00 holding API id 000001 (e.g. 0041000600000101...).
 * Other QR (a PromptPay pay-me QR, links) is never sent: the provider bills it as a fake slip.
 */
function isSlipQr(text) {
  return /^00\d{2}000600000101\d/.test(String(text || "").replace(/\s/g, "").toUpperCase());
}

module.exports = {
  isSlipQr,
  readQr
};
