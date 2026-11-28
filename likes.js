import { requireUserAccess } from "./auth.js";
import { isNativeApp } from "./platform.js";

export function formatLikeCount(num) {
  const n = Number(num || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export function renderReelLikeButton(item) {
  const isLiked = Boolean(item?.liked);
  const count = Number(item?.likes || 0);
  return `
    <button
      type="button"
      class="reel-rail-btn like-btn ${isLiked ? "liked" : ""}"
      data-id="${item.id}"
      data-kind="video"
      aria-pressed="${isLiked}"
    >
      <span class="reel-rail-icon">♥</span>
      <span class="reel-rail-count">${formatLikeCount(count)}</span>
    </button>
  `;
}

export function renderPostLikeButton(item) {
  const isLiked = Boolean(item?.liked);
  return `
    <button
      type="button"
      class="action-btn like-btn ${isLiked ? "liked" : ""}"
      data-id="${item.id}"
      data-kind="post"
      aria-pressed="${isLiked}"
    >
      ♥ ${isLiked ? "Liked" : "Like"}
    </button>
  `;
}

export function bindLikeButtons(rootEl, mutateItem, onAfterLike) {
  if (!rootEl) return;

  rootEl.querySelectorAll(".like-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const activeUser = await requireUserAccess();
      if (!activeUser) return;

      const rawId = btn.getAttribute("data-id");
      const id = Number.isNaN(Number(rawId)) ? rawId : Number(rawId);
      const kind = btn.getAttribute("data-kind");
      const platformName = isNativeApp() ? "native" : "web";

      let updatedItem = null;

      mutateItem(kind, id, (item) => {
        const liked = !item.liked;
        const currentLikes = Number(item.likes || 0);
        updatedItem = {
          ...item,
          liked,
          likes: liked ? currentLikes + 1 : Math.max(0, currentLikes - 1),
          lastPlatform: platformName
        };
        return updatedItem;
      });

      if (updatedItem) {
        btn.classList.toggle("liked", Boolean(updatedItem.liked));
        btn.setAttribute("aria-pressed", String(Boolean(updatedItem.liked)));

        const countEl = btn.querySelector(".reel-rail-count");
        if (countEl) {
          countEl.textContent = formatLikeCount(updatedItem.likes);
        } else if (kind === "post") {
          btn.textContent = `♥ ${updatedItem.liked ? "Liked" : "Like"}`;
        }
      }

      if (typeof onAfterLike === "function") {
        onAfterLike(kind, id, updatedItem);
      }
    });
  });
}