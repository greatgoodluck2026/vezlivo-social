import { isNativeApp } from "./platform.js";

let sessionUser = null;

export function setSessionLikesUser(user) {
  sessionUser = user || null;
}

export function getUserLikeKey(user = sessionUser) {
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

export function isItemLikedByUser(item, user = sessionUser) {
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

export function formatLikeCount(num) {
  const n = Number(num || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export function renderReelLikeButton(item, user = sessionUser) {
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

export function renderPostLikeButton(item, user = sessionUser) {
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

export function bindLikeButtons(rootEl, mutateItem, onAfterLike, options = {}) {
  if (!rootEl) return;
  let activeUser = options?.currentUser || sessionUser || { name: "Member" };

  rootEl.querySelectorAll(".like-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const userKey = getUserLikeKey(activeUser) || "session:member";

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

        activeUser = { ...activeUser, likedIds: nextLikedIds };
        sessionUser = activeUser;

        btn.classList.toggle("liked", nextLiked);
        btn.setAttribute("aria-pressed", String(nextLiked));

        const countEl = btn.querySelector(".reel-rail-count");
        if (countEl) {
          countEl.textContent = formatLikeCount(updatedItem.likes);
        } else if (kind === "post") {
          btn.textContent = `♥ ${nextLiked ? "Liked" : "Like"}`;
        }
      }

      if (typeof onAfterLike === "function") {
        onAfterLike(kind, id, updatedItem);
      }
    });
  });
}
