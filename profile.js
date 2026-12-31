import { stopAllHomeVideos, applyExternalEngagementUpdate } from "./home.js";
import { stopAllReelPlayback } from "./playback.js";
import {
  mountSettings,
  setSettingsRestrictedVideos,
  clearRestrictedVideoById
} from "./settings.js";
import { openCreateModal } from "./create.js";
import {
  formatFavoriteCount,
  renderBookmarkSvg,
  triggerFavoriteCycle
} from "./favorites.js";
import { isItemLikedByUser as isLikedByHelper } from "./likes.js";
import { filterComments } from "./commentfilters.js";
import { renderAdminProfilePanel, normalizeEmail } from "./admin.js";
import {
  uploadAvatarFile,
  updateProfileBackend,
  fetchVideosBackend,
  extractAvatarUrl,
  appendCacheBuster,
  getBackendUrl,
  getStoredAuthToken,
  readStoredSession,
  writeStoredSession,
  clearStoredSession,
  logoutAccount
} from "./platform.js";

const DEFAULT_AVATAR_KEYS = {
  primary: "avatars/default-1.png",
  secondary: "avatars/default-2.png"
};
const DEFAULT_RESTRICTION_REASON =
  "This video is restricted because it violates our safety standards.";

const THUMB_CACHE_PREFIX = "vz_profile_thumb_v1:";
const COMMENT_COUNT_CACHE_PREFIX = "vz_comment_count_v1:";
const memoryThumbCache = new Map();
const memoryCommentCountCache =
  typeof window !== "undefined" && window.__vzCommentCountCache instanceof Map
    ? window.__vzCommentCountCache
    : new Map();

if (typeof window !== "undefined") {
  window.__vzCommentCountCache = memoryCommentCountCache;
}

function getRestrictionReason(item) {
  if (!item || typeof item !== "object") return "";
  return String(
    item.restrictedReason || item.moderationReason || item.reason || ""
  ).trim();
}

function isItemRestricted(item) {
  if (!item || typeof item !== "object") return false;
  if (item.restricted === false) return false;
  const status = String(item.status || item.moderationStatus || "").toLowerCase();
  if (status === "active" || status === "approved" || status === "published") {
    return false;
  }
  return (
    item.restricted === true ||
    status === "restricted" ||
    status === "removed_by_mod" ||
    Boolean(getRestrictionReason(item))
  );
}

function commentCountKey(kind, id) {
  return `${kind === "post" ? "post" : "video"}:${String(id ?? "").trim()}`;
}

function getCachedCommentCount(kind, id) {
  const cleanId = String(id ?? "").trim();
  if (!cleanId) return undefined;
  const key = commentCountKey(kind, cleanId);
  if (memoryCommentCountCache.has(key)) {
    return Number(memoryCommentCountCache.get(key) || 0);
  }
  if (typeof localStorage === "undefined") return undefined;
  try {
    const raw = localStorage.getItem(`${COMMENT_COUNT_CACHE_PREFIX}${key}`);
    if (raw === null || raw === "") return undefined;
    const num = Math.max(0, Number(raw));
    if (!Number.isNaN(num)) {
      memoryCommentCountCache.set(key, num);
      return num;
    }
  } catch (_) {}
  return undefined;
}

function setCachedCommentCount(kind, id, count) {
  const cleanId = String(id ?? "").trim();
  if (!cleanId) return 0;
  const clean = Math.max(0, Number(count || 0));
  const key = commentCountKey(kind, cleanId);
  memoryCommentCountCache.set(key, clean);
  if (typeof localStorage === "undefined") return clean;
  try {
    localStorage.setItem(`${COMMENT_COUNT_CACHE_PREFIX}${key}`, String(clean));
  } catch (_) {}
  return clean;
}

function resolveItemCommentCount(item, fallbackKind = "video") {
  const kind = item?.kind === "post" ? "post" : fallbackKind;
  const id = item?.id ?? item?.itemId ?? "";
  const cached = getCachedCommentCount(kind, id);
  if (cached !== undefined) {
    return Math.max(0, Number(cached || 0));
  }
  const direct =
    typeof item?.commentsCount === "number"
      ? item.commentsCount
      : typeof item?.comments === "number"
        ? item.comments
        : Array.isArray(item?.commentsList)
          ? item.commentsList.length
          : 0;
  return Math.max(0, Number(direct || 0));
}

function parseFiniteCount(val) {
  if (val === null || val === undefined || val === "") return null;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function resolveProfileLikesCount({ options, user, savedProfile, sessionUser, sessionProfile, fallbackSum }) {
  const candidates = [
    options?.likesCount,
    options?.totalLikes,
    user?.likesCount,
    user?.totalLikes,
    savedProfile?.likesCount,
    savedProfile?.totalLikes,
    sessionUser?.likesCount,
    sessionUser?.totalLikes,
    sessionProfile?.likesCount,
    sessionProfile?.totalLikes
  ];
  for (const c of candidates) {
    const parsed = parseFiniteCount(c);
    if (parsed !== null) return parsed;
  }
  return Math.max(0, Number(fallbackSum || 0));
}

let profileMountSeq = 0;
let activeVideoModalCleanup = null;
let activeProfileContainer = null;
let activeProfileOptions = null;

let sessionState = {
  uid: "",
  user: null,
  profile: null,
  moderation: null,
  followedCreators: [],
  posts: [],
  clips: [],
  drafts: [],
  likedVideos: []
};

export function resetProfileSessionState() {
  activeProfileOptions = null;
  sessionState = {
    uid: "",
    user: null,
    profile: null,
    moderation: null,
    followedCreators: [],
    posts: [],
    clips: [],
    drafts: [],
    likedVideos: []
  };
  if (typeof activeVideoModalCleanup === "function") {
    activeVideoModalCleanup(false);
  }
  document.getElementById("vz-profile-comments-sheet")?.remove();
  document.body?.classList?.remove("comments-open", "vz-comments-open");
}

function syncRestrictedVideosToSettings(clips = [], { authoritative = false } = {}) {
  try {
    const restricted = (Array.isArray(clips) ? clips : [])
      .filter((c) => c && isItemRestricted(c))
      .map((c) => {
        const reason = getRestrictionReason(c) || DEFAULT_RESTRICTION_REASON;
        return {
          ...c,
          restricted: true,
          status: "restricted",
          moderationStatus: "restricted",
          moderationReason: reason,
          restrictedReason: reason
        };
      });
    setSettingsRestrictedVideos(restricted, { authoritative });
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("vezlivo:restricted-videos", { detail: { videos: restricted } })
      );
    }
  } catch (_) {}
}

function applyContentModerationEvent(detail = {}) {
  const kind = detail.kind === "post" ? "post" : "video";
  const targetId = String(detail.id ?? detail.item?.id ?? "").trim();
  if (!targetId) return;

  const isRestored = detail.mode === "restored" || detail.restricted === false;
  const isRestricted = !isRestored && (detail.mode === "restricted" || detail.restricted === true);
  const reason = String(
    detail.restrictedReason || detail.moderationReason || detail.reason || ""
  ).trim();

  if (kind === "video") {
    const patchClip = (c) => {
      if (String(c?.id ?? "") !== targetId) return c;
      if (isRestricted) {
        const resolvedReason = reason || getRestrictionReason(c) || DEFAULT_RESTRICTION_REASON;
        return {
          ...c,
          restricted: true,
          status: "restricted",
          moderationStatus: "restricted",
          moderationReason: resolvedReason,
          restrictedReason: resolvedReason,
          moderatedAt: new Date().toISOString(),
          src: "",
          videoUrl: ""
        };
      }
      if (isRestored) {
        const restoredUrl = String(detail.videoUrl || detail.src || c.videoUrl || c.src || "").trim();
        return {
          ...c,
          restricted: false,
          status: "active",
          moderationStatus: "active",
          moderationReason: "",
          restrictedReason: "",
          src: restoredUrl,
          videoUrl: restoredUrl
        };
      }
      return null;
    };
    sessionState.clips = sessionState.clips.map(patchClip).filter(Boolean);
    sessionState.likedVideos = sessionState.likedVideos.map(patchClip).filter(Boolean);
    if (isRestored) {
      clearRestrictedVideoById(targetId);
    }
  } else {
    const patchPost = (p) => {
      if (String(p?.id ?? "") !== targetId) return p;
      if (isRestricted) {
        const resolvedReason = reason || getRestrictionReason(p) || DEFAULT_RESTRICTION_REASON;
        return {
          ...p,
          restricted: true,
          status: "restricted",
          moderationStatus: "restricted",
          moderationReason: resolvedReason,
          restrictedReason: resolvedReason
        };
      }
      if (isRestored) {
        return {
          ...p,
          restricted: false,
          status: "active",
          moderationStatus: "active",
          moderationReason: "",
          restrictedReason: ""
        };
      }
      return null;
    };
    sessionState.posts = sessionState.posts.map(patchPost).filter(Boolean);
  }

  syncRestrictedVideosToSettings(sessionState.clips, { authoritative: isRestored });

  if (
    activeProfileContainer &&
    activeProfileContainer.isConnected &&
    document.body?.dataset?.vzPage === "profile" &&
    activeProfileContainer.querySelector("[data-vz-profile-root='1']")
  ) {
    void mountProfile(activeProfileContainer, {
      ...(activeProfileOptions || {}),
      posts: sessionState.posts,
      clips: sessionState.clips
    });
  }
}

if (typeof window !== "undefined") {
  const listenerKey = "__vzProfileContentDeletedBound";
  if (!/** @type {any} */ (window)[listenerKey]) {
    /** @type {any} */ (window)[listenerKey] = true;
    window.addEventListener("vezlivo:content-deleted", (event) => {
      applyContentModerationEvent(event?.detail || {});
    });
    window.addEventListener("vezlivo:account-logged-out", () => {
      resetProfileSessionState();
    });
    window.addEventListener("vezlivo:logged-out", () => {
      resetProfileSessionState();
    });
  }
}

function readCachedThumb(dedupeKey) {
  if (!dedupeKey) return "";
  if (memoryThumbCache.has(dedupeKey)) return memoryThumbCache.get(dedupeKey) || "";
  if (typeof localStorage === "undefined") return "";
  try {
    const val = localStorage.getItem(`${THUMB_CACHE_PREFIX}${dedupeKey}`) || "";
    if (val) memoryThumbCache.set(dedupeKey, val);
    return val;
  } catch (_) {
    return "";
  }
}

function writeCachedThumb(dedupeKey, dataUrl) {
  if (!dedupeKey || !dataUrl || !dataUrl.startsWith("data:image/")) return;
  memoryThumbCache.set(dedupeKey, dataUrl);
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(`${THUMB_CACHE_PREFIX}${dedupeKey}`, dataUrl);
  } catch (_) {}
}

function captureVideoFrameDataUrl(vid, maxWidth = 360) {
  try {
    const vw = vid.videoWidth || 0;
    const vh = vid.videoHeight || 0;
    if (!vw || !vh) return "";
    const scale = Math.min(1, maxWidth / vw);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(vw * scale));
    canvas.height = Math.max(1, Math.round(vh * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.72);
  } catch (_) {
    return "";
  }
}

