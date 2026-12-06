import { parseCnyAmount } from "./price";

const MARKET = "https://steamcommunity.com/market/priceoverview/";
const MARKET_CURRENCY = { country: "CN", currency: "23" };
const RATES = "https://marketdb.info/api/v1/exchange-rates?base=CNY";

export type ItemKey = { appid: number; marketHashName: string };

function getJson(url: string, label: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    GM_xmlhttpRequest({
      method: "GET",
      url,
      anonymous: true,
      timeout: 12_000,
      onload(response) {
        if (response.status !== 200) {
          reject(new Error(response.status === 429
            ? `${label}查询过于频繁，请稍后再试。`
            : `${label}查询失败（${response.status}）。`));
          return;
        }
        try {
          resolve(JSON.parse(response.responseText));
        } catch {
          reject(new Error(label + "返回的数据无效。"));
        }
      },
      onerror: () => reject(new Error(`${label}查询失败，请检查网络。`)),
      ontimeout: () => reject(new Error(`${label}查询超时，请重试。`)),
    });
  });
}

function parseCnyQuote(text: unknown) {
  const match = typeof text === "string" && /^[¥￥](.+)$/.exec(text.trim());
  return match ? parseCnyAmount(match[1]) : null;
}

export async function loadChinaLowest({ appid, marketHashName }: ItemKey) {
  const url = new URL(MARKET);
  url.search = new URLSearchParams({
    appid: String(appid),
    ...MARKET_CURRENCY,
    market_hash_name: marketHashName,
  }).toString();
  const data = await getJson(url.href, "国区报价") as {
    success?: unknown;
    lowest_price?: unknown;
  } | null;
  if (!data?.success) throw new Error("Steam 未返回国区报价。");
  if (!data.lowest_price) throw new Error("国区暂无在售报价。");
  const cents = parseCnyQuote(data.lowest_price);
  if (cents === null) throw new Error("Steam 未返回有效的人民币报价。");
  return cents;
}

type WalletCurrency = "INR" | "UAH";
type Rates = { base: "CNY"; rates: { code: string; rate: unknown }[] };

let cachedRates: { rates: Rates; expiresAt: number } | undefined;
let pendingRates: Promise<Rates> | undefined;

export async function loadCurrencyPerCny(currency: WalletCurrency) {
  const now = Date.now();
  let data = cachedRates && cachedRates.expiresAt > now ? cachedRates.rates : undefined;
  if (!data) {
    pendingRates ??= getJson(RATES, "汇率").then((response) => {
      const result = response as Partial<Rates> | null;
      const entries = result?.rates;
      if (result?.base !== "CNY" || !Array.isArray(entries)
        || !["INR", "UAH"].every((code) => entries.some((entry) => entry?.code === code && isValidRate(entry.rate)))) {
        throw new Error("未取得有效的 Steam 市场汇率。");
      }
      const rates = result as Rates;
      cachedRates = { rates, expiresAt: Date.now() + 3_600_000 };
      return rates;
    }).finally(() => { pendingRates = undefined; });
    data = await pendingRates;
  }
  const rate = data.rates.find((entry) => entry?.code === currency)?.rate;
  if (!isValidRate(rate)) throw new Error(`未取得有效的人民币兑 ${currency} 汇率。`);
  return rate;
}

function isValidRate(rate: unknown): rate is number {
  return typeof rate === "number" && Number.isFinite(rate) && rate > 0;
}
