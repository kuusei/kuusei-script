import { cacheGet, fxCacheKey, FX_TTL_MS } from "../cache/cache";
import { WISHLIST_STORE_FILL_MAX } from "../config";
import { loggedInSteamId } from "../steam/steam-id";
import { wishlistCacheState } from "../cache/wishlist-cache";

const storePages = (count: number) => Math.max(1, Math.ceil(Math.max(count, 1) / WISHLIST_STORE_FILL_MAX));

export const fxRequestPending = () => !cacheGet(fxCacheKey, FX_TTL_MS);

export const estimateOpeningRequests = (
  steamId: string, home: string, pageCount: number | null = null, knownAppids = false, shared = false,
) => {
  let n = 0;
  const state = wishlistCacheState(steamId, home, pageCount, loggedInSteamId());
  if (shared || state.refresh) {
    const size = pageCount ?? state.games?.length ?? 0;
    n += (knownAppids || shared ? 0 : 1) + storePages(size);
  }
  if (fxRequestPending()) n += 1;
  return n;
};
