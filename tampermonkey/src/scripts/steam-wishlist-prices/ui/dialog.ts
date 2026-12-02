import { closeIcon } from "./icons";

export const dialogHeader = (id: string, titleHtml: string) => `
  <header class="wl-dialog-header">
    <h2 id="${id}" class="wl-dialog-title">${titleHtml}</h2>
    <button type="button" class="wl-dialog-close" data-dialog-close aria-label="关闭">${closeIcon}</button>
  </header>`;
