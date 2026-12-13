import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { ScriptEntry } from "../../shared/types/script-entry";
import { escapeHtml, formatUpdatedAt, newestFirst } from "../write-index-page";

const categories = [
  ["Steam 商店", "商店"],
  ["社区市场", "市场"],
  ["好友动态", "动态"],
  ["Humble Bundle", "Humble Bundle"],
] as const;
type Plugin = {
  id: string;
  group: (typeof categories)[number][0][];
  art: string;
  height: number;
  description: string;
};

const brand = "kuusei的插件仓库";

const plugins: Plugin[] = [
  {
    id: "steam-wishlist-prices", group: ["Steam 商店"], art: "cart", height: 174,
    description: "对比愿望单游戏和 DLC 的各区价格，查看人民币换算、折扣和本区史低。",
  },
  {
    id: "hb-sku", group: ["Humble Bundle"], art: "globe", height: 142,
    description: "对照中国与当前地区的发码名单。",
  },
  {
    id: "steam-auto-like", group: ["好友动态"], art: "like", height: 192,
    description: "自动给好友动态点赞，跳过自己的内容，还能按玩家或动态类型筛选。",
  },
  {
    id: "steam-market-cn-sell", group: ["社区市场"], art: "price", height: 184,
    description: "按国区最低价或自定价格，换算印度、乌克兰钱包的实际收款金额。",
  },
  {
    id: "steam-review-languages", group: ["Steam 商店"], art: "reviews", height: 150,
    description: "按语言比较评测数量、占比和好评率。",
  },
  {
    id: "humble-choice-owned", group: ["Steam 商店", "Humble Bundle"], art: "gift", height: 164,
    description: "标出 Humble Choice 月包收录过的游戏。",
  },
  {
    id: "steam-market-ratio", group: ["社区市场"], art: "calculator", height: 154,
    description: "查看 CS2 买卖盘、税后价格和挂刀比例。",
  },
];

const arrow = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 12 12 4M4 4h8v8"/></svg>';
const download = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2v10m-4-4 4 4 4-4M3 13v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3"/></svg>';

function cover({ art, height }: Plugin) {
  return `<div class="cover ${art}" style="--height: ${height}" aria-hidden="true">
    <svg viewBox="-50 -24 100 48" shape-rendering="crispEdges">
      <path fill="#fff" opacity=".38" d="M-68 8h17V4h6V1h8v3h4v4h6v3h-41zM33-9h4v-4h6v-3h9v3h6v4h13v3H33z"/>
      <path fill="currentColor" opacity=".25" d="M-15 19h29v1h4v1h-4v1h-29v-1h-4v-1h4z"/>
      <use href="#spark" x="-33" y="-11"/>
      <use href="#star" transform="translate(30 7) scale(.8)"/>
      <use href="#spark" transform="translate(32 -16) scale(.58)"/>
      <use href="#spark" transform="translate(-26 15) scale(.6)"/>
      <path fill="currentColor" opacity=".48" d="M-42-6h2v2h-2zm16-10h2v2h-2zm65 29h2v2h-2zM27-3h2v2h-2z"/>
      <use href="#${art}"/>
    </svg>
  </div>`;
}

function renderCard(plugin: Plugin, script: ScriptEntry) {
  const { id, description, group } = plugin;
  const name = escapeHtml(script.meta.name);
  const updatedAt = script.meta.updatedAt;
  const updated = updatedAt
    ? `<time datetime="${escapeHtml(updatedAt)}">更新于 ${escapeHtml(formatUpdatedAt(updatedAt))}</time>`
    : "";
  return `<article data-group="${group.map(g => categories.findIndex(([name]) => name === g)).join(" ")}">
    ${cover(plugin)}
    <div class="content">
      <h2><a href="../index.html#${id}">${name}${arrow}</a></h2>
      <p>${escapeHtml(description)}</p>
      <footer>
        <div class="release"><span>v${escapeHtml(script.meta.version)}</span>${updated}</div>
        <a class="install" href="../${id}.user.js" aria-label="安装${name}">${download}安装</a>
      </footer>
    </div>
  </article>`;
}

export async function writeGamesPage(distDir: string, scripts: ScriptEntry[]) {
  const [css, art, client] = await Promise.all(["style.css", "art.svg", "gallery.js"].map(file =>
    readFile(new URL(file, import.meta.url), "utf8"),
  ));
  const items = plugins.map(plugin => {
    const script = scripts.find(s => s.name === plugin.id);
    if (!script) throw new Error("Missing game userscript: " + plugin.id);
    return { plugin, script };
  })
    .sort((a, b) => newestFirst(a.script, b.script))
    .map(({ plugin, script }) => renderCard(plugin, script));
  const filters = [["全部", "全部"], ...categories].map(([name, short], i) =>
    `<button type="button" data-filter="${i - 1}" aria-pressed="${i === 0}" aria-label="${name}"><span>${name}</span><span>${short}</span></button>`,
  );
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>油猴插件 · ${brand}</title>
  <meta name="description" content="浏览和安装 Kuusei 的 Steam 与 Humble Bundle 油猴插件。">
  <style>${css}</style>
</head>
<body>
  ${art}
  <header>
    <nav aria-label="站点导航">
      <a class="brand" href="../index.html" aria-label="${brand}">
        <svg viewBox="0 0 36 30" aria-hidden="true" shape-rendering="crispEdges">
          <path fill="#6c4af2" d="M5 3h26v3h3v7h2v12h-3v3h-6v-3h-3v-3H12v3H9v3H3v-3H0V13h2V6h3z"/>
          <path fill="#fff" d="M8 8h4v4h4v4h-4v4H8v-4H4v-4h4zm14 6h4v4h-4zm5-5h4v4h-4z"/>
        </svg>
        <svg class="wordmark" viewBox="0 0 166 16" shape-rendering="crispEdges" aria-hidden="true"><use href="#wordmark"/></svg>
      </a>
      <a href="https://github.com/kuusei/kuusei-script" target="_blank" rel="noopener noreferrer">GitHub ${arrow}</a>
    </nav>
  </header>
  <main>
    <div class="toolbar">
      <h1>油猴插件<span aria-live="polite">${items.length}</span></h1>
      <div class="filters" aria-label="按用途筛选" role="group" hidden>${filters.join("")}</div>
    </div>
    <section aria-label="油猴插件" class="gallery">${items.join("\n")}</section>
  </main>
  <script>${client}</script>
</body>
</html>`;
  const dir = path.join(distDir, "games");
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "index.html"), html, "utf8");
}
