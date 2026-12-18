import type { LocalImageService } from "astro";
import sharpService from "astro/assets/services/sharp";
import sharp from "sharp";

// Astro's sharp service reads every frame of an animated image. Formats that
// can't animate, like the JPG thumbnails, then stack all frames into one tall
// image, so give those transforms only the first frame.
const ANIMATED_OUTPUTS = new Set(["webp", "gif", "avif"]);

const service: LocalImageService = {
  ...sharpService,
  async transform(inputBuffer, transform, config) {
    const { pages = 1, width = 0, pageHeight = 0, format } =
      await sharp(inputBuffer).metadata();
    // Re-encoding every frame of an animation takes ~20 seconds, so serve an
    // animated WebP as-is when it already has the requested format and size.
    if (
      pages > 1 &&
      format === "webp" &&
      transform.format === "webp" &&
      (transform.width ?? width) >= width &&
      (transform.height ?? pageHeight) >= pageHeight
    ) {
      return { data: inputBuffer, format: "webp" };
    }
    if (!ANIMATED_OUTPUTS.has(transform.format ?? "")) {
      if (pages > 1) {
        inputBuffer = new Uint8Array(
          await sharp(inputBuffer).webp({ lossless: true }).toBuffer(),
        );
      }
    }
    return sharpService.transform(inputBuffer, transform, config);
  },
};

export default service;
