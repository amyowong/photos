import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import { photoLoader } from "./lib/photo-loader";

const photos = defineCollection({
  loader: photoLoader(),
  schema: ({ image }) =>
    z.object({
      ymd: z.string(),
      extension: z.enum(["jpg", "png", "webp", "mov"]),
      caption: z.string().optional(),
      image: image().optional(),
      previousYmd: z.string().optional(),
      nextYmd: z.string().optional(),
      number: z.number().int().positive(),
    }),
});

export const collections = { photos };
