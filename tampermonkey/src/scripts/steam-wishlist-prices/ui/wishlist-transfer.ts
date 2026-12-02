import { parseWishlistLinks, steamAppUrl } from "../steam/wishlist-links";
import { importWishlistGames } from "../steam/steam-wishlist";
import { dialogHeader } from "./dialog";
import type { ReportPayload } from "./report-html";

const promptExample = ["```", ...[17410, 220, 620].map(steamAppUrl), "```"].join("\n");

const messages = {
  "zh-CN": {
    importEntry: "导入",
    exportEntry: "导出",
    exportDialog: "导出愿望单",
    importTitle: "导入到我的愿望单",
    importAction: "导入愿望单",
    aiPrompt: "AI 提示词",
    copyPrompt: "复制提示词",
    prompt: `根据我提供的游戏名称、文字清单、已有链接或截图，整理 Steam 商店游戏链接。
请核对游戏名称和版本，先确认每个 App ID 对应正确的 Steam 商店页面。不确定的游戏直接跳过，不要猜测或编造链接。对相同的 App ID 去重，保留首次出现的顺序。
回复只包含一个纯文本代码块。每行放一个完整的 https://store.steampowered.com/app/<AppID> 链接，链接之间插入实际换行。

下面三条链接仅用于演示输出格式：
${promptExample}`,
    exportTitle: "导出愿望单链接",
    copyLinks: "复制链接",
    copied: "已复制",
    copyFallback: "已选中文本，可手动复制。",
    noLinks: "请粘贴至少一条 Steam 商店链接。",
    invalidLines: (lines: string) => `无法识别第 ${lines} 行。`,
    progress: (done: number, total: number) => `正在导入 ${done} / ${total}…`,
    result: (added: number, skipped: number, failed: number) => `已导入 ${added} 款，已在愿望单 ${skipped} 款，失败 ${failed} 款。`,
    close: "关闭",
    done: "完成并刷新",
  },
  "en-US": {
    importEntry: "Import",
    exportEntry: "Export",
    exportDialog: "Export wishlist",
    importTitle: "Import into my wishlist",
    importAction: "Import to wishlist",
    aiPrompt: "AI prompt",
    copyPrompt: "Copy prompt",
    prompt: `Turn the game names, text list, existing links, or screenshots I provide into Steam store links.
Verify each game's title and edition and confirm that its App ID points to the correct Steam store page. Skip uncertain matches and never invent links. Deduplicate by App ID and keep the original order.
Reply with a single plain-text code block. Put one complete https://store.steampowered.com/app/<AppID> URL on each line, with a real line break between URLs.

These three links illustrate the output format:
${promptExample}`,
    exportTitle: "Export wishlist links",
    copyLinks: "Copy links",
    copied: "Copied",
    copyFallback: "Text selected. You can copy it manually.",
    noLinks: "Paste at least one Steam store link.",
    invalidLines: (lines: string) => `Invalid links on lines ${lines}.`,
    progress: (done: number, total: number) => `Importing ${done} / ${total}…`,
    result: (added: number, skipped: number, failed: number) => `Imported ${added}, already on wishlist ${skipped}, failed ${failed}.`,
    close: "Close",
    done: "Done and refresh",
  },
};

export const wishlistTransferCopy = messages["zh-CN"];
const copy = wishlistTransferCopy;

