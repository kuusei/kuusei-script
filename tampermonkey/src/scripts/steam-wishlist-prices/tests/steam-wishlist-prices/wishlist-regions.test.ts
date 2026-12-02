import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { steamInput, steamReply } from "./steam-fixture";
import { cacheGet, cachePeek, cacheSet, fxCacheKey, LIST_TTL_MS, wishlistCacheKey } from "../../cache/cache";
import { fetchWishlistAppIds, importWishlistGames, loadSteamWishlist, removeWishlistGame } from "../../steam/steam-wishlist";
import { parseWishlistLinks, steamAppUrl } from "../../steam/wishlist-links";
import { estimateCountryFillRequests, loadSteamCountryPrices } from "../../pricing/steam-prices";
import { estimateOpeningRequests } from "../../requests/estimate-opening";
import type { SteamStoreItem } from "../../steam/steam-http";

const storage = new Map<string, unknown>();
const originalFetch = globalThis.fetch;
const originalDocument = globalThis.document;
const originalGm = globalThis.GM_xmlhttpRequest;
const requests: { kind: string; country?: string; ids?: number[] }[] = [];
let appids: number[];
let regional: Record<string, SteamStoreItem[]>;
let byId: Record<string, SteamStoreItem[]>;

const item = (appid: number, country: string): SteamStoreItem => ({
  appid, success: 1, visible: true, name: `Game ${appid}`,
  release: { steam_release_date: 1700000000, is_coming_soon: false },
  assets: { asset_url_format: `steam/apps/${appid}/abcdefabcdef/` + "${FILENAME}", small_capsule: "capsule.jpg" },
  best_purchase_option: {
    final_price_in_cents: country === "US" ? "999" : country === "JP" ? "12000" : "7000",
    original_price_in_cents: "20000", discount_pct: country === "US" ? 50 : 40,
    active_discounts: [],
  },
});

