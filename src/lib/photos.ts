import { getImage, type ImageMetadata } from "astro:assets";
import { getCollection } from "astro:content";

export async function getPhotoPageImage(src: ImageMetadata) {
  // Clamp the SHORTER side to 1200 (instead of always the width) so that
  // wide / panoramic photos keep their resolution instead of being shrunk
  // down by a fixed width. Portrait photos are unaffected (width is their
  // shorter side). Math.min guards against upscaling small sources.
  const target = Math.min(1200, src.width, src.height);
  const dimension =
    src.width >= src.height ? { height: target } : { width: target };

  return getImage({
    src,
    // WebP output keeps an animated WebP's frames; JPG would flatten it.
    format: src.format === "webp" ? "webp" : "jpg",
    ...dimension,
    alt: "",
    loading: "eager",
  });
}

export async function getPhotos() {
  return (await getCollection("photos")).sort((a, b) =>
    a.id.localeCompare(b.id),
  );
}
