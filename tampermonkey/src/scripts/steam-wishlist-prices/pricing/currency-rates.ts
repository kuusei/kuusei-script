import { request } from "@/shared";

import { cacheGet, cacheSet, fxCacheKey, FX_TTL_MS } from "../cache/cache";
import { logWishlist, noteRequest } from "../requests/request-meter";
import { queueApiRequest } from "../requests/request-queue";

export type UsdRates = {
  fetchedAt: string;
  usdTo: Record<string, number>;
};

const FX_URL = "https://open.er-api.com/v6/latest/USD";

export const loadUsdRates = async () => {
  const cached = cacheGet<UsdRates>(fxCacheKey, FX_TTL_MS);
  if (cached) {
    return cached;
  }
  const data = await queueApiRequest(FX_URL, async () => {
    noteRequest();
    logWishlist("汇率请求", { method: "GET /v6/latest/USD" });
    try {
      const response = await request({ url: FX_URL });
      if (response.status < 200 || response.status >= 300) throw new Error(`HTTP ${response.status}`);
      const data = JSON.parse(response.responseText) as { result?: string; rates?: Record<string, number> };
      logWishlist("汇率响应数据", { http: response.status, currencies: Object.keys(data.rates ?? {}).length, usdToCny: data.rates?.CNY });
      return data;
    } catch {
      logWishlist("汇率请求失败");
      throw new Error("汇率请求失败");
    }
  });
  if (data.result !== "success" || !data.rates?.CNY) {
    throw new Error("FX response missing CNY rate");
  }
  const rates: UsdRates = {
    fetchedAt: new Date().toISOString(),
    usdTo: data.rates,
  };
  cacheSet(fxCacheKey, rates);
  return rates;
};

export const toCny = (amount: number, currency: string, rates: UsdRates) => {
  const code = currency.toUpperCase();
  if (code === "CNY") {
    return amount;
  }
  const usdToCny = rates.usdTo.CNY;
  const usdToSource = code === "USD" ? 1 : rates.usdTo[code];
  if (!usdToCny || !usdToSource) {
    return null;
  }
  return (amount / usdToSource) * usdToCny;
};
