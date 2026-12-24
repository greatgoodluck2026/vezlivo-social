import { stopAllHomeVideos } from "./home.js";
import { stopAllReelPlayback } from "./playback.js";
import { mountSettings } from "./settings.js";
import { openCreateModal } from "./create.js";
import {
  bindFavoriteButtons,
  formatFavoriteCount,
  renderBookmarkSvg,
  triggerFavoriteCycle
} from "./favorites.js";
import {
  formatLikeCount,
  getUserLikeKey,
  isItemLikedByUser as isLikedByHelper
} from "./likes.js";
import { formatCommentCount } from "./comments.js";
import { filterComments } from "./commentfilters.js";
import {
  uploadAvatarFile,
  updateProfileBackend,
  fetchVideosBackend,
  extractAvatarUrl,
  appendCacheBuster,
  getBackendUrl,
  getStoredAuthToken,
  readStoredSession,
  writeStoredSession
} from "./platform.js";

const DEFAULT_AVATAR_KEYS = {
  primary: "avatars/default-1.png",
  secondary: "avatars/default-2.png"
};

let profileMountSeq = 0;

let sessionState = {
  uid: "",
  user: null,
  profile: null,
  followedCreators: [],
  posts: [],
  clips: [],
  drafts: [],
  likedVideos: []
};

function ensureProfileSpinnerStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById("vz-profile-spinner-style")) return;
  const style = document.createElement("style");
  style.id = "vz-profile-spinner-style";
  style.textContent = `
    @keyframes vzProfileSpin {
      to { transform: rotate(360deg); }
    }
    @keyframes vzViewerDiscSpin {
      to { transform: rotate(360deg); }
    }
    .vz-profile-loading {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 36px 16px;
      color: #a1a1aa;
      font-size: 13px;
    }
    .vz-profile-spinner {
      width: 28px;
      height: 28px;
      border-radius: 999px;
      border: 3px solid rgba(255, 255, 255, 0.16);
      border-top-color: #ffffff;
      animation: vzProfileSpin 0.75s linear infinite;
    }
    .vz-profile-tile-fallback {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 6px;
      background: linear-gradient(160deg, #27272a 0%, #111113 100%);
      color: #e4e4e7;
      font-size: 11px;
      font-weight: 600;
      padding: 8px;
      text-align: center;
    }
    .vz-profile-panel {
      padding: 0 !important;
    }
    .vz-profile-grid {
      display: grid !important;
      grid-template-columns: repeat(3, minmax(0, 1fr)) !important;
      gap: 2px !important;
      padding: 0 !important;
      width: 100% !important;
    }
    .vz-profile-tile {
      border-radius: 0 !important;
      aspect-ratio: 3 / 4 !important;
      margin: 0 !important;
      overflow: hidden !important;
      cursor: pointer;
    }
    .vz-profile-tile-media {
      width: 100% !important;
      height: 100% !important;
      object-fit: cover !important;
      display: block !important;
    }
    .vz-viewer-rail-btn {
      background: transparent;
      border: none;
      color: #fff;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 3px;
      padding: 4px;
      cursor: pointer;
      text-shadow: 0 2px 8px rgba(0, 0, 0, 0.75);
    }
    .vz-viewer-rail-count {
      font-size: 12px;
      font-weight: 700;
      line-height: 1.1;
    }
    .vz-viewer-disc {
      width: 42px;
      height: 42px;
      border-radius: 999px;
      border: 2px solid rgba(255, 255, 255, 0.45);
      background: radial-gradient(circle at center, #18181b 30%, #27272a 70%);
      color: #fff;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      animation: vzViewerDiscSpin 6s linear infinite;
    }
  `;
  document.head.appendChild(style);
}

