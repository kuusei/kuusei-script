import { sleep } from "@/shared";

import { WISHLIST_STORE_FILL_MAX, WISHLIST_STORE_PAGE_SIZE } from "../config";
import { logWishlist, noteRequest } from "../requests/request-meter";
import { queueApiRequest } from "../requests/request-queue";
import { loggedInSteamId } from "./steam-id";
import { decodeSteamMessage, encodeSteamMessage, steamRpcs } from "./steam-protobuf";

const MAX_ATTEMPTS = 8;
const INITIAL_MS = 1000;
const MAX_MS = 60_000;
const RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

const backoffMs = (attempt: number) => {
  const exp = Math.min(INITIAL_MS * 2 ** attempt, MAX_MS);
  return exp + Math.floor(Math.random() * 250);
};

const STORE_ORIGIN = "https://store.steampowered.com";
const GET_ITEMS = "StoreBrowse/GetItems";
const MAX_GET_URL = 7800;
const MAX_GET_ITEMS = 250;

export type GetItemsContext = {
  language: string;
  country_code: string;
};

export type SteamStoreAssets = {
  asset_url_format?: string;
  small_capsule?: string;
  header?: string;
  main_capsule?: string;
};

export type SteamPurchaseOption = {
  packageid?: number;
  bundleid?: number;
  final_price_in_cents?: string;
  original_price_in_cents?: string;
  formatted_final_price?: string;
  discount_pct?: number;
  active_discounts?: { discount_end_date?: number }[];
  purchase_option_name?: string;
  included_game_count?: number;
};

export type SteamStoreItem = {
  id?: number;
  appid?: number;
  success?: number;
  visible?: boolean;
  name?: string;
  is_free?: boolean;
  unvailable_for_country_restriction?: boolean;
  assets?: SteamStoreAssets;
  release?: {
    is_coming_soon?: boolean;
    steam_release_date?: number;
    original_release_date?: number;
  };
  best_purchase_option?: SteamPurchaseOption;
  purchase_options?: SteamPurchaseOption[];
};

export type WishlistSortedItem = {
  appid?: number;
  category_ids?: string[];
  store_item?: SteamStoreItem;
};

const parseSortedAppIds = (items: WishlistSortedItem[]) =>
  items.map((item) => item.appid).filter((appid): appid is number => Number.isFinite(appid));

const hasStoreItem = (item: WishlistSortedItem) =>
  Boolean(item.store_item && Object.keys(item.store_item).length > 0);

export const fetchWishlistSortedPage = async (
  steamId: string,
  country: string,
  dataRequest: Record<string, boolean>,
  { startIndex = 0, pageSize = WISHLIST_STORE_PAGE_SIZE, shareToken = "", retry = true } = {},
) => {
  const data = await steamRequest<{ items?: WishlistSortedItem[] }>("Wishlist/GetWishlistSortedFiltered", {
    steamid: steamId,
    context: { language: "schinese", country_code: country },
    data_request: dataRequest,
    start_index: startIndex,
    page_size: pageSize,
    share_token: shareToken || undefined,
  }, { details: { country, offset: startIndex, limit: pageSize }, session: Boolean(loggedInSteamId()), retry });
  return data.items ?? [];
};

export const fillWishlistStoreItems = async (
  steamId: string,
  country: string,
  dataRequest: Record<string, boolean>,
  needed?: Set<number>,
  knownCount = 0,
  shareToken = "",
) => {
  const storeItems = new Map<number, SteamStoreItem>();
  const appids: number[] = [];
  const listed = new Set<number>();
  const tagIds: Record<string, string[]> = {};
  let start = 0;
  for (let page = 0; page < 100; page++) {
    const remain = listed.size > 0 ? listed.size - start : 0;
    const pageSize =
      remain > 0
        ? Math.min(WISHLIST_STORE_FILL_MAX, remain)
        : Math.min(Math.max(knownCount, WISHLIST_STORE_PAGE_SIZE), WISHLIST_STORE_FILL_MAX);
    if (listed.size > 0 && start >= listed.size) {
      break;
    }
    const items = await fetchWishlistSortedPage(steamId, country, dataRequest, { startIndex: start, pageSize, shareToken });
    const pageIds = parseSortedAppIds(items);
    if (pageIds.length === 0) {
      break;
    }
    for (const appid of pageIds) {
      if (!listed.has(appid)) {
        listed.add(appid);
        appids.push(appid);
      }
    }
    let filled = 0;
    for (const item of items) {
      if (item.appid && (item.category_ids === undefined || Array.isArray(item.category_ids) &&
        item.category_ids.every((id) => typeof id === "string" && /^[1-9]\d*$/.test(id)))) {
        tagIds[item.appid] = [...new Set(item.category_ids ?? [])];
      }
      if (item.appid && hasStoreItem(item) && item.store_item && !storeItems.has(item.appid)) {
        storeItems.set(item.appid, item.store_item);
        filled += 1;
      }
    }
    if (needed && [...needed].every((appid) => storeItems.has(appid) || (listed.size > 0 && !listed.has(appid)))) {
      break;
    }
    if (listed.size > 0 && storeItems.size >= listed.size) {
      break;
    }
    if (listed.size > 0 && listed.size <= pageSize) {
      break;
    }
    if (start > 0 && filled === 0) {
      break;
    }
    start += pageSize;
    if (start >= listed.size) {
      break;
    }
  }
  return { appids, storeItems, resolved: listed, tagIds };
};

