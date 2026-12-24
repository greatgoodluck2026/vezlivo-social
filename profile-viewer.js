import { bindFavoriteButtons, formatFavoriteCount, renderBookmarkSvg } from "./favorites.js";
import { formatLikeCount, getUserLikeKey } from "./likes.js";
import { formatCommentCount } from "./comments.js";
import { filterComments } from "./commentfilters.js";
import {
  appendCacheBuster,
  extractAvatarUrl,
  getBackendUrl,
  getStoredAuthToken,
  readStoredSession
} from "./platform.js";

const DEFAULT_AVATAR_KEYS = {
  primary: "avatars/default-1.png",
  secondary: "avatars/default-2.png"
};

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getInitials(name) {
  const clean = String(name || "").trim();
  if (!clean) return "M";
  const match = clean.match(/[A-Za-z0-9]/);
  return match ? match[0].toUpperCase() : "M";
}

function isDefaultPresetKey(val) {
  const clean = String(val || "").trim().replace(/^\/+/, "");
  return (
    clean === DEFAULT_AVATAR_KEYS.primary ||
    clean === DEFAULT_AVATAR_KEYS.secondary ||
    clean === "default-1.png" ||
    clean === "default-2.png"
  );
}

function resolveAvatarUrl(src) {
  const raw = String(src || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  if (raw.startsWith("avatars/")) {
    const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
    return base ? `${base}/avatars/${encodeURIComponent(raw)}` : "";
  }
  return raw;
}

function extractAnyAvatar(obj) {
  if (!obj || typeof obj !== "object") return "";
  return (
    extractAvatarUrl?.(obj) ||
    obj.avatarUrl ||
    obj.avatar_url ||
    obj.authorAvatar ||
    obj.authorAvatarUrl ||
    obj.photoURL ||
    obj.photoUrl ||
    obj.r2Url ||
    obj.avatar ||
    ""
  );
}

function resolveViewerAvatar(item, currentUser, fallbackProfile) {
  const stored = readStoredSession?.() || {};
  const candidates = [item, currentUser, fallbackProfile, stored];

  for (const cand of candidates) {
    const raw = extractAnyAvatar(cand);
    if (!raw || isDefaultPresetKey(raw)) continue;
    const resolved = resolveAvatarUrl(raw);
    if (!resolved) continue;
    const stamp = cand?.avatarUpdatedAt || cand?.updatedAt || cand?.avatar_updated_at || "";
    return stamp ? appendCacheBuster(resolved, stamp) : resolved;
  }
  return "";
}

function getViewerToken(currentUser, fallbackProfile) {
  const stored = readStoredSession?.();
  return String(
    stored?.token ||
      getStoredAuthToken?.() ||
      currentUser?.token ||
      currentUser?.idToken ||
      fallbackProfile?.token ||
      ""
  ).trim();
}

function ensureViewerStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById("vz-profile-viewer-style")) return;
  const style = document.createElement("style");
  style.id = "vz-profile-viewer-style";
  style.textContent = `
    @keyframes vzViewerDiscSpin {
      to { transform: rotate(360deg); }
    }
    #vz-profile-viewer {
      position: fixed;
      inset: 0;
      z-index: 9999;
      background: #000;
      display: flex;
      flex-direction: column;
      color: #fff;
      overflow: hidden;
    }
    .vz-viewer-stage {
      position: relative;
      flex: 1;
      min-height: 0;
      width: 100%;
      overflow: hidden;
      background: #000;
    }
    .vz-viewer-media {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .vz-viewer-scrim {
      position: absolute;
      inset: 0;
      background: linear-gradient(
        180deg,
        rgba(0, 0, 0, 0.42) 0%,
        transparent 24%,
        transparent 58%,
        rgba(0, 0, 0, 0.82) 100%
      );
      pointer-events: none;
    }
    .vz-viewer-close {
      position: absolute;
      top: max(12px, env(safe-area-inset-top));
      right: 14px;
      z-index: 8;
      background: rgba(15, 17, 22, 0.72);
      color: #fff;
      border: 1px solid rgba(255, 255, 255, 0.25);
      border-radius: 999px;
      padding: 6px 14px;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      backdrop-filter: blur(8px);
    }
    .vz-viewer-rail {
      position: absolute;
      right: 12px;
      bottom: 84px;
      z-index: 6;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 16px;
    }
    .vz-viewer-avatar-wrap {
      position: relative;
      width: 48px;
      height: 48px;
      margin-bottom: 4px;
    }
    .vz-viewer-avatar {
      width: 48px;
      height: 48px;
      border-radius: 999px;
      border: 2px solid #fff;
      background: #1f2937;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 800;
      font-size: 17px;
      position: relative;
    }
    .vz-viewer-avatar img {
      position: relative;
      z-index: 2;
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .vz-viewer-plus {
      position: absolute;
      left: 50%;
      bottom: -7px;
      transform: translateX(-50%);
      z-index: 3;
      width: 18px;
      height: 18px;
      border-radius: 999px;
      background: #ef4444;
      color: #fff;
      font-size: 13px;
      font-weight: 900;
      line-height: 18px;
      text-align: center;
    }
    .vz-viewer-rail-btn {
      background: transparent;
      border: none;
      color: #fff;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      padding: 2px;
      cursor: pointer;
      filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.75));
    }
    .vz-viewer-rail-count {
      font-size: 12px;
      font-weight: 700;
      line-height: 1.1;
    }
    .vz-viewer-disc {
      width: 44px;
      height: 44px;
      border-radius: 999px;
      border: 6px solid #18181b;
      box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.35);
      background: #27272a;
      overflow: hidden;
      display: flex;
      align-items: center;
      justify-content: center;
      animation: vzViewerDiscSpin 6s linear infinite;
    }
    .vz-viewer-disc img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .vz-viewer-meta {
      position: absolute;
      left: 14px;
      right: 72px;
      bottom: 18px;
      z-index: 6;
      pointer-events: none;
    }
    .vz-viewer-author-row {
      display: flex;
      align-items: center;
      gap: 6px;
      font-weight: 800;
      font-size: 16px;
      text-shadow: 0 2px 8px rgba(0, 0, 0, 0.85);
    }
    .vz-viewer-verified {
      width: 18px;
      height: 18px;
      border-radius: 999px;
      background: #38bdf8;
      color: #000;
      font-size: 11px;
      font-weight: 900;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .vz-viewer-caption {
      margin: 5px 0 0;
      font-size: 14px;
      font-weight: 600;
      color: #e4e4e7;
      text-shadow: 0 2px 8px rgba(0, 0, 0, 0.85);
    }
    .vz-viewer-comments-dock {
      background: #0f1116;
      border-top: 1px solid rgba(255, 255, 255, 0.14);
      padding: 10px 14px calc(12px + env(safe-area-inset-bottom));
      flex-shrink: 0;
    }
  `;
  document.head.appendChild(style);
}