function renderLoadingState(label = "Loading liked videos...") {
  return `
    <div class="vz-profile-loading" role="status" aria-live="polite">
      <div class="vz-profile-spinner" aria-hidden="true"></div>
      <span>${escapeHtml(label)}</span>
    </div>
  `;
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

function clipDedupeKey(item) {
  if (!item || typeof item !== "object") return "";
  const key = String(item.videoKey || item.key || "").trim();
  if (key) return `key:${key}`;
  const url = String(item.videoUrl || item.src || "").trim();
  if (url && !url.startsWith("blob:")) return `url:${url}`;
  return `id:${String(item.id || "")}`;
}

function mergeUniqueProfileClips(primaryList = [], secondaryList = []) {
  const seen = new Set();
  const merged = [];
  for (const item of [...primaryList, ...secondaryList]) {
    if (!item || typeof item !== "object") continue;
    const dedupe = clipDedupeKey(item);
    if (dedupe && seen.has(dedupe)) continue;
    if (dedupe) seen.add(dedupe);
    merged.push({
      ...item,
      src: item.videoUrl || item.src || "",
      videoUrl: item.videoUrl || (String(item.src || "").startsWith("http") ? item.src : "")
    });
  }
  return merged;
}

export function setProfileSessionState(next = {}) {
  const incomingUid = String(
    next.uid ?? next.user?.uid ?? next.user?.id ?? next.profile?.uid ?? next.profile?.id ?? ""
  ).trim();
  const accountChanged = Boolean(incomingUid && sessionState.uid && incomingUid !== sessionState.uid);

  sessionState = {
    uid: incomingUid || sessionState.uid,
    user: next.user !== undefined ? next.user : accountChanged ? null : sessionState.user,
    profile: next.profile !== undefined ? next.profile : accountChanged ? null : sessionState.profile,
    followedCreators: Array.isArray(next.followedCreators)
      ? [...next.followedCreators]
      : accountChanged
        ? []
        : sessionState.followedCreators,
    posts: Array.isArray(next.posts) ? [...next.posts] : sessionState.posts,
    clips: Array.isArray(next.clips)
      ? mergeUniqueProfileClips(next.clips, accountChanged ? [] : sessionState.clips)
      : accountChanged
        ? []
        : sessionState.clips,
    drafts: Array.isArray(next.drafts)
      ? [...next.drafts]
      : accountChanged
        ? []
        : sessionState.drafts,
    likedVideos: Array.isArray(next.likedVideos)
      ? mergeUniqueProfileClips(next.likedVideos, [])
      : accountChanged
        ? []
        : sessionState.likedVideos
  };
}

function getInitials(name) {
  const clean = String(name || "").trim();
  if (!clean) return "M";
  const match = clean.match(/[A-Za-z0-9]/);
  return match ? match[0].toUpperCase() : "M";
}

function renderAvatarFallbackLetter(letter, sizePx = 96) {
  const fontSize = Math.max(16, Math.round(sizePx * 0.42));
  return `<span data-avatar-letter="1" style="position:absolute;inset:0;z-index:1;display:flex;align-items:center;justify-content:center;width:100%;height:100%;color:#ffffff;font-weight:800;font-size:${fontSize}px;line-height:1;opacity:1;visibility:visible;text-indent:0;user-select:none;pointer-events:none;">${escapeHtml(letter)}</span>`;
}

function stopBackgroundMediaForProfile() {
  try {
    stopAllHomeVideos();
  } catch (_) {}
  try {
    stopAllReelPlayback("video.reel-video-el", { unload: true });
  } catch (_) {}
  document.querySelectorAll("video, audio").forEach((el) => {
    try {
      el.muted = true;
      el.volume = 0;
      if (!el.paused) {
        el.pause();
      }
      if (el.hasAttribute("src")) {
        el.removeAttribute("src");
        if ("preload" in el) el.preload = "none";
        el.load();
      }
    } catch (_) {}
  });
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildDefaultAvatarUrl(key) {
  const base = getBackendUrl();
  const cleanKey = String(key || DEFAULT_AVATAR_KEYS.primary).replace(/^\/+/, "");
  return `${base}/avatars/${encodeURIComponent(cleanKey)}`;
}

function resolveAvatarUrl(src) {
  const raw = String(src || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  if (raw.startsWith("avatars/")) return buildDefaultAvatarUrl(raw);
  return raw;
}

function extractAnyAvatar(obj) {
  if (!obj || typeof obj !== "object") return "";
  return (
    extractAvatarUrl(obj) ||
    obj.avatarUrl ||
    obj.avatar_url ||
    obj.photoURL ||
    obj.photoUrl ||
    obj.r2Url ||
    obj.avatar ||
    ""
  );
}

function getAvatarStamp(...objs) {
  for (const obj of objs) {
    if (!obj || typeof obj !== "object") continue;
    const stamp = obj.avatarUpdatedAt || obj.updatedAt || obj.avatar_updated_at;
    if (stamp) return stamp;
  }
  return "";
}

function readStoredSessionJson(keys) {
  if (typeof window === "undefined") return [];
  const results = [];
  for (const key of keys) {
    for (const store of [sessionStorage, localStorage]) {
      try {
        const raw = store?.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") results.push(parsed);
      } catch (_) {}
    }
  }
  return results;
}

function getUserUid(user, savedProfile) {
  const fromPlatform = readStoredSession?.();
  if (fromPlatform?.uid) return String(fromPlatform.uid).trim();

  const direct =
    user?.uid ||
    user?.id ||
    user?.userId ||
    savedProfile?.uid ||
    savedProfile?.id ||
    savedProfile?.userId ||
    sessionState.user?.uid ||
    sessionState.user?.id ||
    sessionState.profile?.uid ||
    sessionState.profile?.id ||
    (typeof window !== "undefined" ? window.__VEZLIVO_UID__ : "") ||
    "";
  if (String(direct).trim()) return String(direct).trim();

  const stored = readStoredSessionJson([
    "vezlivo_session_v1",
    "vezlivo_user",
    "vezlivo_session",
    "vezlivo_auth_user",
    "vz_user",
    "vz_session_user"
  ]);
  for (const obj of stored) {
    const found =
      obj?.uid ||
      obj?.id ||
      obj?.userId ||
      obj?.user?.uid ||
      obj?.user?.id ||
      obj?.profile?.uid ||
      obj?.profile?.id;
    if (found && String(found).trim()) return String(found).trim();
  }

  return "";
}

function getUserToken(user, savedProfile) {
  const fromPlatform = readStoredSession?.();
  if (fromPlatform?.token) return String(fromPlatform.token).trim();

  const storedToken = getStoredAuthToken?.();
  if (storedToken) return String(storedToken).trim();

  const direct =
    user?.token ||
    user?.idToken ||
    savedProfile?.token ||
    savedProfile?.idToken ||
    (typeof window !== "undefined" ? window.__VEZLIVO_AUTH_TOKEN__ : "") ||
    "";
  if (String(direct).trim()) return String(direct).trim();

  const stored = readStoredSessionJson([
    "vezlivo_session_v1",
    "vezlivo_auth",
    "vezlivo_session",
    "vz_auth_token"
  ]);
  for (const obj of stored) {
    const found = obj?.token || obj?.idToken || obj?.accessToken;
    if (found && String(found).trim()) return String(found).trim();
  }
  return "";
}

function requestAuthPrompt(mode = "login") {
  if (typeof window === "undefined") return;
  if (typeof window.vezlivoRequireAuth === "function") {
    window.vezlivoRequireAuth(mode);
    return;
  }
  if (window.vezlivoAuth && typeof window.vezlivoAuth.open === "function") {
    window.vezlivoAuth.open(mode);
    return;
  }
  window.dispatchEvent(new CustomEvent("vezlivo:open-auth", { detail: { mode } }));
}

function normalizeHandle(val) {
  const clean = String(val || "").trim().toLowerCase();
  if (!clean) return "";
  return clean.startsWith("@") ? clean : `@${clean}`;
}

function isOwnedByUser(item, user, savedProfile) {
  const stored = readStoredSession?.() || {};
  const uids = [
    user?.uid,
    user?.id,
    savedProfile?.uid,
    savedProfile?.id,
    sessionState.user?.uid,
    sessionState.user?.id,
    sessionState.profile?.uid,
    sessionState.profile?.id,
    stored?.uid
  ]
    .map((v) => String(v || "").trim())
    .filter(Boolean);

  const itemUid = String(item?.uid || item?.authorUid || "").trim();
  if (itemUid && uids.includes(itemUid)) return true;

  const emails = [user?.email, savedProfile?.email, stored?.email]
    .map((v) => String(v || "").trim().toLowerCase())
    .filter(Boolean);
  const itemEmail = String(item?.email || "").trim().toLowerCase();
  if (itemEmail && emails.includes(itemEmail)) return true;

  const handles = [
    normalizeHandle(user?.handle),
    normalizeHandle(savedProfile?.handle),
    normalizeHandle(stored?.handle)
  ].filter(Boolean);

  const names = [
    String(user?.name || "").trim().toLowerCase(),
    String(savedProfile?.name || "").trim().toLowerCase()
  ].filter(Boolean);

  const itemHandle = normalizeHandle(item?.handle);
  const itemAuthor = String(item?.author || "").trim().toLowerCase();

  if (itemHandle && handles.includes(itemHandle)) return true;
  if (!itemHandle && itemAuthor && names.includes(itemAuthor)) return true;
  return false;
}

function isItemLikedByUser(item, user) {
  if (typeof item?.liked === "boolean") return item.liked;
  return isLikedByHelper(item, user);
}

function isItemFavoritedByUser(item, user) {
  if (Boolean(item?.favorited)) return true;
  const favoritedIds = Array.isArray(user?.favoritedIds) ? user.favoritedIds.map(String) : [];
  return item?.id != null && favoritedIds.includes(String(item.id));
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.readAsDataURL(file);
  });
}

function formatMemberSince(user, savedProfile) {
  const raw = user?.joinedAt || user?.createdAt || savedProfile?.joinedAt || savedProfile?.createdAt;
  if (raw) {
    const d = new Date(raw);
    if (!Number.isNaN(d.getTime())) {
      return `Member since ${d.toLocaleDateString("en-GB", {
        month: "short",
        year: "numeric"
      })}`;
    }
  }
  return "Member since Dec 2026";
}

function renderIcon(name, size = 16) {
  const attrs = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (name) {
    case "back":
      return `<svg ${attrs}><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>`;
    case "search":
      return `<svg ${attrs}><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/></svg>`;
    case "more":
      return `<svg ${attrs}><circle cx="12" cy="5" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="19" r="1.6" fill="currentColor"/></svg>`;
    case "camera":
      return `<svg ${attrs}><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`;
    case "edit":
      return `<svg ${attrs}><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
    case "share":
      return `<svg ${attrs}><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>`;
    case "check":
      return `<svg ${attrs}><path d="m5 12 4.5 4.5L19 7"/></svg>`;
    case "calendar":
      return `<svg ${attrs}><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>`;
    case "play":
      return `<svg ${attrs}><polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/></svg>`;
    case "drafts":
      return `<svg ${attrs}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h6"/></svg>`;
    case "heart":
      return `<svg ${attrs}><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78L12 21.23l8.84-8.84a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
    case "bookmark":
      return `<svg ${attrs}><path d="m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`;
    case "video":
      return `<svg ${attrs}><path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg>`;
    case "music":
      return `<svg ${attrs}><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`;
    default:
      return "";
  }
}

function renderEmptyVideoCard(title, subtitle) {
  return `
    <div class="vz-profile-empty-card vz-profile-empty-card--mono">
      <div class="vz-profile-empty-art" aria-hidden="true">
        <svg width="84" height="72" viewBox="0 0 96 80" fill="none">
          <defs>
            <linearGradient id="vzMonoClapper" x1="16" y1="8" x2="82" y2="74" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stop-color="#e5e7eb" />
              <stop offset="55%" stop-color="#52525b" />
              <stop offset="100%" stop-color="#18181b" />
            </linearGradient>
          </defs>
          <rect x="18" y="28" width="60" height="42" rx="10" fill="url(#vzMonoClapper)" stroke="#ffffff" stroke-opacity="0.35" stroke-width="1.5" />
          <path d="M20 29L74 14L77 25L23 39Z" fill="#71717a" stroke="#ffffff" stroke-opacity="0.4" stroke-width="1.5" />
          <path d="M33 25L39 34M48 21L54 30M63 17L69 26" stroke="#ffffff" stroke-width="3" stroke-linecap="round" />
          <path d="M43 42L60 51L43 60Z" fill="#ffffff" />
          <path d="M10 38L16 39M9 50L15 50M86 38L80 39M87 50L81 50" stroke="#d4d4d8" stroke-width="3" stroke-linecap="round" />
        </svg>
      </div>
      <div class="vz-profile-empty-title">${escapeHtml(title)}</div>
      <div class="vz-profile-empty-sub">${escapeHtml(subtitle)}</div>
      <button type="button" class="vz-profile-cta-btn vz-profile-cta-btn--mono" data-profile-create-video="1">
        ${renderIcon("video", 16)}
        <span>Create Video</span>
      </button>
    </div>
  `;
}

function renderGridTile(item) {
  const isVideo = item.kind === "video";
  const isTextReel = item.mediaType === "text-reel";
  const label = item.body || item.title || "Clip";
  const mediaSrc = String(item.videoUrl || item.src || "").trim();
  const posterSrc = String(
    item.posterUrl || item.thumbnailUrl || item.thumbUrl || item.poster || ""
  ).trim();
  const viewsOrLikes = isVideo
    ? Number(item.views ?? item.likes ?? 0)
    : Number(item.likes ?? 0);

  if (posterSrc && item.mediaType !== "text-reel") {
    return `
      <article class="vz-profile-tile" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}">
        <img class="vz-profile-tile-media" src="${escapeHtml(posterSrc)}" alt="${escapeHtml(label)}" loading="lazy" />
        <span class="vz-profile-tile-badge">${renderIcon(isVideo ? "play" : "heart", 11)} ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  if (mediaSrc && item.mediaType !== "image") {
    return `
      <article class="vz-profile-tile" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}" style="position:relative;overflow:hidden;">
        <video
          class="vz-profile-tile-media"
          src="${escapeHtml(mediaSrc)}"
          preload="metadata"
          muted
          playsinline
          data-vz-thumb-video="1"
        ></video>
        <div class="vz-profile-tile-fallback" data-vz-thumb-fallback="1">
          ${renderIcon("play", 20)}
          <span>${escapeHtml(item.author || "Reel")}</span>
        </div>
        <span class="vz-profile-tile-badge">${renderIcon("play", 11)} ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  if (mediaSrc && item.mediaType === "image") {
    return `
      <article class="vz-profile-tile" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}">
        <img class="vz-profile-tile-media" src="${escapeHtml(mediaSrc)}" alt="${escapeHtml(label)}" loading="lazy" />
        <span class="vz-profile-tile-badge">${renderIcon("heart", 11)} ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  if (isTextReel) {
    const bgStyle =
      item.bgStyle || "linear-gradient(155deg, #27272a 0%, #18181b 55%, #09090b 100%)";
    return `
      <article class="vz-profile-tile vz-profile-tile-text" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}" style="background:${escapeHtml(bgStyle)};">
        <div class="vz-profile-tile-excerpt" style="font-weight:700;color:#ffffff;">${escapeHtml(label)}</div>
        <span class="vz-profile-tile-badge">${renderIcon("music", 11)} ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  return `
    <article class="vz-profile-tile vz-profile-tile-text" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}">
      <div class="vz-profile-tile-excerpt">${escapeHtml(label)}</div>
      <span class="vz-profile-tile-badge">${renderIcon("heart", 11)} ${formatFavoriteCount(viewsOrLikes)}</span>
    </article>
  `;
}

function wireVideoThumbnails(rootEl) {
  if (!rootEl) return;
  rootEl.querySelectorAll("video[data-vz-thumb-video='1']").forEach((vid) => {
    const tile = vid.closest(".vz-profile-tile");
    const fallback = tile?.querySelector("[data-vz-thumb-fallback='1']");
    const revealFrame = () => {
      if (fallback) fallback.style.display = "none";
      vid.style.opacity = "1";
    };
    vid.style.opacity = "0";
    vid.addEventListener("loadeddata", () => {
      try {
        if (vid.readyState >= 2 && vid.currentTime === 0) {
          vid.currentTime = Math.min(0.25, (vid.duration || 1) * 0.1);
        }
      } catch (_) {}
      revealFrame();
    }, { once: true });
    vid.addEventListener("seeked", revealFrame, { once: true });
    vid.addEventListener("error", () => {
      vid.remove();
      if (fallback) fallback.style.display = "flex";
    }, { once: true });
  });
}

function openProfileItemViewer(item, { currentUser, onItemMutated, onUnlikeRemoved } = {}) {
  if (!item) return;
  document.getElementById("vz-profile-viewer")?.remove();

  const src = String(item.videoUrl || item.src || "").trim();
  const kind = item.kind === "post" ? "post" : "video";
  const author = item.author || item.title || "Creator";
  const caption = item.body || item.caption || item.text || "";
  const apiBase = String(getBackendUrl?.() || "").replace(/\/+$/, "");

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

  const modal = document.createElement("div");
  modal.id = "vz-profile-viewer";
  modal.style.cssText =
    "position:fixed;inset:0;z-index:9999;background:#000;display:flex;flex-direction:column;color:#fff;overflow:hidden;";

  modal.innerHTML = `
    <div style="position:relative;flex:1;min-height:0;width:100%;overflow:hidden;background:#000;">
      ${
        src && item.mediaType !== "image"
          ? `<video src="${escapeHtml(src)}" autoplay loop playsinline style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;"></video>`
          : src
            ? `<img src="${escapeHtml(src)}" alt="${escapeHtml(caption)}" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;" />`
            : `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;font-size:22px;font-weight:800;background:${escapeHtml(item.bgStyle || "linear-gradient(155deg,#2563eb,#0f172a)")};">${escapeHtml(caption || "Reel")}</div>`
      }

      <div style="position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,0.45) 0%,transparent 28%,transparent 55%,rgba(0,0,0,0.78) 100%);pointer-events:none;"></div>

      <button
        type="button"
        data-viewer-close="1"
        aria-label="Close viewer"
        style="position:absolute;top:14px;right:14px;z-index:6;background:rgba(0,0,0,0.55);color:#fff;border:1px solid rgba(255,255,255,0.28);border-radius:999px;padding:7px 14px;font-size:13px;font-weight:700;cursor:pointer;"
      >Close</button>

      <div style="position:absolute;right:12px;bottom:140px;z-index:5;display:flex;flex-direction:column;align-items:center;gap:14px;">
        <div style="width:46px;height:46px;border-radius:999px;border:2px solid #fff;background:#1f2937;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:16px;position:relative;">
          ${escapeHtml(getInitials(author))}
          <span style="position:absolute;bottom:-6px;width:18px;height:18px;border-radius:999px;background:#ef4444;color:#fff;font-size:13px;font-weight:800;line-height:18px;text-align:center;">+</span>
        </div>

        <button
          type="button"
          class="vz-viewer-rail-btn like-btn ${state.liked ? "liked" : ""}"
          data-id="${escapeHtml(state.id)}"
          data-kind="${kind}"
          aria-pressed="${state.liked}"
          aria-label="Like"
        >
          <span style="color:${state.liked ? "#38bdf8" : "#fff"};display:flex;">${renderIcon("heart", 30)}</span>
          <span class="vz-viewer-rail-count" data-viewer-like-count="1">${formatLikeCount(state.likes)}</span>
        </button>

        <button
          type="button"
          class="vz-viewer-rail-btn"
          data-viewer-comment-toggle="1"
          aria-label="Toggle comments"
        >
          <span style="display:flex;">${renderIcon("drafts", 28)}</span>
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
          <span style="display:flex;">${renderBookmarkSvg(state.favorited, 28)}</span>
          <span class="vz-viewer-rail-count" data-viewer-fav-count="1">${formatFavoriteCount(state.favorites)}</span>
        </button>

        <button
          type="button"
          class="vz-viewer-rail-btn"
          data-viewer-share="1"
          aria-label="Share"
        >
          <span style="display:flex;">${renderIcon("share", 28)}</span>
          <span class="vz-viewer-rail-count" data-viewer-share-count="1">${formatFavoriteCount(state.shares)}</span>
        </button>

        <div class="vz-viewer-disc" aria-hidden="true">◉</div>
      </div>

      <div style="position:absolute;left:14px;right:72px;bottom:14px;z-index:5;pointer-events:none;">
        <div style="display:flex;align-items:center;gap:6px;font-weight:800;font-size:16px;text-shadow:0 2px 8px rgba(0,0,0,0.8);">
          <span>${escapeHtml(author)}</span>
          <span style="width:18px;height:18px;border-radius:999px;background:#38bdf8;color:#000;font-size:11px;font-weight:900;display:inline-flex;align-items:center;justify-content:center;">✓</span>
        </div>
        ${caption ? `<p style="margin:6px 0 0;font-size:15px;font-weight:600;line-height:1.3;text-shadow:0 2px 8px rgba(0,0,0,0.85);">${escapeHtml(caption)}</p>` : ""}
      </div>
    </div>

    <div data-viewer-comments-dock="1" style="background:#0f1116;border-top:1px solid rgba(255,255,255,0.14);padding:10px 14px 14px;flex-shrink:0;">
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

  const close = () => {
    const vid = modal.querySelector("video");
    if (vid) {
      vid.pause();
      vid.removeAttribute("src");
      vid.load();
    }
    modal.remove();
  };

  modal.querySelector("[data-viewer-close='1']")?.addEventListener("click", close);

  const likeBtn = /** @type {HTMLButtonElement | null} */ (modal.querySelector(".like-btn"));
  likeBtn?.addEventListener("click", async () => {
    if (likeBtn.dataset.syncing === "1") return;
    likeBtn.dataset.syncing = "1";

    const prevLiked = state.liked;
    const prevLikes = state.likes;
    const nextLiked = !prevLiked;
    const nextLikes = Math.max(0, prevLikes + (nextLiked ? 1 : -1));

    state = { ...state, liked: nextLiked, likes: nextLikes };
    likeBtn.classList.toggle("liked", nextLiked);
    likeBtn.setAttribute("aria-pressed", String(nextLiked));
    const iconSpan = /** @type {HTMLElement | null} */ (likeBtn.querySelector("span"));
    if (iconSpan) iconSpan.style.color = nextLiked ? "#38bdf8" : "#fff";
    const cnt = modal.querySelector("[data-viewer-like-count='1']");
    if (cnt) cnt.textContent = formatLikeCount(nextLikes);
    onItemMutated?.(state);

    const token = getUserToken(currentUser, sessionState.profile);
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
          if (iconSpan) iconSpan.style.color = serverLiked ? "#38bdf8" : "#fff";
          if (cnt) cnt.textContent = formatLikeCount(serverCount);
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
        if (iconSpan) iconSpan.style.color = prevLiked ? "#38bdf8" : "#fff";
        if (cnt) cnt.textContent = formatLikeCount(prevLikes);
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

function wireProfileTileClicks(rootEl, items = [], { currentUser = null, onItemMutated = null, onUnlikeRemoved = null } = {}) {
  if (!rootEl) return;
  const byId = new Map(items.map((it) => [String(it.id), it]));

  rootEl.querySelectorAll(".vz-profile-tile").forEach((tile) => {
    tile.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = String(tile.getAttribute("data-id") || "");
      const item = byId.get(id);
      if (!item) return;
      openProfileItemViewer(item, { currentUser, onItemMutated, onUnlikeRemoved });
    });
  });
}

async function fetchLikedVideosFromBackend({ token }) {
  if (!token) return null;
  const base = getBackendUrl();
  const res = await fetch(`${base}/me/likes?kind=video`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`
    }
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return Array.isArray(data?.videos) ? data.videos : [];
}

function normalizeLikedVideoEntries(videos = []) {
  return videos.map((v) => ({
    kind: "video",
    id: v.id,
    author: v.author || "Creator",
    handle: v.handle || "@member",
    title: v.author || "Creator",
    meta: `${v.handle || "@member"} • Reel`,
    body: v.caption || v.text || v.title || "Video Reel",
    src: v.videoUrl || v.src || "",
    videoUrl: v.videoUrl || v.src || "",
    posterUrl: v.posterUrl || v.thumbnailUrl || v.thumbUrl || v.poster || "",
    mediaType: v.mediaType || "video",
    bgStyle: v.bgStyle || "",
    liked: v.liked !== undefined ? Boolean(v.liked) : true,
    likes: Number(v.likes || 0),
    views: Number(v.views ?? v.likes ?? 0),
    shares: Number(v.shares || 0),
    commentsList: filterComments(v.commentsList || v.comments)
  }));
}

export function mountProfile(container, options = {}) {
  if (!container) return;

  ensureProfileSpinnerStyles();
  stopBackgroundMediaForProfile();

  const mySeq = ++profileMountSeq;
  const isProfileStillActive = () =>
    mySeq === profileMountSeq &&
    container.isConnected &&
    Boolean(container.querySelector("[data-vz-profile-root='1']"));

  const storedSession = readStoredSession?.() || null;
  const activeTab = options.activeTab || "videos";
  const onNavigate = typeof options.onNavigate === "function" ? options.onNavigate : null;

  const candidateUser = options.user !== undefined ? options.user : sessionState.user || storedSession;
  const candidateProfile =
    options.profile !== undefined ? options.profile : sessionState.profile || storedSession;
  const activeUid = getUserUid(candidateUser, candidateProfile);

  if (activeUid && sessionState.uid && sessionState.uid !== activeUid) {
    sessionState = {
      ...sessionState,
      uid: activeUid,
      likedVideos: []
    };
  } else if (activeUid && !sessionState.uid) {
    sessionState.uid = activeUid;
  }

  const stateMatchesUid =
    activeUid &&
    (String(sessionState.user?.uid || sessionState.user?.id || "") === activeUid ||
      String(sessionState.profile?.uid || sessionState.profile?.id || "") === activeUid);

  const user =
    options.user !== undefined
      ? stateMatchesUid && extractAnyAvatar(sessionState.user)
        ? {
            ...options.user,
            avatarKey: options.user?.avatarKey || sessionState.user?.avatarKey || "",
            avatarUrl: extractAnyAvatar(options.user) || extractAnyAvatar(sessionState.user),
            avatar: extractAnyAvatar(options.user) || extractAnyAvatar(sessionState.user),
            avatarUpdatedAt: getAvatarStamp(options.user, sessionState.user)
          }
        : options.user
      : sessionState.user || storedSession;

  const savedProfile =
    options.profile !== undefined
      ? stateMatchesUid && extractAnyAvatar(sessionState.profile)
        ? {
            ...options.profile,
            avatarKey: options.profile?.avatarKey || sessionState.profile?.avatarKey || "",
            avatarUrl: extractAnyAvatar(options.profile) || extractAnyAvatar(sessionState.profile),
            avatar: extractAnyAvatar(options.profile) || extractAnyAvatar(sessionState.profile),
            avatarUpdatedAt: getAvatarStamp(options.profile, sessionState.profile)
          }
        : options.profile
      : sessionState.profile || storedSession;

  const followedCreators = Array.isArray(options.followedCreators)
    ? options.followedCreators
    : sessionState.followedCreators;

  let savedPosts = Array.isArray(options.posts) ? [...options.posts] : [...sessionState.posts];
  let savedClips = mergeUniqueProfileClips(
    Array.isArray(options.clips) ? options.clips : [],
    stateMatchesUid ? sessionState.clips : []
  );
  const savedDrafts = Array.isArray(options.drafts) ? [...options.drafts] : [...sessionState.drafts];
  let likedVideosCache = stateMatchesUid ? [...sessionState.likedVideos] : [];

  const displayName = user?.name || savedProfile?.name || "Member";
  const displayHandle = user?.handle || savedProfile?.handle || "@member";
  const rawHandle = displayHandle.startsWith("@") ? displayHandle : `@${displayHandle}`;
  const displayBio = String(user?.bio ?? savedProfile?.bio ?? "").trim();
  const memberSinceLabel = formatMemberSince(user, savedProfile);
  const bannerUrl = resolveAvatarUrl(user?.banner || savedProfile?.banner || options.bannerUrl || "");
  const initialLetter = getInitials(displayName);

  const explicitAvatar =
    extractAnyAvatar(user) ||
    extractAnyAvatar(savedProfile) ||
    (stateMatchesUid ? extractAnyAvatar(sessionState.user) || extractAnyAvatar(sessionState.profile) : "") ||
    extractAnyAvatar(storedSession) ||
    "";

  const explicitKey = String(user?.avatarKey || savedProfile?.avatarKey || "").trim();
  const hasCustomAvatar =
    Boolean(explicitAvatar && !isDefaultPresetKey(explicitAvatar)) ||
    Boolean(explicitKey && !isDefaultPresetKey(explicitKey));

  const resolvedAvatar = hasCustomAvatar ? resolveAvatarUrl(explicitAvatar || explicitKey) : "";
  const avatarStamp = getAvatarStamp(user, savedProfile, sessionState.user, sessionState.profile, storedSession);
  const avatarSrc = resolvedAvatar
    ? avatarStamp
      ? appendCacheBuster(resolvedAvatar, avatarStamp)
      : resolvedAvatar
    : "";

  const myPosts = savedPosts.filter((p) => isOwnedByUser(p, user, savedProfile));
  const myClips = savedClips.filter((c) => isOwnedByUser(c, user, savedProfile));

  const allMyItems = [
    ...myClips.map((c) => ({
      kind: "video",
      id: c.id,
      author: c.author || displayName,
      handle: c.handle || rawHandle,
      title: c.author || displayName,
      meta: `${c.handle || rawHandle} • ${c.time || "Reel"}`,
      body: c.caption || c.text || "Reel",
      src: c.videoUrl || c.src || "",
      videoUrl: c.videoUrl || c.src || "",
      posterUrl: c.posterUrl || c.thumbnailUrl || c.thumbUrl || c.poster || "",
      mediaType: c.mediaType || "video",
      bgStyle: c.bgStyle || "",
      soundTitle: c.soundTitle || "",
      likes: Number(c.likes || 0),
      views: Number(c.views || c.likes || 0),
      shares: Number(c.shares || 0),
      commentsList: filterComments(c.commentsList),
      time: c.time || "",
      createdAt: c.createdAt || c.id || 0
    })),
    ...myPosts.map((p) => ({
      kind: "post",
      id: p.id,
      author: p.author || displayName,
      handle: p.handle || rawHandle,
      title: p.author || displayName,
      meta: `${p.handle || rawHandle} • ${p.time || "Post"}`,
      body: p.text || "",
      src: p.src || "",
      mediaType: p.mediaType || "text",
      bgStyle: p.bgStyle || "",
      soundTitle: p.soundTitle || "",
      likes: Number(p.likes || 0),
      shares: Number(p.shares || 0),
      commentsList: filterComments(p.commentsList),
      time: p.time || "",
      createdAt: p.createdAt || p.id || 0
    }))
  ].sort((a, b) => Number(b.createdAt || b.id || 0) - Number(a.createdAt || a.id || 0));

  const totalLikesCount = allMyItems.reduce((sum, item) => sum + Number(item.likes || 0), 0);
  const ageLabel = user?.age ? ` • Age ${user.age}` : "";

  const favPosts = savedPosts
    .filter((p) => isItemFavoritedByUser(p, user))
    .map((p) => ({
      kind: "post",
      id: p.id,
      author: p.author || "Member",
      handle: p.handle || "@member",
      title: p.author || "Member",
      meta: `${p.handle || "@member"} • Post`,
      body: p.text || "",
      src: p.src || "",
      mediaType: p.mediaType || "text",
      bgStyle: p.bgStyle || "",
      likes: Number(p.likes || 0),
      shares: Number(p.shares || 0),
      commentsList: filterComments(p.commentsList)
    }));

  const favClips = savedClips
    .filter((c) => isItemFavoritedByUser(c, user))
    .map((c) => ({
      kind: "video",
      id: c.id,
      author: c.author || "Creator",
      handle: c.handle || "@member",
      title: c.author || "Creator",
      meta: `${c.handle || "@member"} • Reel`,
      body: c.caption || c.text || "Video Reel",
      src: c.videoUrl || c.src || "",
      videoUrl: c.videoUrl || c.src || "",
      posterUrl: c.posterUrl || c.thumbnailUrl || c.thumbUrl || c.poster || "",
      mediaType: c.mediaType || "video",
      bgStyle: c.bgStyle || "",
      likes: Number(c.likes || 0),
      views: Number(c.views ?? c.likes ?? 0),
      shares: Number(c.shares || 0),
      commentsList: filterComments(c.commentsList)
    }));

  const favoriteItems = [...favClips, ...favPosts];

  const fallbackLikedItems = [
    ...savedClips
      .filter((c) => isItemLikedByUser(c, user))
      .map((c) => ({
        kind: "video",
        id: c.id,
        author: c.author || "Creator",
        handle: c.handle || "@member",
        title: c.author || "Creator",
        meta: `${c.handle || "@member"} • Reel`,
        body: c.caption || c.text || "Video Reel",
        src: c.videoUrl || c.src || "",
        videoUrl: c.videoUrl || c.src || "",
        posterUrl: c.posterUrl || c.thumbnailUrl || c.thumbUrl || c.poster || "",
        mediaType: c.mediaType || "video",
        bgStyle: c.bgStyle || "",
        liked: true,
        likes: Number(c.likes || 0),
        views: Number(c.views ?? c.likes ?? 0),
        shares: Number(c.shares || 0),
        commentsList: filterComments(c.commentsList)
      })),
    ...savedPosts
      .filter((p) => isItemLikedByUser(p, user))
      .map((p) => ({
        kind: "post",
        id: p.id,
        author: p.author || "Member",
        handle: p.handle || "@member",
        title: p.author || "Member",
        meta: `${p.handle || "@member"} • Post`,
        body: p.text || "",
        src: p.src || "",
        mediaType: p.mediaType || "text",
        bgStyle: p.bgStyle || "",
        liked: true,
        likes: Number(p.likes || 0),
        shares: Number(p.shares || 0),
        commentsList: filterComments(p.commentsList)
      }))
  ];

  const isGridItem = (item) =>
    Boolean(item.videoUrl || item.src || item.posterUrl) || item.mediaType === "text-reel";

  const renderLikedItemsHtml = (items) => {
    if (!items.length) {
      return renderEmptyVideoCard("No liked videos yet", "Videos you like will show up here.");
    }
    const mediaLiked = items.filter(isGridItem);
    const textLiked = items.filter((item) => !isGridItem(item));
    return `
      ${mediaLiked.length ? `<div class="vz-profile-grid">${mediaLiked.map(renderGridTile).join("")}</div>` : ""}
      ${
        textLiked.length
          ? `<div class="feed-list" style="margin-top:10px;">
              ${textLiked
                .map(
                  (item) => `
                <article class="post-card vz-profile-card-mono">
                  <div class="post-header">
                    <div>
                      <div class="post-author">${escapeHtml(item.title)}</div>
                      <div class="post-meta">${escapeHtml(item.meta)}</div>
                    </div>
                    <span class="post-meta">${renderIcon("heart", 12)} ${formatFavoriteCount(item.likes)}</span>
                  </div>
                  <p class="post-body">${escapeHtml(item.body)}</p>
                </article>
              `
                )
                .join("")}
            </div>`
          : ""
      }
    `;
  };

  const renderTabContent = () => {
    if (activeTab === "drafts") {
      if (!savedDrafts.length) {
        return renderEmptyVideoCard("No drafts yet", "Save a video draft to finish editing later.");
      }
      return `
        <div class="feed-list">
          ${savedDrafts
            .map(
              (d) => `
            <article class="post-card vz-profile-card-mono">
              <div class="post-header">
                <div>
                  <div class="post-author">${escapeHtml(d.author || displayName)}</div>
                  <div class="post-meta">${escapeHtml(d.mediaKind || "draft")}${d.soundTitle ? ` • ${renderIcon("music", 12)} ${escapeHtml(d.soundTitle)}` : ""}</div>
                </div>
              </div>
              <p class="post-body">${escapeHtml(d.caption || "Untitled draft")}</p>
            </article>
          `
            )
            .join("")}
        </div>
      `;
    }

    if (activeTab === "favorites") {
      if (!favoriteItems.length) {
        return renderEmptyVideoCard("No favorites yet", "Bookmark reels or posts to keep them handy.");
      }

      const mediaFavs = favoriteItems.filter(isGridItem);
      const textFavs = favoriteItems.filter((item) => !isGridItem(item));

      return `
        ${mediaFavs.length ? `<div class="vz-profile-grid">${mediaFavs.map(renderGridTile).join("")}</div>` : ""}
        ${
          textFavs.length
            ? `<div class="feed-list" style="margin-top:10px;">
                ${textFavs
                  .map(
                    (fav) => `
                  <article class="post-card vz-profile-card-mono">
                    <div class="post-header">
                      <div>
                        <div class="post-author">${escapeHtml(fav.title)}</div>
                        <div class="post-meta">${escapeHtml(fav.meta)}</div>
                      </div>
                      <button
                        type="button"
                        class="action-btn favorite-btn favorited"
                        data-kind="${escapeHtml(fav.kind)}"
                        data-id="${escapeHtml(fav.id)}"
                        aria-label="Remove from favorites"
                      >
                        ${renderBookmarkSvg(true, 16)}
                        <span>Saved</span>
                      </button>
                    </div>
                    <p class="post-body">${escapeHtml(fav.body)}</p>
                  </article>
                `
                  )
                  .join("")}
              </div>`
            : ""
        }
      `;
    }

    if (activeTab === "likes") {
      const token = getUserToken(user, savedProfile);
      if (!likedVideosCache.length && !fallbackLikedItems.length && token) {
        return renderLoadingState("Loading liked videos...");
      }
      const itemsToRender = likedVideosCache.length
        ? normalizeLikedVideoEntries(likedVideosCache)
        : fallbackLikedItems;
      return renderLikedItemsHtml(itemsToRender);
    }

    if (!allMyItems.length) {
      return renderEmptyVideoCard("No videos yet", "Start creating and share your moments!");
    }

    const mediaPosts = allMyItems.filter(isGridItem);
    const textOnlyPosts = allMyItems.filter((item) => !isGridItem(item));

    return `
      ${mediaPosts.length ? `<div class="vz-profile-grid">${mediaPosts.map(renderGridTile).join("")}</div>` : ""}
      ${
        textOnlyPosts.length
          ? `<div class="feed-list" style="margin-top:10px;">
              ${textOnlyPosts
                .map(
                  (p) => `
                <article class="post-card vz-profile-card-mono">
                  <div class="post-meta">${escapeHtml(p.time || "")}</div>
                  <p class="post-body">${escapeHtml(p.body || "")}</p>
                  <div class="post-stats"><span>${renderIcon("heart", 12)} ${formatFavoriteCount(p.likes)} Likes</span></div>
                </article>
              `
                )
                .join("")}
            </div>`
          : ""
      }
    `;
  };

  container.innerHTML = `
    <div data-vz-profile-root="1" class="vz-profile-v2 vz-profile-mono">
      <div class="vz-profile-banner vz-profile-banner--centered" style="${bannerUrl ? `background-image:url('${escapeHtml(bannerUrl)}');` : ""}">
        <div class="vz-profile-banner-overlay vz-profile-banner-overlay--mono"></div>
        <header class="vz-profile-topbar">
          <button id="profile-back-btn" type="button" class="vz-profile-circle-btn" aria-label="Back" title="Back">
            ${renderIcon("back", 18)}
          </button>

          <div class="vz-profile-topbar-actions">
            <button id="profile-search-btn" type="button" class="vz-profile-circle-btn" aria-label="Search" title="Search">
              ${renderIcon("search", 18)}
            </button>
            <button id="open-settings-btn" type="button" class="vz-profile-circle-btn" aria-label="Settings" title="Settings">
              ${renderIcon("more", 18)}
            </button>
          </div>
        </header>
      </div>

      <section class="vz-profile-hero vz-profile-hero--centered">
        <div class="vz-profile-avatar-wrap vz-profile-avatar-wrap--centered">
          <div class="vz-profile-avatar vz-profile-avatar--mono" style="position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;font-weight:800;color:#fff;background:#1f2937;background-image:none;">
            ${renderAvatarFallbackLetter(initialLetter, 104)}
            ${
              avatarSrc
                ? `<img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(displayName)}" data-avatar-img="1" style="position:relative;z-index:2;width:100%;height:100%;object-fit:cover;display:block;" onerror="this.remove();" />`
                : ""
            }
          </div>
          <button id="profile-avatar-quick-btn" type="button" class="vz-profile-cam-badge vz-profile-cam-badge--mono" aria-label="Change photo" title="Change photo">
            ${renderIcon("camera", 14)}
          </button>
        </div>

        <div class="vz-profile-identity vz-profile-identity--centered">
          <h2 class="profile-name">
            ${escapeHtml(displayName)}
            ${user ? `<span class="vz-profile-verified" aria-label="Verified">${renderIcon("check", 12)}</span>` : ""}
          </h2>
          <div class="profile-handle">${escapeHtml(rawHandle)}${escapeHtml(ageLabel)}</div>
          <div class="vz-profile-joined vz-profile-joined--centered">${renderIcon("calendar", 14)} <span>${escapeHtml(memberSinceLabel)}</span></div>
          ${displayBio ? `<p class="profile-bio">${escapeHtml(displayBio)}</p>` : ""}
        </div>

        <div class="vz-profile-hero-actions vz-profile-hero-actions--centered">
          <button id="toggle-edit-btn" type="button" class="vz-profile-edit-btn vz-profile-edit-btn--mono">
            ${renderIcon("edit", 14)}
            <span>Edit Profile</span>
          </button>
          <button id="profile-share-btn" type="button" class="vz-profile-circle-btn vz-profile-share-btn" aria-label="Share profile" title="Share profile">
            ${renderIcon("share", 17)}
          </button>
        </div>

        <div class="vz-profile-stats vz-profile-stats--mono">
          <div class="stat-box">
            <strong>${Array.isArray(followedCreators) ? followedCreators.length : 0}</strong>
            <span>Following</span>
          </div>
          <div class="vz-profile-stat-divider"></div>
          <div class="stat-box">
            <strong>0</strong>
            <span>Followers</span>
          </div>
          <div class="vz-profile-stat-divider"></div>
          <div class="stat-box">
            <strong data-profile-likes-stat="1">${formatFavoriteCount(
              activeTab === "likes" && likedVideosCache.length ? likedVideosCache.length : totalLikesCount
            )}</strong>
            <span>Likes</span>
          </div>
        </div>
      </section>

      <div class="vz-profile-tabs-v2" role="tablist" aria-label="Profile sections">
        <button type="button" class="vz-profile-tab-v2 vz-profile-tab-v2--mono ${activeTab === "videos" ? "active" : ""}" data-profile-tab="videos">
          ${renderIcon("play", 13)} <span>Videos</span>
        </button>
        <button type="button" class="vz-profile-tab-v2 vz-profile-tab-v2--mono ${activeTab === "drafts" ? "active" : ""}" data-profile-tab="drafts">
          ${renderIcon("drafts", 13)} <span>Drafts</span>
        </button>
        <button type="button" class="vz-profile-tab-v2 vz-profile-tab-v2--mono ${activeTab === "likes" ? "active" : ""}" data-profile-tab="likes">
          ${renderIcon("heart", 13)} <span>Liked</span>
        </button>
        <button type="button" class="vz-profile-tab-v2 vz-profile-tab-v2--mono ${activeTab === "favorites" ? "active" : ""}" data-profile-tab="favorites">
          ${renderIcon("bookmark", 13)} <span>Favorites</span>
        </button>
      </div>

      <section class="profile-tab-panel vz-profile-panel">
        ${renderTabContent()}
      </section>

      <div
        id="vz-edit-profile-modal"
        class="vz-edit-modal"
        data-open="false"
        role="dialog"
        aria-modal="true"
        aria-label="Edit Profile"
      >
        <div class="vz-edit-sheet vz-edit-sheet--mono">
          <div class="vz-edit-sheet-header">
            <button id="cancel-edit-profile-btn" type="button" class="vz-edit-cancel">Cancel</button>
            <span class="vz-edit-title">Edit Profile</span>
            <button id="save-profile-btn" type="button" class="vz-edit-save">Save</button>
          </div>

          <div class="vz-edit-avatar-block">
            <div id="edit-avatar-preview" class="vz-edit-avatar-preview vz-edit-avatar-preview--mono" style="position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;font-weight:800;color:#fff;background:#1f2937;background-image:none;">
              ${renderAvatarFallbackLetter(initialLetter, 76)}
              ${
                avatarSrc
                  ? `<img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(displayName)}" style="position:relative;z-index:2;width:100%;height:100%;object-fit:cover;display:block;" onerror="this.remove();" />`
                  : ""
              }
            </div>
            <label for="profile-avatar-file" class="vz-edit-photo-btn">Change Profile Photo</label>
            <input id="profile-avatar-file" type="file" accept="image/*" class="hidden" />
            <div style="display:flex;gap:8px;margin-top:8px;justify-content:center;">
              <button type="button" class="vz-edit-photo-btn" data-preset-avatar="${DEFAULT_AVATAR_KEYS.primary}">Preset 1</button>
              <button type="button" class="vz-edit-photo-btn" data-preset-avatar="${DEFAULT_AVATAR_KEYS.secondary}">Preset 2</button>
            </div>
          </div>

          <div id="vz-profile-save-status" style="font-size:12px;color:#a1a1aa;text-align:center;min-height:16px;margin-bottom:6px;"></div>

          <div class="vz-edit-fields">
            <label>
              <span>Name</span>
              <input id="profile-name-input" type="text" value="${escapeHtml(user ? displayName : "")}" placeholder="Your name" />
            </label>
            <label>
              <span>Bio</span>
              <textarea id="profile-bio-input" rows="3" placeholder="Write your bio...">${escapeHtml(displayBio)}</textarea>
            </label>
            <div class="vz-edit-actions-row">
              <button id="edit-open-camera-btn" type="button">${renderIcon("camera", 14)} <span>Camera</span></button>
              <button id="edit-open-sound-btn" type="button">${renderIcon("music", 14)} <span>Sound</span></button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const initialPanelEl = container.querySelector(".profile-tab-panel");
  wireVideoThumbnails(initialPanelEl);
  const viewerHooks = {
    currentUser: user || savedProfile || { name: displayName, handle: rawHandle },
    onItemMutated: (updated) => {
      savedClips = savedClips.map((c) => (String(c.id) === String(updated.id) ? { ...c, ...updated } : c));
      sessionState.clips = [...savedClips];
      likedVideosCache = likedVideosCache.map((v) =>
        String(v.id) === String(updated.id) ? { ...v, ...updated } : v
      );
      sessionState.likedVideos = [...likedVideosCache];
    },
    onUnlikeRemoved: (removedId) => {
      likedVideosCache = likedVideosCache.filter((v) => String(v.id) !== String(removedId));
      sessionState.likedVideos = [...likedVideosCache];
      if (activeTab === "likes" && isProfileStillActive()) {
        const panelEl = container.querySelector(".profile-tab-panel");
        if (panelEl) {
          const normalized = normalizeLikedVideoEntries(likedVideosCache);
          panelEl.innerHTML = renderLikedItemsHtml(normalized);
          wireVideoThumbnails(panelEl);
          wireProfileTileClicks(panelEl, normalized, viewerHooks);
          panelEl.querySelectorAll("[data-profile-create-video='1']").forEach((btn) => {
            btn.addEventListener("click", openStudioFromProfile);
          });
        }
      }
    }
  };
  const initialClickableItems =
    activeTab === "likes"
      ? likedVideosCache.length
        ? normalizeLikedVideoEntries(likedVideosCache)
        : fallbackLikedItems
      : activeTab === "favorites"
        ? favoriteItems
        : allMyItems;
  wireProfileTileClicks(initialPanelEl, initialClickableItems, viewerHooks);

  let cleanedUp = false;
  let hydrationInFlight = false;
  let likesHydrationInFlight = false;

  const hydrateLikedVideos = async () => {
    if (likesHydrationInFlight || !isProfileStillActive()) return;
    const token = getUserToken(user, savedProfile);
    if (!token) return;
    likesHydrationInFlight = true;
    try {
      const remoteLiked = await fetchLikedVideosFromBackend({ token });
      if (!Array.isArray(remoteLiked) || !isProfileStillActive()) return;

      likedVideosCache = remoteLiked;
      sessionState.likedVideos = [...remoteLiked];
      sessionState.uid = activeUid || sessionState.uid;

      const likesStatEl = container.querySelector("[data-profile-likes-stat='1']");
      if (likesStatEl && activeTab === "likes" && remoteLiked.length) {
        likesStatEl.textContent = formatFavoriteCount(remoteLiked.length);
      }

      if (activeTab === "likes") {
        const panelEl = container.querySelector(".profile-tab-panel");
        if (panelEl) {
          const normalized = normalizeLikedVideoEntries(remoteLiked);
          panelEl.innerHTML = renderLikedItemsHtml(normalized);
          wireVideoThumbnails(panelEl);
          wireProfileTileClicks(panelEl, normalized, viewerHooks);
          panelEl.querySelectorAll("[data-profile-create-video='1']").forEach((btn) => {
            btn.addEventListener("click", openStudioFromProfile);
          });
        }
      }
    } catch (_) {
    } finally {
      likesHydrationInFlight = false;
    }
  };

  const hydrateBackendVideos = async () => {
    if (hydrationInFlight || !isProfileStillActive()) return;
    const uid = getUserUid(user, savedProfile);
    const token = getUserToken(user, savedProfile);
    hydrationInFlight = true;
    try {
      const res = await fetchVideosBackend({ uid, token });
      const remoteVideos = Array.isArray(res?.videos) ? res.videos : [];
      if (!remoteVideos.length || !isProfileStillActive()) return;

      const prevSig = savedClips
        .map((c) => `${clipDedupeKey(c)}:${c.avatarUrl || c.avatar || ""}:${c.author || ""}`)
        .join("|");
      savedClips = mergeUniqueProfileClips(remoteVideos, savedClips);
      sessionState.clips = [...savedClips];
      const nextSig = savedClips
        .map((c) => `${clipDedupeKey(c)}:${c.avatarUrl || c.avatar || ""}:${c.author || ""}`)
        .join("|");

      if (nextSig !== prevSig && activeTab === "videos") {
        const panelEl = container.querySelector(".profile-tab-panel");
        if (panelEl) {
          const updatedMine = savedClips.filter((c) => isOwnedByUser(c, user, savedProfile));
          const updatedItems = [
            ...updatedMine.map((c) => ({
              kind: "video",
              id: c.id,
              author: c.author || displayName,
              handle: c.handle || rawHandle,
              title: c.author || displayName,
              meta: `${c.handle || rawHandle} • ${c.time || "Reel"}`,
              body: c.caption || c.text || "Reel",
              src: c.videoUrl || c.src || "",
              videoUrl: c.videoUrl || c.src || "",
              posterUrl: c.posterUrl || c.thumbnailUrl || c.thumbUrl || c.poster || "",
              mediaType: c.mediaType || "video",
              bgStyle: c.bgStyle || "",
              soundTitle: c.soundTitle || "",
              likes: Number(c.likes || 0),
              views: Number(c.views || c.likes || 0),
              shares: Number(c.shares || 0),
              commentsList: filterComments(c.commentsList),
              time: c.time || "",
              createdAt: c.createdAt || c.id || 0
            })),
            ...myPosts.map((p) => ({
              kind: "post",
              id: p.id,
              author: p.author || displayName,
              handle: p.handle || rawHandle,
              title: p.author || displayName,
              meta: `${p.handle || rawHandle} • ${p.time || "Post"}`,
              body: p.text || "",
              src: p.src || "",
              mediaType: p.mediaType || "text",
              bgStyle: p.bgStyle || "",
              soundTitle: p.soundTitle || "",
              likes: Number(p.likes || 0),
              shares: Number(p.shares || 0),
              commentsList: filterComments(p.commentsList),
              time: p.time || "",
              createdAt: p.createdAt || p.id || 0
            }))
          ].sort((a, b) => Number(b.createdAt || b.id || 0) - Number(a.createdAt || a.id || 0));

          if (updatedItems.length) {
            const mediaPosts = updatedItems.filter(isGridItem);
            const textOnlyPosts = updatedItems.filter((item) => !isGridItem(item));
            panelEl.innerHTML = `
              ${mediaPosts.length ? `<div class="vz-profile-grid">${mediaPosts.map(renderGridTile).join("")}</div>` : ""}
              ${
                textOnlyPosts.length
                  ? `<div class="feed-list" style="margin-top:10px;">
                      ${textOnlyPosts
                        .map(
                          (p) => `
                        <article class="post-card vz-profile-card-mono">
                          <div class="post-meta">${escapeHtml(p.time || "")}</div>
                          <p class="post-body">${escapeHtml(p.body || "")}</p>
                          <div class="post-stats"><span>${renderIcon("heart", 12)} ${formatFavoriteCount(p.likes)} Likes</span></div>
                        </article>
                      `
                        )
                        .join("")}
                    </div>`
                  : ""
              }
            `;
            wireVideoThumbnails(panelEl);
            wireProfileTileClicks(panelEl, updatedItems, viewerHooks);
            panelEl.querySelectorAll("[data-profile-create-video='1']").forEach((btn) => {
              btn.addEventListener("click", openStudioFromProfile);
            });
          }
        }
      }
    } catch (_) {
    } finally {
      hydrationInFlight = false;
    }
  };

  const onHydrated = (event) => {
    cleanupProfileListeners();
    if (!isProfileStillActive()) return;
    const detail = event?.detail || {};
    const prevUser = sessionState.user || user;
    const prevProfile = sessionState.profile || savedProfile;
    const incomingUser = detail.user || detail.session;
    const incomingProfile = detail.profile || detail.session;
    const incomingUid = String(
      incomingUser?.uid || incomingUser?.id || incomingProfile?.uid || incomingProfile?.id || ""
    ).trim();
    const uidChanged = Boolean(incomingUid && activeUid && incomingUid !== activeUid);

    const incomingUserAvatar = extractAnyAvatar(incomingUser);
    const prevUserAvatar = uidChanged ? "" : extractAnyAvatar(prevUser);
    const resolvedUserAvatar =
      (incomingUserAvatar && !isDefaultPresetKey(incomingUserAvatar) ? incomingUserAvatar : "") ||
      (prevUserAvatar && !isDefaultPresetKey(prevUserAvatar) ? prevUserAvatar : "") ||
      "";
    const userStamp = getAvatarStamp(incomingUser, prevUser) || Date.now();

    const incomingProfileAvatar = extractAnyAvatar(incomingProfile);
    const prevProfileAvatar = uidChanged ? "" : extractAnyAvatar(prevProfile);
    const resolvedProfileAvatar =
      (incomingProfileAvatar && !isDefaultPresetKey(incomingProfileAvatar) ? incomingProfileAvatar : "") ||
      (prevProfileAvatar && !isDefaultPresetKey(prevProfileAvatar) ? prevProfileAvatar : "") ||
      resolvedUserAvatar ||
      "";
    const profileStamp = getAvatarStamp(incomingProfile, prevProfile) || userStamp;

    const mergedUser = incomingUser
      ? {
          ...(uidChanged ? {} : prevUser),
          ...incomingUser,
          avatarKey: incomingUser.avatarKey || (uidChanged ? "" : prevUser?.avatarKey || ""),
          avatarUrl: resolvedUserAvatar,
          avatar: resolvedUserAvatar,
          avatarUpdatedAt: userStamp
        }
      : prevUser;

    const mergedProfile = incomingProfile
      ? {
          ...(uidChanged ? {} : prevProfile),
          ...incomingProfile,
          avatarKey: incomingProfile.avatarKey || (uidChanged ? "" : prevProfile?.avatarKey || ""),
          avatarUrl: resolvedProfileAvatar,
          avatar: resolvedProfileAvatar,
          avatarUpdatedAt: profileStamp
        }
      : prevProfile;

    const nextDetail = {
      ...detail,
      uid: incomingUid || activeUid,
      user: mergedUser,
      profile: mergedProfile,
      likedVideos: uidChanged ? [] : sessionState.likedVideos
    };
    setProfileSessionState(nextDetail);
    if (mergedUser) {
      writeStoredSession?.(mergedUser);
    }
    stopBackgroundMediaForProfile();
    mountProfile(container, { ...options, ...nextDetail, activeTab });
  };

  const onLoggedOut = () => {
    cleanupProfileListeners();
    setProfileSessionState({ uid: "", user: null, profile: null, likedVideos: [] });
    if (!isProfileStillActive()) return;
    stopBackgroundMediaForProfile();
    if (onNavigate) {
      onNavigate("home");
    } else {
      mountProfile(container, { ...options, user: null, profile: null, activeTab: "videos" });
    }
  };

  window.addEventListener("vezlivo:account-hydrated", onHydrated, { once: true });
  window.addEventListener("vezlivo:account-logged-out", onLoggedOut, { once: true });

  const cleanupProfileListeners = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.removeEventListener("vezlivo:account-hydrated", onHydrated);
    window.removeEventListener("vezlivo:account-logged-out", onLoggedOut);
  };

  container.querySelector("#profile-back-btn")?.addEventListener("click", () => {
    cleanupProfileListeners();
    stopBackgroundMediaForProfile();
    if (onNavigate) onNavigate("home");
  });

  container.querySelector("#profile-search-btn")?.addEventListener("click", () => {
    cleanupProfileListeners();
    stopBackgroundMediaForProfile();
    if (onNavigate) onNavigate("discover");
  });

  container.querySelector("#profile-share-btn")?.addEventListener("click", async () => {
    const shareUrl = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: `${displayName} profile`, url: shareUrl });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(shareUrl);
      }
    } catch (_) {}
  });

  container.querySelectorAll("[data-profile-tab]").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      const nextTab = tabBtn.getAttribute("data-profile-tab") || "videos";
      cleanupProfileListeners();
      mountProfile(container, { ...options, activeTab: nextTab });
    });
  });

  container.querySelectorAll(".favorite-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      triggerFavoriteCycle(btn);

      const kind = btn.getAttribute("data-kind");
      const id = String(btn.getAttribute("data-id") || "");

      if (kind === "video") {
        savedClips = savedClips.map((c) => {
          if (String(c.id) !== id) return c;
          const nextFav = !Boolean(c.favorited);
          const count = Number(c.favorites ?? (c.favorited ? 1 : 0));
          return { ...c, favorited: nextFav, favorites: Math.max(0, count + (nextFav ? 1 : -1)) };
        });
        sessionState.clips = [...savedClips];
      } else {
        savedPosts = savedPosts.map((p) => {
          if (String(p.id) !== id) return p;
          const nextFav = !Boolean(p.favorited);
          const count = Number(p.favorites ?? (p.favorited ? 1 : 0));
          return { ...p, favorited: nextFav, favorites: Math.max(0, count + (nextFav ? 1 : -1)) };
        });
        sessionState.posts = [...savedPosts];
      }

      setTimeout(() => {
        if (!isProfileStillActive()) return;
        cleanupProfileListeners();
        mountProfile(container, {
          ...options,
          posts: savedPosts,
          clips: savedClips,
          activeTab
        });
      }, 650);
    });
  });

  container.querySelector("#open-settings-btn")?.addEventListener("click", () => {
    cleanupProfileListeners();
    stopBackgroundMediaForProfile();
    mountSettings(container, {
      onBack: () => mountProfile(container, { ...options, activeTab }),
      onAuthChange: () => mountProfile(container, { ...options, activeTab })
    });
  });

  const editModal = container.querySelector("#vz-edit-profile-modal");
  const toggleBtn = container.querySelector("#toggle-edit-btn");
  const quickPhotoBtn = container.querySelector("#profile-avatar-quick-btn");
  const cancelEditBtn = container.querySelector("#cancel-edit-profile-btn");
  const saveProfileBtn = /** @type {HTMLButtonElement | null} */ (container.querySelector("#save-profile-btn"));
  const statusEl = container.querySelector("#vz-profile-save-status");
  const avatarFileInput = /** @type {HTMLInputElement | null} */ (container.querySelector("#profile-avatar-file"));
  const avatarPreviewEl = container.querySelector("#edit-avatar-preview");
  const nameInputEl = /** @type {HTMLInputElement | null} */ (container.querySelector("#profile-name-input"));
  const bioInputEl = /** @type {HTMLTextAreaElement | null} */ (container.querySelector("#profile-bio-input"));
  let pendingAvatarFile = null;
  let pendingAvatarKey = user?.avatarKey || savedProfile?.avatarKey || "";

  const openEditModal = () => {
    if (!isProfileStillActive() || !editModal) return;
    const latestUser = sessionState.user || user || readStoredSession?.();
    const latestProfile = sessionState.profile || savedProfile || readStoredSession?.();
    if (!getUserUid(latestUser, latestProfile)) {
      requestAuthPrompt("login");
      return;
    }
    pendingAvatarFile = null;
    pendingAvatarKey = latestUser?.avatarKey || latestProfile?.avatarKey || "";
    if (statusEl) statusEl.textContent = "";
    if (nameInputEl) {
      nameInputEl.value = latestUser ? (latestUser.name || displayName) : "";
    }
    if (bioInputEl) {
      bioInputEl.value = String(latestUser?.bio ?? latestProfile?.bio ?? "");
    }
    editModal.setAttribute("data-open", "true");
  };

  const closeEditModal = () => {
    editModal?.setAttribute("data-open", "false");
  };

  toggleBtn?.addEventListener("click", openEditModal);
  quickPhotoBtn?.addEventListener("click", () => {
    openEditModal();
    setTimeout(() => avatarFileInput?.click(), 60);
  });
  cancelEditBtn?.addEventListener("click", closeEditModal);
  editModal?.addEventListener("click", (e) => {
    if (e.target === editModal) closeEditModal();
  });

  container.querySelectorAll("[data-preset-avatar]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-preset-avatar") || DEFAULT_AVATAR_KEYS.primary;
      pendingAvatarFile = null;
      pendingAvatarKey = key;
      const presetUrl = buildDefaultAvatarUrl(key);
      if (avatarPreviewEl) {
        avatarPreviewEl.innerHTML = `${renderAvatarFallbackLetter(initialLetter, 76)}<img src="${escapeHtml(presetUrl)}" alt="Preset Avatar" style="position:relative;z-index:2;width:100%;height:100%;object-fit:cover;display:block;" onerror="this.remove();" />`;
      }
      if (statusEl) statusEl.textContent = "Preset selected — tap Save to apply.";
    });
  });

  avatarFileInput?.addEventListener("change", async () => {
    const file = avatarFileInput.files?.[0];
    if (!file) return;
    pendingAvatarFile = file;
    pendingAvatarKey = "";
    try {
      const dataUrl = await fileToDataUrl(file);
      if (avatarPreviewEl && isProfileStillActive()) {
        avatarPreviewEl.innerHTML = `${renderAvatarFallbackLetter(initialLetter, 76)}<img src="${escapeHtml(dataUrl)}" alt="Preview" style="position:relative;z-index:2;width:100%;height:100%;object-fit:cover;display:block;" />`;
      }
      if (statusEl) statusEl.textContent = "Photo ready — tap Save to apply.";
    } catch (_) {}
  });

  function openStudioFromProfile() {
    if (!isProfileStillActive()) return;
    closeEditModal();
    stopBackgroundMediaForProfile();
    openCreateModal({
      currentUser: user || savedProfile || { name: "Member", handle: rawHandle, avatar: "" },
      onCreated: (kind, createdItem) => {
        if (!isProfileStillActive()) return;
        if (kind === "video" || kind === "photo") {
          savedClips = mergeUniqueProfileClips([createdItem], savedClips);
          sessionState.clips = [...savedClips];
        } else if (createdItem) {
          savedPosts = [createdItem, ...savedPosts];
          sessionState.posts = [...savedPosts];
        }
        cleanupProfileListeners();
        mountProfile(container, {
          ...options,
          posts: savedPosts,
          clips: savedClips,
          activeTab
        });
      }
    });
  }

  container.querySelectorAll("[data-profile-create-video='1']").forEach((btn) => {
    btn.addEventListener("click", openStudioFromProfile);
  });
  container.querySelector("#edit-open-camera-btn")?.addEventListener("click", openStudioFromProfile);
  container.querySelector("#edit-open-sound-btn")?.addEventListener("click", openStudioFromProfile);

  saveProfileBtn?.addEventListener("click", async () => {
    if (!isProfileStillActive()) return;

    const latestUser = sessionState.user || user || readStoredSession?.();
    const latestProfile = sessionState.profile || savedProfile || readStoredSession?.();
    const uid = getUserUid(latestUser, latestProfile);
    const token = getUserToken(latestUser, latestProfile);

    if (!uid) {
      closeEditModal();
      requestAuthPrompt("login");
      return;
    }

    const newName = nameInputEl?.value.trim() || "";
    const newBio = bioInputEl?.value.trim() || "";
    const finalName = newName || displayName;

    const currentExplicit = resolveAvatarUrl(extractAnyAvatar(latestUser) || extractAnyAvatar(latestProfile) || "");
    let finalAvatar = currentExplicit && !isDefaultPresetKey(currentExplicit) ? currentExplicit : "";
    let rawAvatarForDb = finalAvatar;
    let avatarKey = latestUser?.avatarKey || latestProfile?.avatarKey || "";
    const nowStamp = Date.now();

    saveProfileBtn.disabled = true;

    try {
      if (pendingAvatarFile) {
        if (statusEl) statusEl.textContent = "Uploading photo...";
        const uploaded = await uploadAvatarFile(pendingAvatarFile, { uid, token });
        const returnedUrl = extractAnyAvatar(uploaded) || "";
        if (!returnedUrl) {
          throw new Error("Could not save profile photo. Please try again.");
        }
        avatarKey = uploaded.key || uploaded.objectKey || avatarKey;
        rawAvatarForDb = uploaded.rawAvatarUrl || returnedUrl;
        finalAvatar = appendCacheBuster(rawAvatarForDb, nowStamp);

        await updateProfileBackend(
          {
            name: finalName,
            bio: newBio,
            avatarKey,
            avatar: rawAvatarForDb,
            avatarUrl: rawAvatarForDb,
            avatarUpdatedAt: nowStamp
          },
          { uid, token }
        );
      } else if (pendingAvatarKey && pendingAvatarKey !== (latestUser?.avatarKey || latestProfile?.avatarKey || "")) {
        if (statusEl) statusEl.textContent = "Saving photo...";
        avatarKey = pendingAvatarKey;
        rawAvatarForDb = buildDefaultAvatarUrl(avatarKey);
        finalAvatar = appendCacheBuster(rawAvatarForDb, nowStamp);

        await updateProfileBackend(
          {
            name: finalName,
            bio: newBio,
            avatarKey,
            avatar: rawAvatarForDb,
            avatarUrl: rawAvatarForDb,
            avatarUpdatedAt: nowStamp
          },
          { uid, token }
        );
      } else if (newName !== displayName || newBio !== displayBio) {
        if (statusEl) statusEl.textContent = "Saving profile...";
        await updateProfileBackend({ name: finalName, bio: newBio }, { uid, token });
      }
    } catch (err) {
      saveProfileBtn.disabled = false;
      if (statusEl) {
        statusEl.textContent = err?.message || "Could not save profile changes. Please try again.";
      }
      return;
    }

    saveProfileBtn.disabled = false;

    const nextUser = {
      ...(latestUser || {}),
      uid,
      token,
      name: finalName,
      bio: newBio,
      avatarKey,
      avatar: finalAvatar,
      avatarUrl: rawAvatarForDb || finalAvatar,
      avatarUpdatedAt: nowStamp
    };
    const nextProfile = {
      ...(latestProfile || {}),
      uid,
      token,
      name: finalName,
      handle: latestUser?.handle || rawHandle,
      bio: newBio,
      avatarKey,
      avatar: finalAvatar,
      avatarUrl: rawAvatarForDb || finalAvatar,
      avatarUpdatedAt: nowStamp
    };

    sessionState.uid = uid;
    sessionState.user = nextUser;
    sessionState.profile = nextProfile;
    writeStoredSession?.(nextUser);

    window.dispatchEvent(
      new CustomEvent("vezlivo:profile-updated", {
        detail: {
          user: nextUser,
          profile: nextProfile,
          savedLocallyOnly: false
        }
      })
    );

    closeEditModal();
    if (!isProfileStillActive()) return;
    cleanupProfileListeners();
    mountProfile(container, {
      ...options,
      user: nextUser,
      profile: nextProfile,
      posts: savedPosts,
      clips: savedClips,
      activeTab
    });
  });

  void hydrateBackendVideos();
  if (activeTab === "likes") {
    void hydrateLikedVideos();
  }
}

export default mountProfile;
