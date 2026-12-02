import { cacheSet, wishlistCacheKey } from "../cache/cache";
import { expireCachedWishlist, removeCachedWishlistGame, wishlistCacheState } from "../cache/wishlist-cache";
import { logWishlist } from "../requests/request-meter";
import {
  fillWishlistStoreItems,
  steamRequest,
  type SteamStoreAssets,
  type SteamStoreItem,
} from "./steam-http";
import { loggedInSteamId, wishlistPageCountry } from "./steam-id";
import { isSteamAppId } from "./wishlist-links";
import { removeCachedWishlistGameTags } from "./wishlist-tags";

const ASSET_CDN = "https://shared.akamai.steamstatic.com/store_item_assets/";
const CATALOG_REQUEST = {
  include_basic_info: true,
  include_release: true,
  include_assets: true,
  include_all_purchase_options: true,
};

export type WishlistGame = {
  appid: number;
  title: string;
  comingSoon: boolean;
  releasedAt: number | null;
  free: boolean;
  delisted: boolean;
  capsule: string;
};

export type WishlistLoad = {
  games: WishlistGame[];
  refreshed: boolean;
  addedAppids: number[];
  countryItems: Map<string, Map<number, SteamStoreItem>>;
  tagIds?: Record<string, string[]>;
};

type CatalogItem = {
  title: string;
  comingSoon: boolean;
  releasedAt: number | null;
  free: boolean;
  delisted: boolean;
  capsule: string;
};

const unixTime = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

const assetUrl = (assets: SteamStoreAssets | undefined, file?: string) => {
  if (!assets?.asset_url_format || !file) return "";
  return `${ASSET_CDN}${assets.asset_url_format.replace("${FILENAME}", file)}`;
};

const hashedCapsule = (url: string) =>
  /store_item_assets\/steam\/apps\/\d+\/[a-f0-9]{8,}\//i.test(url);

const capsuleOf = (_appid: number, assets?: SteamStoreAssets) =>
  assetUrl(assets, assets?.small_capsule) ||
  assetUrl(assets, assets?.header) ||
  assetUrl(assets, assets?.main_capsule) ||
  "";

const parseAppIds = (items: Array<{ appid?: number }> | undefined) =>
  (items ?? [])
    .map((item) => item.appid)
    .filter((appid): appid is number => Number.isFinite(appid));

const catalogFromStoreItem = (appid: number, item: SteamStoreItem): CatalogItem => {
  const id = item.appid && item.appid > 0 ? item.appid : appid;
  const restricted = item.unvailable_for_country_restriction === true;
  const delisted = !restricted && (item.visible === false || !item.appid || item.success !== 1);
  return {
    title: item.name?.trim() || `App ${id}`,
    comingSoon: item.release?.is_coming_soon === true,
    releasedAt:
      unixTime(item.release?.steam_release_date) ?? unixTime(item.release?.original_release_date),
    free: item.is_free === true,
    delisted,
    capsule: capsuleOf(id, item.assets),
  };
};

const fetchWishlistIds = async (steamId: string) => {
  const data = await steamRequest<{ items?: { appid?: number }[] }>("Wishlist/GetWishlist",
    { steamid: steamId }, { session: Boolean(loggedInSteamId()) });
  return parseAppIds(data.items);
};

export const fetchWishlistAppIds = async (steamId: string, shareToken = "") => {
  if (shareToken) {
    const { appids } = await fillWishlistStoreItems(steamId, wishlistPageCountry(), {}, undefined, 0, shareToken);
    return appids;
  }
  const appids = await fetchWishlistIds(steamId);
  if (appids.length === 0 && loggedInSteamId() !== steamId) throw new Error("愿望单为空或未公开");
  return appids;
};

export const importWishlistGames = async (steamId: string, appids: number[], progress: (done: number) => void) => {
  const requireOwner = () => {
    if (loggedInSteamId() !== steamId) throw new Error("只能导入到当前登录账号的愿望单");
  };
  requireOwner();
  const requested = [...new Set(appids)];
  if (!requested.every(isSteamAppId)) throw new Error("Steam 游戏 ID 无效");

  const existing = new Set(await fetchWishlistIds(steamId));
  const added: number[] = [];
  const failed: { appid: number; reason: string }[] = [];
  let skipped = 0;
  let wishlistCount = existing.size;
  for (const [index, appid] of requested.entries()) {
    if (existing.has(appid)) {
      skipped += 1;
    } else {
      try {
        requireOwner();
        const result = await steamRequest<{ wishlist_count?: number }>("Wishlist/AddToWishlist", { appid }, {
          session: true, details: { appid },
        });
        wishlistCount = result.wishlist_count ?? wishlistCount + 1;
        added.push(appid);
      } catch (error) {
        failed.push({ appid, reason: error instanceof Error ? error.message : String(error) });
      }
    }
    progress(index + 1);
  }
  if (added.length) {
    try {
      expireCachedWishlist(steamId);
    } catch {
      logWishlist("愿望单缓存更新失败");
    }
  }
  return { added, skipped, failed, wishlistCount };
};