beforeEach(() => {
  storage.clear(); requests.length = 0; appids = [1]; regional = {}; byId = {};
  Object.assign(globalThis, {
    GM_getValue: (key: string, fallback: unknown) => storage.get(key) ?? fallback,
    GM_setValue: (key: string, value: unknown) => storage.set(key, structuredClone(value)),
    GM_xmlhttpRequest: undefined,
    document: { getElementById: () => null },
  });
  globalThis.fetch = (async (raw: string | URL | Request) => {
    const url = new URL(String(raw));
    if (url.pathname.includes("/GetWishlist/")) {
      requests.push({ kind: "ids" });
      return steamReply(url, { items: appids.map(appid => ({ appid })) });
    }
    const input = steamInput(url);
    const country = input.context.country_code;
    if (url.pathname.includes("GetWishlistSortedFiltered")) {
      requests.push({ kind: "wishlist", country });
      const items = regional[country] ?? [];
      return steamReply(url, { items: appids.map(appid => ({
        appid, store_item: items.find(item => item.appid === appid || item.id === appid),
      })) });
    }
    if (url.pathname.includes("/GetItems/")) {
      requests.push({ kind: "items", country, ids: input.ids.map((id: { appid: number }) => id.appid) });
      return steamReply(url, { store_items: byId[country] ?? [] });
    }
    return new Response("Unexpected request");
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.document = originalDocument;
  globalThis.GM_xmlhttpRequest = originalGm;
});

const pricedIds = (wishlist: Awaited<ReturnType<typeof loadSteamWishlist>>) => wishlist.games
  .filter(game => !game.delisted && !game.comingSoon && !game.free).map(game => game.appid);

test("wishlist imports accept Steam IDs with or without a slug and report invalid lines", () => {
  const input = [
    " https://store.steampowered.com/app/17410/Mirrors_Edge/ ",
    steamAppUrl(17410), "", `${steamAppUrl(220)}/?l=schinese`,
    "https://store.steampowered.com.example/app/220", "Mirror's Edge",
    "https://store.steampowered.com/bundle/220", steamAppUrl(0), steamAppUrl(4294967296),
  ].join("\r\n");
  assert.deepEqual(parseWishlistLinks(input), {
    appids: [17410, 220],
    invalid: input.split("\r\n").slice(4).map((text, index) => ({ line: index + 5, text })),
  });
  assert.deepEqual(parseWishlistLinks([17410, 220].map(steamAppUrl).join("\n")).appids, [17410, 220]);
});

test("wishlist imports skip existing games and retain partial successes for refresh and retry", async () => {
  const owner = "76561199423692922";
  const other = "76561199423692923";
  Object.assign(globalThis, { document: { getElementById: () => ({
    textContent: JSON.stringify({ UserConfig: { logged_in: true, steamid: owner } }),
  }) } });
  const ownerKey = wishlistCacheKey(owner, "IN", owner);
  const publicKey = wishlistCacheKey(owner, "CN");
  const otherKey = wishlistCacheKey(other, "CN", owner);
  for (const key of [ownerKey, publicKey, otherKey]) cacheSet(key, [{ appid: 220 }]);
  const operations: (string | number)[] = [];
  globalThis.fetch = (async (raw, init) => {
    const url = new URL(String(raw));
    assert.equal(init?.mode, "same-origin");
    assert.equal(init?.credentials, "same-origin");
    if (url.pathname.includes("/GetWishlist/")) {
      operations.push("read");
      return steamReply(url, { items: [{ appid: 220 }] });
    }
    assert.equal(url.pathname, "/um/Wishlist/AddToWishlist/");
    assert.equal(init?.method, "POST");
    const { appid } = steamInput(url, init);
    operations.push(appid!);
    return appid === 17410 ? steamReply(url, { wishlist_count: 2 }) : steamReply(url, {}, "15");
  }) as typeof fetch;
  const progress: number[] = [];
  await assert.rejects(importWishlistGames(other, [17410], () => {}), /当前登录账号/);
  assert.deepEqual(operations, []);
  const result = await importWishlistGames(owner, [220, 17410, 17410, 440], count => progress.push(count));
  assert.deepEqual(operations, ["read", 17410, 440]);
  assert.deepEqual(progress, [1, 2, 3]);
  assert.deepEqual(result.added, [17410]);
  assert.equal(result.skipped, 1);
  assert.equal(result.wishlistCount, 2);
  assert.deepEqual(result.failed.map(row => row.appid), [440]);
  assert.match(result.failed[0].reason, /结果 15/);
  assert.equal(cacheGet(ownerKey, LIST_TTL_MS), null);
  assert.equal(cacheGet(publicKey, LIST_TTL_MS), null);
  assert.deepEqual(cachePeek(ownerKey), [{ appid: 220 }]);
  assert.deepEqual(cacheGet(otherKey, LIST_TTL_MS), [{ appid: 220 }]);
});

test("an empty owned wishlist can open a report for import", async () => {
  const owner = "76561199423692922";
  Object.assign(globalThis, { document: { getElementById: () => ({
    textContent: JSON.stringify({ UserConfig: { logged_in: true, steamid: owner } }),
  }) } });
  appids = [];
  const known = await fetchWishlistAppIds(owner);
  assert.deepEqual(known, []);
  assert.deepEqual((await loadSteamWishlist(owner, "IN", 0, ["IN"], known)).games, []);
  assert.deepEqual(requests, [{ kind: "ids" }]);
  await assert.rejects(fetchWishlistAppIds("76561199423692923"), /愿望单为空或未公开/);
});

test("a confirmed Steam removal prunes only that game and keeps cache timestamps", async () => {
  const owner = "76561199423692922";
  const other = "76561199423692923";
  Object.assign(globalThis, { document: { getElementById: () => ({
    textContent: JSON.stringify({ UserConfig: { logged_in: true, steamid: owner } }),
  }) } });
  const keys = [wishlistCacheKey(owner, "CN", owner), wishlistCacheKey(owner, "US")];
  const otherKey = wishlistCacheKey(other, "CN", owner);
  const games = [{ appid: 220 }, { appid: 440 }];
  for (const key of [...keys, otherKey]) cacheSet(key, games);
  const timestamps = keys.map(key => (storage.get(key) as { timestamp: number }).timestamp);
  const tagKey = `wishlist-tags-v1:${owner}`;
  storage.set(tagKey, { categories: [], items: { 220: ["2"], 440: [] }, fetchedAt: 123 });

  let requests = 0;
  let result = "15";
  globalThis.fetch = (async (raw, init) => {
    requests++;
    const url = new URL(String(raw));
    assert.equal(url.pathname, "/um/Wishlist/RemoveFromWishlist/");
    assert.equal(init?.method, "POST");
    assert.equal(init?.mode, "same-origin");
    assert.equal(init?.credentials, "same-origin");
    assert.equal(steamInput(url, init).appid, 220);
    return steamReply(url, { wishlist_count: 1 }, result);
  }) as typeof fetch;

  await assert.rejects(removeWishlistGame(other, 220), /当前登录账号/);
  await assert.rejects(removeWishlistGame(owner, 0), /游戏 ID/);
  assert.equal(requests, 0);
  await assert.rejects(removeWishlistGame(owner, 220), /结果 15/);
  assert.equal(requests, 1);
  for (const key of keys) assert.deepEqual(cachePeek(key), games);
  result = "1";
  assert.equal(await removeWishlistGame(owner, 220), 1);
  assert.equal(requests, 2);
  for (const [index, key] of keys.entries()) {
    assert.deepEqual(cachePeek(key), [{ appid: 440 }]);
    assert.equal((storage.get(key) as { timestamp: number }).timestamp, timestamps[index]);
  }
  assert.deepEqual(cachePeek(otherKey), games);
  assert.deepEqual(storage.get(tagKey), { categories: [], items: { 440: [] }, fetchedAt: 123 });
});

const trackRegionalConcurrency = (endpoint = "GetWishlistSortedFiltered") => {
  const fetch = globalThis.fetch;
  const active = new Set<string>();
  let peak = 0;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (!url.pathname.includes(endpoint)) return fetch(input, init);
    const country = steamInput(url).context.country_code;
    active.add(country);
    peak = Math.max(peak, active.size);
    try {
      const response = await fetch(input, init);
      await new Promise(resolve => setTimeout(resolve, country === "JP" ? 20 : 1));
      return response;
    } finally {
      active.delete(country);
    }
  }) as typeof fetch;
  return () => peak;
};