function ensureProfileSpinnerStyles() {
  if (typeof document === "undefined") return;
  const existing = document.getElementById("vz-profile-spinner-style");
  const style = existing || document.createElement("style");
  style.id = "vz-profile-spinner-style";
  style.textContent = `
    @keyframes vzProfileSpin {
      to { transform: rotate(360deg); }
    }
    .vz-profile-loading {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 36px 16px;
      color: #64748b;
      font-size: 13px;
    }
    .vz-profile-spinner {
      width: 28px;
      height: 28px;
      border-radius: 999px;
      border: 3px solid rgba(15, 23, 42, 0.14);
      border-top-color: #0f172a;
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
    .vz-profile-tile-restricted {
      position: absolute;
      inset: 0;
      z-index: 3;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      background: #09090b;
      color: #fca5a5;
      font-size: 10px;
      font-weight: 800;
      letter-spacing: 0.04em;
      padding: 8px;
      text-align: center;
    }
    .vz-profile-tile-restricted-sub {
      color: #a1a1aa;
      font-size: 9px;
      font-weight: 600;
      line-height: 1.25;
      max-width: 92%;
      overflow: hidden;
      text-overflow: ellipsis;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }
    .vz-profile-v2,
    .vz-profile-panel {
      padding: 0;
      margin: 0;
      width: 100%;
    }
    .vz-profile-identity {
      width: 100%;
      max-width: 100%;
      min-width: 0;
      padding: 0 28px;
      box-sizing: border-box;
    }
    .vz-profile-bio-wrap {
      width: 100%;
      max-width: 330px;
      min-width: 0;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 2px;
      margin: 8px auto 0;
      padding: 0 6px;
      box-sizing: border-box;
    }
    .vz-profile-v2 .profile-bio {
      margin: 0;
      width: 100%;
      max-width: 100%;
      min-width: 0;
      font-size: 14.5px;
      line-height: 1.42;
      text-align: left;
      color: #334155;
      white-space: pre-line;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .vz-profile-v2 .profile-bio--clamped {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 3;
      line-clamp: 3;
      overflow: hidden;
    }
    .vz-profile-bio-toggle {
      appearance: none;
      border: none;
      background: transparent;
      color: #2563eb;
      font-size: 14px;
      font-weight: 500;
      padding: 0;
      cursor: pointer;
    }
    .vz-profile-bio-toggle:hover {
      text-decoration: underline;
    }
    .vz-profile-avatar,
    .vz-profile-avatar--mono {
      width: 124px;
      height: 124px;
      border-radius: 999px;
      padding: 4px;
      background: #0f172a;
      border: 2px solid #0f172a;
      box-shadow: 0 0 0 3px #ffffff;
    }
    .vz-profile-cam-badge,
    .vz-profile-cam-badge--mono {
      right: 2px;
      bottom: 2px;
      width: 38px;
      height: 38px;
      background: #0f172a;
      border: 3px solid #ffffff;
      color: #ffffff;
    }
    .vz-profile-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 2px;
      padding: 0 0 20px;
      margin: 0;
      width: 100%;
    }
    .vz-profile-tile {
      border-radius: 0;
      aspect-ratio: 3 / 4.2;
      margin: 0;
      overflow: hidden;
      cursor: pointer;
    }
    .vz-profile-tile-media {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .vz-banned-card {
      margin: 14px 16px 88px;
      padding: 20px 18px;
      border-radius: 16px;
      background: #fef2f2;
      border: 1px solid #fecaca;
      color: #7f1d1d;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .vz-banned-card h3 {
      margin: 0;
      font-size: 18px;
      font-weight: 800;
      color: #991b1b;
    }
    .vz-banned-card p {
      margin: 0;
      font-size: 13.5px;
      line-height: 1.45;
      color: #7f1d1d;
    }
    .vz-banned-meta {
      font-size: 12px;
      font-weight: 700;
      color: #b91c1c;
    }
    .vz-banned-appeal-form {
      display: flex;
      flex-direction: column;
      gap: 8px;
      margin-top: 6px;
    }
    .vz-banned-appeal-form textarea {
      width: 100%;
      box-sizing: border-box;
      border-radius: 10px;
      border: 1px solid #fca5a5;
      background: #ffffff;
      color: #0f172a;
      padding: 10px 12px;
      font-size: 13px;
      resize: vertical;
    }
    .vz-banned-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 10px;
      margin-top: 2px;
    }
    .vz-banned-appeal-btn {
      border: none;
      border-radius: 999px;
      background: #991b1b;
      color: #ffffff;
      font-size: 13px;
      font-weight: 700;
      padding: 9px 16px;
      cursor: pointer;
    }
    .vz-banned-logout-btn {
      border: 1px solid #fca5a5;
      border-radius: 999px;
      background: #ffffff;
      color: #991b1b;
      font-size: 13px;
      font-weight: 700;
      padding: 9px 16px;
      cursor: pointer;
    }
    .vz-banned-logout-btn:disabled {
      opacity: 0.65;
      cursor: wait;
    }
    #vz-profile-video-modal .vz-pv-shadow {
      filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.85));
    }
    #vz-pv-scroll-track::-webkit-scrollbar {
      display: none;
    }
  `;
  if (!existing) document.head.appendChild(style);
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isSafeGradient(val) {
  const s = String(val || "").trim();
  return /^(linear-gradient|radial-gradient)\([^;()]*(?:\([^)]*\)[^;()]*)*\)$/i.test(s);
}

function isCommentsDrawerOpen() {
  if (typeof document === "undefined") return false;
  if (document.body?.classList?.contains("comments-open")) return true;
  const sheet = document.getElementById("vz-profile-comments-sheet");
  if (sheet && !sheet.classList.contains("hidden")) return true;
  const backdrops = document.querySelectorAll(
    "[data-comments-backdrop], .comments-backdrop, .vz-comments-backdrop, #comments-backdrop"
  );
  for (const el of backdrops) {
    if (el.classList?.contains("hidden")) continue;
    const style = window.getComputedStyle(el);
    if (style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity || 1) > 0) {
      return true;
    }
  }
  return false;
}

