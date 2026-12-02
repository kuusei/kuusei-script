import { removeWishlistGame } from "../steam/steam-wishlist";
import { dialogHeader } from "./dialog";
import type { ReportPayload } from "./report-html";

const messages = {
  "zh-CN": {
    title: "移除愿望单游戏",
    action: "从愿望单移除",
    question: "确定将这款游戏从 Steam 愿望单移除吗？",
    cancel: "取消",
    remove: "移除",
    removing: "移除中…",
    failed: "移除失败，请重试",
  },
  "en-US": {
    title: "Remove wishlisted game",
    action: "Remove from wishlist",
    question: "Remove this game from your Steam wishlist?",
    cancel: "Cancel",
    remove: "Remove",
    removing: "Removing…",
    failed: "Couldn't remove the game. Try again.",
  },
};

const copy = messages["zh-CN"];
export const wishlistRemoveLabel = copy.action;

export const wishlistRemovalDialogHtml = () => `
  <dialog id="wishlist-removal" class="wl-dialog wl-wishlist-removal" aria-labelledby="wishlist-removal-title"
          aria-describedby="wishlist-removal-game wishlist-removal-question">
    <form method="dialog">
      ${dialogHeader("wishlist-removal-title", copy.title)}
      <div class="wl-dialog-body">
        <p id="wishlist-removal-game" class="wl-wishlist-removal-game"></p>
        <p id="wishlist-removal-question">${copy.question}</p>
        <p class="wl-wishlist-removal-error" role="alert"></p>
      </div>
      <footer class="wl-dialog-footer">
        <button type="submit" class="wl-dialog-button" autofocus>${copy.cancel}</button>
        <button type="submit" class="wl-dialog-button is-danger" data-dialog-confirm>${copy.remove}</button>
      </footer>
    </form>
  </dialog>`;

export const mountWishlistRemoval = (root: ParentNode, payload: ReportPayload, render: () => void) => {
  const dialog = root.querySelector<HTMLDialogElement>("#wishlist-removal");
  if (!dialog) return;
  const form = dialog.querySelector("form")!;
  const gameTitle = dialog.querySelector("#wishlist-removal-game")!;
  const errorText = dialog.querySelector(".wl-wishlist-removal-error")!;
  const confirm = dialog.querySelector<HTMLButtonElement>("[data-dialog-confirm]")!;
  const cancel = dialog.querySelector<HTMLButtonElement>("[autofocus]")!;
  const close = dialog.querySelector<HTMLButtonElement>("[data-dialog-close]")!;
  let appid = 0;

  close.addEventListener("click", () => dialog.close());
  root.querySelector("#list")?.addEventListener("click", event => {
    const trigger = (event.target as Element).closest<HTMLButtonElement>("[data-wishlist-remove-appid]");
    if (!trigger || dialog.open) return;
    const game = payload.rows.find(row => row.appid === Number(trigger.dataset.wishlistRemoveAppid));
    if (!game) return;
    appid = game.appid;
    gameTitle.textContent = game.title;
    errorText.textContent = "";
    dialog.showModal();
    cancel.focus();
  });

  dialog.addEventListener("cancel", event => {
    if (confirm.disabled) event.preventDefault();
  });
  form.addEventListener("submit", async event => {
    if (event.submitter !== confirm) return;
    event.preventDefault();
    if (!dialog.open || confirm.disabled) return;
    confirm.disabled = cancel.disabled = close.disabled = true;
    confirm.textContent = copy.removing;
    errorText.textContent = "";
    try {
      const remaining = await removeWishlistGame(payload.steamId, appid);
      payload.rows = payload.rows.filter(row => row.appid !== appid);
      payload.wishlistCount = remaining ?? payload.rows.length;
      if (payload.tags) delete payload.tags.items[appid];
    } catch (error) {
      errorText.textContent = error instanceof Error ? error.message : copy.failed;
      return;
    } finally {
      confirm.disabled = cancel.disabled = close.disabled = false;
      confirm.textContent = copy.remove;
    }
    dialog.close();
    render();
    root.querySelector<HTMLInputElement>("#q")?.focus();
  });
};
