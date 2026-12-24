import { isNativeApp, getBackendUrl, getStoredAuthToken, readStoredSession } from "./platform.js";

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
  if (typeof item?.liked === "boolean") {
    return item.liked;
  }
  const likedIds = Array.isArray(user?.likedIds) ? user.likedIds.map(String) : [];
  if (item?.id != null && likedIds.includes(String(item.id))) {
    return true;
  }
  const key = getUserLikeKey(user);
  if (!key) return false;
  return normalizeLikedByList(item).includes(key);
}

export function computeItemLikesCount(item, likedBy = normalizeLikedByList(item)) {
  const explicitCount = Number(item?.likes);
  if (Number.isFinite(explicitCount) && explicitCount >= 0 && typeof item?.liked === "boolean") {
    return explicitCount;
  }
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

function applyLikeUi(btn, kind, liked, count) {
  if (!btn || !btn.isConnected) return;
  btn.classList.toggle("liked", liked);
  btn.setAttribute("aria-pressed", String(liked));
  const countEl = btn.querySelector(".reel-rail-count");
  if (countEl) {
    countEl.textContent = formatLikeCount(count);
  } else if (kind === "post") {
    btn.textContent = `♥ ${liked ? "Liked" : "Like"}`;
  }
}

function buildActorPayload(user) {
  const stored = readStoredSession?.() || {};
  const u = user && typeof user === "object" ? user : stored;
  return {
    uid: String(u?.uid || stored?.uid || "").trim(),
    name: String(u?.name || u?.handle || stored?.name || "Member").trim(),
    handle: String(u?.handle || stored?.handle || "").trim(),
    email: String(u?.email || stored?.email || "").trim().toLowerCase(),
    avatar: String(
      u?.avatarUrl || u?.avatar_url || u?.photoURL || u?.avatar || stored?.avatar || ""
    ).trim()
  };
}

export function bindLikeButtons(rootEl, mutateItem, onAfterLike, options = {}) {
  if (!rootEl) return;
  let activeUser = options?.currentUser || sessionUser || { name: "Member" };
  const apiBase = String(options?.apiBase || getBackendUrl?.() || "").replace(/\/+$/, "");

  rootEl.querySelectorAll(".like-btn").forEach((btn) => {
    if (btn.dataset.likeBound === "1") return;
    btn.dataset.likeBound = "1";

    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (btn.dataset.likeSyncing === "1") return;

      const currentSessionUser =
        readStoredSession?.() || activeUser || sessionUser || { name: "Member" };
      activeUser = currentSessionUser;

      const userKey = getUserLikeKey(activeUser) || "session:member";
      const rawId = btn.getAttribute("data-id");
      const id = Number.isNaN(Number(rawId)) ? rawId : Number(rawId);
      const kind = btn.getAttribute("data-kind") || "video";
      const platformName = isNativeApp() ? "native" : "web";
      const actor = buildActorPayload(activeUser);

      let prevItem = null;
      let updatedItem = null;
      let nextLiked = false;

      mutateItem(kind, id, (item) => {
        prevItem = item;
        const currentList = normalizeLikedByList(item);
        const alreadyLiked =
          typeof item?.liked === "boolean" ? item.liked : currentList.includes(userKey);

        const nextLikedBy = alreadyLiked
          ? currentList.filter((entry) => entry !== userKey)
          : [...currentList, userKey];

        nextLiked = !alreadyLiked;
        const nextLikes = Math.max(0, Number(item?.likes || 0) + (nextLiked ? 1 : -1));

        updatedItem = {
          ...item,
          liked: nextLiked,
          likedBy: nextLikedBy,
          likes: nextLikes,
          lastPlatform: platformName
        };
        return updatedItem;
      });

      if (!updatedItem) return;

      const prevLikedIds = Array.isArray(activeUser.likedIds)
        ? activeUser.likedIds.map(String)
        : [];
      const idStr = String(updatedItem.id);
      const nextLikedIds = nextLiked
        ? [...new Set([...prevLikedIds, idStr])]
        : prevLikedIds.filter((entry) => entry !== idStr);

      activeUser = { ...activeUser, likedIds: nextLikedIds };
      sessionUser = activeUser;
      applyLikeUi(btn, kind, nextLiked, updatedItem.likes);

      if (typeof onAfterLike === "function") {
        onAfterLike(kind, id, updatedItem);
      }

      if (!apiBase) return;

      const token =
        typeof options?.getToken === "function"
          ? options.getToken()
          : options?.token || getStoredAuthToken?.() || readStoredSession?.()?.token || "";

      btn.dataset.likeSyncing = "1";

      const snapshotItem = updatedItem;
      void (async () => {
        try {
          const res = await fetch(`${apiBase}/likes/toggle`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: JSON.stringify({
              itemId: snapshotItem.id,
              kind,
              userKey,
              platform: platformName,
              actor,
              ownerUid: String(snapshotItem.uid || snapshotItem.ownerUid || "").trim(),
              ownerHandle: String(snapshotItem.handle || "").trim(),
              thumbText: String(snapshotItem.caption || snapshotItem.text || "").slice(0, 80)
            })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || data.ok === false) {
            throw new Error(data.error || "Failed to persist like");
          }

          const serverLiked = Boolean(data.liked);
          const serverCount = Math.max(0, Number(data.count ?? 0));

          const baseIds = Array.isArray(activeUser.likedIds)
            ? activeUser.likedIds.map(String)
            : [];
          const nextServerLikedIds = serverLiked
            ? [...new Set([...baseIds, idStr])]
            : baseIds.filter((entry) => entry !== idStr);

          activeUser = { ...activeUser, likedIds: nextServerLikedIds };
          sessionUser = activeUser;

          const nextServerLikedBy = serverLiked
            ? [...new Set([...normalizeLikedByList(snapshotItem), userKey])]
            : normalizeLikedByList(snapshotItem).filter((entry) => entry !== userKey);

          const serverItem = {
            ...snapshotItem,
            liked: serverLiked,
            likedBy: nextServerLikedBy,
            likes: serverCount
          };

          mutateItem(kind, id, (item) => ({
            ...item,
            liked: serverLiked,
            likedBy: nextServerLikedBy,
            likes: serverCount
          }));
          applyLikeUi(btn, kind, serverLiked, serverCount);

          if (typeof onAfterLike === "function") {
            onAfterLike(kind, id, serverItem);
          }

          window.dispatchEvent(
            new CustomEvent("vezlivo:like-toggled", {
              detail: {
                kind,
                itemId: snapshotItem.id,
                liked: serverLiked,
                count: serverCount,
                actor,
                ownerUid: String(snapshotItem.uid || snapshotItem.ownerUid || "").trim(),
                ownerHandle: String(snapshotItem.handle || "").trim()
              }
            })
          );
        } catch (err) {
          console.error("Like sync failed:", err);
          if (prevItem) {
            mutateItem(kind, id, () => prevItem);
            const fallbackLiked = isItemLikedByUser(prevItem, {
              ...activeUser,
              likedIds: prevLikedIds
            });
            const fallbackCount = computeItemLikesCount(prevItem);
            applyLikeUi(btn, kind, fallbackLiked, fallbackCount);
            if (typeof onAfterLike === "function") {
              onAfterLike(kind, id, prevItem);
            }
          }
          activeUser = { ...activeUser, likedIds: prevLikedIds };
          sessionUser = activeUser;
        } finally {
          delete btn.dataset.likeSyncing;
        }
      })();
    });
  });
}
