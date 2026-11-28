import { requireUserAccess } from "./auth.js";
import { isNativeApp } from "./platform.js";

export function formatFavoriteCount(num) {
  const n = Number(num || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export function renderBookmarkSvg(active, size = 32, extraClass = "") {
  const cls = ["vz-bookmark-svg", extraClass].filter(Boolean).join(" ");
  return active
    ? `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>`
    : `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>`;
}

export function triggerFavoriteCycle(btn) {
  if (!btn) return;
  btn.classList.remove("fav-cycling");
  void btn.offsetWidth;
  btn.classList.add("fav-cycling");
}

export function renderReelFavoriteButton(item) {
  const isFav = Boolean(item?.favorited);
  const count = Number(item?.favorites ?? (isFav ? 1 : 0));
  return `
    <button
      type="button"
      class="reel-rail-btn favorite-btn ${isFav ? "favorited" : ""}"
      data-id="${item.id}"
      data-kind="video"
      aria-pressed="${isFav}"
      aria-label="Favorite"
    >
      ${renderBookmarkSvg(isFav, 32, "reel-rail-icon")}
      <span class="reel-rail-count">${formatFavoriteCount(count)}</span>
    </button>
  `;
}

export function renderPostFavoriteButton(item) {
  const isFav = Boolean(item?.favorited);
  return `
    <button
      type="button"
      class="action-btn favorite-btn ${isFav ? "favorited" : ""}"
      data-id="${item.id}"
      data-kind="post"
      aria-pressed="${isFav}"
      aria-label="Favorite"
    >
      ${renderBookmarkSvg(isFav, 16)}
      <span>${isFav ? "Favorited" : "Favorite"}</span>
    </button>
  `;
}

export function bindFavoriteButtons(rootEl, mutateItem, onAfterFavorite) {
  if (!rootEl) return;

  rootEl.querySelectorAll(".favorite-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const activeUser = await requireUserAccess();
      if (!activeUser) return;

      triggerFavoriteCycle(btn);

      const rawId = btn.getAttribute("data-id");
      const id = Number.isNaN(Number(rawId)) ? rawId : Number(rawId);
      const kind = btn.getAttribute("data-kind") || "post";
      const platformName = isNativeApp() ? "native" : "web";

      let updatedItem = null;

      mutateItem(kind, id, (item) => {
        const nextFav = !Boolean(item.favorited);
        const currentFavs = Number(item.favorites ?? (item.favorited ? 1 : 0));
        updatedItem = {
          ...item,
          favorited: nextFav,
          favorites: Math.max(0, currentFavs + (nextFav ? 1 : -1)),
          lastPlatform: platformName
        };
        return updatedItem;
      });

      if (updatedItem) {
        const active = Boolean(updatedItem.favorited);
        const count = Number(updatedItem.favorites ?? (active ? 1 : 0));
        btn.classList.toggle("favorited", active);
        btn.setAttribute("aria-pressed", String(active));

        const countEl = btn.querySelector(".reel-rail-count");
        if (countEl) {
          countEl.textContent = formatFavoriteCount(count);
          const svgEl = btn.querySelector("svg.reel-rail-icon");
          if (svgEl) {
            svgEl.outerHTML = renderBookmarkSvg(active, 32, "reel-rail-icon");
          }
        } else if (kind === "post") {
          btn.innerHTML = `${renderBookmarkSvg(active, 16)} <span>${active ? "Favorited" : "Favorite"}</span>`;
        }
      }

      if (typeof onAfterFavorite === "function") {
        onAfterFavorite(kind, id, updatedItem);
      }
    });
  });
}