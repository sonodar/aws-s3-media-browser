import sharp from "sharp";

const ANALYSIS_SIZE = 64;
const CHANNELS = 3;
// Keep low-contrast detail in dark footage while smoothing codec noise.
const COLOR_DISTANCE = 12;
const MIN_CONTENT_FRACTION = 0.05;

// Compare the pixels with the median color. A small object on a neutral
// background can register even when adjacent frames differ very little.
function contentFraction(pixels: Uint8Array): number {
  const pixelCount = pixels.length / CHANNELS;
  const histograms = Array.from({ length: CHANNELS }, () => new Uint32Array(256));
  for (let i = 0; i < pixels.length; i++) {
    histograms[i % CHANNELS][pixels[i]]++;
  }

  const [red, green, blue] = histograms.map((histogram) => {
    let count = 0;
    return histogram.findIndex((frequency) => (count += frequency) > pixelCount / 2);
  });

  let distinctPixels = 0;
  for (let i = 0; i < pixels.length; i += CHANNELS) {
    const distance = Math.max(
      Math.abs(pixels[i] - red),
      Math.abs(pixels[i + 1] - green),
      Math.abs(pixels[i + 2] - blue),
    );
    if (distance >= COLOR_DISTANCE) distinctPixels++;
  }
  return distinctPixels / pixelCount;
}

export async function hasFrameContent(path: string): Promise<boolean> {
  const pixels = await sharp(path)
    .resize(ANALYSIS_SIZE, ANALYSIS_SIZE, { fit: "fill" })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer();
  return contentFraction(pixels) >= MIN_CONTENT_FRACTION;
}
