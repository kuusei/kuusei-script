import type { RegionPrice } from "./price-rows";

export const discountTimeCopy = {
  label: "折扣截止",
  timeZone: "北京时间",
  ascending: "早→晚",
  descending: "晚→早",
};

export const formatDiscountEnd = (endsAt: number | null) => {
  if (endsAt === null || !Number.isFinite(endsAt) || endsAt <= 0) return null;
  const date = new Date(endsAt);
  if (Number.isNaN(date.getTime())) return null;
  const when = date.toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return { label: discountTimeCopy.label, when, timeZone: discountTimeCopy.timeZone };
};

export const gameDiscountEnd = (prices: Record<string, RegionPrice>, home: string) => {
  const validEnd = (price: RegionPrice | undefined) =>
    price && price.cut > 0 && Number.isFinite(price.discountEndsAt) && Number(price.discountEndsAt) > 0
      ? price.discountEndsAt
      : null;
  const homeEnd = validEnd(prices[home]);
  if (homeEnd !== null) return homeEnd;
  const ends = Object.values(prices).map(validEnd).filter((end): end is number => end !== null);
  return ends.length > 0 ? Math.min(...ends) : null;
};
