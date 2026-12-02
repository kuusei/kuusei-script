import { loadValue, saveValue } from "@/shared";
import { logWishlist } from "../requests/request-meter";
import { fetchWishlistSortedPage, steamRequest } from "./steam-http";
import { loggedInSteamId } from "./steam-id";

export type WishlistTag = { id: string; name: string };
export type WishlistTags = {
  available: boolean;
  editable: boolean;
  categories: WishlistTag[];
  items: Record<string, string[]>;
  warning: string | null;
};
const cacheKey = (steamId: string) => `wishlist-tags-v1:${steamId}`;
const TAG_CACHE_TTL_MS = 5 * 60 * 1000;
type CachedTags = Pick<WishlistTags, "categories" | "items"> & { fetchedAt?: number };
const categoryId = (id: unknown): id is string => typeof id === "string" && /^[1-9]\d*$/.test(id);
const parseCategories = (raw: unknown): WishlistTag[] => {
  if (!Array.isArray(raw)) throw new Error("Steam 标签数据格式异常");
  return raw.map((item: { categoryid?: unknown; name?: unknown }) => {
    if (!categoryId(item?.categoryid) || typeof item.name !== "string") throw new Error("Steam 标签数据格式异常");
    return { id: item.categoryid, name: item.name };
  });
};
const requireOwner = (steamId: string, tags: WishlistTags) => {
  if (!tags.editable || loggedInSteamId() !== steamId) throw new Error("只能编辑当前登录账号自己的愿望单标签");
};

export const persistWishlistTags = (steamId: string, tags: WishlistTags, shareToken = "", fetchedAt?: number) => {
  // Shared links may expose different subsets; never reuse data across share permissions.
  if (tags.available && !shareToken) {
    // Editing one game must not extend the freshness of the entire wishlist.
    fetchedAt ??= loadValue<CachedTags | null>(cacheKey(steamId), null)?.fetchedAt;
    saveValue(cacheKey(steamId), { categories: tags.categories, items: tags.items, fetchedAt });
  }
};

export const removeCachedWishlistGameTags = (steamId: string, appid: number) => {
  const key = cacheKey(steamId);
  const cached = loadValue<CachedTags | null>(key, null);
  if (!cached || cached.items[appid] === undefined) return;
  delete cached.items[appid];
  saveValue(key, cached);
};

export const loadWishlistTags = async (
  steamId: string, country: string, shareToken = "", memberships?: Record<string, string[]>,
  options: { force?: boolean } = {},
): Promise<WishlistTags> => {
  const empty: WishlistTags = { available: false, editable: false, categories: [], items: {}, warning: null };
  let own = false;
  try {
    const viewer = loggedInSteamId();
    own = !shareToken && viewer === steamId;
    if (!own && !shareToken) {
      logWishlist("跳过愿望单标签", { reason: viewer ? "非当前账号的愿望单" : "未识别到 Steam 登录账号" });
      return empty;
    }
    const cached = own ? loadValue<CachedTags | null>(cacheKey(steamId), null) : null;
    const age = cached?.fetchedAt == null ? Infinity : Date.now() - cached.fetchedAt;
    if (cached && !options.force && !memberships && age >= 0 && age < TAG_CACHE_TTL_MS) {
      return { ...empty, categories: cached.categories, items: cached.items, available: true, editable: true };
    }
    const [definitions, wishlist] = await Promise.all([
      steamRequest<{ categories?: unknown[] }>(own ? "Wishlist/GetWishlistCategories" : "Wishlist/GetSharedWishlistCategories",
        own ? {} : { steamid: steamId, share_token: shareToken }, { session: Boolean(viewer), retry: false }),
      // Reuse memberships from the catalog request within the same access scope.
      memberships ? Promise.resolve(Object.entries(memberships).map(([appid, category_ids]) => ({ appid: Number(appid), category_ids })))
        : fetchWishlistSortedPage(steamId, country, {}, { shareToken, retry: false }),
    ]);
    const categories = parseCategories(definitions.categories ?? []);
    const items: Record<string, string[]> = {};
    for (const item of wishlist) {
      if (!item.appid || !Number.isSafeInteger(item.appid) || item.appid < 0 ||
        item.category_ids !== undefined && !item.category_ids.every(categoryId)) {
        throw new Error("Steam 愿望单标签数据格式异常");
      }
      items[item.appid] = [...new Set(item.category_ids ?? [])];
    }
    const tags: WishlistTags = { available: true, editable: own, categories, items, warning: null };
    persistWishlistTags(steamId, tags, own ? "" : shareToken, Date.now());
    return tags;
  } catch (error) {
    const cached = own ? loadValue<CachedTags | null>(cacheKey(steamId), null) : null;
    return { ...empty, ...(cached ? { categories: cached.categories, items: cached.items, available: true } : {}),
      warning: error instanceof Error ? error.message : "标签读取失败" };
  }
};
export const matchesWishlistTags = (ids: string[] | undefined, selected: ReadonlySet<string>, excluded?: ReadonlySet<string>) => {
  if (selected.size === 0 && !excluded?.size) return true;
  if (ids === undefined) return false;
  if (excluded?.has("0") && ids.length === 0 || ids.some((id) => excluded?.has(id))) return false;
  return selected.size === 0 || selected.has("0") && ids.length === 0 || ids.some((id) => selected.has(id));
};

export type TagEdits = { add: string[]; remove: string[]; create: string[] };
export const saveGameTags = async (steamId: string, appid: number, tags: WishlistTags, edits: TagEdits) => {
  requireOwner(steamId, tags);
  if (!Number.isSafeInteger(appid) || appid <= 0 || ![...edits.add, ...edits.remove].every(categoryId) ||
    edits.create.some((name) => !name.trim() || name.length > 500)) throw new Error("标签修改内容无效");
  const failures: string[] = [];
  const ids = new Set(tags.items[appid] ?? []);
  for (const id of edits.remove) {
    try { await steamRequest("Wishlist/RemoveWishlistItemCategory", { appid, categoryid: id }, { details: { appid }, session: true }); ids.delete(id); }
    catch (error) { failures.push(`移除 ${tags.categories.find((tag) => tag.id === id)?.name ?? id}：${(error as Error).message}`); }
  }
  for (const input of [...edits.add.map((id) => ({ categoryid: id })), ...edits.create.map((name) => ({ category_name: name }))]) {
    try {
      const result = await steamRequest("Wishlist/AddWishlistItemCategory", { appid, ...input }, { details: { appid }, session: true });
      const [category] = parseCategories([result]);
      ids.add(category.id);
      const existing = tags.categories.find((tag) => tag.id === category.id);
      if (existing) existing.name = category.name;
      else tags.categories.push(category);
    } catch (error) { failures.push(`添加 ${"category_name" in input ? input.category_name : tags.categories.find((tag) => tag.id === input.categoryid)?.name ?? input.categoryid}：${(error as Error).message}`); }
  }
  tags.items[appid] = [...ids];
  persistWishlistTags(steamId, tags);
  return failures;
};
export const renameWishlistTag = async (steamId: string, tags: WishlistTags, id: string, name: string) => {
  if (!categoryId(id) || !name.trim() || name.length > 500) throw new Error("标签名称无效");
  requireOwner(steamId, tags);
  await steamRequest("Wishlist/RenameWishlistCategory", { categoryid: id, name }, { session: true });
  const category = tags.categories.find((tag) => tag.id === id);
  if (category) category.name = name;
  persistWishlistTags(steamId, tags);
};
