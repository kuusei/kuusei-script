import { loadTimedValue, loadValue, saveTimedValue, saveValue } from "@/shared";

import { CACHE_TTL_MS, WISHLIST_CACHE_TTL_MS } from "../config";

type TimedValue<T> = {
  version: string;
  timestamp: number;
  value: T;
};

const VERSION = "v5";

export const cacheGet = <T>(key: string, ttlMs: number) =>
  loadTimedValue<T>(key, { version: VERSION, ttlMs });

export const cachePeek = <T>(key: string): T | null => {
  const cached = loadValue<TimedValue<T> | null>(key, null);
  if (!cached || cached.version !== VERSION) {
    return null;
  }
  return cached.value;
};

export const cacheSet = <T>(key: string, value: T) => saveTimedValue(key, value, VERSION);

export const cacheExpire = (key: string) => {
  const cached = loadValue<TimedValue<unknown> | null>(key, null);
  if (cached?.version === VERSION) saveValue(key, { ...cached, timestamp: 0 });
};

export const cacheUpdate = <T>(key: string, update: (value: T) => T) => {
  const cached = loadValue<TimedValue<T> | null>(key, null);
  if (!cached || cached.version !== VERSION) return;
  const value = update(cached.value);
  if (value !== cached.value) saveValue(key, { ...cached, value });
};

export const wishlistCacheKey = (steamId: string, home: string, viewer: string | null = null) =>
  `wl-list:v3:${viewer ?? "public"}:${steamId}:${home}`;
export const fxCacheKey = "wl-fx";
export const priceCacheKey = (country: string) => `wl-price:v4:${country}`;

export const LIST_TTL_MS = WISHLIST_CACHE_TTL_MS;
export const PRICE_TTL_MS = WISHLIST_CACHE_TTL_MS;
export const FX_TTL_MS = CACHE_TTL_MS;