export const removeWishlistGame = async (steamId: string, appid: number) => {
  if (loggedInSteamId() !== steamId) throw new Error("只能从当前登录账号的愿望单移除游戏");
  if (!isSteamAppId(appid)) throw new Error("Steam 游戏 ID 无效");

  const result = await steamRequest<{ wishlist_count?: number }>("Wishlist/RemoveFromWishlist", { appid }, {
    session: true, details: { appid },
  });
  try {
    removeCachedWishlistGame(steamId, appid);
    removeCachedWishlistGameTags(steamId, appid);
  } catch {
    logWishlist("愿望单缓存更新失败", { appid });
  }
  return result.wishlist_count;
};

const mergeCatalog = (base: Map<number, CatalogItem>, extra: Map<number, CatalogItem>) => {
  for (const [appid, item] of extra) {
    const current = base.get(appid);
    if (!current) {
      base.set(appid, item);
      continue;
    }
    if (current.delisted && !item.delisted) {
      base.set(appid, {
        title: current.title === `App ${appid}` ? item.title : current.title,
        comingSoon: current.comingSoon || item.comingSoon,
        releasedAt: current.releasedAt ?? item.releasedAt,
        free: current.free || item.free,
        delisted: false,
        capsule: hashedCapsule(current.capsule) ? current.capsule : item.capsule || current.capsule,
      });
      continue;
    }
    if (!current.delisted && item.delisted) {
      continue;
    }
    base.set(appid, {
      title: current.title === `App ${appid}` ? item.title : current.title,
      comingSoon: current.comingSoon || item.comingSoon,
      releasedAt: current.releasedAt ?? item.releasedAt,
      free: current.free || item.free,
      delisted: current.delisted && item.delisted,
      capsule: hashedCapsule(current.capsule) ? current.capsule : item.capsule || current.capsule,
    });
  }
};

const mergeAppIds = (appids: number[], extra: number[]) => {
  const seen = new Set(appids);
  for (const appid of extra) {
    if (!seen.has(appid)) {
      seen.add(appid);
      appids.push(appid);
    }
  }
};

const isPricedGame = (game: WishlistGame) => !game.delisted && !game.comingSoon && !game.free;

export const loadSteamWishlist = async (
  steamId: string,
  home: string,
  pageCount: number | null = null,
  countries: string[] = [home],
  knownAppids?: number[],
  shareToken = "",
): Promise<WishlistLoad> => {
  const viewer = loggedInSteamId();
  const key = wishlistCacheKey(steamId, home, viewer);
  const state = shareToken ? { games: null, refresh: true } : wishlistCacheState(steamId, home, pageCount, viewer);
  if (!state.refresh && state.games) {
    return { games: state.games, refreshed: false, addedAppids: [], countryItems: new Map() };
  }
  const appids = knownAppids ? [...knownAppids] : shareToken ? [] : await fetchWishlistAppIds(steamId);
  if (appids.length === 0 && !shareToken && viewer === steamId) {
    cacheSet(key, []);
    return { games: [], refreshed: true, countryItems: new Map(), addedAppids: [] };
  }
  const filled = await fillWishlistStoreItems(steamId, home, CATALOG_REQUEST, undefined, pageCount ?? appids.length, shareToken);
  mergeAppIds(appids, filled.appids);
  const countryItems = new Map([[home, filled.storeItems]]);
  const catalog = new Map([...filled.storeItems].map(([appid, item]) => [appid, catalogFromStoreItem(appid, item)]));
  const missingMetadata = appids.some((appid) => {
    const item = catalog.get(appid);
    return !item || item.delisted || item.title === `App ${appid}` || !item.capsule ||
      (item.releasedAt === null && !item.comingSoon);
  });
  if (missingMetadata) {
    const regions = [...new Set(countries)].filter(country => country !== home);
    const extras = await Promise.all(regions.map(country =>
      fillWishlistStoreItems(steamId, country, CATALOG_REQUEST, undefined, appids.length, shareToken)));
    for (const [index, extra] of extras.entries()) {
      countryItems.set(regions[index], extra.storeItems);
      mergeCatalog(catalog, new Map([...extra.storeItems].map(([appid, item]) => [appid, catalogFromStoreItem(appid, item)])));
    }
  }
  const games = appids.map((appid) => {
    const item = catalog.get(appid);
    return {
      appid,
      title: item?.title ?? `App ${appid}`,
      comingSoon: item?.comingSoon ?? false,
      releasedAt: item?.releasedAt ?? null,
      free: item?.free ?? false,
      delisted: item?.delisted ?? true,
      capsule: item?.capsule ?? capsuleOf(appid),
    };
  });
  const previousIds = new Set(state.games?.map(game => game.appid));
  if (!shareToken) cacheSet(key, games);
  return {
    games, refreshed: true, countryItems, tagIds: filled.tagIds,
    addedAppids: games.filter(game => isPricedGame(game) && !previousIds.has(game.appid)).map(game => game.appid),
  };
};
