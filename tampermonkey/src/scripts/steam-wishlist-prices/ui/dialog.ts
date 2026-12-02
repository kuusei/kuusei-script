import { closeIcon } from "./icons";

const closeLabels = { "zh-CN": "关闭", "en-US": "Close" };

export const dialogHeader = (id: string, titleHtml: string) => `
  <header class="wl-dialog-header">
    <h2 id="${id}" class="wl-dialog-title">${titleHtml}</h2>
    <button type="button" class="wl-dialog-close" data-dialog-close aria-label="${closeLabels["zh-CN"]}">${closeIcon}</button>
  </header>`;
