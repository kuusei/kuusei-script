import { COUNTRIES } from "../config";
import { cacheExpire, cacheGet, cachePeek, cacheUpdate, LIST_TTL_MS, wishlistCacheKey } from "./cache";
import type { WishlistGame } from "../steam/steam-wishlist";

export const parseWishlistCount = (text: string): number | null => {
  const match = text.trim().match(/^([\d,，]+)\s*(?:个项目|個項目|items?)$/i);
  if (!match) return null;
  const count = Number(match[1].replace(/[,，]/g, ""));
  return Number.isSafeInteger(count) && count >= 0 ? count : null;
};

export const readWishlistPageCount = (root: ParentNode = document): number | null => {
  const counts = new Set<number>();
  for (const element of Array.from(root.querySelectorAll("div, span, p, label"))) {
    const count = parseWishlistCount(element.textContent ?? "");
    if (count !== null) counts.add(count);
  }
  return counts.size === 1 ? [...counts][0] : null;
};

export const wishlistCacheState = (steamId: string, home: string, pageCount: number | null, viewer: string | null = null) => {
  const key = wishlistCacheKey(steamId, home, viewer);
  const games = cachePeek<WishlistGame[]>(key);
  const fresh = cacheGet<WishlistGame[]>(key, LIST_TTL_MS);
  const changed = pageCount !== null && games !== null && pageCount !== games.length;
  return { games: fresh ?? games, refresh: !fresh || changed };
};

const ownedWishlistCacheKeys = (steamId: string) =>
  COUNTRIES.flatMap(({ code }) => [wishlistCacheKey(steamId, code, steamId), wishlistCacheKey(steamId, code)]);

export const expireCachedWishlist = (steamId: string) => {
  for (const key of ownedWishlistCacheKeys(steamId)) cacheExpire(key);
};

export const removeCachedWishlistGame = (steamId: string, appid: number) => {
  for (const key of ownedWishlistCacheKeys(steamId)) {
    cacheUpdate<WishlistGame[]>(key, games =>
      games.some(game => game.appid === appid) ? games.filter(game => game.appid !== appid) : games);
  }
};
