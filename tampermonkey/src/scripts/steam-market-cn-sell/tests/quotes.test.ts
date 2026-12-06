import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { loadChinaLowest, loadCurrencyPerCny } from "../quotes";

function mockRequests(t: TestContext) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "GM_xmlhttpRequest");
  const requests: Parameters<typeof GM_xmlhttpRequest>[0][] = [];
  Object.defineProperty(globalThis, "GM_xmlhttpRequest", {
    configurable: true,
    value: (options: Parameters<typeof GM_xmlhttpRequest>[0]) => requests.push(options),
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "GM_xmlhttpRequest", previous);
    else Reflect.deleteProperty(globalThis, "GM_xmlhttpRequest");
  });
  return {
    requests,
    respond(body: unknown, status = 200, request = requests[requests.length - 1]) {
      const response = { status, responseText: typeof body === "string" ? body : JSON.stringify(body) } as Tampermonkey.Response<unknown>;
      request.onload?.call(response, response);
    },
  };
}

// MarketDB CNY response captured on 2026-11-23, restricted to the supported currencies.
const fixture = {
  timestamp: 1795381200000,
  last_checked: 1795414056360,
  base: "CNY",
  rates: [
    { currency_id: 18, market_id: 2018, code: "UAH", symbol: "₴", rate: 6.699 },
    { currency_id: 24, market_id: 2024, code: "INR", symbol: "₹", rate: 13.801 },
  ],
};

test("shares MarketDB requests, caches for one hour, rejects invalid responses and retries failures", async (t) => {
  let now = 1_800_000_000_000;
  const previousNow = Date.now;
  Date.now = () => now;
  t.after(() => { Date.now = previousNow; });
  const { requests, respond } = mockRequests(t);

  const pending = Promise.all([loadCurrencyPerCny("INR"), loadCurrencyPerCny("UAH")]);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, "https://marketdb.info/api/v1/exchange-rates?base=CNY");
  assert.equal(requests[0].anonymous, true);
  respond(fixture);
  assert.deepEqual(await pending, [13.801, 6.699]);
  now += 3_599_999;
  assert.equal(await loadCurrencyPerCny("UAH"), 6.699);
  assert.equal(requests.length, 1);
  now++;

  for (const body of [
    { ...fixture, base: "USD" },
    { ...fixture, rates: { INR: 13.801, UAH: 6.699 } },
    { ...fixture, rates: [{ code: "INR", rate: 13.801 }] },
    { ...fixture, rates: [{ code: "INR", rate: 13.801 }, { code: "UAH", rate: "6.699" }] },
  ]) {
    const failure = assert.rejects(loadCurrencyPerCny("INR"), /Steam 市场汇率/);
    respond(body);
    await failure;
  }
  const limited = assert.rejects(loadCurrencyPerCny("INR"), /频繁/);
  respond({}, 429);
  await limited;
  const maintained = assert.rejects(loadCurrencyPerCny("UAH"), /503/);
  respond({}, 503);
  await maintained;
  const retry = loadCurrencyPerCny("UAH");
  respond({ ...fixture, rates: fixture.rates.map((entry) => ({ ...entry, rate: entry.rate + 1 })) });
  assert.equal(await retry, 7.699);
});

test("queries only the Steam CNY lowest price using the item name", async (t) => {
  const { requests, respond } = mockRequests(t);
  const item = { appid: 730, marketHashName: 'Test & "quote" [case];' };

  const pending = loadChinaLowest(item);
  assert.equal(requests.length, 1);
  const request = requests[0];
  const url = new URL(request.url);
  assert.equal(request.anonymous, true);
  assert.equal(url.origin, "https://steamcommunity.com");
  assert.equal(url.pathname, "/market/priceoverview/");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    appid: "730", country: "CN", currency: "23", market_hash_name: item.marketHashName,
  });
  respond({ success: true, lowest_price: "¥ 3.38", median_price: "¥ 3.37", volume: "35,853" });
  assert.equal(await pending, 338);
  assert.equal(requests.length, 1);
});

test("rejects unavailable and non-CNY quotes and allows retry", async (t) => {
  const { respond } = mockRequests(t);
  const item = { appid: 730, marketHashName: "Fever Case" };

  const empty = assert.rejects(loadChinaLowest(item), /暂无在售报价/);
  respond({ success: true });
  await empty;

  const wrongCurrency = assert.rejects(loadChinaLowest(item), /有效的人民币报价/);
  respond({ success: true, lowest_price: "₹ 47" });
  await wrongCurrency;

  const limited = assert.rejects(loadChinaLowest(item), /频繁/);
  respond({}, 429);
  await limited;

  const retry = loadChinaLowest(item);
  respond({ success: true, lowest_price: "￥ 3.38" });
  assert.equal(await retry, 338);
});