function openFallbackCommentsSheet(entry, { user, savedProfile, onCountChange } = {}) {
  if (typeof document === "undefined" || !entry) return;
  document.getElementById("vz-profile-comments-sheet")?.remove();

  let comments = Array.isArray(entry.commentsList)
    ? [...filterComments(entry.commentsList)]
    : [];
  const authorName =
    user?.name || savedProfile?.name || sessionState.user?.name || "Member";
  const viewerUid = getUserUid(user, savedProfile);
  const viewerToken = getUserToken(user, savedProfile);
  const ownerUid = String(entry.ownerUid || entry.uid || entry.authorUid || "").trim();
  const kind = entry.kind === "post" ? "post" : "video";
  const itemId = String(entry.id || "");
  let currentCount = resolveItemCommentCount(entry, kind);
  const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");

  const overlay = document.createElement("div");
  overlay.id = "vz-profile-comments-sheet";
  overlay.className = "vz-comments-backdrop open vz-pcom-backdrop";
  overlay.dataset.commentsBackdrop = "1";
  overlay.style.cssText = [
    "position:fixed",
    "inset:0",
    "width:100vw",
    "height:100dvh",
    "z-index:10050",
    "background:#ffffff",
    "display:flex",
    "flex-direction:column",
    "overflow:hidden"
  ].join(";");

  const sheet = document.createElement("div");
  sheet.className = "vz-pcom-panel";
  sheet.style.cssText = [
    "width:100%",
    "height:100%",
    "max-width:none",
    "max-height:100dvh",
    "background:#ffffff",
    "color:#0f172a",
    "border-radius:0",
    "display:flex",
    "flex-direction:column",
    "overflow:hidden",
    "transform:translateY(100%)",
    "transition:transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
    "will-change:transform"
  ].join(";");

  let closed = false;
  const closeSheet = () => {
    if (closed) return;
    closed = true;
    window.removeEventListener("keydown", onKey);
    document.body?.classList?.remove("comments-open", "vz-comments-open");
    sheet.style.transition = "transform 180ms ease-in";
    sheet.style.transform = "translateY(100%)";
    setTimeout(() => {
      overlay.remove();
    }, 185);
  };

  const onKey = (e) => {
    if (e.key === "Escape") closeSheet();
  };
  window.addEventListener("keydown", onKey);
  document.body?.classList?.add("comments-open");

  sheet.innerHTML = `
    <div data-cs-drag-handle="1" style="display:flex;flex-direction:column;align-items:center;padding:8px 16px 10px;border-bottom:1px solid #e2e8f0;background:#ffffff;touch-action:none;cursor:grab;user-select:none;">
      <span aria-hidden="true" style="width:40px;height:4px;border-radius:999px;background:#cbd5e1;margin-bottom:8px;"></span>
      <div style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;">
        <button type="button" data-cs-cancel="1" style="background:none;border:none;color:#475569;font-size:14px;font-weight:600;cursor:pointer;padding:4px 2px;">Cancel</button>
        <strong data-cs-title="1" style="font-size:16px;color:#0f172a;">Comments ${formatFavoriteCount(currentCount)}</strong>
        <button type="button" data-cs-close="1" aria-label="Close comments" style="background:#f1f5f9;border:none;width:32px;height:32px;border-radius:999px;color:#0f172a;font-size:18px;cursor:pointer;padding:0;">✕</button>
      </div>
    </div>
    <div data-cs-status="1" style="display:none;padding:6px 16px;font-size:12px;color:#b91c1c;background:#fef2f2;border-bottom:1px solid #fecaca;"></div>
    <div data-cs-list="1" style="flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:12px 16px;display:flex;flex-direction:column;gap:10px;background:#ffffff;"></div>
    <form data-cs-form="1" style="display:flex;gap:8px;padding:10px 14px calc(10px + env(safe-area-inset-bottom, 0px));border-top:1px solid #e2e8f0;background:#ffffff;">
      <input type="text" data-cs-input="1" placeholder="Add a comment..." style="flex:1;border-radius:999px;border:1px solid #e2e8f0;background:#f1f5f9;color:#0f172a;padding:10px 14px;font-size:14px;outline:none;" />
      <button type="submit" style="border:none;border-radius:999px;background:#2563eb;color:#fff;font-weight:700;font-size:13px;padding:0 16px;cursor:pointer;">Post</button>
    </form>
  `;

  overlay.appendChild(sheet);
  document.body.appendChild(overlay);

  requestAnimationFrame(() => {
    sheet.style.transform = "translateY(0)";
  });

  const handleEl = /** @type {HTMLElement | null} */ (sheet.querySelector("[data-cs-drag-handle='1']"));
  const listEl = sheet.querySelector("[data-cs-list='1']");
  const statusEl = /** @type {HTMLElement | null} */ (sheet.querySelector("[data-cs-status='1']"));
  const titleEl = sheet.querySelector("[data-cs-title='1']");
  const formEl = /** @type {HTMLFormElement | null} */ (sheet.querySelector("[data-cs-form='1']"));
  const inputEl = /** @type {HTMLInputElement | null} */ (sheet.querySelector("[data-cs-input='1']"));

  const setStatus = (msg, isError = false) => {
    if (!statusEl) return;
    if (!msg) {
      statusEl.style.display = "none";
      statusEl.textContent = "";
      return;
    }
    statusEl.style.display = "block";
    statusEl.style.color = isError ? "#b91c1c" : "#0f172a";
    statusEl.style.background = isError ? "#fef2f2" : "#f1f5f9";
    statusEl.style.borderBottomColor = isError ? "#fecaca" : "#e2e8f0";
    statusEl.textContent = msg;
  };

  const renderCommentsList = () => {
    if (!listEl) return;
    if (!comments.length) {
      listEl.innerHTML = `<div style="color:#64748b;font-size:13px;padding:18px 0;text-align:center;">No comments yet. Be the first to comment.</div>`;
      return;
    }
    listEl.innerHTML = "";
    comments.forEach((c) => {
      const commentId = String(c?.id ?? c?.commentId ?? "");
      const commentAuthorUid = String(c?.authorUid ?? c?.author_uid ?? c?.uid ?? "").trim();
      const canDelete = Boolean(
        viewerUid && ((commentAuthorUid && commentAuthorUid === viewerUid) || (ownerUid && ownerUid === viewerUid))
      );

      const row = document.createElement("div");
      row.style.cssText = "padding:8px 10px;border-radius:10px;background:#f8fafc;user-select:none;";
      row.innerHTML = `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <div style="font-size:12px;font-weight:700;color:#0f172a;">${escapeHtml(c.authorName || c.author || c.user || "Member")}</div>
          ${
            commentId
              ? `<div style="display:flex;gap:8px;font-size:11px;">
                  ${canDelete ? `<button type="button" data-cs-delete="1" style="background:none;border:none;color:#dc2626;font-weight:600;cursor:pointer;padding:0;">Delete</button>` : ""}
                  <button type="button" data-cs-report="1" style="background:none;border:none;color:#64748b;font-weight:600;cursor:pointer;padding:0;">Report</button>
                </div>`
              : ""
          }
        </div>
        <div style="font-size:13px;color:#334155;margin-top:2px;white-space:pre-wrap;">${escapeHtml(c.text || c.body || "")}</div>
      `;

      const handleDelete = async () => {
        if (!commentId || !base || !viewerToken) return;
        setStatus("");
        try {
          const res = await fetch(`${base}/comments/${encodeURIComponent(commentId)}`, {
            method: "DELETE",
            headers: { Authorization: `Bearer ${viewerToken}` }
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setStatus(data?.error || `Could not delete comment (${res.status})`, true);
            return;
          }
          comments = comments.filter((x) => String(x?.id ?? x?.commentId ?? "") !== commentId);
          currentCount =
            typeof data?.count === "number"
              ? Math.max(0, data.count)
              : Math.max(0, currentCount - 1);
          entry.commentsList = [...comments];
          entry.commentsCount = currentCount;
          setCachedCommentCount(kind, itemId, currentCount);
          if (titleEl) titleEl.textContent = `Comments ${formatFavoriteCount(currentCount)}`;
          renderCommentsList();
          onCountChange?.(currentCount);
          window.dispatchEvent(
            new CustomEvent("vezlivo:engagement-updated", {
              detail: {
                kind,
                id: itemId,
                commentsCount: currentCount,
                deletedCommentId: commentId,
                source: "profile-comments"
              }
            })
          );
        } catch (_) {
          setStatus("Network error deleting comment.", true);
        }
      };

      const handleReport = async () => {
        if (!commentId || !base || !viewerToken) {
          requestAuthPrompt("login");
          return;
        }
        setStatus("");
        try {
          const res = await fetch(`${base}/comments/${encodeURIComponent(commentId)}/report`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${viewerToken}`
            },
            body: JSON.stringify({ reason: "inappropriate" })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            setStatus(data?.error || `Could not report comment (${res.status})`, true);
            return;
          }
          setStatus(data?.duplicate ? "Already reported." : "Comment reported.", false);
        } catch (_) {
          setStatus("Network error reporting comment.", true);
        }
      };

      row.querySelector("[data-cs-delete='1']")?.addEventListener("click", handleDelete);
      row.querySelector("[data-cs-report='1']")?.addEventListener("click", handleReport);

      let pressTimer = null;
      row.addEventListener("pointerdown", (e) => {
        if (/** @type {HTMLElement} */ (e.target).closest("button")) return;
        pressTimer = setTimeout(() => {
          if (canDelete) void handleDelete();
          else void handleReport();
        }, 550);
      });
      const clearPress = () => {
        if (pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = null;
        }
      };
      row.addEventListener("pointerup", clearPress);
      row.addEventListener("pointercancel", clearPress);
      row.addEventListener("pointerleave", clearPress);

      listEl.appendChild(row);
    });
  };

  renderCommentsList();

  let dragging = false;
  let startY = 0;
  let startTime = 0;
  let currentOffset = 0;

  handleEl?.addEventListener("pointerdown", (e) => {
    if (/** @type {HTMLElement} */ (e.target).closest("button")) return;
    dragging = true;
    startY = e.clientY;
    startTime = Date.now();
    currentOffset = 0;
    handleEl.setPointerCapture?.(e.pointerId);
    sheet.style.transition = "none";
  });

  handleEl?.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const deltaY = Math.max(0, e.clientY - startY);
    currentOffset = deltaY;
    sheet.style.transform = `translateY(${deltaY}px)`;
  });

  const finishDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    handleEl?.releasePointerCapture?.(e.pointerId);
    const elapsed = Math.max(1, Date.now() - startTime);
    const velocity = currentOffset / elapsed;

    if (currentOffset > 130 || (currentOffset > 48 && velocity > 0.65)) {
      closeSheet();
    } else {
      sheet.style.transition = "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)";
      sheet.style.transform = "translateY(0)";
    }
  };

  handleEl?.addEventListener("pointerup", finishDrag);
  handleEl?.addEventListener("pointercancel", finishDrag);

  sheet.querySelector("[data-cs-cancel='1']")?.addEventListener("click", closeSheet);
  sheet.querySelector("[data-cs-close='1']")?.addEventListener("click", closeSheet);

  if (base && itemId) {
    void fetch(`${base}/comments?${new URLSearchParams({ kind, itemId, limit: "50" }).toString()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data?.ok || !Array.isArray(data.comments) || closed) return;
        comments = filterComments(data.comments);
        currentCount = Number(data.count ?? comments.length);
        setCachedCommentCount(kind, itemId, currentCount);
        entry.commentsList = [...comments];
        entry.commentsCount = currentCount;
        if (titleEl) titleEl.textContent = `Comments ${formatFavoriteCount(currentCount)}`;
        renderCommentsList();
        onCountChange?.(currentCount);
        window.dispatchEvent(
          new CustomEvent("vezlivo:engagement-updated", {
            detail: { kind, id: itemId, commentsCount: currentCount, source: "profile-comments" }
          })
        );
      })
      .catch(() => {});
  }

  formEl?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = (inputEl?.value || "").trim();
    if (!text) return;
    setStatus("");

    if (base && itemId && viewerToken) {
      try {
        const res = await fetch(`${base}/comments`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${viewerToken}`
          },
          body: JSON.stringify({
            kind,
            itemId,
            ownerUid: ownerUid || viewerUid,
            text
          })
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 403 && (data?.code === "COMMENT_MUTED" || data?.code === "ACCOUNT_BANNED")) {
          setStatus(data?.error || "You are restricted from commenting.", true);
          return;
        }
        if (!res.ok) {
          setStatus(data?.error || `Could not post comment (${res.status})`, true);
          return;
        }
        const created = data?.comment || {
          id: data?.id || String(Date.now()),
          authorUid: viewerUid,
          authorName,
          text,
          createdAt: Date.now()
        };
        comments = [created, ...comments];
        currentCount =
          typeof data?.count === "number" ? Math.max(0, data.count) : currentCount + 1;
        entry.commentsList = [...comments];
        entry.commentsCount = currentCount;
        setCachedCommentCount(kind, itemId, currentCount);
        if (titleEl) titleEl.textContent = `Comments ${formatFavoriteCount(currentCount)}`;
        renderCommentsList();
        if (inputEl) inputEl.value = "";
        onCountChange?.(currentCount);
        window.dispatchEvent(
          new CustomEvent("vezlivo:engagement-updated", {
            detail: { kind, id: itemId, commentsCount: currentCount, source: "profile-comments" }
          })
        );
        return;
      } catch (_) {
        setStatus("Network error posting comment.", true);
        return;
      }
    }

    const newComment = { id: String(Date.now()), author: authorName, authorUid: viewerUid, text, createdAt: Date.now() };
    comments = [newComment, ...comments];
    currentCount += 1;
    entry.commentsList = [...comments];
    entry.commentsCount = currentCount;
    setCachedCommentCount(kind, itemId, currentCount);
    if (titleEl) titleEl.textContent = `Comments ${formatFavoriteCount(currentCount)}`;
    renderCommentsList();
    if (inputEl) inputEl.value = "";
    onCountChange?.(currentCount);
    window.dispatchEvent(
      new CustomEvent("vezlivo:engagement-updated", {
        detail: { kind, id: itemId, commentsCount: currentCount, source: "profile-comments" }
      })
    );
  });
}

async function toggleProfileVideoLikeBackend(item, { uid, token }) {
  const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  if (!base || !token) return null;

  const res = await fetch(`${base}/likes/toggle`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      kind: item.kind || "video",
      itemId: String(item.id),
      ownerUid: item.uid || item.authorUid || uid || ""
    })
  });

  if (!res.ok) {
    throw new Error(`Like toggle failed (${res.status})`);
  }
  return res.json().catch(() => ({}));
}

function openProfileVideoModal(
  item,
  {
    items = [],
    startIndex = -1,
    fromActivity = false,
    actor = "",
    videoCount = 0,
    isOwner = false,
    user = null,
    savedProfile = null,
    onOpenComments = null,
    onOpenCreator = null,
    onLikeSynced = null
  } = {}
) {
  const queue = Array.isArray(items) && items.length ? items : [item].filter(Boolean);
  if (!queue.length) return;

  const resolvedStart =
    startIndex >= 0
      ? Math.min(queue.length - 1, startIndex)
      : Math.max(0, queue.findIndex((x) => String(x?.id) === String(item?.id)));

  const firstEntry = queue[resolvedStart];
  const firstUrl = String(firstEntry?.videoUrl || firstEntry?.src || "").trim();
  if (!firstUrl && !isItemRestricted(firstEntry)) return;

  if (typeof activeVideoModalCleanup === "function") {
    activeVideoModalCleanup(false);
  }
  document.getElementById("vz-stealth-media-modal")?.remove();
  document.getElementById("vz-profile-video-modal")?.remove();

  const totalCount = Number(videoCount || queue.length || 0);

  const modal = document.createElement("div");
  modal.id = "vz-profile-video-modal";
  modal.style.cssText = [
    "position:fixed",
    "top:0",
    "bottom:64px",
    "left:50%",
    "transform:translateX(-50%)",
    "width:100%",
    "max-width:560px",
    "height:calc(100dvh - 64px)",
    "z-index:9990",
    "background:#000",
    "color:#fff",
    "overflow:hidden"
  ].join(";");

  const track = document.createElement("div");
  track.id = "vz-pv-scroll-track";
  track.style.cssText = [
    "width:100%",
    "height:100%",
    "overflow-y:auto",
    "scroll-snap-type:y mandatory",
    "scroll-behavior:smooth",
    "-webkit-overflow-scrolling:touch",
    "scrollbar-width:none"
  ].join(";");

  let scrollTimer = null;
  let closed = false;

  const closeAll = (navigateBack = true) => {
    if (closed) return;
    closed = true;
    activeVideoModalCleanup = null;
    if (scrollTimer) {
      clearTimeout(scrollTimer);
      scrollTimer = null;
    }
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("vezlivo:route-change", onRouteChange);
    window.removeEventListener("vezlivo:engagement-updated", onModalEngagementUpdated);
    document.getElementById("vz-profile-comments-sheet")?.remove();
    document.body?.classList?.remove("comments-open", "vz-comments-open");
    track.querySelectorAll("video").forEach((v) => {
      try {
        v.pause();
        v.removeAttribute("src");
        v.load();
      } catch (_) {}
    });
    modal.remove();
    if (
      navigateBack &&
      fromActivity &&
      document.body?.dataset?.vzPage === "profile" &&
      typeof window.vezlivoNavigate === "function"
    ) {
      window.vezlivoNavigate("activity");
    }
  };

  function onRouteChange() {
    closeAll(false);
  }

  function onKeyDown(e) {
    if (e.key === "Escape") closeAll(true);
  }

  function onModalEngagementUpdated(event) {
    const detail = event?.detail || {};
    const targetId = String(detail.id ?? detail.itemId ?? "").trim();
    if (!targetId) return;
    const targetKind = detail.kind === "post" ? "post" : "video";

    if (detail.deletedCommentId) {
      const deletedId = String(detail.deletedCommentId);
      queue.forEach((entry) => {
        if (String(entry?.id ?? "") === targetId && Array.isArray(entry.commentsList)) {
          entry.commentsList = entry.commentsList.filter(
            (cm) => String(cm?.id ?? cm?.commentId ?? "") !== deletedId
          );
        }
      });
    }

    if (typeof detail.commentsCount === "number") {
      const nextCount = setCachedCommentCount(targetKind, targetId, detail.commentsCount);
      queue.forEach((entry) => {
        if (String(entry?.id ?? "") === targetId) {
          entry.commentsCount = nextCount;
        }
      });
      track.querySelectorAll("section[data-pv-index]").forEach((section) => {
        if (String(section.dataset.pvItemId || "") !== targetId) return;
        const countEl = section.querySelector("[data-pv-comment-count='1']");
        if (countEl) countEl.textContent = formatFavoriteCount(nextCount);
      });
    }

    if (typeof detail.likes === "number" || typeof detail.liked === "boolean") {
      queue.forEach((entry) => {
        if (String(entry?.id ?? "") === targetId) {
          if (typeof detail.liked === "boolean") entry.liked = detail.liked;
          if (typeof detail.likes === "number") entry.likes = detail.likes;
        }
      });
      track.querySelectorAll("section[data-pv-index]").forEach((section) => {
        if (String(section.dataset.pvItemId || "") !== targetId) return;
        const likeCountEl = section.querySelector("[data-pv-like-count='1']");
        const likeIconEl = section.querySelector("[data-pv-like-icon='1']");
        if (typeof detail.likes === "number" && likeCountEl) {
          likeCountEl.textContent = formatFavoriteCount(detail.likes);
        }
        if (typeof detail.liked === "boolean" && likeIconEl) {
          likeIconEl.setAttribute(
            "style",
            `display:flex;color:${detail.liked ? "#ef4444" : "#fff"};`
          );
          const svg = likeIconEl.querySelector("svg path");
          if (svg) svg.setAttribute("fill", detail.liked ? "#ef4444" : "none");
        }
      });
    }
  }

  activeVideoModalCleanup = closeAll;
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("vezlivo:route-change", onRouteChange, { once: true });
  window.addEventListener("vezlivo:engagement-updated", onModalEngagementUpdated);

  const slides = queue.map((entry, idx) => {
    const isRestricted = isItemRestricted(entry);
    const restrictionReason = getRestrictionReason(entry) || DEFAULT_RESTRICTION_REASON;
    const vUrl = isRestricted ? "" : String(entry.videoUrl || entry.src || "").trim();
    const cachedThumb = readCachedThumb(clipDedupeKey(entry));
    const pUrl = isRestricted
      ? ""
      : String(
          entry.posterUrl || entry.thumbnailUrl || entry.thumbUrl || entry.poster || cachedThumb || ""
        ).trim();
    const cap = String(entry.body || entry.caption || entry.title || "").trim();
    const authorLabel = String(
      (idx === resolvedStart && actor) || entry.author || entry.handle || "Creator"
    ).trim();
    const avatarUrl = resolveAvatarUrl(entry.avatarUrl || entry.avatar || "");
    const initial = getInitials(authorLabel);
    const entryKind = entry.kind === "post" ? "post" : "video";

    let liked = Boolean(entry.liked);
    let likeCount = Math.max(0, Number(entry.likes ?? 0));
    let commentCount = resolveItemCommentCount(entry, entryKind);
    let shareCount = Math.max(0, Number(entry.shares ?? 0));
    const viewsCount = Number(entry.views ?? likeCount);
    let likeBusy = false;

    const slide = document.createElement("section");
    slide.dataset.pvIndex = String(idx);
    slide.dataset.pvItemId = String(entry.id ?? "");
    slide.dataset.pvItemKind = entryKind;
    slide.style.cssText = [
      "position:relative",
      "width:100%",
      "height:100%",
      "scroll-snap-align:start",
      "scroll-snap-stop:always",
      "flex-shrink:0",
      "overflow:hidden",
      "background:#000"
    ].join(";");

    slide.innerHTML = `
      ${
        isRestricted
          ? `<div style="position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:24px;text-align:center;background:#09090b;color:#fca5a5;">
              <div style="font-size:15px;font-weight:800;letter-spacing:0.04em;">VIDEO RESTRICTED</div>
              <div style="font-size:13px;color:#e4e4e7;max-width:320px;">${escapeHtml(restrictionReason)}</div>
              <div style="font-size:12px;color:#a1a1aa;">Existing comments remain accessible via the comment button.</div>
            </div>`
          : `<video
              data-pv-video="1"
              ${vUrl && Math.abs(idx - resolvedStart) <= 1 ? `src="${escapeHtml(vUrl)}"` : ""}
              ${pUrl ? `poster="${escapeHtml(pUrl)}"` : ""}
              loop
              playsinline
              preload="${Math.abs(idx - resolvedStart) <= 1 ? "auto" : "metadata"}"
              style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block;background:#000;"
            ></video>`
      }

      <header style="position:absolute;top:0;left:0;right:0;z-index:4;display:flex;align-items:center;justify-content:space-between;padding:10px 14px;">
        <div style="display:flex;align-items:center;gap:10px;min-width:0;">
          <button data-pv-close="1" type="button" aria-label="Back" class="vz-pv-shadow" style="width:36px;height:36px;border-radius:999px;border:none;background:transparent;color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;">
            ${renderIcon("back", 22)}
          </button>
          <div style="min-width:0;line-height:1.15;text-shadow:0 1px 6px rgba(0,0,0,0.9);">
            <div style="display:flex;align-items:center;gap:6px;font-size:15px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
              <span>${escapeHtml(authorLabel)}</span>
              <span style="display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;border-radius:999px;background:#2563eb;color:#fff;flex-shrink:0;">${renderIcon("check", 10)}</span>
            </div>
            <div style="font-size:11px;color:rgba(255,255,255,0.9);">${idx + 1} / ${Math.max(1, totalCount)} videos</div>
          </div>
        </div>
        <button data-pv-more-top="1" type="button" aria-label="Options" class="vz-pv-shadow" style="width:36px;height:36px;border-radius:999px;border:none;background:transparent;color:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;flex-shrink:0;">
          ${renderIcon("more", 20)}
        </button>
      </header>

      <aside style="position:absolute;right:12px;bottom:28px;z-index:4;display:flex;flex-direction:column;align-items:center;gap:15px;">
        <button data-pv-avatar="1" type="button" aria-label="Creator profile" class="vz-pv-shadow" style="width:46px;height:46px;border-radius:999px;border:2px solid #fff;background:#1f2937;overflow:hidden;position:relative;display:flex;align-items:center;justify-content:center;cursor:pointer;padding:0;">
          ${renderAvatarFallbackLetter(initial, 46)}
          ${avatarUrl ? `<img src="${escapeHtml(avatarUrl)}" alt="" style="position:relative;z-index:2;width:100%;height:100%;object-fit:cover;display:block;" onerror="this.remove();" />` : ""}
        </button>

        <button data-pv-like="1" type="button" aria-label="Like video" class="vz-pv-shadow" style="display:flex;flex-direction:column;align-items:center;gap:3px;background:none;border:none;color:#fff;cursor:pointer;padding:0;">
          <span data-pv-like-icon="1" style="display:flex;color:${liked ? "#ef4444" : "#fff"};">
            ${renderIcon("heart", 30)}
          </span>
          <span data-pv-like-count="1" style="font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;text-shadow:0 1px 6px rgba(0,0,0,0.9);">${formatFavoriteCount(likeCount)}</span>
        </button>

        <button data-pv-comment="1" type="button" aria-label="Comments" class="vz-pv-shadow" style="display:flex;flex-direction:column;align-items:center;gap:3px;background:none;border:none;color:#fff;cursor:pointer;padding:0;">
          <span style="display:flex;">${renderIcon("comment", 26)}</span>
          <span data-pv-comment-count="1" style="font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;text-shadow:0 1px 6px rgba(0,0,0,0.9);">${formatFavoriteCount(commentCount)}</span>
        </button>

        <button data-pv-share="1" type="button" aria-label="Share video" class="vz-pv-shadow" style="display:flex;flex-direction:column;align-items:center;gap:3px;background:none;border:none;color:#fff;cursor:pointer;padding:0;">
          <span style="display:flex;">${renderIcon("share", 24)}</span>
          <span data-pv-share-count="1" style="font-size:12px;font-weight:700;font-variant-numeric:tabular-nums;text-shadow:0 1px 6px rgba(0,0,0,0.9);">${formatFavoriteCount(shareCount)}</span>
        </button>

        <button data-pv-more-rail="1" type="button" aria-label="More actions" class="vz-pv-shadow" style="background:none;border:none;color:#fff;cursor:pointer;padding:2px;">
          ${renderIcon("more", 20)}
        </button>

        <div class="vz-pv-shadow" style="width:40px;height:40px;border-radius:999px;border:2px solid rgba(255,255,255,0.65);background:#18181b;overflow:hidden;animation:vzProfileSpin 6s linear infinite;">
          ${avatarUrl ? `<img src="${escapeHtml(avatarUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;display:block;" onerror="this.remove();" />` : ""}
        </div>
      </aside>

      <div style="position:absolute;left:16px;right:76px;bottom:28px;z-index:4;display:flex;flex-direction:column;gap:5px;pointer-events:none;text-shadow:0 1px 6px rgba(0,0,0,0.95);">
        <div style="display:flex;align-items:center;gap:6px;font-size:16px;font-weight:700;">
          <span>${escapeHtml(authorLabel)}</span>
          <span style="display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:999px;background:#2563eb;color:#fff;">${renderIcon("check", 11)}</span>
        </div>
        ${cap ? `<div style="font-size:13px;color:rgba(255,255,255,0.96);line-height:1.3;">${escapeHtml(cap)}</div>` : ""}
        <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:rgba(255,255,255,0.92);">
          ${renderIcon("music", 13)} <span>${escapeHtml(entry.soundTitle || "Original audio")}</span>
        </div>
        <div style="display:flex;align-items:center;gap:6px;font-size:12px;color:rgba(255,255,255,0.92);">
          ${renderIcon("play", 12)} <span>${formatFavoriteCount(viewsCount)} views</span>
        </div>
      </div>
    `;

    const vid = /** @type {HTMLVideoElement | null} */ (slide.querySelector("[data-pv-video='1']"));
    const likeIconEl = slide.querySelector("[data-pv-like-icon='1']");
    const likeCountEl = slide.querySelector("[data-pv-like-count='1']");
    const commentCountEl = slide.querySelector("[data-pv-comment-count='1']");
    const shareCountEl = slide.querySelector("[data-pv-share-count='1']");

    const paintLike = () => {
      if (likeIconEl) {
        likeIconEl.innerHTML = renderIcon("heart", 30);
        likeIconEl.setAttribute("style", `display:flex;color:${liked ? "#ef4444" : "#fff"};`);
        const svg = likeIconEl.querySelector("svg path");
        if (svg) svg.setAttribute("fill", liked ? "#ef4444" : "none");
      }
      if (likeCountEl) likeCountEl.textContent = formatFavoriteCount(likeCount);
    };
    paintLike();

    vid?.addEventListener("click", () => {
      if (vid.paused) vid.play().catch(() => {});
      else vid.pause();
    });

    slide.querySelector("[data-pv-close='1']")?.addEventListener("click", () => closeAll(true));

    slide.querySelector("[data-pv-like='1']")?.addEventListener("click", async () => {
      if (likeBusy) return;
      const uid = getUserUid(user, savedProfile);
      const token = getUserToken(user, savedProfile);
      if (!uid || !token) {
        requestAuthPrompt("login");
        return;
      }

      likeBusy = true;
      try {
        const kind = entry.kind || "video";
        const result = await toggleProfileVideoLikeBackend(entry, { uid, token });
        if (result && typeof result.liked === "boolean") {
          liked = result.liked;
          likeCount =
            typeof result.likes === "number"
              ? Math.max(0, result.likes)
              : Math.max(0, likeCount + (liked ? 1 : -1));
          entry.liked = liked;
          entry.likes = likeCount;
          paintLike();
          onLikeSynced?.({ id: entry.id, kind, liked, likes: likeCount });
          window.dispatchEvent(
            new CustomEvent("vezlivo:engagement-updated", {
              detail: { kind, id: entry.id, liked, likes: likeCount }
            })
          );
        }
      } catch (_) {
      } finally {
        likeBusy = false;
      }
    });

    const commentBtn = slide.querySelector("[data-pv-comment='1']");
    let lastCommentTriggerAt = 0;

    const triggerComments = (e) => {
      e.stopPropagation();
      const now = Date.now();
      if (now - lastCommentTriggerAt < 350) return;
      lastCommentTriggerAt = now;

      const latestCount = resolveItemCommentCount(entry, entryKind);
      commentCount = latestCount;
      entry.commentsCount = latestCount;
      if (commentCountEl) commentCountEl.textContent = formatFavoriteCount(commentCount);

      const onCountChange = (nextCount) => {
        commentCount = setCachedCommentCount(entryKind, entry.id, nextCount);
        entry.commentsCount = commentCount;
        if (commentCountEl) commentCountEl.textContent = formatFavoriteCount(commentCount);
      };

      const itemWithCount = {
        ...entry,
        commentsCount: commentCount
      };

      let handledByHost = false;
      try {
        if (typeof onOpenComments === "function") {
          onOpenComments(itemWithCount, onCountChange);
          handledByHost = true;
        } else if (typeof window.openProfileCommentsSheet === "function") {
          window.openProfileCommentsSheet(itemWithCount, { onCountChange });
          handledByHost = true;
        } else if (typeof window.vezlivoOpenComments === "function") {
          window.vezlivoOpenComments({ item: itemWithCount, source: "profile", onCountChange });
          handledByHost = true;
        } else if (window.vezlivoComments && typeof window.vezlivoComments.open === "function") {
          window.vezlivoComments.open({ item: itemWithCount, source: "profile", onCountChange });
          handledByHost = true;
        }
      } catch (_) {
        handledByHost = false;
      }

      if (handledByHost) {
        setTimeout(() => {
          if (!closed && !isCommentsDrawerOpen()) {
            openFallbackCommentsSheet(itemWithCount, { user, savedProfile, onCountChange });
          }
        }, 250);
        return;
      }

      window.dispatchEvent(
        new CustomEvent("vezlivo:open-comments", {
          detail: { item: itemWithCount, source: "profile", onCountChange }
        })
      );
      setTimeout(() => {
        if (!closed && !isCommentsDrawerOpen()) {
          openFallbackCommentsSheet(itemWithCount, { user, savedProfile, onCountChange });
        }
      }, 120);
    };

    commentBtn?.addEventListener("click", triggerComments);

    slide.querySelector("[data-pv-share='1']")?.addEventListener("click", async () => {
      const shareUrl = window.location.href;
      try {
        if (navigator.share) {
          await navigator.share({ title: authorLabel, url: shareUrl });
        } else if (navigator.clipboard) {
          await navigator.clipboard.writeText(shareUrl);
        }
        shareCount += 1;
        entry.shares = shareCount;
        if (shareCountEl) shareCountEl.textContent = formatFavoriteCount(shareCount);
        window.dispatchEvent(
          new CustomEvent("vezlivo:engagement-updated", {
            detail: { kind: entry.kind || "video", id: entry.id, shares: shareCount }
          })
        );
      } catch (_) {}
    });

    slide.querySelector("[data-pv-avatar='1']")?.addEventListener("click", () => {
      const targetUid = entry.uid || entry.authorUid || "";
      if (targetUid && typeof onOpenCreator === "function") {
        closeAll(false);
        onOpenCreator(targetUid);
      }
    });

    const openMoreMenu = () => {
      if (isOwner) {
        window.dispatchEvent(new CustomEvent("vezlivo:owner-video-actions", { detail: { item: entry } }));
      } else {
        window.dispatchEvent(new CustomEvent("vezlivo:visitor-video-actions", { detail: { item: entry } }));
      }
    };
    slide.querySelector("[data-pv-more-top='1']")?.addEventListener("click", openMoreMenu);
    slide.querySelector("[data-pv-more-rail='1']")?.addEventListener("click", openMoreMenu);

    track.appendChild(slide);
    return { slide, vid, vUrl };
  });

  modal.appendChild(track);
  document.body.appendChild(modal);

  const syncPlayback = (activeIdx) => {
    slides.forEach(({ vid, vUrl }, idx) => {
      if (!vid) return;
      if (Math.abs(idx - activeIdx) <= 1 && vUrl && !vid.getAttribute("src")) {
        vid.setAttribute("src", vUrl);
      }
      if (idx === activeIdx) {
        vid.play().catch(() => {});
      } else {
        vid.pause();
      }
    });
  };

  requestAnimationFrame(() => {
    const slideH = track.clientHeight || modal.clientHeight || 0;
    if (slideH > 0 && resolvedStart > 0) {
      track.scrollTop = resolvedStart * slideH;
    }
    syncPlayback(resolvedStart);
  });

  track.addEventListener(
    "scroll",
    () => {
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const slideH = track.clientHeight || 1;
        const activeIdx = Math.max(
          0,
          Math.min(slides.length - 1, Math.round(track.scrollTop / slideH))
        );
        syncPlayback(activeIdx);
      }, 90);
    },
    { passive: true }
  );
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
    const commentsCount = resolveItemCommentCount(item, "video");
    const restricted = isItemRestricted(item);
    const reason = restricted ? getRestrictionReason(item) || DEFAULT_RESTRICTION_REASON : "";
    const rawUrl = restricted ? "" : String(item.videoUrl || item.src || "").trim();
    merged.push({
      ...item,
      restricted,
      status: restricted ? "restricted" : item.status || "active",
      moderationStatus: restricted ? "restricted" : "active",
      moderationReason: reason,
      restrictedReason: reason,
      commentsCount,
      src: rawUrl,
      videoUrl: rawUrl.startsWith("http") ? rawUrl : ""
    });
  }
  return merged;
}

export function setProfileSessionState(next = {}) {
  const incomingUid = String(
    next.uid ?? next.user?.uid ?? next.user?.id ?? next.profile?.uid ?? next.profile?.id ?? ""
  ).trim();
  const accountChanged = Boolean(incomingUid && sessionState.uid && incomingUid !== sessionState.uid);

  const nextMod =
    next.moderation !== undefined ? next.moderation : accountChanged ? null : sessionState.moderation;
  const explicitlyUnbanned =
    next.banned === false ||
    next.user?.banned === false ||
    next.profile?.banned === false ||
    nextMod?.banned === false;

  const rawUser = next.user !== undefined ? next.user : accountChanged ? null : sessionState.user;
  const rawProfile =
    next.profile !== undefined ? next.profile : accountChanged ? null : sessionState.profile;

  const cleanUser =
    rawUser && explicitlyUnbanned ? { ...rawUser, banned: false, banReason: "" } : rawUser;
  const cleanProfile =
    rawProfile && explicitlyUnbanned ? { ...rawProfile, banned: false, banReason: "" } : rawProfile;
  const cleanMod =
    nextMod && explicitlyUnbanned
      ? { ...nextMod, banned: false, strikes: 0, rawStrikes: 0 }
      : nextMod;

  const nextClips = Array.isArray(next.clips)
    ? mergeUniqueProfileClips(next.clips, accountChanged ? [] : sessionState.clips)
    : accountChanged
      ? []
      : sessionState.clips;

  sessionState = {
    uid: incomingUid || sessionState.uid,
    user: cleanUser,
    profile: cleanProfile,
    moderation: cleanMod,
    followedCreators: Array.isArray(next.followedCreators)
      ? [...next.followedCreators]
      : accountChanged
        ? []
        : sessionState.followedCreators,
    posts: Array.isArray(next.posts) ? [...next.posts] : sessionState.posts,
    clips: nextClips,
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

  syncRestrictedVideosToSettings(sessionState.clips, { authoritative: Array.isArray(next.clips) });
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

function stopBackgroundMediaForProfile(rootContainer = null) {
  try {
    stopAllHomeVideos();
  } catch (_) {}
  try {
    stopAllReelPlayback("video.reel-video-el", { unload: false });
  } catch (_) {}
  const scope = rootContainer && rootContainer.querySelectorAll ? rootContainer : document;
  scope.querySelectorAll("video, audio").forEach((el) => {
    try {
      el.muted = true;
      el.volume = 0;
      if (!el.paused) {
        el.pause();
      }
    } catch (_) {}
  });
  const nav = document.getElementById("main-nav");
  if (nav instanceof HTMLElement) {
    nav.style.display = "";
    nav.classList.remove("hidden");
  }
}

function buildDefaultAvatarUrl(key) {
  const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  const cleanKey = String(key || DEFAULT_AVATAR_KEYS.primary).replace(/^\/+/, "");
  return base ? `${base}/avatars/${encodeURIComponent(cleanKey)}` : "";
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
  if (itemUid) return uids.includes(itemUid);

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

  const itemHandle = normalizeHandle(item?.handle);
  return Boolean(itemHandle && handles.includes(itemHandle));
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
    case "comment":
      return `<svg ${attrs}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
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
  const isRestricted = isItemRestricted(item);
  const restrictionReason = getRestrictionReason(item) || DEFAULT_RESTRICTION_REASON;
  const isTextReel = item.mediaType === "text-reel";
  const label = item.body || item.title || "Clip";
  const mediaSrc = String(item.videoUrl || item.src || "").trim();
  const dedupeKey = clipDedupeKey(item);
  const cachedThumb = readCachedThumb(dedupeKey);
  const posterSrc = String(
    item.posterUrl || item.thumbnailUrl || item.thumbUrl || item.poster || cachedThumb || ""
  ).trim();
  const viewsOrLikes = isVideo
    ? Number(item.views ?? item.likes ?? 0)
    : Number(item.likes ?? 0);

  if (isRestricted) {
    return `
      <article class="vz-profile-tile" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}" style="position:relative;overflow:hidden;background:#09090b;">
        <div class="vz-profile-tile-restricted">
          <span>RESTRICTED</span>
          <span class="vz-profile-tile-restricted-sub">${escapeHtml(restrictionReason)}</span>
        </div>
        <span class="vz-profile-tile-badge">${renderIcon("play", 11)} ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  if (posterSrc && item.mediaType !== "text-reel") {
    return `
      <article class="vz-profile-tile" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}" data-thumb-key="${escapeHtml(dedupeKey)}" style="position:relative;overflow:hidden;background:#111113;">
        <img class="vz-profile-tile-media" src="${escapeHtml(posterSrc)}" alt="${escapeHtml(label)}" loading="eager" decoding="async" />
        <div class="vz-profile-tile-fallback" data-vz-thumb-fallback="1" style="display:none;">
          ${renderIcon("play", 20)}
          <span>${escapeHtml(item.author || "Reel")}</span>
        </div>
        <span class="vz-profile-tile-badge">${renderIcon(isVideo ? "play" : "heart", 11)} ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  if (mediaSrc && item.mediaType !== "image") {
    return `
      <article class="vz-profile-tile" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}" data-thumb-key="${escapeHtml(dedupeKey)}" style="position:relative;overflow:hidden;background:#111113;">
        <video
          class="vz-profile-tile-media"
          src="${escapeHtml(mediaSrc)}"
          preload="metadata"
          muted
          playsinline
          crossorigin="anonymous"
          data-vz-thumb-video="1"
        ></video>
        <img class="vz-profile-tile-media" data-vz-thumb-img="1" alt="${escapeHtml(label)}" style="display:none;position:absolute;inset:0;" />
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
      <article class="vz-profile-tile" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}" style="position:relative;overflow:hidden;background:#111113;">
        <img class="vz-profile-tile-media" src="${escapeHtml(mediaSrc)}" alt="${escapeHtml(label)}" loading="eager" decoding="async" />
        <span class="vz-profile-tile-badge">${renderIcon("heart", 11)} ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  if (isTextReel) {
    const bgStyle = isSafeGradient(item.bgStyle)
      ? item.bgStyle
      : "linear-gradient(155deg, #27272a 0%, #18181b 55%, #09090b 100%)";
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

  rootEl
    .querySelectorAll(".vz-profile-tile[data-thumb-key] img.vz-profile-tile-media:not([data-vz-thumb-img])")
    .forEach((img) => {
      const tile = img.closest(".vz-profile-tile");
      const key = tile?.getAttribute("data-thumb-key") || "";
      const fallback = tile?.querySelector("[data-vz-thumb-fallback='1']");
      img.addEventListener(
        "error",
        () => {
          const cached = readCachedThumb(key);
          if (cached && img.src !== cached) {
            img.src = cached;
            return;
          }
          img.style.display = "none";
          if (fallback) fallback.style.display = "flex";
        },
        { once: true }
      );
    });

  rootEl.querySelectorAll("video[data-vz-thumb-video='1']").forEach((vid) => {
    const tile = vid.closest(".vz-profile-tile");
    const key = tile?.getAttribute("data-thumb-key") || "";
    const fallback = tile?.querySelector("[data-vz-thumb-fallback='1']");
    const thumbImg = /** @type {HTMLImageElement | null} */ (
      tile?.querySelector("[data-vz-thumb-img='1']")
    );

    const showCachedOrFallback = () => {
      const cached = readCachedThumb(key);
      if (cached && thumbImg) {
        thumbImg.src = cached;
        thumbImg.style.display = "block";
        if (fallback) fallback.style.display = "none";
      } else if (fallback) {
        fallback.style.display = "flex";
      }
    };

    const freezeFrame = () => {
      const dataUrl = captureVideoFrameDataUrl(vid);
      if (dataUrl) {
        writeCachedThumb(key, dataUrl);
        if (thumbImg) {
          thumbImg.src = dataUrl;
          thumbImg.style.display = "block";
        }
        if (fallback) fallback.style.display = "none";
        try {
          vid.pause();
          vid.removeAttribute("src");
          vid.load();
          vid.remove();
        } catch (_) {}
      } else if (vid.readyState >= 2) {
        if (fallback) fallback.style.display = "none";
        vid.style.opacity = "1";
      }
    };

    const cachedExisting = readCachedThumb(key);
    if (cachedExisting && thumbImg) {
      thumbImg.src = cachedExisting;
      thumbImg.style.display = "block";
      if (fallback) fallback.style.display = "none";
      vid.remove();
      return;
    }

    vid.style.opacity = "0";
    vid.addEventListener(
      "loadeddata",
      () => {
        try {
          if (vid.readyState >= 2 && vid.currentTime === 0) {
            vid.currentTime = Math.min(0.25, (vid.duration || 1) * 0.1);
            return;
          }
        } catch (_) {}
        freezeFrame();
      },
      { once: true }
    );

    vid.addEventListener("seeked", freezeFrame, { once: true });
    vid.addEventListener(
      "error",
      () => {
        vid.remove();
        showCachedOrFallback();
      },
      { once: true }
    );
    vid.addEventListener("stalled", showCachedOrFallback);
    vid.addEventListener("emptied", showCachedOrFallback);
  });
}

function wireProfileTileClicks(rootEl, items = [], modalContext = {}) {
  if (!rootEl) return;
  const playable = items.filter((it) => Boolean(it?.videoUrl || it?.src || isItemRestricted(it)));
  const byId = new Map(playable.map((it, idx) => [String(it.id), { item: it, index: idx }]));

  rootEl.querySelectorAll(".vz-profile-tile").forEach((tile) => {
    tile.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = String(tile.getAttribute("data-id") || "");
      const found = byId.get(id);
      if (!found) return;
      openProfileVideoModal(found.item, {
        ...modalContext,
        items: playable,
        startIndex: found.index,
        videoCount: playable.length
      });
    });
  });
}

async function fetchLikedVideosFromBackend({ token }) {
  if (!token) return null;
  const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  if (!base) return null;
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
  return videos.map((v) => {
    const commentsCount = resolveItemCommentCount(v, "video");
    const restricted = isItemRestricted(v);
    const reason = restricted ? getRestrictionReason(v) || DEFAULT_RESTRICTION_REASON : "";
    return {
      kind: "video",
      id: v.id,
      uid: v.uid || v.authorUid || "",
      author: v.author || "Creator",
      handle: v.handle || "@member",
      title: v.author || "Creator",
      meta: `${v.handle || "@member"} • Reel`,
      body: v.caption || v.text || v.title || "Video Reel",
      src: restricted ? "" : v.videoUrl || v.src || "",
      videoUrl: restricted ? "" : v.videoUrl || v.src || "",
      posterUrl: restricted ? "" : v.posterUrl || v.thumbnailUrl || v.thumbUrl || v.poster || "",
      avatarUrl: v.avatarUrl || v.avatar || v.authorAvatar || "",
      avatar: v.avatar || v.avatarUrl || v.authorAvatar || "",
      mediaType: v.mediaType || "video",
      bgStyle: v.bgStyle || "",
      soundTitle: v.soundTitle || "",
      restricted,
      moderationReason: reason,
      restrictedReason: reason,
      liked: v.liked !== undefined ? Boolean(v.liked) : true,
      likes: Number(v.likes || 0),
      views: Number(v.views ?? v.likes ?? 0),
      shares: Number(v.shares || 0),
      commentsCount,
      commentsList: filterComments(v.commentsList || v.comments)
    };
  });
}

export async function mountProfile(container, options = {}) {
  if (!container) return;

  activeProfileContainer = container;
  activeProfileOptions = options;

  if (typeof container.__vzProfileCleanup === "function") {
    container.__vzProfileCleanup();
    container.__vzProfileCleanup = null;
  }

  ensureProfileSpinnerStyles();
  stopBackgroundMediaForProfile(container);

  const mySeq = ++profileMountSeq;
  const storedSession = readStoredSession?.() || null;
  const activeTab = options.activeTab || "videos";
  const onNavigate = typeof options.onNavigate === "function" ? options.onNavigate : null;
  let pendingActivityOpenItem = options.openItem || null;

  const candidateUser = options.user !== undefined ? options.user : sessionState.user || storedSession;
  const candidateProfile =
    options.profile !== undefined ? options.profile : sessionState.profile || storedSession;
  const activeUid = getUserUid(candidateUser, candidateProfile);

  const isProfileStillActive = () =>
    mySeq === profileMountSeq &&
    container.isConnected &&
    document.body?.dataset?.vzPage === "profile" &&
    Boolean(container.querySelector("[data-vz-profile-root='1']")) &&
    (!activeUid || !sessionState.uid || sessionState.uid === activeUid);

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

  const moderationSummary =
    options.moderation !== undefined
      ? options.moderation
      : stateMatchesUid
        ? sessionState.moderation
        : null;

  const hasExplicitUnban =
    options.banned === false ||
    moderationSummary?.banned === false ||
    user?.banned === false ||
    savedProfile?.banned === false;

  const isBanned = hasExplicitUnban
    ? false
    : Boolean(
        options.banned ||
          user?.banned ||
          savedProfile?.banned ||
          moderationSummary?.banned ||
          Number(moderationSummary?.strikes ?? moderationSummary?.rawStrikes ?? 0) >= 5
      );
  const banReason = String(
    options.banReason ||
      moderationSummary?.banReason ||
      user?.banReason ||
      savedProfile?.banReason ||
      "Account banned for severe policy violations."
  ).trim();
  const strikeCount = Number(moderationSummary?.strikes ?? moderationSummary?.rawStrikes ?? 5);

  const isOwnProfile = options.isOwner !== undefined ? Boolean(options.isOwner) : true;
  const followedCreators = Array.isArray(options.followedCreators)
    ? options.followedCreators
    : sessionState.followedCreators;

  let savedPosts = Array.isArray(options.posts) ? [...options.posts] : [...sessionState.posts];
  let savedClips = mergeUniqueProfileClips(
    Array.isArray(options.clips) ? options.clips : [],
    stateMatchesUid ? sessionState.clips : []
  );
  syncRestrictedVideosToSettings(savedClips, { authoritative: Array.isArray(options.clips) });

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
  const myClips = isOwnProfile
    ? savedClips.filter((c) => {
        const itemUid = String(c?.uid || c?.authorUid || "").trim();
        return !itemUid || !activeUid || itemUid === activeUid || isOwnedByUser(c, user, savedProfile);
      })
    : savedClips.filter((c) => isOwnedByUser(c, user, savedProfile));

  const buildMyItems = (clipsList, postsList) =>
    [
      ...clipsList.map((c) => {
        const restricted = isItemRestricted(c);
        const reason = restricted ? getRestrictionReason(c) || DEFAULT_RESTRICTION_REASON : "";
        return {
          kind: "video",
          id: c.id,
          uid: c.uid || c.authorUid || activeUid,
          author: c.author || displayName,
          handle: c.handle || rawHandle,
          title: c.author || displayName,
          meta: `${c.handle || rawHandle} • ${c.time || "Reel"}`,
          body: c.caption || c.text || "Reel",
          src: restricted ? "" : c.videoUrl || c.src || "",
          videoUrl: restricted ? "" : c.videoUrl || c.src || "",
          posterUrl: restricted ? "" : c.posterUrl || c.thumbnailUrl || c.thumbUrl || c.poster || "",
          avatarUrl: c.avatarUrl || c.avatar || avatarSrc,
          avatar: c.avatar || c.avatarUrl || avatarSrc,
          mediaType: c.mediaType || "video",
          bgStyle: c.bgStyle || "",
          soundTitle: c.soundTitle || "",
          restricted,
          moderationReason: reason,
          restrictedReason: reason,
          liked: Boolean(c.liked),
          likes: Number(c.likes || 0),
          views: Number(c.views || c.likes || 0),
          shares: Number(c.shares || 0),
          commentsCount: resolveItemCommentCount(c, "video"),
          commentsList: filterComments(c.commentsList),
          time: c.time || "",
          createdAt: c.createdAt || c.id || 0
        };
      }),
      ...postsList.map((p) => {
        const restricted = isItemRestricted(p);
        const reason = restricted ? getRestrictionReason(p) || DEFAULT_RESTRICTION_REASON : "";
        return {
          kind: "post",
          id: p.id,
          uid: p.uid || p.authorUid || activeUid,
          author: p.author || displayName,
          handle: p.handle || rawHandle,
          title: p.author || displayName,
          meta: `${p.handle || rawHandle} • ${p.time || "Post"}`,
          body: p.text || "",
          src: p.src || "",
          avatarUrl: p.avatarUrl || p.avatar || avatarSrc,
          avatar: p.avatar || p.avatarUrl || avatarSrc,
          mediaType: p.mediaType || "text",
          bgStyle: p.bgStyle || "",
          soundTitle: p.soundTitle || "",
          restricted,
          moderationReason: reason,
          restrictedReason: reason,
          liked: Boolean(p.liked),
          likes: Number(p.likes || 0),
          shares: Number(p.shares || 0),
          commentsCount: resolveItemCommentCount(p, "post"),
          commentsList: filterComments(p.commentsList),
          time: p.time || "",
          createdAt: p.createdAt || p.id || 0
        };
      })
    ].sort((a, b) => Number(b.createdAt || b.id || 0) - Number(a.createdAt || a.id || 0));

  const allMyItems = isBanned ? [] : buildMyItems(myClips, myPosts);

  const openCommentsFromProfileModal = (entry, onCountChange = null) => {
    if (!entry) return;
    const payload = {
      ...entry,
      ownerUid: entry.ownerUid || entry.uid || entry.authorUid || activeUid,
      viewerUid: activeUid
    };
    if (typeof window.openProfileCommentsSheet === "function") {
      window.openProfileCommentsSheet(payload, { onCountChange });
      return;
    }
    if (typeof options.onOpenComments === "function") {
      options.onOpenComments(payload, onCountChange);
      return;
    }
    if (typeof window.vezlivoOpenComments === "function") {
      window.vezlivoOpenComments({ item: payload, source: "profile", onCountChange });
      return;
    }
    if (window.vezlivoComments && typeof window.vezlivoComments.open === "function") {
      window.vezlivoComments.open({ item: payload, source: "profile", onCountChange });
      return;
    }
    window.dispatchEvent(
      new CustomEvent("vezlivo:open-comments", {
        detail: { item: payload, source: "profile", onCountChange }
      })
    );
  };

  const modalContext = {
    isOwner: isOwnProfile && !isBanned,
    user,
    savedProfile,
    onOpenComments: openCommentsFromProfileModal,
    onOpenCreator: options.onOpenCreator || null,
    onLikeSynced: ({ id, kind = "video", liked, likes }) => {
      const cleanId = String(id);
      savedClips = savedClips.map((c) =>
        String(c.id) === cleanId ? { ...c, liked, likes } : c
      );
      sessionState.clips = [...savedClips];

      if (liked === false) {
        sessionState.likedVideos = sessionState.likedVideos.filter(
          (v) => String(v?.id) !== cleanId
        );
        likedVideosCache = [...sessionState.likedVideos];
      } else if (liked === true) {
        const existing = sessionState.clips.find((c) => String(c.id) === cleanId);
        if (existing && !sessionState.likedVideos.some((v) => String(v?.id) === cleanId)) {
          sessionState.likedVideos = [existing, ...sessionState.likedVideos];
          likedVideosCache = [...sessionState.likedVideos];
        }
      }

      try {
        applyExternalEngagementUpdate({ kind, id: cleanId, liked, likes });
      } catch (_) {}

      window.dispatchEvent(
        new CustomEvent("vezlivo:engagement-updated", {
          detail: { kind, id: cleanId, liked, likes }
        })
      );
    }
  };

  const tryOpenPendingActivityItem = (items = []) => {
    if (isBanned || !pendingActivityOpenItem) return false;
    const targetId = String(pendingActivityOpenItem.id || "").trim();
    const targetUrl = String(pendingActivityOpenItem.videoUrl || "").trim();
    const actor = String(pendingActivityOpenItem.actor || "").trim();
    const fromActivity = Boolean(pendingActivityOpenItem.fromActivity);

    const matchedIdx =
      (targetId ? items.findIndex((it) => String(it.id) === targetId) : -1) >= 0
        ? items.findIndex((it) => String(it.id) === targetId)
        : targetUrl
          ? items.findIndex((it) => String(it.videoUrl || it.src || "").trim() === targetUrl)
          : -1;

    const matched = matchedIdx >= 0 ? items[matchedIdx] : null;
    const queue = matched
      ? items.filter((it) => Boolean(it?.videoUrl || it?.src || isItemRestricted(it)))
      : targetUrl
        ? [{ ...pendingActivityOpenItem, src: targetUrl, videoUrl: targetUrl }]
        : [];

    if (queue.length) {
      pendingActivityOpenItem = null;
      const startIndex = Math.max(
        0,
        queue.findIndex((it) => String(it.id) === String(matched?.id || targetId))
      );
      openProfileVideoModal(matched || queue[0], {
        ...modalContext,
        items: queue,
        startIndex,
        videoCount: queue.length,
        fromActivity,
        actor
      });
      return true;
    }
    return false;
  };

  const totalLikesCount = allMyItems.reduce((sum, item) => sum + Number(item.likes || 0), 0);
  const followersCount = Number(
    options.followersCount ??
      user?.followersCount ??
      user?.followers ??
      savedProfile?.followersCount ??
      savedProfile?.followers ??
      0
  );
  const followingCount = Number(
    options.followingCount ??
      user?.followingCount ??
      (Array.isArray(followedCreators) ? followedCreators.length : 0)
  );
  const profileLikesCount = resolveProfileLikesCount({
    options,
    user,
    savedProfile,
    sessionUser: stateMatchesUid ? sessionState.user : null,
    sessionProfile: stateMatchesUid ? sessionState.profile : null,
    fallbackSum: totalLikesCount
  });
  const ageLabel = user?.age ? ` • Age ${user.age}` : "";

  const favPosts = savedPosts
    .filter((p) => isItemFavoritedByUser(p, user))
    .map((p) => {
      const restricted = isItemRestricted(p);
      const reason = restricted ? getRestrictionReason(p) || DEFAULT_RESTRICTION_REASON : "";
      return {
        kind: "post",
        id: p.id,
        author: p.author || "Member",
        handle: p.handle || "@member",
        title: p.author || "Member",
        meta: `${p.handle || "@member"} • Post`,
        body: p.text || "",
        src: p.src || "",
        avatarUrl: p.avatarUrl || p.avatar || "",
        avatar: p.avatar || p.avatarUrl || "",
        mediaType: p.mediaType || "text",
        bgStyle: p.bgStyle || "",
        restricted,
        moderationReason: reason,
        restrictedReason: reason,
        likes: Number(p.likes || 0),
        shares: Number(p.shares || 0),
        commentsCount: resolveItemCommentCount(p, "post"),
        commentsList: filterComments(p.commentsList)
      };
    });

  const favClips = savedClips
    .filter((c) => isItemFavoritedByUser(c, user))
    .map((c) => {
      const restricted = isItemRestricted(c);
      const reason = restricted ? getRestrictionReason(c) || DEFAULT_RESTRICTION_REASON : "";
      return {
        kind: "video",
        id: c.id,
        author: c.author || "Creator",
        handle: c.handle || "@member",
        title: c.author || "Creator",
        meta: `${c.handle || "@member"} • Reel`,
        body: c.caption || c.text || "Video Reel",
        src: restricted ? "" : c.videoUrl || c.src || "",
        videoUrl: restricted ? "" : c.videoUrl || c.src || "",
        posterUrl: restricted ? "" : c.posterUrl || c.thumbnailUrl || c.thumbUrl || c.poster || "",
        avatarUrl: c.avatarUrl || c.avatar || "",
        avatar: c.avatar || c.avatarUrl || "",
        mediaType: c.mediaType || "video",
        bgStyle: c.bgStyle || "",
        restricted,
        moderationReason: reason,
        restrictedReason: reason,
        likes: Number(c.likes || 0),
        views: Number(c.views ?? c.likes ?? 0),
        shares: Number(c.shares || 0),
        commentsCount: resolveItemCommentCount(c, "video"),
        commentsList: filterComments(c.commentsList)
      };
    });

  const favoriteItems = [...favClips, ...favPosts];

  const fallbackLikedItems = [
    ...savedClips
      .filter((c) => isItemLikedByUser(c, user))
      .map((c) => {
        const restricted = isItemRestricted(c);
        const reason = restricted ? getRestrictionReason(c) || DEFAULT_RESTRICTION_REASON : "";
        return {
          kind: "video",
          id: c.id,
          author: c.author || "Creator",
          handle: c.handle || "@member",
          title: c.author || "Creator",
          meta: `${c.handle || "@member"} • Reel`,
          body: c.caption || c.text || "Video Reel",
          src: restricted ? "" : c.videoUrl || c.src || "",
          videoUrl: restricted ? "" : c.videoUrl || c.src || "",
          posterUrl: restricted ? "" : c.posterUrl || c.thumbnailUrl || c.thumbUrl || c.poster || "",
          avatarUrl: c.avatarUrl || c.avatar || "",
          avatar: c.avatar || c.avatarUrl || "",
          mediaType: c.mediaType || "video",
          bgStyle: c.bgStyle || "",
          restricted,
          moderationReason: reason,
          restrictedReason: reason,
          liked: true,
          likes: Number(c.likes || 0),
          views: Number(c.views ?? c.likes ?? 0),
          shares: Number(c.shares || 0),
          commentsCount: resolveItemCommentCount(c, "video"),
          commentsList: filterComments(c.commentsList)
        };
      }),
    ...savedPosts
      .filter((p) => isItemLikedByUser(p, user))
      .map((p) => {
        const restricted = isItemRestricted(p);
        const reason = restricted ? getRestrictionReason(p) || DEFAULT_RESTRICTION_REASON : "";
        return {
          kind: "post",
          id: p.id,
          author: p.author || "Member",
          handle: p.handle || "@member",
          title: p.author || "Member",
          meta: `${p.handle || "@member"} • Post`,
          body: p.text || "",
          src: p.src || "",
          avatarUrl: p.avatarUrl || p.avatar || "",
          avatar: p.avatar || p.avatarUrl || "",
          mediaType: p.mediaType || "text",
          bgStyle: p.bgStyle || "",
          restricted,
          moderationReason: reason,
          restrictedReason: reason,
          liked: true,
          likes: Number(p.likes || 0),
          shares: Number(p.shares || 0),
          commentsCount: resolveItemCommentCount(p, "post"),
          commentsList: filterComments(p.commentsList)
        };
      })
  ];

  const isGridItem = (item) =>
    Boolean(item.videoUrl || item.src || item.posterUrl || isItemRestricted(item)) ||
    item.mediaType === "text-reel";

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

  const renderBannedPanel = () => `
    <div class="vz-banned-card" role="alert">
      <div class="vz-banned-meta">ACCOUNT BANNED • ${escapeHtml(String(strikeCount))} / 5 STRIKES</div>
      <h3>Account Banned</h3>
      <p>${escapeHtml(banReason)}</p>
      <p>Your videos, drafts, likes, and settings are locked. Your follower count remains visible.</p>
      ${
        isOwnProfile
          ? `<form class="vz-banned-appeal-form" data-banned-appeal-form="1">
              <textarea rows="3" data-banned-appeal-reason="1" placeholder="Submit an appeal if you believe this ban was a mistake..."></textarea>
              <div class="vz-banned-actions">
                <button type="submit" class="vz-banned-appeal-btn">Submit Appeal</button>
                <button type="button" class="vz-banned-logout-btn" data-banned-logout-btn="1">Log out</button>
              </div>
              <div data-banned-appeal-status="1" style="font-size:12px;font-weight:600;"></div>
            </form>`
          : ""
      }
    </div>
  `;

  const renderTabContent = () => {
    if (isBanned) {
      return renderBannedPanel();
    }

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
            ${
              !isBanned
                ? `<button id="open-settings-btn" type="button" class="vz-profile-circle-btn" aria-label="Settings" title="Settings">
                    ${renderIcon("more", 18)}
                  </button>`
                : ""
            }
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
          ${
            isOwnProfile && !isBanned
              ? `<button id="profile-avatar-quick-btn" type="button" class="vz-profile-cam-badge vz-profile-cam-badge--mono" aria-label="Change photo" title="Change photo">
                  ${renderIcon("camera", 14)}
                </button>`
              : ""
          }
        </div>

        <div class="vz-profile-identity vz-profile-identity--centered">
          <h2 class="profile-name">
            ${escapeHtml(displayName)}
            ${user ? `<span class="vz-profile-verified" aria-label="Verified">${renderIcon("check", 12)}</span>` : ""}
          </h2>
          <div class="profile-handle">${escapeHtml(rawHandle)}${escapeHtml(ageLabel)}</div>
          <div class="vz-profile-joined vz-profile-joined--centered">${renderIcon("calendar", 14)} <span>${escapeHtml(memberSinceLabel)}</span></div>
          ${
            displayBio
              ? `<div class="vz-profile-bio-wrap">
                  <p class="profile-bio profile-bio--clamped" data-profile-bio="1">${escapeHtml(displayBio)}</p>
                  <button type="button" class="vz-profile-bio-toggle" data-profile-bio-toggle="1" hidden>... more</button>
                </div>`
              : ""
          }
        </div>

        <div class="vz-profile-hero-actions vz-profile-hero-actions--centered">
          ${
            isOwnProfile && !isBanned
              ? `<button id="toggle-edit-btn" type="button" class="vz-profile-edit-btn vz-profile-edit-btn--mono">
                  ${renderIcon("edit", 14)}
                  <span>Edit Profile</span>
                </button>`
              : ""
          }
          <button id="profile-share-btn" type="button" class="vz-profile-circle-btn vz-profile-share-btn" aria-label="Share profile" title="Share profile">
            ${renderIcon("share", 17)}
          </button>
        </div>

        <div class="vz-profile-stats vz-profile-stats--mono">
          <div class="stat-box">
            <strong>${formatFavoriteCount(followingCount)}</strong>
            <span>Following</span>
          </div>
          <div class="vz-profile-stat-divider"></div>
          <div class="stat-box">
            <strong>${formatFavoriteCount(followersCount)}</strong>
            <span>Followers</span>
          </div>
          <div class="vz-profile-stat-divider"></div>
          <div class="stat-box">
            <strong data-profile-likes-stat="1">${formatFavoriteCount(profileLikesCount)}</strong>
            <span>Likes</span>
          </div>
        </div>
      </section>

      ${
        !isBanned
          ? `<div class="vz-profile-tabs-v2" role="tablist" aria-label="Profile sections">
              <button type="button" class="vz-profile-tab-v2 vz-profile-tab-v2--mono ${activeTab === "videos" ? "active" : ""}" data-profile-tab="videos">
                ${renderIcon("play", 13)} <span>Videos</span>
              </button>
              ${
                isOwnProfile
                  ? `<button type="button" class="vz-profile-tab-v2 vz-profile-tab-v2--mono ${activeTab === "drafts" ? "active" : ""}" data-profile-tab="drafts">
                      ${renderIcon("drafts", 13)} <span>Drafts</span>
                    </button>`
                  : ""
              }
              <button type="button" class="vz-profile-tab-v2 vz-profile-tab-v2--mono ${activeTab === "likes" ? "active" : ""}" data-profile-tab="likes">
                ${renderIcon("heart", 13)} <span>Liked</span>
              </button>
              ${
                isOwnProfile
                  ? `<button type="button" class="vz-profile-tab-v2 vz-profile-tab-v2--mono ${activeTab === "favorites" ? "active" : ""}" data-profile-tab="favorites">
                      ${renderIcon("bookmark", 13)} <span>Favorites</span>
                    </button>`
                  : ""
              }
            </div>`
          : ""
      }

      <section class="profile-tab-panel vz-profile-panel">
        ${renderTabContent()}
      </section>
    </div>
  `;

  const bioEl = /** @type {HTMLElement | null} */ (container.querySelector("[data-profile-bio='1']"));
  const bioToggleBtn = /** @type {HTMLButtonElement | null} */ (
    container.querySelector("[data-profile-bio-toggle='1']")
  );
  let bioExpanded = false;

  const syncBioClamp = () => {
    if (!bioEl || !bioToggleBtn || !isProfileStillActive()) return;
    const rawLen = (bioEl.textContent || "").trim().length;
    if (bioExpanded) {
      bioEl.classList.remove("profile-bio--clamped");
      bioToggleBtn.hidden = false;
      bioToggleBtn.textContent = "Less";
      return;
    }
    bioEl.classList.add("profile-bio--clamped");
    const overflows = bioEl.scrollHeight > bioEl.clientHeight + 1 || rawLen > 120;
    bioToggleBtn.hidden = !overflows;
    bioToggleBtn.textContent = "... more";
  };

  bioToggleBtn?.addEventListener("click", () => {
    bioExpanded = !bioExpanded;
    syncBioClamp();
  });

  requestAnimationFrame(syncBioClamp);
  window.addEventListener("resize", syncBioClamp, { passive: true });

  const initialPanelEl = /** @type {HTMLElement | null} */ (container.querySelector(".profile-tab-panel"));

  if (isBanned) {
    const appealForm = /** @type {HTMLFormElement | null} */ (
      container.querySelector("[data-banned-appeal-form='1']")
    );
    appealForm?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const input = /** @type {HTMLTextAreaElement | null} */ (
        appealForm.querySelector("[data-banned-appeal-reason='1']")
      );
      const status = /** @type {HTMLElement | null} */ (
        appealForm.querySelector("[data-banned-appeal-status='1']")
      );
      const reason = (input?.value || "").trim();
      if (!reason) {
        if (status) status.textContent = "Please enter an appeal reason.";
        return;
      }
      const token = getUserToken(user, savedProfile);
      const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
      if (!token || !base) return;
      try {
        const res = await fetch(`${base}/me/appeals`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ targetType: "account", reason })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (status) status.textContent = data?.error || "Could not submit appeal.";
          return;
        }
        if (input) input.value = "";
        if (status) status.textContent = "Appeal submitted for review.";
      } catch (_) {
        if (status) status.textContent = "Network error submitting appeal.";
      }
    });

    const bannedLogoutBtn = /** @type {HTMLButtonElement | null} */ (
      container.querySelector("[data-banned-logout-btn='1']")
    );
    bannedLogoutBtn?.addEventListener("click", async () => {
      bannedLogoutBtn.disabled = true;
      bannedLogoutBtn.textContent = "Logging out...";

      try {
        await logoutAccount({ token: getUserToken(user, savedProfile) });
      } catch (_) {
        clearStoredSession();
      }

      resetProfileSessionState();

      try {
        if (typeof window !== "undefined" && typeof window.signOutUser === "function") {
          await window.signOutUser();
        }
      } catch (_) {}

      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("vezlivo:logged-out"));
      }

      if (onNavigate) {
        onNavigate("home", { clearAuthPrompt: true, forceGuest: true });
      } else if (typeof window !== "undefined" && typeof window.vezlivoNavigate === "function") {
        window.vezlivoNavigate("home");
      } else if (typeof window !== "undefined") {
        window.location.replace(window.location.pathname || "/");
      }
    });
  } else {
    const adminEmail = normalizeEmail(
      user?.email || savedProfile?.email || storedSession?.email || sessionState.user?.email || ""
    );
    const adminToken = getUserToken(user, savedProfile);
    let adminPanelMounted = false;

    if (activeTab === "videos" && isOwnProfile && adminEmail && initialPanelEl) {
      adminPanelMounted = await renderAdminProfilePanel({
        container: initialPanelEl,
        email: adminEmail,
        sessionToken: adminToken,
        onOpenCreateVideo: () => {
          stopBackgroundMediaForProfile(container);
          openCreateModal({
            currentUser: user || savedProfile || { name: "Member", handle: rawHandle, avatar: "" },
            onCreated: (kind, createdItem) => {
              if (!isProfileStillActive()) return;
              if (kind === "video" || kind === "photo") {
                savedClips = mergeUniqueProfileClips([createdItem], savedClips);
                sessionState.clips = [...savedClips];
                syncRestrictedVideosToSettings(savedClips);
              } else if (createdItem) {
                savedPosts = [createdItem, ...savedPosts];
                sessionState.posts = [...savedPosts];
              }
              cleanupProfileListeners();
              void mountProfile(container, {
                ...options,
                posts: savedPosts,
                clips: savedClips,
                activeTab
              });
            }
          });
        },
        onToast: (msg) => {
          window.dispatchEvent(new CustomEvent("vezlivo:toast", { detail: { message: msg } }));
        }
      });
    }

    if (!adminPanelMounted || !isProfileStillActive()) {
      wireVideoThumbnails(initialPanelEl);
      const initialClickableItems =
        activeTab === "likes"
          ? likedVideosCache.length
            ? normalizeLikedVideoEntries(likedVideosCache)
            : fallbackLikedItems
          : activeTab === "favorites"
            ? favoriteItems
            : allMyItems;
      wireProfileTileClicks(initialPanelEl, initialClickableItems, modalContext);
      tryOpenPendingActivityItem(initialClickableItems);
    }
  }

  let cleanedUp = false;
  let hydrationInFlight = false;
  let likesHydrationInFlight = false;

  const cleanupProfileListeners = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    window.removeEventListener("resize", syncBioClamp);
  };
  container.__vzProfileCleanup = cleanupProfileListeners;

  container.querySelector("#profile-back-btn")?.addEventListener("click", () => {
    cleanupProfileListeners();
    if (typeof activeVideoModalCleanup === "function") activeVideoModalCleanup(false);
    stopBackgroundMediaForProfile(container);
    if (onNavigate) onNavigate("home");
  });

  container.querySelector("#profile-search-btn")?.addEventListener("click", () => {
    cleanupProfileListeners();
    if (typeof activeVideoModalCleanup === "function") activeVideoModalCleanup(false);
    stopBackgroundMediaForProfile(container);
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

  if (!isBanned) {
    container.querySelectorAll("[data-profile-tab]").forEach((tabBtn) => {
      tabBtn.addEventListener("click", () => {
        const nextTab = tabBtn.getAttribute("data-profile-tab") || "videos";
        cleanupProfileListeners();
        void mountProfile(container, { ...options, activeTab: nextTab });
      });
    });

    container.querySelector("#open-settings-btn")?.addEventListener("click", () => {
      cleanupProfileListeners();
      if (typeof activeVideoModalCleanup === "function") activeVideoModalCleanup(false);
      stopBackgroundMediaForProfile(container);
      syncRestrictedVideosToSettings(savedClips, { authoritative: true });
      mountSettings(container, {
        restrictedVideos: savedClips
          .filter((c) => c && isItemRestricted(c))
          .map((c) => {
            const reason = getRestrictionReason(c) || DEFAULT_RESTRICTION_REASON;
            return {
              ...c,
              restricted: true,
              status: "restricted",
              moderationStatus: "restricted",
              moderationReason: reason,
              restrictedReason: reason
            };
          }),
        onBack: () => void mountProfile(container, { ...options, activeTab }),
        onAuthChange: () => void mountProfile(container, { ...options, activeTab })
      });
    });

    container.querySelectorAll("[data-profile-create-video='1']").forEach((btn) => {
      btn.addEventListener("click", () => {
        stopBackgroundMediaForProfile(container);
        openCreateModal({
          currentUser: user || savedProfile || { name: "Member", handle: rawHandle, avatar: "" },
          onCreated: (kind, createdItem) => {
            if (!isProfileStillActive()) return;
            if (kind === "video" || kind === "photo") {
              savedClips = mergeUniqueProfileClips([createdItem], savedClips);
              sessionState.clips = [...savedClips];
              syncRestrictedVideosToSettings(savedClips);
            } else if (createdItem) {
              savedPosts = [createdItem, ...savedPosts];
              sessionState.posts = [...savedPosts];
            }
            cleanupProfileListeners();
            void mountProfile(container, {
              ...options,
              posts: savedPosts,
              clips: savedClips,
              activeTab
            });
          }
        });
      });
    });

    const hydrateBackendVideos = async () => {
      if (hydrationInFlight || !isProfileStillActive() || isBanned) return;
      const uid = getUserUid(user, savedProfile);
      const token = getUserToken(user, savedProfile);
      hydrationInFlight = true;
      try {
        const res = await fetchVideosBackend({ uid, token });
        if (!isProfileStillActive()) return;

        const remoteLikesTotal = parseFiniteCount(res?.likesCount ?? res?.totalLikes);
        if (remoteLikesTotal !== null) {
          const statEl = container.querySelector("[data-profile-likes-stat='1']");
          if (statEl) {
            const bestLikes = Math.max(profileLikesCount, remoteLikesTotal);
            statEl.textContent = formatFavoriteCount(bestLikes);
          }
        }

        if (res && res.banned === false && isBanned) {
          const nextClips = Array.isArray(res.videos) ? res.videos : savedClips;
          setProfileSessionState({
            uid,
            banned: false,
            moderation: { ...(moderationSummary || {}), banned: false, strikes: 0, rawStrikes: 0 },
            clips: nextClips
          });
          cleanupProfileListeners();
          void mountProfile(container, {
            ...options,
            banned: false,
            moderation: { ...(moderationSummary || {}), banned: false, strikes: 0, rawStrikes: 0 },
            clips: nextClips,
            activeTab
          });
          return;
        }

        if (res?.banned) return;
        const remoteVideos = Array.isArray(res?.videos) ? res.videos : [];
        if (!remoteVideos.length) return;

        const existingByKey = new Map(savedClips.map((c) => [clipDedupeKey(c), c]));
        const enrichedRemote = remoteVideos.map((rv) => {
          const existing = existingByKey.get(clipDedupeKey(rv));
          const hasExplicitRemoteRestriction =
            rv?.restricted === true ||
            rv?.restricted === false ||
            ["active", "approved", "published", "restricted", "removed_by_mod"].includes(
              String(rv?.status || rv?.moderationStatus || "").toLowerCase()
            );
          const restricted = hasExplicitRemoteRestriction
            ? isItemRestricted(rv)
            : Boolean(existing && isItemRestricted(existing));
          const reason = restricted
            ? getRestrictionReason(rv) ||
              (existing ? getRestrictionReason(existing) : "") ||
              DEFAULT_RESTRICTION_REASON
            : "";
          return {
            ...existing,
            ...rv,
            restricted,
            status: restricted ? "restricted" : rv.status || "active",
            moderationStatus: restricted ? "restricted" : "active",
            moderationReason: reason,
            restrictedReason: reason
          };
        });

        const buildClipSig = (list) =>
          list
            .map(
              (c) =>
                `${clipDedupeKey(c)}:${isItemRestricted(c) ? 1 : 0}:${getRestrictionReason(c)}`
            )
            .join("|");

        const prevSig = buildClipSig(savedClips);
        savedClips = mergeUniqueProfileClips(enrichedRemote, savedClips);
        sessionState.clips = [...savedClips];
        syncRestrictedVideosToSettings(savedClips, { authoritative: true });
        const nextSig = buildClipSig(savedClips);

        if (activeTab === "videos" && nextSig !== prevSig) {
          cleanupProfileListeners();
          void mountProfile(container, {
            ...options,
            banned: false,
            clips: savedClips,
            posts: savedPosts,
            activeTab
          });
        }
      } catch (_) {
      } finally {
        hydrationInFlight = false;
      }
    };

    const hydrateLikedVideos = async () => {
      if (likesHydrationInFlight || !isProfileStillActive() || isBanned) return;
      const token = getUserToken(user, savedProfile);
      if (!token) return;
      likesHydrationInFlight = true;
      try {
        const remoteLiked = await fetchLikedVideosFromBackend({ token });
        if (!Array.isArray(remoteLiked) || !isProfileStillActive()) return;
        const hadCache = likedVideosCache.length > 0;
        likedVideosCache = remoteLiked;
        sessionState.likedVideos = [...remoteLiked];
        if (activeTab === "likes" && (!hadCache || remoteLiked.length > 0)) {
          cleanupProfileListeners();
          void mountProfile(container, {
            ...options,
            activeTab: "likes"
          });
        }
      } catch (_) {
      } finally {
        likesHydrationInFlight = false;
      }
    };

    void hydrateBackendVideos();
    if (activeTab === "likes") {
      void hydrateLikedVideos();
    }
  }
}

export default mountProfile;
