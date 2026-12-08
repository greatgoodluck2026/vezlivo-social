import { getCurrentUser, requireUserAccess, saveUserAccount } from "./auth.js";
import { getGatewayUrl, isNativeApp } from "./platform.js";

function resolveGatewayUrl() {
  return getGatewayUrl(3000);
}

export function isItemFavoritedByUser(item, user = getCurrentUser()) {
  if (Boolean(item?.favorited)) return true;
  const favIds = Array.isArray(user?.favoritedIds) ? user.favoritedIds.map(String) : [];
  return item?.id != null && favIds.includes(String(item.id));
}

async function syncUserFavoritedIds(activeUser, nextFavoritedIds) {
  if (!activeUser || (!activeUser.email && !activeUser.uid && !activeUser.handle)) return;

  const updatedUser = saveUserAccount({
    ...activeUser,
    favoritedIds: nextFavoritedIds
  });

  try {
    await fetch(`${resolveGatewayUrl()}/identity/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updatedUser)
    });
  } catch (_) {}
}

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

export async function toggleItemFavorite(item, { user = getCurrentUser(), requireAuth = true } = {}) {
  if (!item || item.id == null) {
    return { item, favorited: false, user };
  }

  let activeUser = user;
  if (requireAuth) {
    activeUser = await requireUserAccess();
    if (!activeUser) {
      return { item, favorited: isItemFavoritedByUser(item, user), user, cancelled: true };
    }
  }

  const currentlyFav = isItemFavoritedByUser(item, activeUser);
  const nextFav = !currentlyFav;
  const currentFavs = Number(item.favorites ?? (currentlyFav ? 1 : 0));
  const updatedItem = {
    ...item,
    favorited: nextFav,
    favorites: Math.max(0, currentFavs + (nextFav ? 1 : -1)),
    lastPlatform: isNativeApp() ? "native" : "web"
  };

  let nextUser = activeUser;
  if (activeUser && (activeUser.email || activeUser.uid || activeUser.handle)) {
    const currentFavIds = Array.isArray(activeUser.favoritedIds)
      ? activeUser.favoritedIds.map(String)
      : [];
    const idStr = String(updatedItem.id);
    const nextFavoritedIds = nextFav
      ? [...new Set([...currentFavIds, idStr])]
      : currentFavIds.filter((entry) => entry !== idStr);

    nextUser = saveUserAccount({
      ...activeUser,
      favoritedIds: nextFavoritedIds
    });

    await syncUserFavoritedIds(nextUser, nextFavoritedIds);
  }

  window.dispatchEvent(
    new CustomEvent("vezlivo:favorites-changed", {
      detail: { item: updatedItem, favorited: nextFav, user: nextUser }
    })
  );

  return { item: updatedItem, favorited: nextFav, user: nextUser };
}

export function renderReelFavoriteButton(item, user = getCurrentUser()) {
  const isFav = isItemFavoritedByUser(item, user);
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

export function renderPostFavoriteButton(item, user = getCurrentUser()) {
  const isFav = isItemFavoritedByUser(item, user);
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
      let nextFav = false;

      mutateItem(kind, id, (item) => {
        const currentlyFav = isItemFavoritedByUser(item, activeUser);
        nextFav = !currentlyFav;
        const currentFavs = Number(item.favorites ?? (currentlyFav ? 1 : 0));
        updatedItem = {
          ...item,
          favorited: nextFav,
          favorites: Math.max(0, currentFavs + (nextFav ? 1 : -1)),
          lastPlatform: platformName
        };
        return updatedItem;
      });

      if (updatedItem) {
        const currentFavIds = Array.isArray(activeUser.favoritedIds)
          ? activeUser.favoritedIds.map(String)
          : [];
        const idStr = String(updatedItem.id);
        const nextFavoritedIds = nextFav
          ? [...new Set([...currentFavIds, idStr])]
          : currentFavIds.filter((entry) => entry !== idStr);

        const count = Number(updatedItem.favorites ?? (nextFav ? 1 : 0));
        btn.classList.toggle("favorited", nextFav);
        btn.setAttribute("aria-pressed", String(nextFav));

        const countEl = btn.querySelector(".reel-rail-count");
        if (countEl) {
          countEl.textContent = formatFavoriteCount(count);
          const svgEl = btn.querySelector("svg.reel-rail-icon");
          if (svgEl) {
            svgEl.outerHTML = renderBookmarkSvg(nextFav, 32, "reel-rail-icon");
          }
        } else if (kind === "post") {
          btn.innerHTML = `${renderBookmarkSvg(nextFav, 16)} <span>${nextFav ? "Favorited" : "Favorite"}</span>`;
        }

        await syncUserFavoritedIds(activeUser, nextFavoritedIds);
      }

      if (typeof onAfterFavorite === "function") {
        onAfterFavorite(kind, id, updatedItem);
      }
    });
  });
}