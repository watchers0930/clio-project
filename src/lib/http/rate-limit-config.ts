export const AI_ALL = { limit: 120, windowSeconds: 3600 };
export const AI_PROVIDER_USER = { limit: 300, windowSeconds: 3600 };
export const AI_PROVIDER_INTERNAL = { limit: 1000, windowSeconds: 3600 };
export const INTERNAL_ACTOR_ID = '00000000-0000-4000-8000-000000000072';
export type BucketLimit = { limit: number; windowSeconds: number };
export const AI_BUCKETS = {
  'ai:chat': { limit: 20, windowSeconds: 600 },
  'ai:summary': { limit: 30, windowSeconds: 3600 },
  'ai:generate': { limit: 20, windowSeconds: 3600 },
  'ai:fields': { limit: 30, windowSeconds: 3600 },
  'ai:autofill': { limit: 20, windowSeconds: 3600 },
  'ai:contract': { limit: 10, windowSeconds: 3600 },
  'ai:revision': { limit: 20, windowSeconds: 3600 },
  'ai:translation': { limit: 60, windowSeconds: 3600 },
  'ai:memos': { limit: 20, windowSeconds: 3600 },
  'ai:quality': { limit: 20, windowSeconds: 3600 },
  'ai:todos': { limit: 30, windowSeconds: 3600 },
  'ai:transcribe': { limit: 6, windowSeconds: 3600 },
  'ai:ingest': { limit: 30, windowSeconds: 3600 },
  'ai:search': { limit: 120, windowSeconds: 3600 },
  'ai:embedding': { limit: 120, windowSeconds: 3600 },
  'ai:ocr': { limit: 20, windowSeconds: 3600 },
  'ai:expiry': { limit: 30, windowSeconds: 3600 },
  'ai:accounts': { limit: 10, windowSeconds: 3600 },
  'ai:gmail-sync': { limit: 12, windowSeconds: 3600 },
  'ai:reembed': { limit: 2, windowSeconds: 3600 },
  'ai:law-seed': { limit: 1, windowSeconds: 3600 },
  'ai:reprocess': { limit: 5, windowSeconds: 3600 },
} satisfies Record<string, BucketLimit>;
export type AiBucket = keyof typeof AI_BUCKETS;
export const AI_AUDIO_BYTES = 25 * 1024 * 1024;
export const AI_AUDIO_SECONDS = 30 * 60;
export const AI_BULK_FILES = 50;
export const AI_REEMBED_PAGE = 100;

