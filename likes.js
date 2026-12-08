import { getCurrentUser, requireUserAccess, saveUserAccount } from "./auth.js";
import { isNativeApp, getGatewayUrl } from "./platform.js";

const GATEWAY_URL = getGatewayUrl(3000);

export function getUserLikeKey(user = getCurrentUser()) {
  if (!user || typeof user !== "object") return "";
  const email = String(user.email || "").trim().toLowerCase();
  if (email) return `email:${email}`;
  const phone = String(user.phone || "").replace(/[^\d+]/g, "").trim();
  if (phone) return `phone:${phone}`;
  const handle = String(user.handle || "").trim().toLowerCase();
  if (handle) return `handle:${handle.startsWith("@") ? handle : `@${handle}`}`;
  const uid = String(user.uid || "").trim().toLowerCase();
  return uid ? `uid:${uid}` : "";
}

export function normalizeLikedByList(item) {
  const rawList = Array.isArray(item?.likedBy) ? item.likedBy : [];
  const cleaned = rawList
    .map((entry) => String(entry || "").trim().toLowerCase())
    .filter(Boolean);
  return [...new Set(cleaned)];
}

export function isItemLikedByUser(item, user = getCurrentUser()) {
  const likedIds = Array.isArray(user?.likedIds) ? user.likedIds.map(String) : [];
  if (item?.id != null && likedIds.includes(String(item.id))) {
    return true;
  }
  const key = getUserLikeKey(user);
  if (!key) return Boolean(item?.liked);
  const likedBy = normalizeLikedByList(item);
  return likedBy.includes(key) || Boolean(item?.liked);
}

export function computeItemLikesCount(item, likedBy = normalizeLikedByList(item)) {
  const explicitCount = Number(item?.likes);
  if (likedBy.length > 0) {
    return likedBy.length;
  }
  return Number.isFinite(explicitCount) && explicitCount > 0 ? explicitCount : 0;
}

async function syncUserLikedIds(activeUser, nextLikedIds) {
  if (!activeUser || (!activeUser.email && !activeUser.uid && !activeUser.handle)) return;

  const updatedUser = saveUserAccount({
    ...activeUser,
    likedIds: nextLikedIds
  });

  try {
    await fetch(`${GATEWAY_URL}/identity/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(updatedUser)
    });
  } catch (_) {}
}

async function syncLikeToServer(kind, item, activeUser, nextLikedIds = null) {
  if (!item || !item.id) return;

  try {
    if (kind === "video") {
      await fetch(`${GATEWAY_URL}/video`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_clip",
          clip: {
            ...item,
            likedByEmail: activeUser?.email || item.likedByEmail || ""
          }
        })
      });
    } else if (kind === "post") {
      await fetch(`${GATEWAY_URL}/database`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_post",
          post: {
            ...item,
            likedByEmail: activeUser?.email || item.likedByEmail || ""
          }
        })
      });
    }
  } catch (_) {
    // Keep local UI responsive even if gateway is unreachable
  }

  if (Array.isArray(nextLikedIds)) {
    await syncUserLikedIds(activeUser, nextLikedIds);
  }
}

export function formatLikeCount(num) {
  const n = Number(num || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export function renderReelLikeButton(item, user = getCurrentUser()) {
  const isLiked = isItemLikedByUser(item, user);
  const count = computeItemLikesCount(item);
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

export function renderPostLikeButton(item, user = getCurrentUser()) {
  const isLiked = isItemLikedByUser(item, user);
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

      const userKey = getUserLikeKey(activeUser);
      if (!userKey) return;

      const rawId = btn.getAttribute("data-id");
      const id = Number.isNaN(Number(rawId)) ? rawId : Number(rawId);
      const kind = btn.getAttribute("data-kind");
      const platformName = isNativeApp() ? "native" : "web";

      let updatedItem = null;
      let nextLiked = false;

      mutateItem(kind, id, (item) => {
        const currentList = normalizeLikedByList(item);
        const alreadyLiked = currentList.includes(userKey) || Boolean(item?.liked);
        const nextLikedBy = alreadyLiked
          ? currentList.filter((entry) => entry !== userKey)
          : [...currentList, userKey];

        nextLiked = !alreadyLiked;
        const nextLikes =
          nextLikedBy.length > 0
            ? nextLikedBy.length
            : Math.max(0, Number(item?.likes || 0) + (nextLiked ? 1 : -1));

        updatedItem = {
          ...item,
          liked: nextLiked,
          likedBy: nextLikedBy,
          likes: nextLikes,
          lastPlatform: platformName
        };
        return updatedItem;
      });

      if (updatedItem) {
        const currentLikedIds = Array.isArray(activeUser.likedIds)
          ? activeUser.likedIds.map(String)
          : [];
        const idStr = String(updatedItem.id);
        const nextLikedIds = nextLiked
          ? [...new Set([...currentLikedIds, idStr])]
          : currentLikedIds.filter((entry) => entry !== idStr);

        btn.classList.toggle("liked", nextLiked);
        btn.setAttribute("aria-pressed", String(nextLiked));

        const countEl = btn.querySelector(".reel-rail-count");
        if (countEl) {
          countEl.textContent = formatLikeCount(updatedItem.likes);
        } else if (kind === "post") {
          btn.textContent = `♥ ${nextLiked ? "Liked" : "Like"}`;
        }

        await syncLikeToServer(kind, updatedItem, activeUser, nextLikedIds);
      }

      if (typeof onAfterLike === "function") {
        onAfterLike(kind, id, updatedItem);
      }
    });
  });
}