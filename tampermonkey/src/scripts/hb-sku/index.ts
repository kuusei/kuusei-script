/// <reference lib="dom.iterable" />
import { flagFont } from "./flag-font";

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

type BundlePage = Group & { slug: string; tiers: Group[] };
type GameInfo = {
  rows: ReturnType<typeof describeSku>[];
  region: string;
  appId?: number;
};

const names = new Intl.DisplayNames(["zh-CN"], { type: "region" });
const country = (code: string) => names.of(code) || code;
const normalize = (title: string) => title.trim().replace(/\s+/g, " ").toLowerCase();
const cards = '[data-testid="bundle-item-card"]';
const marker = "hb-sku-info";

type Fiber = {
  memoizedProps?: { bundlePage?: BundlePage };
  return?: Fiber;
  alternate?: Fiber;
};

function currentBundle(page?: BundlePage): page is BundlePage {
  return !!page && Array.isArray(page.tiers) && location.pathname.split("/").includes(page.slug);
}

// Next.js 站内导航只更新组件，初始文档中的脚本仍属于进入网站时的页面。
function cardBundle(card: Element) {
  const key = Object.keys(card).find(name => name.startsWith("__reactFiber$"));
  if (!key) return;
  const fiber = (card as unknown as Record<string, Fiber>)[key];
  for (let node: Fiber | undefined = fiber; node; node = node.return) {
    const page = node.memoizedProps?.bundlePage;
    if (currentBundle(page)) return page;
    const alternate = node.alternate?.memoizedProps?.bundlePage;
    if (currentBundle(alternate)) return alternate;
  }
}

function pageCountry() {
  const events = (window as Window & { _hbdl?: { page?: { country?: string } }[] })._hbdl;
  if (!Array.isArray(events)) return "";
  for (let i = events.length - 1; i >= 0; i--) {
    const code = events[i]?.page?.country;
    if (code && /^[A-Z]{2}$/.test(code)) return code;
  }
  return "";
}

// Next.js 的数据流还包含其他记录，只截取 bundlePage 对象，跳过字符串中的括号。
function readBundlePage(stream: string) {
  const start = stream.indexOf('"bundlePage":{');
  if (start < 0) return;
  const from = stream.indexOf("{", start);
  let depth = 0;
  let quoted = false;
  for (let i = from; i < stream.length; i++) {
    const c = stream[i];
    if (quoted && c === "\\") {
      i++;
      continue;
    }
    if (c === '"') quoted = !quoted;
    if (quoted) continue;
    if (c === "{") depth++;
    if (c === "}" && --depth === 0) {
      try {
        const page: BundlePage = JSON.parse(stream.slice(from, i + 1));
        if (currentBundle(page)) {
          return page;
        }
      } catch {
        return;
      }
      return;
    }
  }
}

function pageData(card: Element, region: string) {
  const live = cardBundle(card);
  if (live && region) return { page: live, region };
  if (!live && document.readyState !== "complete") return;
  let stream = "";
  for (const script of Array.from(document.scripts)) {
    if (script.src) continue;
    const text = script.textContent.trim();
    if (text.includes("context_ready")) {
      region ||= text.match(/"page"\s*:\s*\{[^}]*?"country"\s*:\s*"([A-Z]{2})"/)?.[1] || "";
    }
    const match = text.match(/^self\.__next_f\.push\((\[.*\])\);?$/s);
    if (!match) continue;
    try {
      const [type, chunk] = JSON.parse(match[1]);
      if (type === 1 && typeof chunk === "string") stream += chunk;
    } catch {
      // 仅读取 JSON，不执行页面脚本。
    }
  }
  region ||= stream.match(/"page":\{[^}]*?"country":"([A-Z]{2})"/)?.[1] || "";
  const page = live ?? readBundlePage(stream);
  if (page) return { page, region };
}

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
  const tag = sku.match(/_(sea|row|ru(?:cis)?|cis|latam|mena|jp(?:krnz)?|eu|emea|emasia|asia|na|apac|cn|kr|in|ww)(?:_[a-z0-9]+)?_bundle_steam$/i)?.[1].toUpperCase();
  const unknown = allowUnknown || denyUnknown;
  return { sku, tag, allow, deny, unknown };
}

