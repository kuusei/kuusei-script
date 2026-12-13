import { validateRule, type FeeRule } from "../model/fees";
import { isRecord } from "../model/record";
import { fetchText } from "./http";

export type WalletInfo = {
  wallet_market_minimum?: unknown;
  wallet_fee_minimum?: unknown;
  wallet_currency_increment?: unknown;
  wallet_fee_base?: unknown;
  wallet_fee?: unknown;
  wallet_fee_percent?: unknown;
  wallet_publisher_fee_percent_default?: unknown;
  wallet_currency?: unknown;
  wallet_country?: unknown;
};

function feeCap(fees: unknown, name: "steam_fee" | "publisher_fee") {
  if (!isRecord(fees)) return 0;
  const entry = fees[name];
  if (!isRecord(entry)) return 0;
  return Number(entry.fee_cap ?? 0);
}

function feesEnabled(flag: unknown) {
  return flag === undefined || (flag !== false && flag !== 0 && flag !== "0");
}

export function feeRuleFromWallet(wallet: WalletInfo, fees?: unknown): FeeRule {
  const rule: FeeRule = {
    steamRate: Number(wallet.wallet_fee_percent ?? 0.05),
    publisherRate: Number(wallet.wallet_publisher_fee_percent_default ?? 0.1),
    minimum: Number(wallet.wallet_market_minimum ?? wallet.wallet_fee_minimum ?? 1),
    increment: Number(wallet.wallet_currency_increment ?? 1),
    base: Number(wallet.wallet_fee_base ?? 0),
    steamCap: feeCap(fees, "steam_fee"),
    publisherCap: feeCap(fees, "publisher_fee"),
    enabled: feesEnabled(wallet.wallet_fee),
  };
  validateRule(rule);
  return rule;
}

// Steam 库存页内嵌的钱包数据是 JSON。仅提取计价所需的字段，不执行页面脚本。
export function parseInventoryWallet(html: string): WalletInfo {
  const raw = html.match(/\bvar\s+g_rgWalletInfo\s*=\s*(\{[^;]*?\})\s*;/)?.[1];
  if (!raw) throw new Error("未读取到 Steam 钱包，请确认已登录并可访问库存。");
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("Steam 钱包数据格式异常，请刷新重试。");
  }
  if (!isRecord(data) || !Number.isSafeInteger(Number(data.wallet_currency)) || Number(data.wallet_currency) <= 0) {
    throw new Error("未读取到有效的 Steam 钱包币种。");
  }
  const wallet: WalletInfo = {
    wallet_currency: data.wallet_currency,
    wallet_country: data.wallet_country,
    wallet_market_minimum: data.wallet_market_minimum ?? data.wallet_fee_minimum,
    wallet_currency_increment: data.wallet_currency_increment,
    wallet_fee: data.wallet_fee,
    wallet_fee_base: data.wallet_fee_base,
    wallet_fee_percent: data.wallet_fee_percent,
    wallet_publisher_fee_percent_default: data.wallet_publisher_fee_percent_default,
  };
  if (wallet.wallet_market_minimum == null || wallet.wallet_currency_increment == null) {
    throw new Error("Steam 钱包缺少最低金额或价格步长，请刷新重试。");
  }
  feeRuleFromWallet(wallet);
  return wallet;
}

let walletRequest: Promise<WalletInfo> | null = null;

export function loadWallet() {
  if (!walletRequest) {
    walletRequest = fetchText("/my/inventory/").then(parseInventoryWallet).catch((error: unknown) => {
      walletRequest = null;
      throw error;
    });
  }
  return walletRequest;
}
