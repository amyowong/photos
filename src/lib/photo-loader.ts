import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import type { Loader, LoaderContext } from "astro/loaders";

const PHOTO_EXTENSIONS = new Set(["jpg", "png", "webp", "mov"]);

function gitOutput(root: string, args: string[]): string | undefined {
  try {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return undefined;
  }
}

function getGitFingerprints(root: string) {
  const fingerprints = new Map<string, string>();
  const index = gitOutput(root, ["ls-files", "-s", "-z", "--", "src/photos"]);

  if (index === undefined) {
    return { fingerprints, dirty: undefined };
  }

  for (const record of index.split("\0")) {
    if (!record) continue;
    const match = record.match(/^\d+ ([0-9a-f]+) \d+\t(.+)$/);
    if (match) fingerprints.set(match[2], match[1]);
  }

  const dirty = new Set<string>();
  const changed = gitOutput(root, [
    "diff",
    "--name-only",
    "-z",
    "--",
    "src/photos",
  ]);
  const untracked = gitOutput(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    "src/photos",
  ]);

  for (const output of [changed, untracked]) {
    for (const filename of output?.split("\0") ?? []) {
      if (filename) dirty.add(filename);
    }
  }

  return { fingerprints, dirty };
}

async function hashFile(filename: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest("hex");
}

async function getFileFingerprint(
  absolutePath: string,
  relativePath: string,
  git: ReturnType<typeof getGitFingerprints>,
) {
  const gitFingerprint = git.fingerprints.get(relativePath);
  if (gitFingerprint && !git.dirty?.has(relativePath)) {
    return `git:${gitFingerprint}`;
  }

  return `sha256:${await hashFile(absolutePath)}`;
}

async function syncPhotos(context: LoaderContext) {
  const root = fileURLToPath(context.config.root);
  const photosDirectory = path.join(root, "src", "photos");
  const names = await readdir(photosDirectory);
  const git = getGitFingerprints(root);

  const photos = names
    .map((name) => {
      const extension = path.extname(name).slice(1).toLowerCase();
      return {
        name,
        ymd: path.basename(name, path.extname(name)),
        extension,
      };
    })
    .filter((photo) => PHOTO_EXTENSIONS.has(photo.extension))
    .sort((a, b) => a.ymd.localeCompare(b.ymd));

  const duplicate = photos.find(
    (photo, index) => photos[index - 1]?.ymd === photo.ymd,
  );
  if (duplicate) {
    throw new Error(`More than one photo exists for ${duplicate.ymd}.`);
  }

  const seen = new Set<string>();

  for (const [index, photo] of photos.entries()) {
    const imagePath = path.join(photosDirectory, photo.name);
    const relativeImagePath = path
      .relative(root, imagePath)
      .split(path.sep)
      .join("/");
    const captionPath = path.join(photosDirectory, `${photo.ymd}.txt`);
    const caption = names.includes(`${photo.ymd}.txt`)
      ? await readFile(captionPath, "utf8")
      : undefined;
    const previousYmd = photos[index - 1]?.ymd;
    const nextYmd = photos[index + 1]?.ymd;
    const number = index + 1;

    const rawData = {
      ymd: photo.ymd,
      extension: photo.extension,
      caption,
      image: photo.extension === "mov" ? undefined : `./${photo.name}`,
      previousYmd,
      nextYmd,
      number,
    };
    const data = await context.parseData({
      id: photo.ymd,
      data: rawData,
      filePath: imagePath,
    });
    const digest = context.generateDigest({
      image: await getFileFingerprint(imagePath, relativeImagePath, git),
      caption,
      extension: photo.extension,
      previousYmd,
      nextYmd,
      number,
    });

    context.store.set({
      id: photo.ymd,
      data,
      digest,
      filePath: relativeImagePath,
    });
    seen.add(photo.ymd);
  }

  for (const id of context.store.keys()) {
    if (!seen.has(id)) context.store.delete(id);
  }
}

export function photoLoader(): Loader {
  let watching = false;
  let pendingSync: Promise<void> = Promise.resolve();
  let debounce: ReturnType<typeof setTimeout> | undefined;

  return {
    name: "photo-loader",
    load: async (context) => {
      await syncPhotos(context);

      if (!context.watcher || watching) return;
      watching = true;

      const root = fileURLToPath(context.config.root);
      const photosDirectory = path.join(root, "src", "photos");
      context.watcher.add(photosDirectory);

      const scheduleSync = (changedPath: string) => {
        if (path.dirname(changedPath) !== photosDirectory) return;
        const extension = path.extname(changedPath).slice(1).toLowerCase();
        if (extension !== "txt" && !PHOTO_EXTENSIONS.has(extension)) return;

        clearTimeout(debounce);
        debounce = setTimeout(() => {
          pendingSync = pendingSync
            .then(() => syncPhotos(context))
            .catch((error) => context.logger.error(String(error)));
        }, 50);
      };

      context.watcher.on("add", scheduleSync);
      context.watcher.on("change", scheduleSync);
      context.watcher.on("unlink", scheduleSync);
    },
  };
}