const getItemsInput = (appids: number[], context: GetItemsContext, dataRequest: Record<string, boolean>) => ({
  ids: appids.map(appid => ({ appid })), context, data_request: dataRequest,
});

export const PRICE_DATA_REQUEST: Record<string, boolean> = {
  include_all_purchase_options: true,
};

export const chunkGetItems = (
  appids: number[],
  context: GetItemsContext,
  dataRequest: Record<string, boolean>,
) => {
  const groups: number[][] = [];
  let current: number[] = [];
  for (const appid of appids) {
    const next = current.concat(appid);
    const fits = next.length <= MAX_GET_ITEMS && steamUrl(GET_ITEMS,
      encodeSteamMessage(steamRpcs[GET_ITEMS].request, getItemsInput(next, context, dataRequest))).length <= MAX_GET_URL;
    if (current.length > 0 && !fits) {
      groups.push(current);
      current = [appid];
    } else {
      current = next;
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
};

export const fetchStoreItems = async (appids: number[], context: GetItemsContext, dataRequest: Record<string, boolean>) => {
  const response = await steamRequest<{ store_items?: SteamStoreItem[] }>(GET_ITEMS,
    getItemsInput(appids, context, dataRequest), { details: { country: context.country_code, appCount: appids.length } });
  return response.store_items ?? [];
};

const steamUrl = (method: string, payload?: Uint8Array) => {
  const url = new URL(`/um/${method}/`, STORE_ORIGIN);
  if (payload) url.searchParams.set("input_protobuf_encoded", btoa(String.fromCharCode(...payload)));
  return url.href;
};

const dataSummary = (data: object) => {
  const { items, store_items, categories, wishlist_count } = data as {
    items?: WishlistSortedItem[]; store_items?: SteamStoreItem[]; categories?: unknown[]; wishlist_count?: number;
  };
  if (wishlist_count !== undefined) return { wishlistCount: wishlist_count };
  const catalog = store_items ?? items?.flatMap(item => item.store_item ? [item.store_item] : []);
  const records = items ?? store_items;
  if (!records) return { records: categories?.length ?? 0 };
  return {
    records: records.length,
    ...(catalog?.length ? { storeRecords: catalog.length } : {}),
    sample: (catalog?.length ? catalog : records).slice(0, 3).map(item => ({
      appid: item.appid,
      price: "best_purchase_option" in item ? item.best_purchase_option?.formatted_final_price : undefined,
    })),
  };
};

export const steamRequest = async <T extends object>(
  method: string, input: object, { details = {}, session = false, retry = true } = {},
): Promise<T> => {
  const rpc = steamRpcs[method];
  const payload = encodeSteamMessage(rpc.request, input);
  const url = steamUrl(method, rpc.write ? undefined : payload);
  const label = `${rpc.write ? "POST" : "GET"} /um/${method}/`;
  const attempts = rpc.write || !retry ? 1 : MAX_ATTEMPTS;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const result = await queueApiRequest(url, async () => {
      if (attempt === 0) noteRequest();
      const started = performance.now();
      logWishlist("Steam 请求", { method: label, attempt: attempt + 1, ...details });
      let response: Response;
      try {
        response = await fetch(url, {
          method: rpc.write ? "POST" : "GET",
          mode: "same-origin",
          credentials: session ? "same-origin" : "omit",
          redirect: "manual",
          signal: AbortSignal.timeout(20_000),
          headers: { Accept: "application/octet-stream", ...(rpc.write && { "Content-Type": "application/octet-stream" }) },
          ...(rpc.write && { body: payload }),
        });
      } catch {
        logWishlist("Steam 请求失败", { method: label, elapsedMs: Math.round(performance.now() - started) });
        return { retry: true, error: new Error(`Steam ${method} 请求失败或超时`) };
      }
      const eresult = response.headers.get("x-eresult");
      const status = { method: label, http: response.status, eresult, elapsedMs: Math.round(performance.now() - started), ...details };
      if (!response.ok || (eresult !== null && eresult !== "1") || (rpc.write && eresult !== "1")) {
        logWishlist("Steam 请求失败", status);
        const login = response.status === 401 || response.type === "opaqueredirect" || response.status === 302;
        return {
          retry: RETRY_STATUSES.has(response.status),
          error: new Error(login ? "Steam 会话不可用，请在商店登录后重试" :
            `Steam ${method} 失败，HTTP ${response.status}${eresult ? `，结果 ${eresult}` : ""}`),
        };
      }
      try {
        if (!response.headers.get("content-type")?.startsWith("application/octet-stream")) {
          throw new Error("Steam 响应格式异常");
        }
        const data = decodeSteamMessage<T>(rpc.response, new Uint8Array(await response.arrayBuffer()));
        logWishlist("Steam 响应数据", { ...status, ...dataSummary(data) });
        return { data };
      } catch (error) {
        logWishlist("Steam 响应解析失败", status);
        throw error;
      }
    });
    if (result.data) return result.data;
    if (!result.retry || attempt + 1 === attempts) throw result.error;
    const wait = backoffMs(attempt);
    logWishlist("Steam 请求重试", { method: label, waitMs: Math.round(wait) });
    await sleep(wait);
  }
  throw new Error(`Steam ${method} 请求失败`);
};
