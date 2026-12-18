// src/lib/urlSchema.ts
//
// zod schemas for user-supplied web addresses (see safeUrl.ts for why plain
// `z.string().url()` is not enough). `.trim()` runs first so the stored value
// has no stray whitespace, then the same check the renderer uses.
import { z } from 'zod';
import { isSafeHttpUrl, MAX_URL_LENGTH } from './safeUrl';

export const URL_ERROR_MESSAGE = 'Must be a web address starting with http:// or https://';

export const httpUrl = z
  .string()
  .trim()
  .max(MAX_URL_LENGTH, `Must be ${MAX_URL_LENGTH} characters or fewer`)
  .refine(isSafeHttpUrl, URL_ERROR_MESSAGE);