test("count preflight only reads IDs and reuses them without another wishlist-ID request", async () => {
  appids = [1, 2];
  regional = { CN: [item(1, "CN"), item(2, "CN")] };
  const ids = await fetchWishlistAppIds("1");
  assert.deepEqual(requests, [{ kind: "ids" }]);
  assert.equal(ids.length, 2);
  cacheSet(fxCacheKey, { fetchedAt: "today", usdTo: { CNY: 7 } });
  assert.equal(estimateOpeningRequests("1", "CN", 2, true), 1);
  const wishlist = await loadSteamWishlist("1", "CN", ids.length, ["CN"], ids);
  assert.deepEqual(ids, [1, 2]);
  assert.deepEqual(wishlist.games.map(game => game.appid), ids);
  assert.deepEqual(requests, [{ kind: "ids" }, { kind: "wishlist", country: "CN" }]);
});

test("unselected US is never requested when loading wishlist and selected regional prices", async () => {
  regional = { CN: [item(1, "CN")], JP: [item(1, "JP")] };
  const wishlist = await loadSteamWishlist("1", "CN", 1, ["CN", "JP"]);
  const prices = await loadSteamCountryPrices("1", ["CN", "JP"], pricedIds(wishlist), wishlist);
  assert.deepEqual(requests, [{ kind: "ids" }, { kind: "wishlist", country: "CN" }, { kind: "wishlist", country: "JP" }]);
  assert.equal(prices.get("CN")?.get(1)?.amount, 70);
  assert.equal(prices.get("JP")?.get(1)?.amount, 120);
  assert.equal(prices.has("US"), false);
});

test("selected US uses the normal regional price flow once and cached reopening makes no requests", async () => {
  regional = { CN: [item(1, "CN")], US: [item(1, "US")] };
  const wishlist = await loadSteamWishlist("1", "CN", 1, ["CN", "US"]);
  const prices = await loadSteamCountryPrices("1", ["CN", "US"], pricedIds(wishlist), wishlist);
  assert.deepEqual(requests, [{ kind: "ids" }, { kind: "wishlist", country: "CN" }, { kind: "wishlist", country: "US" }]);
  assert.equal(prices.get("US")?.get(1)?.amount, 9.99);
  assert.equal(prices.get("US")?.get(1)?.cut, 50);
  requests.length = 0;
  const cached = await loadSteamWishlist("1", "CN", 1, ["CN", "US"]);
  await loadSteamCountryPrices("1", ["CN", "US"], pricedIds(cached), cached);
  assert.equal(cached.refreshed, false);
  assert.deepEqual(requests, []);
});

test("selected region repairs missing metadata and delisted status and its prices are reused", async () => {
  regional = { CN: [{ appid: 1, success: 0, visible: false }], JP: [item(1, "JP")] };
  const wishlist = await loadSteamWishlist("1", "CN", 1, ["CN", "JP", "JP"]);
  assert.equal(wishlist.games[0].title, "Game 1");
  assert.equal(wishlist.games[0].delisted, false);
  assert.equal(wishlist.games[0].releasedAt, 1700000000);
  assert.match(wishlist.games[0].capsule, /capsule\.jpg$/);
  assert.equal(estimateCountryFillRequests(["CN", "JP"], [1], wishlist, 1), 0);
  const prices = await loadSteamCountryPrices("1", ["CN", "JP"], pricedIds(wishlist), wishlist);
  assert.equal(prices.get("JP")?.get(1)?.amount, 120);
  assert.equal(prices.get("CN")?.has(1), false);
  assert.deepEqual(requests, [{ kind: "ids" }, { kind: "wishlist", country: "CN" }, { kind: "wishlist", country: "JP" }]);
});

