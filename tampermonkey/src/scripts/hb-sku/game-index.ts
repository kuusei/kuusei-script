type Game = {
  key?: string;
  title: string;
  steamAppId?: number;
  tpkdSkus: string[];
  deliveryMethods?: string[];
};

type Restrictions = {
  exclusiveCountries?: unknown;
  disallowedCountries?: unknown;
};

type Group = {
  bundleItems?: Game[];
  redeemableItems?: (Restrictions & { sku: string })[];
};

export type BundlePage = Group & { slug: string; tiers: Group[] };
export type GameInfo = {
  rows: ReturnType<typeof describeSku>[];
  region: string;
  appId?: number;
};

export const normalize = (title: string) => title.trim().replace(/\s+/g, " ").toLowerCase();

function parseCountries(value: unknown) {
  if (value == null || value === "$undefined") return { codes: [], unknown: false };
  if (!Array.isArray(value)) return { codes: [], unknown: true };
  const codes = value.filter((c): c is string => typeof c === "string" && /^[A-Z]{2}$/.test(c));
  return { codes: [...new Set(codes)], unknown: codes.length !== value.length };
}

function describeSku(sku: string, variant: Restrictions) {
  const { codes: allow, unknown: allowUnknown } = parseCountries(variant.exclusiveCountries);
  const { codes: deny, unknown: denyUnknown } = parseCountries(variant.disallowedCountries);
  // 区域标记可能出现在包名之前（_rucis_hb15..._bundle_steam）或之后。
  const tag = sku.match(/_(sea|row|ru(?:cis)?|cis|latam|mena|jp(?:krnz)?|eu|emea|emasia|asia|na|apac|cn|kr|intr|in|ww)(?:_[a-z0-9]+)?_bundle_steam$/i)?.[1].toUpperCase();
  const unknown = allowUnknown || denyUnknown;
  return { sku, tag, allow, deny, unknown };
}

export function indexGames({ page, region }: { page: BundlePage; region: string }) {
  const items = new Map<string, Game>();
  const variants = new Map<string, Restrictions>();
  const byKey = new Map<string, GameInfo>();
  const byTitle = new Map<string, GameInfo | null>();

  // 后续档位可能只引用前面档位的名单，保留已经读取的数组。
  for (const group of [...page.tiers, page]) {
    for (const game of group.bundleItems || []) {
      if (game?.title && Array.isArray(game.tpkdSkus)) {
        // 跨档重复的同一条目只收录一次，不合并同名但发码编号不同的游戏。
        items.set(game.key || JSON.stringify([game.title, game.tpkdSkus]), game);
      }
    }
    for (const variant of group.redeemableItems || []) {
      if (!variant?.sku) continue;
      const saved = variants.get(variant.sku) || {};
      for (const key of ["exclusiveCountries", "disallowedCountries"] as const) {
        if (Array.isArray(variant[key]) || !(key in saved)) saved[key] = variant[key];
      }
      variants.set(variant.sku, saved);
    }
  }
  for (const game of items.values()) {
    const title = normalize(game.title);
    const duplicate = byTitle.has(title);
    byTitle.set(title, null);
    // 部分仅通过 Steam 交付的版本（如 Lacuna 豪华版）没有 _steam 后缀。
    const steamOnly = game.deliveryMethods?.length === 1 && game.deliveryMethods[0] === "steam";
    const skus = game.tpkdSkus.filter(sku => typeof sku === "string" && (steamOnly || /_steam$/i.test(sku)));
    const matched = [...new Set(skus)].flatMap(sku => {
      const variant = variants.get(sku);
      return variant ? [describeSku(sku, variant)] : [];
    });
    // 只有确认页面提供了这个 Steam 版本，才能将空名单显示为未列限制。
    if (!matched.length) continue;
    const rows = matched.filter(row => row.unknown || row.allow.length || row.deny.length);
    const info = { rows, region, appId: game.steamAppId };
    if (game.key) byKey.set(game.key, info);
    if (!duplicate) byTitle.set(title, info);
  }
  return { byKey, byTitle };
}