export const openWishlistTransfer = (
  trigger: HTMLElement,
  payload: ReportPayload,
  mode: "import" | "export",
  onImported?: (wishlistCount: number) => void,
) => {
  const importing = mode === "import";
  if (importing && !payload.canEditWishlist) return;
  const dialog = document.createElement("dialog");
  dialog.className = "wl-dialog wl-transfer-dialog";
  dialog.setAttribute("aria-labelledby", "wl-transfer-title");
  dialog.innerHTML = `
    ${dialogHeader("wl-transfer-title", importing ? copy.importAction : copy.exportDialog)}
    <div class="wl-dialog-body wl-transfer">
      ${importing ? `
        <form id="wl-transfer-import">
          <textarea id="wl-transfer-input" class="wl-dialog-input" rows="4" spellcheck="false"
                    aria-label="${copy.importTitle}"
                    placeholder="${steamAppUrl(17410)}/Mirrors_Edge/&#10;${steamAppUrl(220)}"></textarea>
          <p class="wl-setup-desc wl-transfer-status" role="status"></p>
        </form>
        <details class="wl-transfer-prompt">
          <summary>${copy.aiPrompt}</summary>
          <textarea id="wl-transfer-prompt" class="wl-dialog-input" rows="6" readonly aria-label="${copy.aiPrompt}"></textarea>
          <button type="button" class="wl-dialog-button" data-copy="prompt">${copy.copyPrompt}</button>
        </details>` : `
        <textarea id="wl-transfer-export" class="wl-dialog-input" readonly
                  aria-label="${copy.exportTitle}"></textarea>`}
      <p class="wl-setup-desc wl-transfer-status" id="wl-transfer-copy-status" role="status"></p>
    </div>
    <form method="dialog" class="wl-dialog-footer">
      <button type="submit" class="wl-dialog-button" id="wl-transfer-close">${copy.close}</button>
      ${importing ? `<button type="submit" class="wl-dialog-button is-primary" id="wl-transfer-submit"
              form="wl-transfer-import" disabled>${copy.importAction}</button>`
        : `<button type="button" class="wl-dialog-button is-primary" data-copy="export">${copy.copyLinks}</button>`}
    </form>`;
  const get = <T extends HTMLElement>(selector: string) => dialog.querySelector<T>(selector)!;
  const closeIcon = get<HTMLButtonElement>("[data-dialog-close]");
  const closeButton = get<HTMLButtonElement>("#wl-transfer-close");
  let busy = false;
  let importedCount: number | undefined;
  closeIcon.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", event => { if (busy) event.preventDefault(); });
  dialog.addEventListener("close", () => {
    dialog.remove();
    trigger.focus();
    if (importedCount !== undefined) onImported?.(importedCount);
  });
  dialog.querySelectorAll<HTMLButtonElement>("[data-copy]").forEach(button => {
    button.addEventListener("click", async () => {
      const textarea = get<HTMLTextAreaElement>(`#wl-transfer-${button.dataset.copy}`);
      const status = get("#wl-transfer-copy-status");
      try {
        await navigator.clipboard.writeText(textarea.value);
        status.textContent = copy.copied;
      } catch {
        textarea.focus();
        textarea.select();
        status.textContent = copy.copyFallback;
      }
    });
  });
  if (importing) {
    const form = get<HTMLFormElement>("#wl-transfer-import");
    const input = get<HTMLTextAreaElement>("#wl-transfer-input");
    const submit = get<HTMLButtonElement>("#wl-transfer-submit");
    const status = form.querySelector("[role=status]")!;
    const invalidLines = (rows: ReturnType<typeof parseWishlistLinks>["invalid"]) =>
      rows.length ? copy.invalidLines(rows.map(row => row.line).join(", ")) : "";
    const syncActions = () => {
      const parsed = parseWishlistLinks(input.value);
      const readyToRefresh = importedCount !== undefined && parsed.appids.length === 0 && !busy;
      submit.disabled = busy || parsed.appids.length === 0;
      submit.hidden = readyToRefresh;
      closeButton.classList.toggle("is-primary", readyToRefresh);
      return parsed;
    };
    get<HTMLTextAreaElement>("#wl-transfer-prompt").value = copy.prompt;
    input.addEventListener("input", () => {
      const { appids, invalid } = syncActions();
      status.textContent = appids.length ? "" : invalidLines(invalid);
    });
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (busy) return;
      const { appids: requested, invalid } = syncActions();
      const invalidMessage = invalidLines(invalid);
      if (!requested.length) {
        status.textContent = invalidMessage || copy.noLinks;
        return;
      }
      busy = input.readOnly = submit.disabled = closeIcon.disabled = closeButton.disabled = true;
      status.textContent = copy.progress(0, requested.length);
      try {
        const result = await importWishlistGames(payload.steamId, requested, done => {
          status.textContent = copy.progress(done, requested.length);
        });
        if (result.added.length) {
          importedCount = result.wishlistCount;
          closeButton.textContent = copy.done;
        }
        input.value = [...invalid.map(row => row.text), ...result.failed.map(row => steamAppUrl(row.appid))].join("\n");
        status.textContent = [
          copy.result(result.added.length, result.skipped, result.failed.length), invalidMessage,
          ...result.failed.map(({ appid, reason }) => `${appid} · ${reason}`),
        ].filter(Boolean).join("\n");
      } catch (error) {
        status.textContent = error instanceof Error ? error.message : String(error);
      } finally {
        busy = input.readOnly = closeIcon.disabled = closeButton.disabled = false;
        syncActions();
      }
    });
  } else {
    const appids = [...new Set(payload.rows.map(row => row.appid))];
    get<HTMLTextAreaElement>("#wl-transfer-export").value = appids.map(steamAppUrl).join("\n");
    get<HTMLButtonElement>('[data-copy="export"]').disabled = appids.length === 0;
  }
  trigger.closest(".wl-app")!.appendChild(dialog);
  dialog.showModal();
};
