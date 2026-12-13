const gallery = document.querySelector(".gallery");
const cards = [...gallery.querySelectorAll("article")];
const filters = document.querySelector(".filters");
const buttons = filters.querySelectorAll("button");
const count = document.querySelector("h1 span");

// 每个格子只占自身高度加列间距，下一张卡片会从最短列开始。
function layout() {
  const gap = parseFloat(getComputedStyle(gallery).columnGap);
  const heights = cards.map(card => card.getBoundingClientRect().height);
  cards.forEach((card, i) => {
    if (!card.hidden) card.style.gridRowEnd = "span " + Math.ceil(heights[i] + gap);
  });
}

if ("ResizeObserver" in window) {
  gallery.classList.add("packed");
  const observer = new ResizeObserver(layout);
  cards.forEach(card => observer.observe(card));
  layout();
}

filters.hidden = false;
buttons.forEach(button => {
  button.addEventListener("click", () => {
    const filter = button.dataset.filter;
    buttons.forEach(other => other.setAttribute("aria-pressed", String(other === button)));
    for (const card of cards) {
      card.hidden = filter !== "-1" && !card.dataset.group.split(" ").includes(filter);
    }
    count.textContent = cards.filter(card => !card.hidden).length;
    if (gallery.classList.contains("packed")) layout();
  });
});