function indexGames({ page, region }: { page: BundlePage; region: string }) {
  const items = new Map<string, Game>();
  const variants = new Map<string, Restrictions>();
  const result = new Map<string, GameInfo | null>();

  // 后续档位可能只引用前面档位的名单，保留已经读取的数组。
  for (const group of [...page.tiers, page]) {
    for (const game of group.bundleItems || []) {
      if (game?.title && Array.isArray(game.tpkdSkus)) items.set(game.key || game.title, game);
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
    const key = normalize(game.title);
    result.set(key, result.has(key) ? null : { rows, region, appId: game.steamAppId });
  }
  return result;
}

// Windows 的系统 Emoji 字体可能只显示两个字母。字体只用于旗帜，不请求外部资源。
let flagsReady = false;
function loadFlags() {
  if (flagsReady) return;
  flagsReady = true;
  const bytes = Uint8Array.from(atob(flagFont), c => c.charCodeAt(0));
  const font = new FontFace("HBSkuFlags", bytes);
  document.fonts.add(font);
}

function flag(code: string) {
  const icon = document.createElement("span");
  icon.className = "hb-flag";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = String.fromCodePoint(...Array.from(code, c => 0x1f1e6 + c.charCodeAt(0) - 65));
  return icon;
}

function regionStatus(code: string, { rows, region }: GameInfo) {
  const item = document.createElement("span");
  const matches = rows.filter(row => !row.deny.includes(code) && (!row.allow.length || row.allow.includes(code)));
  const unknown = rows.some(row => row.unknown);
  const total = rows.length;
  const count = matches.length;
  const result = unknown ? "?" : total > 1 ? count + "/" + total : count ? "✓" : "×";
  const tone = unknown ? "" : !count ? "hb-deny" : count === total ? "hb-allow" : "hb-partial";
  const name = country(code);
  const detail = unknown ? "名单不完整" : total > 1 ? "匹配 " + count + " 份，共 " + total + " 份" :
    !count ? "不在发码范围内" : rows[0].allow.length ? "在允许名单内" : "未被排除";
  item.title = (code === region ? "当前地区 · " : "") + name + " · " + detail;
  item.setAttribute("aria-label", item.title);
  item.className = tone;
  item.append(flag(code), name + " " + result);
  return item;
}

function panel(info: GameInfo) {
  const { rows, region, appId } = info;
  if (!rows.length) {
    const note = document.createElement("div");
    note.className = marker + " hb-unlisted";
    note.textContent = "未列激活限制";
    note.title = "Humble Bundle 未列出发码地区限制，Steam 激活范围未核实";
    return note;
  }
  loadFlags();
  const pinned = ["CN"];
  if (region && region !== "CN") pinned.push(region);
  const box = document.createElement("details");
  box.className = marker;
  const head = document.createElement("summary");
  head.title = "Humble Bundle 发码地区，不代表 Steam 激活范围" + (appId ? " · AppID " + appId : "");
  const title = document.createElement("span");
  title.className = "hb-label";
  title.textContent = "发码地区";
  head.append(title);
  const status = document.createElement("span");
  status.className = "hb-status";
  for (const code of pinned) status.append(regionStatus(code, info));
  head.append(status);
  box.append(head);

  rows.forEach((row, i) => {
    const section = document.createElement("div");
    section.className = "hb-list";
    section.title = row.sku;
    const caption = document.createElement("div");
    caption.className = "hb-caption";
    const label = document.createElement("strong");
    label.textContent = row.tag || (rows.length > 1 ? "名单 " + (i + 1) : "发码范围");
    caption.append(label);
    section.append(caption);
    if (row.unknown) caption.append("名单不完整");
    for (const [kind, codes, tone] of [["仅限", row.allow, "hb-allow"], ["排除", row.deny, "hb-deny"]] as const) {
      if (!codes.length) continue;
      const count = kind + " " + codes.length + " 个地区";
      if (row.allow.length && row.deny.length) {
        const title = document.createElement("div");
        title.className = "hb-caption";
        title.textContent = count;
        section.append(title);
      } else {
        caption.append(count);
      }
      const list = document.createElement("div");
      list.className = "hb-countries";
      const ordered = [...pinned.filter(code => codes.includes(code)), ...codes.filter(code => !pinned.includes(code))];
      for (const code of ordered) {
        const highlight = pinned.includes(code);
        const item = document.createElement(highlight ? "strong" : "span");
        item.title = code;
        item.append(flag(code), country(code));
        if (highlight) item.className = tone;
        list.append(item);
      }
      section.append(list);
    }
    box.append(section);
  });
  return box;
}

const style = document.createElement("style");
style.textContent = `
.hb-sku-info {
  margin-top: 4px;
  border-radius: 8px;
  color: #cbd5e1;
  font: 12px/1.65 system-ui, sans-serif;
  text-align: left;
  overflow-wrap: anywhere;
}
.hb-sku-info.hb-unlisted { padding: 7px 11px; color: #acbdd3; }
details.hb-sku-info[open], details.hb-sku-info:hover { background: rgb(255 255 255 / 5%); }
.hb-sku-info > summary {
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 7px 11px;
  cursor: pointer;
  list-style: none;
  border-radius: inherit;
  user-select: none;
}
.hb-sku-info > summary::-webkit-details-marker { display: none; }
.hb-sku-info > summary:focus-visible { outline: 2px solid #7dd3fc; }
.hb-sku-info > summary::after {
  content: "";
  width: 6px;
  height: 6px;
  margin: -3px 2px 0 3px;
  border: solid currentColor;
  border-width: 0 1.5px 1.5px 0;
  transform: rotate(45deg);
  flex: none;
}
.hb-sku-info[open] > summary::after { transform: rotate(225deg); margin-top: 3px; }
.hb-sku-info .hb-label { flex: none; }
.hb-sku-info .hb-status, .hb-sku-info .hb-countries {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
}
.hb-sku-info .hb-status { margin-left: auto; font-weight: 600; }
.hb-sku-info .hb-flag {
  font: 15px/1 HBSkuFlags, "Apple Color Emoji", "Noto Color Emoji", "Segoe UI Emoji", sans-serif;
  vertical-align: -1px;
  margin-right: 4px;
}
.hb-sku-info .hb-partial { color: #ffda91; }
.hb-sku-info .hb-allow { color: #81e6c2; }
.hb-sku-info .hb-deny { color: #ffb4a0; }
.hb-sku-info .hb-list {
  margin: 0 11px;
  padding: 9px 0 11px;
  border-top: 1px solid rgb(203 213 225 / 16%);
}
.hb-sku-info .hb-caption {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: baseline;
  gap: 2px 8px;
  margin-bottom: 4px;
  color: #acbdd3;
}
.hb-sku-info .hb-caption strong { color: #f1f5f9; font-weight: 600; }
.hb-sku-info .hb-countries > * { max-width: 100%; }
@media (max-width: 540px) {
  .hb-sku-info .hb-label { display: none; }
  .hb-sku-info .hb-status { margin: 0 auto 0 0; column-gap: 8px; }
  .hb-sku-info .hb-list { margin-inline: 6px; }
  .hb-sku-info > summary { padding-inline: 6px; gap: 4px; }
}
`;
document.head.append(style);

let index: ReturnType<typeof indexGames> | undefined;
let currentPath = "";
let currentRegion = "";
let timer: number | undefined;

function update() {
  timer = undefined;
  if (location.pathname !== currentPath) {
    currentPath = location.pathname;
    currentRegion = "";
    index = undefined;
    document.querySelectorAll("." + marker).forEach(el => el.remove());
  }
  if (!/\/games\/[^/]+/.test(currentPath)) return;
  const list = document.querySelectorAll(cards);
  if (!list.length) return;
  const region = pageCountry();
  if (!index || (region && region !== currentRegion)) {
    const data = pageData(list[0], region);
    if (!data) return;
    if (index) document.querySelectorAll("." + marker).forEach(el => el.remove());
    currentRegion = data.region;
    index = indexGames(data);
  }
  for (const card of list) {
    const key = normalize(card.querySelector<HTMLImageElement>("img[alt]")?.alt || "");
    const anchor = card.closest("button,a") || card;
    const old = anchor.nextElementSibling;
    if (old?.classList.contains(marker)) {
      if (old.getAttribute("data-game") === key) continue;
      old.remove();
    }
    const info = index.get(key);
    if (!info) continue;
    const box = panel(info);
    box.dataset.game = key;
    anchor.after(box);
  }
}

function scheduleUpdate() {
  // 持续加载图片或轮播内容时也要处理已经就绪的卡片。
  timer ??= window.setTimeout(update, 100);
}

new MutationObserver(scheduleUpdate).observe(document.documentElement, {
  subtree: true, childList: true, attributes: true, attributeFilter: ["alt"],
});
if ("navigation" in window && window.navigation instanceof EventTarget) {
  window.navigation.addEventListener("currententrychange", scheduleUpdate);
}
window.addEventListener("pageshow", scheduleUpdate);
window.addEventListener("popstate", scheduleUpdate);

// 直接访问时若卡片尚未挂载，等页面加载完成后再尝试内联数据。
window.addEventListener("load", scheduleUpdate, { once: true });
scheduleUpdate();