test("selected region fills assets and release date without replacing the home localized title", async () => {
  regional = { CN: [{ ...item(1, "CN"), name: "中文名", release: undefined, assets: undefined }], JP: [item(1, "JP")] };
  const wishlist = await loadSteamWishlist("1", "CN", 1, ["CN", "JP"]);
  assert.equal(wishlist.games[0].title, "中文名");
  assert.equal(wishlist.games[0].releasedAt, 1700000000);
  assert.match(wishlist.games[0].capsule, /capsule\.jpg$/);
  assert.equal(requests.some(request => request.country === "US"), false);
});

test("missing metadata loads at most three regions at once and keeps selection priority", async () => {
  appids = [1, 2];
  regional = {
    JP: [{ ...item(1, "JP"), name: "First region" }],
    HK: [{ ...item(1, "HK"), name: "Faster region" }],
    PK: [item(2, "PK")],
  };
  const peak = trackRegionalConcurrency();
  const wishlist = await loadSteamWishlist("1", "CN", 2, ["CN", "JP", "HK", "PK", "UA"]);
  assert.equal(peak(), 3);
  assert.deepEqual(wishlist.games.map(game => game.title), ["First region", "Game 2"]);
  assert.deepEqual([...wishlist.countryItems.keys()], ["CN", "JP", "HK", "PK", "UA"]);
  assert.deepEqual(requests.filter(request => request.country).map(request => request.country), ["CN", "JP", "HK", "PK", "UA"]);
});

test("pending regional prices are fetched three at a time and all results are retained", async () => {
  const countries = ["JP", "HK", "PK", "UA"];
  regional = Object.fromEntries(countries.map(country => [country, [item(1, country)]]));
  const peak = trackRegionalConcurrency();
  const progress: number[] = [];
  const prices = await loadSteamCountryPrices("1", countries, [1], {
    refreshed: true, addedAppids: [], countryItems: new Map(),
  }, (_, completed) => progress.push(completed));
  assert.equal(peak(), 3);
  assert.deepEqual([...prices].map(([country, deals]) => [country, deals.get(1)?.amount]),
    [["JP", 120], ["HK", 70], ["PK", 70], ["UA", 70]]);
  assert.deepEqual(progress, [1, 2, 3, 4]);
});

test("when every selected wishlist lacks metadata no other country or catalog fallback is requested", async () => {
  const wishlist = await loadSteamWishlist("1", "CN", 1, ["CN", "JP"]);
  assert.equal(wishlist.games[0].title, "App 1");
  assert.equal(wishlist.games[0].delisted, true);
  const prices = await loadSteamCountryPrices("1", ["CN", "JP"], pricedIds(wishlist), wishlist);
  assert.equal(prices.get("CN")?.size, 0);
  assert.equal(prices.get("JP")?.size, 0);
  assert.deepEqual(requests, [{ kind: "ids" }, { kind: "wishlist", country: "CN" }, { kind: "wishlist", country: "JP" }]);
});

test("US as the home country never triggers an implicit CN fallback", async () => {
  regional.JP = [item(1, "JP")];
  const wishlist = await loadSteamWishlist("1", "US", 1, ["US", "JP"]);
  assert.equal(wishlist.games[0].delisted, false);
  assert.deepEqual(requests, [{ kind: "ids" }, { kind: "wishlist", country: "US" }, { kind: "wishlist", country: "JP" }]);
});

test("missing prices in reused data are checked by ID only in that same selected country", async () => {
  byId.JP = [item(2, "JP")];
  const options = { refreshed: true, addedAppids: [], countryItems: new Map([
    ["JP", new Map([[1, item(1, "JP")]])],
  ]) };
  assert.equal(estimateCountryFillRequests(["JP"], [1, 2], options, 2), 1);
  const prices = await loadSteamCountryPrices("1", ["JP"], [1, 2], options);
  assert.equal(prices.get("JP")?.size, 2);
  assert.deepEqual(requests, [{ kind: "items", country: "JP", ids: [2] }]);
});

test("price gaps in reused regional data are filled concurrently", async () => {
  const countries = ["JP", "HK", "PK", "UA"];
  byId = Object.fromEntries(countries.map(country => [country, [item(2, country)]]));
  const peak = trackRegionalConcurrency("/GetItems/");
  const prices = await loadSteamCountryPrices("1", countries, [1, 2], {
    refreshed: true,
    addedAppids: [],
    countryItems: new Map(countries.map(country => [country, new Map([[1, item(1, country)]])])),
  });
  assert.equal(peak(), 3);
  assert.deepEqual(requests, countries.map(country => ({ kind: "items", country, ids: [2] })));
  for (const country of countries) assert.equal(prices.get(country)?.size, 2);
});

test("opening request estimates do not reserve a mandatory US wishlist or catalog fallback", () => {
  cacheSet(fxCacheKey, {});
  assert.equal(estimateOpeningRequests("1", "CN", 4001), 4);
  assert.equal(estimateOpeningRequests("1", "US", 4001), 4);
});