function renderRailIcons() {
  return {
    heart: `<svg width="32" height="32" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`,
    comment: `<svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z"/></svg>`,
    share: `<svg width="30" height="30" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M14 9V5l8 7-8 7v-4.1c-5 0-8.5 1.6-11 5.1 1-5 4-10 11-11.1z"/></svg>`
  };
}

export function openProfileItemViewer(
  item,
  { currentUser, profile, onItemMutated, onUnlikeRemoved } = {}
) {
  if (!item) return;
  ensureViewerStyles();
  document.getElementById("vz-profile-viewer")?.remove();

  const src = String(item.videoUrl || item.src || "").trim();
  const kind = item.kind === "post" ? "post" : "video";
  const author = item.author || item.title || "Creator";
  const caption = item.body || item.caption || item.text || "";
  const avatarSrc = resolveViewerAvatar(item, currentUser, profile);
  const initial = getInitials(author);
  const apiBase = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  const icons = renderRailIcons();

  let state = {
    ...item,
    liked: item.liked !== undefined ? Boolean(item.liked) : true,
    likes: Number(item.likes ?? 0),
    favorited: Boolean(item.favorited),
    favorites: Number(item.favorites ?? 0),
    shares: Number(item.shares ?? 0),
    commentsList: filterComments(item.commentsList)
  };

  let commentsExpanded = false;
  let closed = false;

  const modal = document.createElement("div");
  modal.id = "vz-profile-viewer";

  modal.innerHTML = `
    <div class="vz-viewer-stage">
      ${
        src && item.mediaType !== "image"
          ? `<video class="vz-viewer-media" src="${escapeHtml(src)}" autoplay loop playsinline></video>`
          : src
            ? `<img class="vz-viewer-media" src="${escapeHtml(src)}" alt="${escapeHtml(caption)}" />`
            : `<div class="vz-viewer-media" style="display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font-size:22px;font-weight:800;background:${escapeHtml(item.bgStyle || "linear-gradient(155deg,#2563eb,#0f172a)")};">${escapeHtml(caption || "Reel")}</div>`
      }

      <div class="vz-viewer-scrim"></div>

      <button type="button" class="vz-viewer-close" data-viewer-close="1" aria-label="Close viewer">Close</button>

      <div class="vz-viewer-rail">
        <div class="vz-viewer-avatar-wrap">
          <div class="vz-viewer-avatar">
            <span style="position:absolute;inset:0;z-index:1;display:flex;align-items:center;justify-content:center;">${escapeHtml(initial)}</span>
            ${
              avatarSrc
                ? `<img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(author)}" onerror="this.remove();" />`
                : ""
            }
          </div>
          <span class="vz-viewer-plus">+</span>
        </div>

        <button
          type="button"
          class="vz-viewer-rail-btn like-btn ${state.liked ? "liked" : ""}"
          data-id="${escapeHtml(state.id)}"
          data-kind="${kind}"
          aria-pressed="${state.liked}"
          aria-label="Like"
        >
          <span style="color:${state.liked ? "#38bdf8" : "#fff"};display:flex;">${icons.heart}</span>
          <span class="vz-viewer-rail-count" data-viewer-like-count="1">${formatLikeCount(state.likes)}</span>
        </button>

        <button
          type="button"
          class="vz-viewer-rail-btn"
          data-viewer-comment-toggle="1"
          aria-label="Toggle comments"
        >
          <span style="display:flex;">${icons.comment}</span>
          <span class="vz-viewer-rail-count" data-viewer-comment-count="1">${formatCommentCount(state.commentsList.length)}</span>
        </button>

        <button
          type="button"
          class="vz-viewer-rail-btn favorite-btn ${state.favorited ? "favorited" : ""}"
          data-id="${escapeHtml(state.id)}"
          data-kind="${kind}"
          aria-pressed="${state.favorited}"
          aria-label="Favorite"
        >
          <span style="display:flex;">${renderBookmarkSvg(state.favorited, 30)}</span>
          <span class="vz-viewer-rail-count" data-viewer-fav-count="1">${formatFavoriteCount(state.favorites)}</span>
        </button>

        <button
          type="button"
          class="vz-viewer-rail-btn"
          data-viewer-share="1"
          aria-label="Share"
        >
          <span style="display:flex;">${icons.share}</span>
          <span class="vz-viewer-rail-count" data-viewer-share-count="1">${formatFavoriteCount(state.shares)}</span>
        </button>

        <div class="vz-viewer-disc" aria-hidden="true">
          ${
            avatarSrc
              ? `<img src="${escapeHtml(avatarSrc)}" alt="" onerror="this.remove();" />`
              : `<span style="font-size:13px;font-weight:800;">${escapeHtml(initial)}</span>`
          }
        </div>
      </div>

      <div class="vz-viewer-meta">
        <div class="vz-viewer-author-row">
          <span>${escapeHtml(author)}</span>
          <span class="vz-viewer-verified">✓</span>
        </div>
        ${caption ? `<p class="vz-viewer-caption">${escapeHtml(caption)}</p>` : ""}
      </div>
    </div>

    <div class="vz-viewer-comments-dock" data-viewer-comments-dock="1">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;">
        <div data-viewer-comments-title="1" style="font-size:13px;font-weight:700;">Comments ${formatCommentCount(state.commentsList.length)}</div>
        <button
          type="button"
          data-viewer-comments-expand="1"
          style="background:rgba(255,255,255,0.1);color:#e4e4e7;border:none;border-radius:999px;padding:3px 10px;font-size:11px;font-weight:700;cursor:pointer;"
        >Show list</button>
      </div>

      <div data-viewer-comments-list="1" style="display:none;flex-direction:column;gap:6px;max-height:150px;overflow-y:auto;margin-bottom:8px;"></div>

      <form data-viewer-comment-form="1" style="display:flex;gap:8px;">
        <input
          type="text"
          data-viewer-comment-input="1"
          placeholder="Add a comment..."
          style="flex:1;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.16);border-radius:10px;padding:9px 12px;color:#fff;font-size:13px;"
        />
        <button type="submit" style="background:#2563eb;color:#fff;border:none;border-radius:10px;padding:9px 16px;font-weight:700;font-size:13px;cursor:pointer;">Post</button>
      </form>
    </div>
  `;

  const renderCommentsList = () => {
    const listEl = /** @type {HTMLElement | null} */ (modal.querySelector("[data-viewer-comments-list='1']"));
    const titleEl = modal.querySelector("[data-viewer-comments-title='1']");
    const countEl = modal.querySelector("[data-viewer-comment-count='1']");
    const expandBtn = modal.querySelector("[data-viewer-comments-expand='1']");

    if (titleEl) titleEl.textContent = `Comments ${formatCommentCount(state.commentsList.length)}`;
    if (countEl) countEl.textContent = formatCommentCount(state.commentsList.length);
    if (expandBtn) expandBtn.textContent = commentsExpanded ? "Hide list" : "Show list";
    if (!listEl) return;

    listEl.style.display = commentsExpanded ? "flex" : "none";
    listEl.innerHTML = state.commentsList.length
      ? state.commentsList
          .map(
            (c) => `
          <div style="background:rgba(255,255,255,0.05);border-radius:10px;padding:7px 10px;">
            <div style="font-size:12px;font-weight:700;color:#e4e4e7;">${escapeHtml(c.author || "Member")}</div>
            <div style="font-size:13px;color:#d4d4d8;">${escapeHtml(c.text || "")}</div>
          </div>
        `
          )
          .join("")
      : `<div style="font-size:12px;color:#a1a1aa;">No comments yet.</div>`;
  };
  renderCommentsList();

  const toggleCommentsList = () => {
    commentsExpanded = !commentsExpanded;
    renderCommentsList();
  };

  modal.querySelector("[data-viewer-comment-toggle='1']")?.addEventListener("click", toggleCommentsList);
  modal.querySelector("[data-viewer-comments-expand='1']")?.addEventListener("click", toggleCommentsList);

  const onKeyDown = (e) => {
    if (e.key === "Escape") close();
  };

  const close = () => {
    if (closed) return;
    closed = true;
    document.removeEventListener("keydown", onKeyDown);
    const vid = modal.querySelector("video");
    if (vid) {
      vid.pause();
      vid.removeAttribute("src");
      vid.load();
    }
    modal.remove();
  };

  document.addEventListener("keydown", onKeyDown);
  modal.querySelector("[data-viewer-close='1']")?.addEventListener("click", close);

  const likeBtn = /** @type {HTMLButtonElement | null} */ (modal.querySelector(".like-btn"));
  likeBtn?.addEventListener("click", async () => {
    if (likeBtn.dataset.syncing === "1") return;
    likeBtn.dataset.syncing = "1";

    const prevLiked = state.liked;
    const prevLikes = state.likes;
    const nextLiked = !prevLiked;
    const nextLikes = Math.max(0, prevLikes + (nextLiked ? 1 : -1));

    const applyLikeUi = (likedVal, likesVal) => {
      likeBtn.classList.toggle("liked", likedVal);
      likeBtn.setAttribute("aria-pressed", String(likedVal));
      const iconSpan = /** @type {HTMLElement | null} */ (likeBtn.querySelector("span"));
      if (iconSpan) iconSpan.style.color = likedVal ? "#38bdf8" : "#fff";
      const cnt = modal.querySelector("[data-viewer-like-count='1']");
      if (cnt) cnt.textContent = formatLikeCount(likesVal);
    };

    state = { ...state, liked: nextLiked, likes: nextLikes };
    applyLikeUi(nextLiked, nextLikes);
    onItemMutated?.(state);

    const token = getViewerToken(currentUser, profile);
    const userKey = getUserLikeKey(currentUser) || "session:member";
    if (apiBase) {
      try {
        const res = await fetch(`${apiBase}/likes/toggle`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {})
          },
          body: JSON.stringify({
            itemId: state.id,
            kind,
            userKey,
            platform: "web"
          })
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.ok !== false) {
          const serverLiked = Boolean(data.liked);
          const serverCount = Math.max(0, Number(data.count ?? nextLikes));
          state = { ...state, liked: serverLiked, likes: serverCount };
          applyLikeUi(serverLiked, serverCount);
          onItemMutated?.(state);
          window.dispatchEvent(
            new CustomEvent("vezlivo:like-toggled", {
              detail: { kind, itemId: state.id, liked: serverLiked, count: serverCount }
            })
          );
          if (!serverLiked) {
            onUnlikeRemoved?.(state.id);
          }
        }
      } catch (_) {
        state = { ...state, liked: prevLiked, likes: prevLikes };
        applyLikeUi(prevLiked, prevLikes);
        onItemMutated?.(state);
      }
    }
    delete likeBtn.dataset.syncing;
  });

  bindFavoriteButtons(
    modal,
    (_k, _id, updater) => {
      state = updater(state);
      return state;
    },
    () => {
      const favBtn = modal.querySelector(".favorite-btn");
      if (favBtn) {
        favBtn.classList.toggle("favorited", Boolean(state.favorited));
        favBtn.setAttribute("aria-pressed", String(Boolean(state.favorited)));
        const iconSpan = favBtn.querySelector("span");
        if (iconSpan) iconSpan.innerHTML = renderBookmarkSvg(Boolean(state.favorited), 30);
      }
      const favCnt = modal.querySelector("[data-viewer-fav-count='1']");
      if (favCnt) favCnt.textContent = formatFavoriteCount(state.favorites);
      onItemMutated?.(state);
    },
    { currentUser }
  );

  modal.querySelector("[data-viewer-share='1']")?.addEventListener("click", async () => {
    state = { ...state, shares: state.shares + 1 };
    const shareCnt = modal.querySelector("[data-viewer-share-count='1']");
    if (shareCnt) shareCnt.textContent = formatFavoriteCount(state.shares);
    onItemMutated?.(state);
    const shareUrl = src || window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: "Vezlivo", text: caption, url: shareUrl });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
      }
    } catch (_) {}
  });

  const commentForm = /** @type {HTMLFormElement | null} */ (modal.querySelector("[data-viewer-comment-form='1']"));
  const commentInput = /** @type {HTMLInputElement | null} */ (modal.querySelector("[data-viewer-comment-input='1']"));
  commentForm?.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = String(commentInput?.value || "").trim();
    if (!text) return;
    const authorName = String(currentUser?.name || currentUser?.handle || "Member").trim();
    const nextComments = filterComments([
      ...state.commentsList,
      { id: `c_${Date.now()}`, author: authorName, text, createdAt: Date.now() }
    ]);
    state = { ...state, commentsList: nextComments };
    commentsExpanded = true;
    if (commentInput) commentInput.value = "";
    renderCommentsList();
    onItemMutated?.(state);
  });

  document.body.appendChild(modal);
}

