import { fetchRemoteProfile, getCurrentUser, getInitials, requireUserAccess } from "./auth.js";
import { openCreateModal } from "./create.js";
import { openSoundDetailSheet } from "./soundDetail.js";
import { isHomePageActive } from "./app.js";
import {
  attachReelGestures,
  observeReelVideos,
  stopAllReelPlayback,
  unlockVideosOnFirstTap
} from "./playback.js";
import {
  bindLikeButtons,
  formatLikeCount,
  isItemLikedByUser,
  renderPostLikeButton,
  renderReelLikeButton
} from "./likes.js";
import {
  bindFavoriteButtons,
  formatFavoriteCount,
  isItemFavoritedByUser,
  renderBookmarkSvg,
  renderPostFavoriteButton,
  renderReelFavoriteButton
} from "./favorites.js";
import {
  bindComments,
  formatCommentCount,
  renderCommentsPanel,
  renderPostCommentButton,
  renderReelCommentButton
} from "./comments.js";
import { filterComments } from "./commentfilters.js";
import {
  checkGatewayReachable,
  fetchWithTimeout,
  getGatewayUrl,
  getOfflineWatchState,
  recordOfflineVideoWatch,
  registerOfflineAppBoot,
  safeReadJson,
  safeWriteJson
} from "./platform.js";

const POSTS_KEY = "vezlivo_home_posts";
const VIDEOS_KEY = "vezlivo_short_videos";
const PROFILE_KEY = "vezlivo_profile";
const FOLLOWS_KEY = "vezlivo_followed_creators";
const OWNER_EMAIL = "greatgoodluckp@gmail.com";
const FEED_TABS = ["Following", "Community", "For You"];
const DEFAULT_TEXT_REEL_BG =
  "linear-gradient(155deg, #2563eb 0%, #0284c7 55%, #0f172a 100%)";

/** @type {any[]} */
let posts = [];
/** @type {any[]} */
let clips = [];
let activeTab = "For You";
let syncInFlight = null;
let offlineBootRegistered = false;
let isCurrentlyOnline = true;
let homeMountSeq = 0;
let activeHomeCleanup = null;
let lastWatchedClipId = null;
let lastWatchedClipTime = 0;
/** @type {Map<string, string>} */
let avatarMap = new Map();
/** @type {Map<string, { name?: string, handle?: string, email?: string }>} */
let identityMap = new Map();
/** @type {Set<string>} */
let knownAvatarHandles = new Set();
/** @type {Set<string>} */
let knownAvatarEmails = new Set();

function isRouteHomeSafe() {
  try {
    if (typeof isHomePageActive === "function") {
      return Boolean(isHomePageActive());
    }
  } catch (_) {}
  return !document.hidden;
}

