import { readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

// Astro emits the imported source image to /_astro even when only its optimized
// variants are used (withastro/astro#15505, closed "not planned"), so the
// un-optimized original — EXIF, GPS and all — ends up publicly served. This
// script runs after `astro build` and:
//
//   1. Deletes every asset in dist/_astro whose filename isn't referenced by
//      any text file (HTML/JS/CSS/...) in dist. Emitted-but-unused originals
//      are exactly the files nothing links to.
//   2. Fails the build if any image left anywhere in dist still carries
//      EXIF/XMP/IPTC metadata, so a future change in Astro's emit or naming
//      behavior breaks the build instead of silently leaking GPS again.

const DIST = path.join(process.cwd(), "dist");
const ASTRO_DIR = path.join(DIST, "_astro");

const ASSET_EXT = new Set([
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".avif",
  ".gif",
  ".mov",
  ".mp4",
]);
const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif"]);
const TEXT_EXT = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".json",
  ".xml",
  ".txt",
  ".svg",
  ".webmanifest",
]);

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = await Promise.all(
    entries.map((entry) => {
      const fullPath = path.join(dir, entry.name);
      return entry.isDirectory() ? walk(fullPath) : [fullPath];
    })
  );
  return files.flat();
}

function formatMb(bytes) {
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

async function main() {
  const allFiles = await walk(DIST);

  const textFiles = allFiles.filter((file) =>
    TEXT_EXT.has(path.extname(file).toLowerCase())
  );
  const corpus = (
    await Promise.all(textFiles.map((file) => readFile(file, "utf8")))
  ).join("\n");

  // 1. Delete unreferenced assets. Filenames are content-hashed, so a plain
  // substring check is unambiguous (a transform's `name.hash_suffix.jpg` never
  // contains the original's `name.hash.jpg`).
  const astroAssets = allFiles.filter(
    (file) =>
      file.startsWith(ASTRO_DIR + path.sep) &&
      ASSET_EXT.has(path.extname(file).toLowerCase())
  );

  let deletedCount = 0;
  let deletedBytes = 0;
  for (const file of astroAssets) {
    if (!corpus.includes(path.basename(file))) {
      deletedBytes += (await stat(file)).size;
      await rm(file);
      deletedCount++;
    }
  }
  console.log(
    `scrub-dist-assets: deleted ${deletedCount} unreferenced asset(s) (${formatMb(deletedBytes)}) from dist/_astro.`
  );

  // 2. Verify nothing left in dist carries metadata.
  const remainingImages = (await walk(DIST)).filter((file) =>
    IMAGE_EXT.has(path.extname(file).toLowerCase())
  );

  const dirty = [];
  for (const file of remainingImages) {
    const metadata = await sharp(file).metadata();
    if (metadata.exif || metadata.xmp || metadata.iptc) {
      dirty.push(path.relative(DIST, file));
    }
  }

  if (dirty.length > 0) {
    console.error(
      `scrub-dist-assets: FAILING BUILD — ${dirty.length} image(s) in dist still contain EXIF/XMP/IPTC metadata:`
    );
    for (const file of dirty) {
      console.error(`  ${file}`);
    }
    process.exit(1);
  }

  console.log(
    `scrub-dist-assets: verified ${remainingImages.length} remaining image(s) are metadata-free.`
  );
}

await main();