function resolveGatewayUrl() {
  return getGatewayUrl(3000);
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cleanFeedCaption(val) {
  const text = String(val ?? "").trim();
  if (!text) return "";
  if (/^(reel|post)$/i.test(text)) return "";
  return text;
}

function normalizeHandle(handle) {
  const clean = String(handle || "").trim().toLowerCase();
  if (!clean) return "";
  return clean.startsWith("@") ? clean : `@${clean}`;
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function resolvePlayableMediaSrc(src) {
  const raw = String(src || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  if (raw.startsWith("/uploads/")) {
    return `${resolveGatewayUrl()}${raw}`;
  }
  return raw;
}

function resolveAvatarUrl(src) {
  const raw = String(src || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  if (raw.startsWith("/uploads/")) {
    return `${resolveGatewayUrl()}${raw}`;
  }
  return raw;
}

function isDummyPost(post) {
  return (
    !post ||
    (post.handle === "@pius" &&
      String(post.text || "").includes("Sovereign social media built from scratch"))
  );
}

function isDummyClip(clip) {
  if (!clip) return true;
  const handle = String(clip.handle || "").toLowerCase();
  const caption = String(clip.caption || "").toLowerCase();
  const author = String(clip.author || "").toLowerCase();
  return (
    (handle === "@rocky" && caption.includes("new clip #vezlivo")) ||
    (handle === "@vezlivo" && caption.includes("short film & clip showcase #vezlivo")) ||
    (author === "rocky" &&
      !clip.src &&
      clip.mediaType !== "text-reel" &&
      Number(clip.likes || 0) === 0 &&
      Number(clip.comments || 0) === 0)
  );
}

function loadPosts() {
  const raw = safeReadJson(POSTS_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((item) => !isDummyPost(item));
}

function loadClips() {
  const raw = safeReadJson(VIDEOS_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((item) => !isDummyClip(item));
}

function savePosts() {
  safeWriteJson(POSTS_KEY, posts);
}

function saveClips() {
  safeWriteJson(VIDEOS_KEY, clips);
}

function formatCompactCount(num) {
  const n = Number(num || 0);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function resetIdentityAndAvatarMaps() {
  avatarMap = new Map();
  identityMap = new Map();
  knownAvatarHandles = new Set();
  knownAvatarEmails = new Set();
}

function registerIdentityRecord(rec) {
  if (!rec || typeof rec !== "object") return;
  const name = String(rec.name || rec.author || "").trim();
  const handle = normalizeHandle(rec.handle);
  const email = normalizeEmail(rec.email);

  const existingByEmail = email ? identityMap.get(`email:${email}`) : null;
  const existingByHandle = handle ? identityMap.get(`handle:${handle}`) : null;
  const base = existingByEmail || existingByHandle || {};

  const merged = {
    name: name || base.name || "",
    handle: handle || base.handle || "",
    email: email || base.email || ""
  };

  if (email) {
    identityMap.set(`email:${email}`, merged);
    knownAvatarEmails.add(email);
  }
  if (handle) {
    identityMap.set(`handle:${handle}`, merged);
    knownAvatarHandles.add(handle);
  }
  if (merged.name) identityMap.set(`author:${merged.name.toLowerCase()}`, merged);

  const avatarSrc = resolveAvatarUrl(rec.avatar);
  if (avatarSrc) {
    if (handle) avatarMap.set(`handle:${handle}`, avatarSrc);
    if (merged.name) avatarMap.set(`author:${merged.name.toLowerCase()}`, avatarSrc);
    if (email) avatarMap.set(`email:${email}`, avatarSrc);
  } else {
    if (handle) avatarMap.delete(`handle:${handle}`);
    if (merged.name) avatarMap.delete(`author:${merged.name.toLowerCase()}`);
    if (email) avatarMap.delete(`email:${email}`);
  }
}

function rebuildAvatarMap() {
  resetIdentityAndAvatarMaps();
  const currentUser = getCurrentUser();
  const savedProfile = safeReadJson(PROFILE_KEY, null);

  registerIdentityRecord(savedProfile);
  registerIdentityRecord(currentUser);
}

function resolveIdentityProfile(item) {
  const emailKey = normalizeEmail(item?.email);
  if (emailKey && identityMap.has(`email:${emailKey}`)) {
    return identityMap.get(`email:${emailKey}`) || null;
  }

  const handleKey = normalizeHandle(item?.handle);
  if (handleKey && identityMap.has(`handle:${handleKey}`)) {
    return identityMap.get(`handle:${handleKey}`) || null;
  }

  const authorKey = String(item?.author || item?.name || "").trim().toLowerCase();
  if (authorKey && identityMap.has(`author:${authorKey}`)) {
    return identityMap.get(`author:${authorKey}`) || null;
  }

  return null;
}

function resolveDisplayAuthor(item, fallback = "Creator") {
  const profile = resolveIdentityProfile(item);
  const currentUser = getCurrentUser();
  const savedProfile = safeReadJson(PROFILE_KEY, null);

  const itemEmail = normalizeEmail(item?.email);
  const itemHandle = normalizeHandle(item?.handle);
  const itemAuthor = String(item?.author || item?.name || "").trim().toLowerCase();

  const activeEmail = normalizeEmail(currentUser?.email || savedProfile?.email);
  const activeHandle = normalizeHandle(currentUser?.handle || savedProfile?.handle);
  const activeName = String(currentUser?.name || savedProfile?.name || "").trim();

  if (
    (itemEmail && activeEmail && itemEmail === activeEmail) ||
    (itemHandle && activeHandle && itemHandle === activeHandle) ||
    (!itemEmail && !itemHandle && itemAuthor && activeName && itemAuthor === activeName.toLowerCase())
  ) {
    if (activeName) return activeName;
  }

  return String(profile?.name || item?.author || item?.name || fallback).trim() || fallback;
}

function resolveDisplayHandle(item, fallback = "@member") {
  const profile = resolveIdentityProfile(item);
  const currentUser = getCurrentUser();
  const savedProfile = safeReadJson(PROFILE_KEY, null);

  const itemEmail = normalizeEmail(item?.email);
  const itemHandle = normalizeHandle(item?.handle);
  const activeEmail = normalizeEmail(currentUser?.email || savedProfile?.email);
  const activeHandle = normalizeHandle(currentUser?.handle || savedProfile?.handle);

  if (itemEmail && activeEmail && itemEmail === activeEmail && activeHandle) {
    return activeHandle;
  }

  return normalizeHandle(profile?.handle || item?.handle) || fallback;
}

function resolveAvatarSrc(item) {
  const profile = resolveIdentityProfile(item);
  const handleKey = normalizeHandle(profile?.handle || item?.handle);
  const emailKey = normalizeEmail(profile?.email || item?.email);
  const authorKey = String(profile?.name || item?.author || item?.name || "")
    .trim()
    .toLowerCase();

  if (emailKey && avatarMap.has(`email:${emailKey}`)) {
    return resolveAvatarUrl(avatarMap.get(`email:${emailKey}`) || "");
  }
  if (handleKey && avatarMap.has(`handle:${handleKey}`)) {
    return resolveAvatarUrl(avatarMap.get(`handle:${handleKey}`) || "");
  }
  if (authorKey && avatarMap.has(`author:${authorKey}`)) {
    return resolveAvatarUrl(avatarMap.get(`author:${authorKey}`) || "");
  }

  const currentUser = getCurrentUser();
  const savedProfile = safeReadJson(PROFILE_KEY, null);
  const currentEmail = normalizeEmail(currentUser?.email || savedProfile?.email);
  const currentHandle = normalizeHandle(currentUser?.handle || savedProfile?.handle);
  const currentName = String(currentUser?.name || savedProfile?.name || "").trim().toLowerCase();

  if (
    (emailKey && currentEmail && emailKey === currentEmail) ||
    (handleKey && currentHandle && handleKey === currentHandle) ||
    (!emailKey && !handleKey && authorKey && currentName && authorKey === currentName)
  ) {
    return resolveAvatarUrl(currentUser?.avatar || savedProfile?.avatar || "");
  }

  if (
    (handleKey && knownAvatarHandles.has(handleKey)) ||
    (emailKey && knownAvatarEmails.has(emailKey))
  ) {
    return "";
  }

  return resolveAvatarUrl(item?.avatar || "");
}

function renderAvatarContent(item, fallbackName) {
  const resolvedName = resolveDisplayAuthor(item, fallbackName || "Avatar");
  const avatarSrc = resolveAvatarSrc(item);
  const initials = getInitials(resolvedName);
  if (avatarSrc) {
    return `<img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(resolvedName)}" style="width:100%;height:100%;object-fit:cover;border-radius:999px;display:block;" onerror="this.remove();this.parentElement.textContent='${escapeHtml(initials)}';" />`;
  }
  return escapeHtml(initials);
}

function resolveSoundOwnerAvatar(clip, allClips = clips) {
  const soundHandleKey = normalizeHandle(clip?.soundHandle);
  const soundAuthorKey = String(clip?.soundAuthor || "").trim().toLowerCase();

  if (soundHandleKey && avatarMap.has(`handle:${soundHandleKey}`)) {
    return resolveAvatarUrl(avatarMap.get(`handle:${soundHandleKey}`) || "");
  }
  if (soundAuthorKey && avatarMap.has(`author:${soundAuthorKey}`)) {
    return resolveAvatarUrl(avatarMap.get(`author:${soundAuthorKey}`) || "");
  }

  if (clip?.soundId && Array.isArray(allClips)) {
    const sourceClip = allClips.find((c) => String(c.id) === String(clip.soundId));
    if (sourceClip) {
      return resolveAvatarSrc(sourceClip);
    }
  }

  const clipHandleKey = normalizeHandle(clip?.handle);
  if (soundHandleKey && clipHandleKey && soundHandleKey !== clipHandleKey) {
    if (knownAvatarHandles.has(soundHandleKey)) {
      return "";
    }
    return resolveAvatarUrl(clip?.soundOwnerAvatar || clip?.soundAvatar || "");
  }

  return resolveAvatarSrc(clip);
}

function renderSoundDiscContent(clip, allClips = clips) {
  const soundOwnerSrc = resolveSoundOwnerAvatar(clip, allClips);
  if (soundOwnerSrc) {
    const label = clip?.soundAuthor || resolveDisplayAuthor(clip, "Sound owner");
    return `<img src="${escapeHtml(soundOwnerSrc)}" alt="${escapeHtml(label)}" style="width:100%;height:100%;object-fit:cover;border-radius:999px;display:block;" onerror="this.remove();this.parentElement.textContent='◉';" />`;
  }
  return "◉";
}

function captureCurrentVisibleReel() {
  const cards = Array.from(document.querySelectorAll("#home-feed-list .reel-card"));
  if (!cards.length) return;

  let bestCard = null;
  let bestDistance = Infinity;
  for (const card of cards) {
    const rect = card.getBoundingClientRect();
    if (rect.height <= 0) continue;
    const dist = Math.abs(rect.top);
    if (dist < bestDistance) {
      bestDistance = dist;
      bestCard = card;
    }
  }

  if (!bestCard) return;
  const clipId = bestCard.getAttribute("data-id");
  if (!clipId) return;

  const vid = /** @type {HTMLVideoElement | null} */ (bestCard.querySelector("video.reel-video-el"));
  lastWatchedClipId = clipId;
  lastWatchedClipTime = vid && Number.isFinite(vid.currentTime) ? vid.currentTime : 0;
}

export function stopAllHomeVideos() {
  captureCurrentVisibleReel();
  stopAllReelPlayback("video.reel-video-el", { unload: true });
  document.querySelectorAll("video, audio").forEach((mediaEl) => {
    try {
      const currentSrc = String(mediaEl.getAttribute("src") || "").trim();
      if (currentSrc) {
        mediaEl.setAttribute("data-vz-src", currentSrc);
      }
      mediaEl.dataset.vzKilled = "1";
      mediaEl.muted = true;
      mediaEl.volume = 0;
      if (!mediaEl.paused) {
        mediaEl.pause();
      }
      if (mediaEl.hasAttribute("src")) {
        mediaEl.removeAttribute("src");
        mediaEl.preload = "none";
        mediaEl.load();
      }
    } catch (_) {}
  });
}

function reviveVideoForHome(videoEl, fallbackSrc = "") {
  if (!videoEl) return "";
  delete videoEl.dataset.vzKilled;
  delete videoEl.dataset.vzPausedByUser;
  const restoredSrc =
    String(videoEl.getAttribute("data-vz-src") || "").trim() ||
    String(videoEl.getAttribute("src") || "").trim() ||
    String(fallbackSrc || "").trim();
  if (restoredSrc) {
    videoEl.setAttribute("data-vz-src", restoredSrc);
    videoEl.preload = "auto";
    if (String(videoEl.getAttribute("src") || "").trim() !== restoredSrc) {
      videoEl.setAttribute("src", restoredSrc);
      try {
        videoEl.load();
      } catch (_) {}
    } else if (videoEl.readyState === 0) {
      try {
        videoEl.load();
      } catch (_) {}
    }
  }
  return restoredSrc;
}

function renderSolidShareIcon() {
  return `
    <svg class="reel-rail-icon" width="32" height="32" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13 5l7 7-7 7v-4.2C7.6 14.8 4.4 16.5 2 20c.6-5.4 3.8-9.2 11-9.7V5z"></path>
    </svg>
  `;
}

function extractUploadFileName(src) {
  const raw = String(src || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  try {
    const pathname = raw.startsWith("http") ? new URL(raw).pathname : raw;
    if (!pathname.includes("/uploads/")) return "";
    const base = decodeURIComponent(pathname.split("/").pop()?.split("?")[0] || "");
    return base && base !== "." && base !== ".." ? base : "";
  } catch {
    const base = raw.split("/").pop()?.split("?")[0] || "";
    return base && base !== "." && base !== ".." ? base : "";
  }
}

function canUserDeleteItem(item, activeUser) {
  if (!item || !activeUser) return false;
  const userEmail = normalizeEmail(activeUser.email);
  const itemEmail = normalizeEmail(item.email);
  if (userEmail === OWNER_EMAIL) return true;
  if (userEmail && itemEmail && userEmail === itemEmail) return true;

  const userHandle = normalizeHandle(activeUser.handle);
  const itemHandle = normalizeHandle(item.handle);
  if (userHandle && itemHandle && userHandle === itemHandle) return true;

  const userName = String(activeUser.name || "").trim().toLowerCase();
  const itemAuthor = String(item.author || "").trim().toLowerCase();
  return Boolean(userName && itemAuthor && userName === itemAuthor);
}

function buildShareUrl(item) {
  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  const srcStr = String(item?.src || "").trim();
  if (!srcStr || srcStr.startsWith("blob:")) return baseUrl;
  if (srcStr.startsWith("http")) return srcStr;
  if (srcStr.startsWith("/uploads/")) return `${resolveGatewayUrl()}${srcStr}`;
  return baseUrl;
}

function openShareSheetModal({ item, kind, activeUser, onIncrementShare, onDeleteItem }) {
  stopAllHomeVideos();
  document.getElementById("vz-share-sheet-backdrop")?.remove();

  const shareText = String(
    cleanFeedCaption(item?.caption || item?.text) || "Check this out on Vezlivo!"
  ).trim();
  const shareUrl = buildShareUrl(item);
  const allowDelete = canUserDeleteItem(item, activeUser);
  const itemLabel = kind === "video" ? "video" : "post";

  const backdrop = document.createElement("div");
  backdrop.id = "vz-share-sheet-backdrop";
  backdrop.style.cssText =
    "position:fixed;inset:0;background:rgba(0,0,0,0.65);display:flex;align-items:flex-end;justify-content:center;z-index:9999;padding:12px;";

  backdrop.innerHTML = `
    <div style="width:100%;max-width:440px;background:#141821;color:#f9fafb;border:1px solid rgba(255,255,255,0.12);border-radius:18px;padding:16px;box-shadow:0 16px 40px rgba(0,0,0,0.45);">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
        <div style="font-weight:700;font-size:16px;">Share ${kind === "video" ? "Video" : "Post"}</div>
        <button type="button" id="vz-share-close" style="background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:999px;width:30px;height:30px;font-size:16px;cursor:pointer;">✕</button>
      </div>

      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;">
        <button type="button" id="vz-share-whatsapp" style="background:#16a34a;color:#fff;border:none;border-radius:12px;padding:12px 8px;font-weight:700;font-size:13px;cursor:pointer;">WhatsApp</button>
        <button type="button" id="vz-share-facebook" style="background:#2563eb;color:#fff;border:none;border-radius:12px;padding:12px 8px;font-weight:700;font-size:13px;cursor:pointer;">Facebook</button>
        <button type="button" id="vz-share-friends" style="background:#374151;color:#fff;border:none;border-radius:12px;padding:12px 8px;font-weight:700;font-size:13px;cursor:pointer;">Friends</button>
      </div>

      <button type="button" id="vz-share-copy" style="width:100%;background:rgba(255,255,255,0.08);color:#f9fafb;border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:11px 12px;font-weight:600;font-size:14px;cursor:pointer;margin-bottom:10px;">
        Copy Link
      </button>

      ${
        allowDelete
          ? `<button type="button" id="vz-share-delete-btn" style="width:100%;background:#dc2626;color:#fff;border:none;border-radius:12px;padding:11px 12px;font-weight:700;font-size:14px;cursor:pointer;margin-bottom:10px;">
               Delete ${kind === "video" ? "Video" : "Post"}
             </button>
             <div id="vz-delete-confirm-box" style="display:none;background:rgba(220,38,38,0.12);border:1px solid rgba(248,113,113,0.45);border-radius:12px;padding:12px;margin-bottom:10px;">
               <div style="font-size:14px;font-weight:600;color:#fecaca;margin-bottom:10px;">Are you sure you want to delete this ${itemLabel}?</div>
               <div style="display:flex;gap:8px;">
                 <button type="button" id="vz-delete-cancel-btn" style="flex:1;background:#374151;color:#fff;border:none;border-radius:10px;padding:9px 10px;font-weight:600;font-size:13px;cursor:pointer;">Cancel</button>
                 <button type="button" id="vz-delete-confirm-btn" style="flex:1;background:#dc2626;color:#fff;border:none;border-radius:10px;padding:9px 10px;font-weight:700;font-size:13px;cursor:pointer;">Confirm Delete</button>
               </div>
             </div>`
          : ""
      }

      <div id="vz-share-status" style="min-height:18px;font-size:13px;color:#93c5fd;text-align:center;"></div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const statusEl = backdrop.querySelector("#vz-share-status");
  let closeTimer = null;
  const closeSheet = () => {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    backdrop.remove();
  };

  backdrop.querySelector("#vz-share-close")?.addEventListener("click", closeSheet);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeSheet();
  });

  backdrop.querySelector("#vz-share-whatsapp")?.addEventListener("click", () => {
    onIncrementShare();
    const waUrl = `https://wa.me/?text=${encodeURIComponent(`${shareText} ${shareUrl}`.trim())}`;
    window.open(waUrl, "_blank", "noopener,noreferrer");
    if (statusEl) statusEl.textContent = "Opened WhatsApp share.";
  });

  backdrop.querySelector("#vz-share-facebook")?.addEventListener("click", () => {
    onIncrementShare();
    const fbUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}&quote=${encodeURIComponent(shareText)}`;
    window.open(fbUrl, "_blank", "noopener,noreferrer");
    if (statusEl) statusEl.textContent = "Opened Facebook share.";
  });

  backdrop.querySelector("#vz-share-friends")?.addEventListener("click", async () => {
    onIncrementShare();
    if (navigator.share) {
      try {
        await navigator.share({ title: "Vezlivo", text: shareText, url: shareUrl });
      } catch (_) {}
    }
    if (statusEl) statusEl.textContent = "Shared with your friends on Vezlivo!";
    closeTimer = setTimeout(closeSheet, 700);
  });

  backdrop.querySelector("#vz-share-copy")?.addEventListener("click", async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      }
      if (statusEl) statusEl.textContent = "Link copied!";
    } catch (_) {
      if (statusEl) statusEl.textContent = shareUrl;
    }
  });

  const deleteBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-share-delete-btn"));
  const confirmBox = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-delete-confirm-box"));
  const cancelDeleteBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-delete-cancel-btn"));
  const confirmDeleteBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-delete-confirm-btn"));

  if (deleteBtn && confirmBox) {
    deleteBtn.addEventListener("click", () => {
      deleteBtn.style.display = "none";
      confirmBox.style.display = "block";
    });
  }

  if (cancelDeleteBtn && deleteBtn && confirmBox) {
    cancelDeleteBtn.addEventListener("click", () => {
      confirmBox.style.display = "none";
      deleteBtn.style.display = "block";
    });
  }

  if (confirmDeleteBtn && typeof onDeleteItem === "function") {
    confirmDeleteBtn.addEventListener("click", async () => {
      confirmDeleteBtn.disabled = true;
      if (cancelDeleteBtn) cancelDeleteBtn.disabled = true;
      confirmDeleteBtn.textContent = "Deleting...";
      try {
        await onDeleteItem();
        closeSheet();
      } catch (err) {
        confirmDeleteBtn.disabled = false;
        if (cancelDeleteBtn) cancelDeleteBtn.disabled = false;
        confirmDeleteBtn.textContent = "Confirm Delete";
        if (statusEl) {
          statusEl.style.color = "#fca5a5";
          statusEl.textContent =
            err instanceof Error ? err.message : `Could not delete ${itemLabel}.`;
        }
      }
    });
  }
}

function mergeById(localList, remoteList, { pruneMissingUploads = false } = {}) {
  const remoteUploadFiles = new Set();
  for (const rItem of remoteList) {
    const fName = extractUploadFileName(rItem?.src);
    if (fName) remoteUploadFiles.add(fName);
  }

  const map = new Map();
  for (const item of remoteList) {
    if (item && item.id != null) {
      map.set(String(item.id), {
        ...item,
        avatar: String(item.avatar || "").trim(),
        soundOwnerAvatar: String(item.soundOwnerAvatar || "").trim()
      });
    }
  }

  for (const item of localList) {
    if (!item || item.id == null) continue;
    const existing = map.get(String(item.id));
    if (!existing) {
      const localUploadFile = extractUploadFileName(item.src);
      if (pruneMissingUploads && localUploadFile && !remoteUploadFiles.has(localUploadFile)) {
        continue;
      }
      const cleanLocalSrc = String(item.src || "").startsWith("blob:") ? "" : item.src || "";
      map.set(String(item.id), { ...item, src: cleanLocalSrc });
    } else {
      const cleanExistingSrc =
        existing.src && !String(existing.src).startsWith("blob:") ? existing.src : "";
      const cleanItemSrc = item.src && !String(item.src).startsWith("blob:") ? item.src : "";
      const mergedLikedBy = Array.from(
        new Set([
          ...(Array.isArray(existing.likedBy) ? existing.likedBy : []),
          ...(Array.isArray(item.likedBy) ? item.likedBy : [])
        ])
      );
      map.set(String(item.id), {
        ...item,
        ...existing,
        avatar: existing.avatar || "",
        mediaType: existing.mediaType || item.mediaType || "",
        bgStyle: existing.bgStyle || item.bgStyle || "",
        soundId: existing.soundId || item.soundId || null,
        soundTitle: existing.soundTitle || item.soundTitle || "",
        soundAuthor: existing.soundAuthor || item.soundAuthor || "",
        soundHandle: existing.soundHandle || item.soundHandle || "",
        soundOwnerAvatar: existing.soundOwnerAvatar || "",
        src: cleanExistingSrc || cleanItemSrc || "",
        likedBy: mergedLikedBy,
        likes: mergedLikedBy.length > 0 ? mergedLikedBy.length : (existing.likes ?? item.likes ?? 0),
        liked: Boolean(existing.liked ?? item.liked),
        favorited: existing.favorited ?? item.favorited,
        favorites: existing.favorites ?? item.favorites,
        shares: existing.shares ?? item.shares,
        commentsList:
          Array.isArray(existing.commentsList) && existing.commentsList.length
            ? existing.commentsList
            : item.commentsList || []
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
}

async function syncFromGateway(feedEl, currentQuery = "", isStillActive = () => true, onRenderReady = null) {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async () => {
    try {
      const reachable = await checkGatewayReachable({ timeoutMs: 2200 });
      isCurrentlyOnline = reachable;
      if (!reachable || !isStillActive()) {
        return;
      }

      let changed = false;
      const gatewayUrl = resolveGatewayUrl();
      const prevAvatarSnapshot = JSON.stringify(Array.from(avatarMap.entries()));
      const prevIdentitySnapshot = JSON.stringify(Array.from(identityMap.entries()));
      const currentUser = getCurrentUser();

      const profilePromise =
        currentUser && (currentUser.email || currentUser.handle)
          ? fetchRemoteProfile({ email: currentUser.email, handle: currentUser.handle }).catch(
              () => null
            )
          : Promise.resolve(null);

      const [postsRes, clipsRes, avatarsRes, remoteUser] = await Promise.all([
        fetchWithTimeout(`${gatewayUrl}/database`, { cache: "no-store" }, 3500).catch(() => null),
        fetchWithTimeout(`${gatewayUrl}/video`, { cache: "no-store" }, 3500).catch(() => null),
        fetchWithTimeout(`${gatewayUrl}/identity/avatars`, { cache: "no-store" }, 3000).catch(() => null),
        profilePromise
      ]);

      resetIdentityAndAvatarMaps();
      const savedProfile = safeReadJson(PROFILE_KEY, null);
      registerIdentityRecord(savedProfile);
      registerIdentityRecord(currentUser);

      if (avatarsRes?.ok) {
        const avatarData = await avatarsRes.json().catch(() => null);
        if (Array.isArray(avatarData?.avatars)) {
          for (const entry of avatarData.avatars) {
            registerIdentityRecord(entry);
          }
        }
      }

      if (remoteUser) {
        registerIdentityRecord(remoteUser);
      }

      if (
        JSON.stringify(Array.from(avatarMap.entries())) !== prevAvatarSnapshot ||
        JSON.stringify(Array.from(identityMap.entries())) !== prevIdentitySnapshot
      ) {
        changed = true;
      }

      if (postsRes?.ok) {
        const data = await postsRes.json();
        if (Array.isArray(data?.posts)) {
          const cleanRemotePosts = data.posts.filter((p) => !isDummyPost(p));
          const nextPosts = mergeById(posts, cleanRemotePosts);
          if (JSON.stringify(nextPosts) !== JSON.stringify(posts)) {
            posts = nextPosts;
            savePosts();
            changed = true;
          }
        }
      }

      if (clipsRes?.ok) {
        const data = await clipsRes.json();
        if (Array.isArray(data?.clips)) {
          const cleanRemoteClips = data.clips.filter((c) => !isDummyClip(c));
          const nextClips = mergeById(clips, cleanRemoteClips, { pruneMissingUploads: true });
          if (JSON.stringify(nextClips) !== JSON.stringify(clips)) {
            clips = nextClips;
            saveClips();
            changed = true;
          }
        }
      }

      if (changed && feedEl && feedEl.isConnected && isStillActive()) {
        renderHomeExperience(feedEl, currentQuery, isStillActive, onRenderReady);
      }
    } catch (_) {}
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}

function updateCardDomInPlace(listEl, kind, id, item) {
  if (!listEl || !item) return;
  const card = listEl.querySelector(`article[data-kind="${kind}"][data-id="${id}"]`);
  if (!card) return;

  const activeUser = getCurrentUser();
  const isLiked = isItemLikedByUser(item, activeUser);
  const cleanComments = filterComments(item.commentsList);
  const isFav = isItemFavoritedByUser(item, activeUser);
  const favCount = Number(item.favorites ?? (isFav ? 1 : 0));

  const likeBtn = card.querySelector(".like-btn");
  if (likeBtn) {
    likeBtn.classList.toggle("liked", isLiked);
    likeBtn.setAttribute("aria-pressed", String(isLiked));
    const likeCountEl = likeBtn.querySelector(".reel-rail-count");
    if (likeCountEl) {
      likeCountEl.textContent = formatLikeCount(item.likes);
    } else if (kind === "post") {
      likeBtn.textContent = `♥ ${isLiked ? "Liked" : "Like"}`;
    }
  }

  const favBtn = card.querySelector(".favorite-btn");
  if (favBtn) {
    favBtn.classList.toggle("favorited", isFav);
    favBtn.setAttribute("aria-pressed", String(isFav));
    const favCountEl = favBtn.querySelector(".reel-rail-count");
    if (favCountEl) {
      favCountEl.textContent = formatFavoriteCount(favCount);
      const existingIcon = favBtn.querySelector("svg.reel-rail-icon");
      if (existingIcon) {
        existingIcon.outerHTML = renderBookmarkSvg(isFav, 32, "reel-rail-icon");
      }
    } else if (kind === "post") {
      favBtn.innerHTML = `${renderBookmarkSvg(isFav, 16)} <span>${isFav ? "Favorited" : "Favorite"}</span>`;
    }
  }

  const commentCountEl = card.querySelector(".comment-toggle-btn .reel-rail-count");
  if (commentCountEl) {
    commentCountEl.textContent = formatCommentCount(cleanComments.length);
  }

  const panel = card.querySelector(`#home-comments-${kind}-${id}`);
  if (panel) {
    const titleEl = panel.querySelector(".comments-sheet-title");
    if (titleEl) {
      titleEl.textContent = `Comments ${formatCommentCount(cleanComments.length)}`;
    }
    const listContainer = panel.querySelector(".comments-list");
    if (listContainer) {
      listContainer.innerHTML = cleanComments.length
        ? cleanComments
            .map(
              (c) => `
            <div class="vz-comment-row comment-item">
              <div class="vz-comment-avatar">${escapeHtml(String(c.author || "V").trim().charAt(0).toUpperCase() || "V")}</div>
              <div class="vz-comment-body">
                <div class="vz-comment-user">${escapeHtml(c.author || "Member")}</div>
                <div class="vz-comment-text">${escapeHtml(c.text || "")}</div>
              </div>
            </div>
          `
            )
            .join("")
        : `<div class="vz-comments-empty post-meta">No comments yet.</div>`;
    }
  }

  const shareCountEl = card.querySelector(".share-btn .reel-rail-count");
  if (shareCountEl) {
    shareCountEl.textContent = formatCompactCount(item.shares || 0);
  }

  if (kind === "post") {
    const statsSpans = card.querySelectorAll(".post-stats span");
    if (statsSpans[0]) statsSpans[0].textContent = `${formatLikeCount(item.likes)} Likes`;
    if (statsSpans[1]) statsSpans[1].textContent = `${formatCommentCount(cleanComments.length)} Comments`;
    if (statsSpans[2]) statsSpans[2].textContent = `${Number(item.shares || 0)} Shares`;
  }
}

function renderOfflineQuotaWall(reason = "") {
  const subtitle =
    reason === "watched_only_mode"
      ? "You have reopened the app multiple times offline. Turn on data to watch recent videos."
      : "No internet connection. Turn on data to keep watching more videos.";

  return `
    <div class="vz-offline-wall" style="min-height:360px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:28px 18px;text-align:center;color:#f9fafb;background:#090d16;border-radius:16px;margin:12px 0;">
      <div class="vz-spinner" style="width:36px;height:36px;border:3.5px solid rgba(255,255,255,0.18);border-top-color:#38bdf8;border-radius:50%;animation:vzSpin 0.85s linear infinite;"></div>
      <div style="font-weight:700;font-size:16px;">No internet</div>
      <div style="font-size:13px;color:#9ca3af;max-width:280px;line-height:1.45;">${escapeHtml(subtitle)}</div>
      <button type="button" id="vz-retry-connection-btn" class="primary-btn" style="margin-top:4px;">Retry Connection</button>
    </div>
    <style>@keyframes vzSpin { to { transform: rotate(360deg); } }</style>
  `;
}

function getFollowedHandleSet() {
  const raw = safeReadJson(FOLLOWS_KEY, []);
  if (!Array.isArray(raw)) return new Set();
  return new Set(raw.map((entry) => normalizeHandle(entry)).filter(Boolean));
}

function applyTabOrderingAndFilter(items, tab) {
  const sortedByRecency = [...items].sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
  if (tab === "Following") {
    const followed = getFollowedHandleSet();
    if (!followed.size) return sortedByRecency;
    const matched = sortedByRecency.filter((item) =>
      followed.has(normalizeHandle(item?.handle))
    );
    return matched.length ? matched : sortedByRecency;
  }
  if (tab === "Community") {
    return [...sortedByRecency].sort((a, b) => {
      const scoreA =
        Number(a?.likes || 0) +
        (Array.isArray(a?.commentsList) ? a.commentsList.length : 0) * 2 +
        Number(a?.shares || 0) * 2;
      const scoreB =
        Number(b?.likes || 0) +
        (Array.isArray(b?.commentsList) ? b.commentsList.length : 0) * 2 +
        Number(b?.shares || 0) * 2;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return Number(b?.id || 0) - Number(a?.id || 0);
    });
  }
  return sortedByRecency;
}

export function mountHome(container) {
  if (!container) return;

  if (typeof activeHomeCleanup === "function") {
    activeHomeCleanup();
    activeHomeCleanup = null;
  }

  const mySeq = ++homeMountSeq;
  let unmounted = false;

  const isHomeStillActive = () =>
    !unmounted &&
    mySeq === homeMountSeq &&
    isRouteHomeSafe() &&
    container.isConnected &&
    Boolean(container.querySelector("#home-feed-list")) &&
    !container.classList.contains("hidden") &&
    getComputedStyle(container).display !== "none";

  stopAllHomeVideos();
  rebuildAvatarMap();
  posts = loadPosts();
  clips = loadClips();

  container.innerHTML = `
    <div class="home-top-bar">
      <div class="home-feed-tabs" role="tablist" aria-label="Feed channels">
        ${FEED_TABS.map(
          (tab) => `
          <button
            type="button"
            class="home-feed-tab ${activeTab === tab ? "active" : ""}"
            data-tab="${escapeHtml(tab)}"
          >
            ${escapeHtml(tab)}
          </button>
        `
        ).join("")}
      </div>
      <button type="button" id="home-search-icon-btn" class="home-search-btn" aria-label="Search">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
      </button>
    </div>

    <div id="home-search-box" class="search-row home-search-drawer hidden">
      <input type="text" id="home-search-input" placeholder="Search videos, creators, topics..." />
      <button type="button" id="home-search-clear-btn" class="secondary-btn">Clear</button>
      <button type="button" id="home-search-cancel-btn" class="secondary-btn">Cancel</button>
    </div>

    <section id="home-feed-list" class="home-unified-feed"></section>
  `;

  const searchIconBtn = /** @type {HTMLButtonElement | null} */ (
    container.querySelector("#home-search-icon-btn")
  );
  const searchBox = /** @type {HTMLElement | null} */ (container.querySelector("#home-search-box"));
  const searchInput = /** @type {HTMLInputElement | null} */ (
    container.querySelector("#home-search-input")
  );
  const searchClearBtn = /** @type {HTMLButtonElement | null} */ (
    container.querySelector("#home-search-clear-btn")
  );
  const searchCancelBtn = /** @type {HTMLButtonElement | null} */ (
    container.querySelector("#home-search-cancel-btn")
  );
  const feedEl = /** @type {HTMLElement | null} */ (container.querySelector("#home-feed-list"));

  let stopFeedObservers = null;
  const setObservers = (fn) => {
    if (typeof stopFeedObservers === "function" && stopFeedObservers !== fn) {
      stopFeedObservers();
    }
    stopFeedObservers = fn;
  };

  const reattachHomeReelObservers = () => {
    if (!feedEl || !isHomeStillActive()) return;
    if (typeof stopFeedObservers === "function") {
      stopFeedObservers();
      stopFeedObservers = null;
    }
    const reelCards = Array.from(feedEl.querySelectorAll(".reel-card"));
    reelCards.forEach((cardEl) => {
      const clipId = cardEl.getAttribute("data-id") || "";
      const matchedClip = clips.find((c) => String(c.id) === String(clipId));
      const videoEl = /** @type {HTMLVideoElement | null} */ (
        cardEl.querySelector("video.reel-video-el")
      );
      if (videoEl) {
        reviveVideoForHome(videoEl, resolvePlayableMediaSrc(matchedClip?.src || ""));
      }
    });
    const detachObserver = observeReelVideos(reelCards, "video.reel-video-el", isHomeStillActive);
    const detachUnlock = unlockVideosOnFirstTap(feedEl, "video.reel-video-el", isHomeStillActive);
    setObservers(() => {
      if (typeof detachUnlock === "function") detachUnlock();
      if (typeof detachObserver === "function") detachObserver();
    });
  };

  if (!offlineBootRegistered) {
    offlineBootRegistered = true;
    checkGatewayReachable({ force: true, timeoutMs: 2000 }).then((online) => {
      isCurrentlyOnline = online;
      if (!online && isHomeStillActive()) {
        registerOfflineAppBoot();
        renderHomeExperience(feedEl, searchInput?.value || "", isHomeStillActive, setObservers);
      }
    });
  }

  const onProfileUpdated = () => {
    if (!isRouteHomeSafe() || !isHomeStillActive()) {
      stopAllHomeVideos();
      return;
    }
    rebuildAvatarMap();
    renderHomeExperience(feedEl, searchInput?.value || "", isHomeStillActive, setObservers);
  };
  window.addEventListener("vezlivo:profile-updated", onProfileUpdated);

  const onAccountHydrated = () => {
    if (!isRouteHomeSafe() || !isHomeStillActive()) {
      stopAllHomeVideos();
      return;
    }
    const prevClipsJson = JSON.stringify(clips);
    const prevPostsJson = JSON.stringify(posts);
    rebuildAvatarMap();
    posts = loadPosts();
    clips = loadClips();
    if (JSON.stringify(clips) !== prevClipsJson || JSON.stringify(posts) !== prevPostsJson) {
      renderHomeExperience(feedEl, searchInput?.value || "", isHomeStillActive, setObservers);
    }
  };
  window.addEventListener("vezlivo:account-hydrated", onAccountHydrated);

  const onCreateClosed = () => {
    if (!isRouteHomeSafe() || !isHomeStillActive()) return;
    posts = loadPosts();
    clips = loadClips();
    reattachHomeReelObservers();
  };
  window.addEventListener("vezlivo:create-closed", onCreateClosed);

  const visibilityObserver = new MutationObserver(() => {
    if (!isHomeStillActive()) {
      stopAllHomeVideos();
    }
  });
  visibilityObserver.observe(container, {
    attributes: true,
    attributeFilter: ["class", "style", "hidden"]
  });

  const navStopBindings = [];
  document.querySelectorAll(".bottom-nav .nav-btn, #main-nav .nav-btn").forEach((navBtn) => {
    const navId = String(navBtn.id || "");
    const navPage = String(navBtn.getAttribute("data-page") || "").toLowerCase();
    const navLabel = String(navBtn.textContent || "").trim().toLowerCase();
    const isHomeTab = navPage === "home" || navId.includes("home") || navLabel === "home";
    if (!isHomeTab) {
      const stopHandler = () => {
        if (typeof stopFeedObservers === "function") {
          stopFeedObservers();
          stopFeedObservers = null;
        }
        stopAllHomeVideos();
      };
      navBtn.addEventListener("click", stopHandler);
      navStopBindings.push([navBtn, stopHandler]);
    }
  });

  activeHomeCleanup = () => {
    unmounted = true;
    if (typeof stopFeedObservers === "function") {
      stopFeedObservers();
      stopFeedObservers = null;
    }
    stopAllHomeVideos();
    window.removeEventListener("vezlivo:profile-updated", onProfileUpdated);
    window.removeEventListener("vezlivo:account-hydrated", onAccountHydrated);
    window.removeEventListener("vezlivo:create-closed", onCreateClosed);
    visibilityObserver.disconnect();
    navStopBindings.forEach(([btn, fn]) => btn.removeEventListener("click", fn));
  };

  container.querySelectorAll(".home-feed-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      if (typeof stopFeedObservers === "function") {
        stopFeedObservers();
        stopFeedObservers = null;
      }
      stopAllHomeVideos();
      activeTab = tabBtn.getAttribute("data-tab") || "For You";
      container.querySelectorAll(".home-feed-tab").forEach((b) => {
        b.classList.toggle("active", b === tabBtn);
      });
      renderHomeExperience(feedEl, searchInput?.value || "", isHomeStillActive, setObservers);
    });
  });

  const triggerCreate = async (initialSound = null) => {
    if (typeof stopFeedObservers === "function") {
      stopFeedObservers();
      stopFeedObservers = null;
    }
    stopAllHomeVideos();
    const user = await requireUserAccess();
    if (!user) {
      reattachHomeReelObservers();
      return;
    }
    await openCreateModal({
      initialSound,
      onCreated: () => {
        if (!isHomeStillActive()) return;
        rebuildAvatarMap();
        posts = loadPosts();
        clips = loadClips();
        renderHomeExperience(feedEl, searchInput?.value || "", isHomeStillActive, setObservers);
      }
    });
    if (isHomeStillActive()) {
      reattachHomeReelObservers();
    }
  };

  /** @type {any} */ (window).openVezlivoCreateModal = triggerCreate;

  const bottomCreateBtn = /** @type {HTMLButtonElement | null} */ (
    document.querySelector("#nav-create-btn")
  );
  if (bottomCreateBtn) {
    bottomCreateBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof stopFeedObservers === "function") {
        stopFeedObservers();
        stopFeedObservers = null;
      }
      stopAllHomeVideos();
      triggerCreate();
    };
  }

  searchIconBtn?.addEventListener("click", () => {
    searchBox?.classList.toggle("hidden");
    if (searchBox && !searchBox.classList.contains("hidden")) {
      searchInput?.focus();
    }
  });

  searchClearBtn?.addEventListener("click", () => {
    if (searchInput) searchInput.value = "";
    renderHomeExperience(feedEl, "", isHomeStillActive, setObservers);
  });

  searchCancelBtn?.addEventListener("click", () => {
    if (searchInput) searchInput.value = "";
    searchBox?.classList.add("hidden");
    renderHomeExperience(feedEl, "", isHomeStillActive, setObservers);
  });

  searchInput?.addEventListener("input", () => {
    renderHomeExperience(feedEl, searchInput.value, isHomeStillActive, setObservers);
  });

  renderHomeExperience(feedEl, "", isHomeStillActive, setObservers);
  syncFromGateway(feedEl, "", isHomeStillActive, setObservers);
}

function renderHomeExperience(
  listEl,
  query = "",
  isHomeStillActive = () => true,
  onObserversReady = null
) {
  if (!listEl) return;

  if (!isRouteHomeSafe() || !isHomeStillActive()) {
    stopAllHomeVideos();
    return;
  }

  if (typeof onObserversReady === "function") {
    onObserversReady(null);
  }

  listEl.querySelectorAll("video, audio").forEach((mediaEl) => {
    try {
      mediaEl.muted = true;
      mediaEl.volume = 0;
      if (!mediaEl.paused) mediaEl.pause();
    } catch (_) {}
  });

  rebuildAvatarMap();

  const q = String(query || "").trim().toLowerCase();

  const matchesSearch = (item, isVideo) => {
    if (!q) return true;
    const body = cleanFeedCaption(isVideo ? item.caption : item.text).toLowerCase();
    const author = resolveDisplayAuthor(item, "").toLowerCase();
    const rawAuthor = String(item.author || "").toLowerCase();
    const handle = resolveDisplayHandle(item, "").toLowerCase();
    const rawHandle = String(item.handle || "").toLowerCase();
    const cat = String(item.category || "").toLowerCase();
    const sound = String(item.soundTitle || "").toLowerCase();
    return (
      body.includes(q) ||
      author.includes(q) ||
      rawAuthor.includes(q) ||
      handle.includes(q) ||
      rawHandle.includes(q) ||
      cat.includes(q) ||
      sound.includes(q)
    );
  };

  let orderedClips = applyTabOrderingAndFilter(
    clips.filter((c) => matchesSearch(c, true)),
    activeTab
  );

  let hitOfflineLimit = false;
  let offlineWallReason = "";

  if (!isCurrentlyOnline) {
    const quotaState = getOfflineWatchState();
    const watchedSet = new Set(quotaState.allWatchedIds);

    if (quotaState.reopenCount >= 2) {
      orderedClips = orderedClips.filter((c) => watchedSet.has(String(c.id)));
      if (!orderedClips.length) {
        hitOfflineLimit = true;
        offlineWallReason = "watched_only_mode";
      }
    } else {
      const cap = quotaState.reopenCount === 0 ? 7 : 3;
      if (orderedClips.length > cap) {
        orderedClips = orderedClips.slice(0, cap);
      }
    }
  }

  const standalonePosts = isCurrentlyOnline
    ? applyTabOrderingAndFilter(
        posts.filter((p) => p.mediaType !== "text-reel" && matchesSearch(p, false)),
        activeTab
      )
    : [];

  if (!orderedClips.length && !standalonePosts.length) {
    listEl.innerHTML = hitOfflineLimit
      ? renderOfflineQuotaWall(offlineWallReason)
      : `<div class="empty-state">${
          isCurrentlyOnline
            ? "No videos or posts yet. Tap + to create one."
            : "No offline videos available yet. Turn on data to load clips."
        }</div>`;
    listEl.querySelector("#vz-retry-connection-btn")?.addEventListener("click", async () => {
      const ok = await checkGatewayReachable({ force: true, timeoutMs: 2500 });
      isCurrentlyOnline = ok;
      renderHomeExperience(listEl, query, isHomeStillActive, onObserversReady);
      if (ok) syncFromGateway(listEl, query, isHomeStillActive, onObserversReady);
    });
    return;
  }

  const videoCardsHtml = orderedClips
    .map((clip, idx) => {
      const comments = filterComments(clip.commentsList);
      const shareCount = Number(clip.shares || 0);
      const captionText = cleanFeedCaption(clip.caption || clip.text);
      const isTextReel = clip.mediaType === "text-reel";
      const bgStyle = clip.bgStyle || DEFAULT_TEXT_REEL_BG;
      const displayAuthor = resolveDisplayAuthor(clip, "Creator");
      const clipWithCleanComments = { ...clip, commentsList: comments };
      const preloadMode = idx <= 1 ? "auto" : "metadata";
      const playableSrc = resolvePlayableMediaSrc(clip.src);

      const stageMediaHtml = playableSrc
        ? `<video
             class="reel-video-el"
             src="${escapeHtml(playableSrc)}"
             data-vz-src="${escapeHtml(playableSrc)}"
             playsinline
             muted
             loop
             preload="${preloadMode}"
           ></video>`
        : isTextReel
          ? `<div class="reel-fallback" style="background:${escapeHtml(bgStyle)};">
               <span class="clip-badge">TEXT REEL</span>
               ${captionText ? `<p style="font-size:24px;font-weight:800;line-height:1.35;max-width:90%;text-shadow:0 2px 12px rgba(0,0,0,0.45);">${escapeHtml(captionText)}</p>` : ""}
             </div>`
          : `<div class="reel-fallback">
               <span class="clip-badge">${escapeHtml(String(clip.category || "REEL").toUpperCase())}</span>
               ${captionText ? `<p>${escapeHtml(captionText)}</p>` : ""}
             </div>`;

      return `
        <article class="reel-card" data-id="${escapeHtml(clip.id)}" data-kind="video" data-reel-index="${idx}">
          ${stageMediaHtml}

          <div class="reel-gesture-layer" title="Tap to pause/controls • Hold to fast forward"></div>

          <div class="reel-top-status">
            <span class="reel-ff-badge hidden">⏩ 2.5x</span>
          </div>

          <div class="reel-center-transport hidden">
            <button type="button" class="reel-circle-step reel-rew-10-btn" aria-label="Rewind 10 seconds">↺ 10s</button>
            <button type="button" class="reel-circle-play reel-play-btn" aria-label="Play or pause">▶</button>
            <button type="button" class="reel-circle-step reel-ff-10-btn" aria-label="Fast forward 10 seconds">10s ↻</button>
          </div>

          <div class="reel-right-rail">
            <div class="reel-avatar-wrap">
              <div class="reel-avatar" style="overflow:hidden;">${renderAvatarContent(clip, displayAuthor)}</div>
              <span class="reel-follow-plus">+</span>
            </div>

            ${renderReelLikeButton(clipWithCleanComments)}
            ${renderReelCommentButton(clipWithCleanComments)}
            ${renderReelFavoriteButton(clipWithCleanComments)}

            <button type="button" class="reel-rail-btn share-btn" data-id="${escapeHtml(clip.id)}" data-kind="video" aria-label="Share">
              ${renderSolidShareIcon()}
              <span class="reel-rail-count">${formatCompactCount(shareCount)}</span>
            </button>

            <div class="vz-disc-stage">
              <div class="reel-disc" style="overflow:hidden;" aria-hidden="true">${renderSoundDiscContent(clip, orderedClips)}</div>
            </div>
          </div>

          <div class="reel-bottom-overlay">
            <div class="reel-author-row">
              <span class="reel-author">${escapeHtml(displayAuthor)}</span>
              <span class="verified-badge">✓</span>
            </div>
            ${captionText ? `<p class="reel-caption">${escapeHtml(captionText)}</p>` : ""}

            <div class="reel-bottom-scrubber hidden">
              <span class="reel-time-pill">0:00 / 0:00</span>
              <input type="range" class="reel-seek-input" min="0" max="100" step="0.1" value="0" aria-label="Seek video" />
            </div>

            ${renderCommentsPanel(clipWithCleanComments, "video", { isReel: true })}
          </div>
        </article>
      `;
    })
    .join("");

  const offlineWallHtml = !isCurrentlyOnline
    ? renderOfflineQuotaWall(
        getOfflineWatchState().reopenCount >= 2 ? "watched_only_mode" : "offline_quota_cap"
      )
    : "";

  const postCardsHtml = standalonePosts
    .map((item) => {
      const comments = filterComments(item.commentsList);
      const shareCount = Number(item.shares || 0);
      const displayAuthor = resolveDisplayAuthor(item, "Member");
      const postBodyText = cleanFeedCaption(item.text);
      const postWithCleanComments = { ...item, commentsList: comments };

      return `
        <article class="post-card" data-id="${escapeHtml(item.id)}" data-kind="post">
          <div class="post-header">
            <div class="post-user">
              <div class="avatar-circle" style="overflow:hidden;">${renderAvatarContent(item, displayAuthor)}</div>
              <div>
                <div class="post-author">${escapeHtml(displayAuthor)} <span class="verified-badge">✓</span></div>
                ${item.time ? `<div class="post-meta">${escapeHtml(item.time)}</div>` : ""}
              </div>
            </div>
            <span class="post-more">•••</span>
          </div>

          ${postBodyText ? `<p class="post-body">${escapeHtml(postBodyText)}</p>` : ""}

          <div class="post-stats">
            <span>${formatLikeCount(item.likes)} Likes</span>
            <span>${formatCommentCount(comments.length)} Comments</span>
            <span>${shareCount} Shares</span>
          </div>

          <div class="post-actions">
            ${renderPostLikeButton(postWithCleanComments)}
            ${renderPostCommentButton(postWithCleanComments)}
            ${renderPostFavoriteButton(postWithCleanComments)}
            <button type="button" class="action-btn share-btn" data-id="${escapeHtml(item.id)}" data-kind="post">Share</button>
          </div>

          ${renderCommentsPanel(postWithCleanComments, "post")}
        </article>
      `;
    })
    .join("");

  listEl.innerHTML = `${videoCardsHtml}${postCardsHtml}${offlineWallHtml}`;

  listEl.querySelector("#vz-retry-connection-btn")?.addEventListener("click", async () => {
    const ok = await checkGatewayReachable({ force: true, timeoutMs: 2500 });
    isCurrentlyOnline = ok;
    renderHomeExperience(listEl, query, isHomeStillActive, onObserversReady);
    if (ok) syncFromGateway(listEl, query, isHomeStillActive, onObserversReady);
  });

  const gestureCleanups = [];
  const reelCards = Array.from(listEl.querySelectorAll(".reel-card"));
  reelCards.forEach((cardEl, index) => {
    const clipId = cardEl.getAttribute("data-id") || "";
    const clipData = orderedClips[index];
    const videoEl = /** @type {HTMLVideoElement | null} */ (
      cardEl.querySelector("video.reel-video-el")
    );
    if (videoEl) {
      reviveVideoForHome(videoEl, resolvePlayableMediaSrc(clipData?.src || ""));

      const clearLoadError = () => {
        cardEl.querySelector(".reel-load-error")?.remove();
      };

      videoEl.addEventListener("loadedmetadata", clearLoadError);
      videoEl.addEventListener("loadeddata", clearLoadError);
      videoEl.addEventListener("canplay", clearLoadError);

      videoEl.addEventListener("error", () => {
        const hasSrc = Boolean(
          String(videoEl.getAttribute("src") || "").trim() ||
            String(videoEl.getAttribute("data-vz-src") || "").trim()
        );
        if (!hasSrc || videoEl.dataset.vzKilled === "1" || !isHomeStillActive()) {
          clearLoadError();
          return;
        }
        if (!cardEl.querySelector(".reel-load-error")) {
          const errTag = document.createElement("div");
          errTag.className = "reel-load-error";
          errTag.style.cssText =
            "position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);background:rgba(0,0,0,0.75);color:#fff;padding:10px 14px;border-radius:10px;font-size:13px;z-index:5;pointer-events:none;";
          errTag.textContent = "Video stream unavailable";
          cardEl.appendChild(errTag);
        }
      });

      const detachGesture = attachReelGestures(cardEl, videoEl, isHomeStillActive);
      if (typeof detachGesture === "function") {
        gestureCleanups.push(detachGesture);
      }
    }

    if (!isCurrentlyOnline && clipId) {
      const watchResult = recordOfflineVideoWatch(clipId);
      if (!watchResult.allowed && videoEl) {
        videoEl.pause();
      }
    }
  });

  const detachReelObserver = observeReelVideos(reelCards, "video.reel-video-el", isHomeStillActive);
  const detachUnlock = unlockVideosOnFirstTap(listEl, "video.reel-video-el", isHomeStillActive);
  if (typeof onObserversReady === "function") {
    onObserversReady(() => {
      gestureCleanups.forEach((fn) => fn());
      if (typeof detachUnlock === "function") {
        detachUnlock();
      }
      if (typeof detachReelObserver === "function") {
        detachReelObserver();
      }
    });
  }

  if (lastWatchedClipId && !q) {
    const resumeCard = listEl.querySelector(
      `.reel-card[data-id="${CSS.escape(String(lastWatchedClipId))}"]`
    );
    if (resumeCard) {
      const resumeTime = lastWatchedClipTime;
      const resumeVideo = /** @type {HTMLVideoElement | null} */ (
        resumeCard.querySelector("video.reel-video-el")
      );
      if (resumeVideo && resumeTime > 0.2) {
        const applyResumeTime = () => {
          try {
            if (resumeVideo.duration && resumeTime < resumeVideo.duration - 0.3) {
              resumeVideo.currentTime = resumeTime;
            }
          } catch (_) {}
        };
        if (resumeVideo.readyState >= 1) {
          applyResumeTime();
        } else {
          resumeVideo.addEventListener("loadedmetadata", applyResumeTime, { once: true });
        }
      }
      requestAnimationFrame(() => {
        resumeCard.scrollIntoView({ behavior: "instant", block: "start" });
      });
    }
    lastWatchedClipId = null;
    lastWatchedClipTime = 0;
  }

  const findItem = (kind, id) =>
    kind === "video"
      ? clips.find((c) => String(c.id) === String(id))
      : posts.find((p) => String(p.id) === String(id));

  const mutateItem = (kind, id, updater) => {
    if (kind === "video") {
      clips = clips.map((c) => (String(c.id) === String(id) ? updater(c) : c));
      saveClips();
    } else {
      posts = posts.map((p) => (String(p.id) === String(id) ? updater(p) : p));
      savePosts();
    }
  };

  bindLikeButtons(listEl, mutateItem, (kind, id) => {
    updateCardDomInPlace(listEl, kind, id, findItem(kind, id));
  });

  bindFavoriteButtons(listEl, mutateItem, (kind, id) => {
    updateCardDomInPlace(listEl, kind, id, findItem(kind, id));
  });

  bindComments(listEl, mutateItem, (kind, id) => {
    updateCardDomInPlace(listEl, kind, id, findItem(kind, id));
  });

  const openSoundSheetForClipId = (rawId) => {
    if (typeof onObserversReady === "function") {
      onObserversReady(null);
    }
    stopAllHomeVideos();
    const matchedClip = clips.find((c) => String(c.id) === String(rawId));
    if (!matchedClip) return;

    openSoundDetailSheet({
      clip: matchedClip,
      allClips: clips,
      onCreated: () => {
        if (!isHomeStillActive()) return;
        rebuildAvatarMap();
        posts = loadPosts();
        clips = loadClips();
        renderHomeExperience(listEl, query, isHomeStillActive, onObserversReady);
      },
      onSelectClip: (pickedClip) => {
        const targetCard = listEl.querySelector(`.reel-card[data-id="${pickedClip.id}"]`);
        if (targetCard) {
          targetCard.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    });
  };

  listEl.querySelectorAll(".reel-disc").forEach((el) => {
    /** @type {HTMLElement} */ (el).style.cursor = "pointer";
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = el.closest(".reel-card")?.getAttribute("data-id") || null;
      openSoundSheetForClipId(id);
    });
  });

  listEl.querySelectorAll(".share-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const activeUser = await requireUserAccess();
      if (!activeUser) return;
      const id = btn.getAttribute("data-id");
      const rawKind = btn.getAttribute("data-kind");
      const kind = rawKind === "video" ? "video" : "post";
      const currentItem = findItem(kind, id);
      if (!currentItem) return;

      openShareSheetModal({
        item: currentItem,
        kind,
        activeUser,
        onIncrementShare: () => {
          mutateItem(kind, id, (item) => ({ ...item, shares: Number(item.shares || 0) + 1 }));
          updateCardDomInPlace(listEl, kind, id, findItem(kind, id));
        },
        onDeleteItem: async () => {
          const gatewayUrl = resolveGatewayUrl();
          if (kind === "video") {
            const fileName = extractUploadFileName(currentItem.src);
            if (fileName) {
              const res = await fetchWithTimeout(
                `${gatewayUrl}/api/storage/delete`,
                {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    fileName,
                    ownerEmail: activeUser.email || ""
                  })
                },
                4000
              );
              if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.error || "Failed to delete file on server");
              }
            }
            clips = clips.filter((c) => String(c.id) !== String(id));
            saveClips();
          } else {
            posts = posts.filter((p) => String(p.id) !== String(id));
            savePosts();
          }
          if (isHomeStillActive()) {
            renderHomeExperience(listEl, query, isHomeStillActive, onObserversReady);
          }
        }
      });
    });
  });
}