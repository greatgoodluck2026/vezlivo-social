import { openCreateModal } from "./create.js";
import { openSoundDetailSheet } from "./soundDetail.js";
import { isHomePageActive } from "./app.js";
import {
  fetchVideosBackend,
  readStoredSession,
  extractAvatarUrl,
  getBackendUrl,
  getStoredAuthToken
} from "./platform.js";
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

const OWNER_EMAIL = "greatgoodluckp@gmail.com";
const DEFAULT_RESTRICTION_REASON =
  "This video is restricted because it violates our safety standards.";
const RESTRICTION_REASON_OPTIONS = [
  "This video is restricted because it violates our safety standards.",
  "This video is restricted because it contains hate speech or harassment.",
  "This video is restricted because it contains nudity or explicit content.",
  "This video is restricted because it promotes violence or dangerous acts.",
  "This video is restricted because it contains spam or misleading claims."
];
const FEED_TABS = ["Following", "Community", "For You"];
const DEFAULT_TEXT_REEL_BG =
  "linear-gradient(155deg, #2563eb 0%, #0284c7 55%, #0f172a 100%)";

const REPORT_REASONS = [
  { value: "spam", label: "Spam or misleading" },
  { value: "harassment", label: "Harassment or hate speech" },
  { value: "nudity", label: "Nudity or sexual content" },
  { value: "violence", label: "Violence or dangerous acts" },
  { value: "misinformation", label: "False information" },
  { value: "other", label: "Other" }
];

/** @type {any[]} */
let posts = [];
/** @type {any[]} */
let clips = [];
/** @type {any} */
let activeUser = null;
/** @type {any} */
let savedProfile = null;
/** @type {string[]} */
let followedHandles = [];
/** @type {Set<string>} */
const deletedClipKeys = new Set();
/** @type {Set<string>} */
const deletedPostIds = new Set();
/** @type {Map<string, { mode: string, actorRole: string, reason: string, moderatedAt: string }>} */
const restrictedClipMeta = new Map();

let activeTab = "For You";
let homeMountSeq = 0;
let hydrateSeq = 0;
let activeHomeCleanup = null;
let activeFeedListEl = null;
let lastWatchedClipId = null;
let lastWatchedClipTime = 0;
let isHydratingFeed = false;
/** @type {Set<string>} */
const syncingEngagementKeys = new Set();

/** @type {Map<string, string>} */
let avatarMap = new Map();
/** @type {Map<string, { name?: string, handle?: string, email?: string, uid?: string }>} */
let identityMap = new Map();
/** @type {Set<string>} */
let knownAvatarHandles = new Set();
/** @type {Set<string>} */
let knownAvatarEmails = new Set();

function getBackendBaseSafe() {
  try {
    return typeof getBackendUrl === "function" ? String(getBackendUrl() || "").trim() : "";
  } catch (_) {
    return "";
  }
}

function getAuthTokenSafe() {
  try {
    const storedToken =
      typeof getStoredAuthToken === "function" ? String(getStoredAuthToken() || "").trim() : "";
    if (storedToken) return storedToken;
    const sessionToken =
      typeof readStoredSession === "function" ? String(readStoredSession()?.token || "").trim() : "";
    return sessionToken;
  } catch (_) {
    return "";
  }
}

function isCommentsSheetOpen() {
  return Boolean(
    document.documentElement?.classList.contains("vz-comments-open") ||
      document.body?.classList.contains("vz-comments-open") ||
      document.body?.classList.contains("comments-open")
  );
}

function clearStaleCommentsOverlayState() {
  try {
    document.documentElement?.classList.remove("vz-comments-open", "comments-open");
    document.body?.classList.remove("vz-comments-open", "comments-open");

    const nav = document.getElementById("main-nav");
    if (nav instanceof HTMLElement) {
      nav.classList.remove("hidden");
      nav.style.display = "";
      nav.style.visibility = "";
      nav.style.opacity = "";
      nav.style.pointerEvents = "";
    }

    document.querySelectorAll(".vz-comments-backdrop.open").forEach((panel) => {
      panel.classList.remove("open", "vz-keyboard-open");
      panel.setAttribute("aria-hidden", "true");
      const el = /** @type {HTMLElement} */ (panel);
      el.style.display = "none";
      el.style.visibility = "";
      el.style.opacity = "";
      el.style.pointerEvents = "";
    });
  } catch (_) {}
}

function clipDedupeKey(item) {
  if (!item || typeof item !== "object") return "";
  const key = String(item.videoKey || item.key || "").trim();
  if (key) return `key:${key}`;
  const url = String(item.videoUrl || item.src || "").trim();
  if (url && !url.startsWith("blob:")) return `url:${url}`;
  return `id:${String(item.id || "")}`;
}

function getRestrictionReason(item) {
  if (!item || typeof item !== "object") return "";
  return String(
    item.restrictedReason || item.moderationReason || item.reason || ""
  ).trim();
}

function isClipRestricted(item) {
  if (!item || typeof item !== "object") return false;
  const status = String(item.status || item.moderationStatus || "").toLowerCase();
  if (
    item.restricted === true ||
    status === "restricted" ||
    status === "removed_by_mod" ||
    Boolean(getRestrictionReason(item))
  ) {
    return true;
  }
  const id = String(item.id || "").trim();
  const dedupe = clipDedupeKey(item);
  return Boolean(
    (id && restrictedClipMeta.has(`id:${id}`)) || (dedupe && restrictedClipMeta.has(dedupe))
  );
}

function isClipDeleted(item) {
  if (!item || typeof item !== "object") return false;
  if (isClipRestricted(item)) return true;
  const id = String(item.id || "").trim();
  const dedupe = clipDedupeKey(item);
  if (id && deletedClipKeys.has(`id:${id}`)) return true;
  if (dedupe && deletedClipKeys.has(dedupe)) return true;
  return false;
}

function rememberDeletedClip(item, fallbackId = "", restrictionMeta = null) {
  const id = String(item?.id || fallbackId || "").trim();
  const dedupe = clipDedupeKey(item);
  if (id) deletedClipKeys.add(`id:${id}`);
  if (dedupe) deletedClipKeys.add(dedupe);
  if (restrictionMeta?.mode === "restricted") {
    const normalized = {
      ...restrictionMeta,
      reason: String(restrictionMeta.reason || DEFAULT_RESTRICTION_REASON).trim()
    };
    if (id) restrictedClipMeta.set(`id:${id}`, normalized);
    if (dedupe) restrictedClipMeta.set(dedupe, normalized);
  }
}

function mergeUniqueClips(primaryList = [], secondaryList = []) {
  const seen = new Set();
  const merged = [];
  for (const item of [...primaryList, ...secondaryList]) {
    if (!item || isDummyClip(item) || isClipDeleted(item)) continue;
    const dedupe = clipDedupeKey(item);
    if (dedupe && seen.has(dedupe)) continue;
    if (dedupe) seen.add(dedupe);
    merged.push({
      ...item,
      kind: item.kind || (item.mediaType === "image" ? "photo" : "video"),
      src: item.videoUrl || item.src || "",
      videoUrl: item.videoUrl || (String(item.src || "").startsWith("http") ? item.src : "")
    });
  }
  return merged;
}

export function setHomeSessionState({
  posts: nextPosts,
  clips: nextClips,
  user,
  profile,
  session,
  followed
} = {}) {
  if (Array.isArray(nextPosts)) {
    posts = nextPosts.filter(
      (item) => !isDummyPost(item) && !deletedPostIds.has(String(item?.id || ""))
    );
  }
  if (Array.isArray(nextClips)) clips = mergeUniqueClips(nextClips, clips);
  if (user !== undefined) activeUser = user;
  else if (session !== undefined) activeUser = session;
  if (profile !== undefined) savedProfile = profile;
  else if (session !== undefined) savedProfile = session;
  if (Array.isArray(followed)) followedHandles = [...followed];
  rebuildAvatarMap();
}

function emitEngagementSync(detail) {
  if (typeof window === "undefined") return;
  const targetKind = detail?.kind === "post" ? "post" : "video";
  const cleanId = String(detail?.id ?? "").trim();
  if (!cleanId) return;
  const guardKey = `${targetKind}:${cleanId}`;
  if (syncingEngagementKeys.has(guardKey)) return;

  syncingEngagementKeys.add(guardKey);
  try {
    window.dispatchEvent(
      new CustomEvent("vezlivo:engagement-updated", {
        detail: { ...detail, kind: targetKind, id: cleanId, source: "home" }
      })
    );
  } finally {
    queueMicrotask(() => syncingEngagementKeys.delete(guardKey));
  }
}

export function applyExternalEngagementUpdate({
  kind = "video",
  id,
  itemId,
  videoId,
  liked,
  viewerHasLiked,
  likes,
  likesCount,
  count,
  favorites,
  favorited,
  shares,
  commentsCount,
  source
} = {}) {
  if (source === "home") return;
  const cleanId = String(id ?? itemId ?? videoId ?? "").trim();
  if (!cleanId) return;
  const targetKind = kind === "post" ? "post" : "video";
  const guardKey = `${targetKind}:${cleanId}`;
  if (syncingEngagementKeys.has(guardKey)) return;

  const resolvedLiked =
    typeof liked === "boolean"
      ? liked
      : typeof viewerHasLiked === "boolean"
      ? viewerHasLiked
      : undefined;
  const resolvedLikes =
    likes !== undefined
      ? Number(likes)
      : likesCount !== undefined
      ? Number(likesCount)
      : count !== undefined
      ? Number(count)
      : undefined;

  const patchItem = (item) => {
    if (String(item?.id) !== cleanId) return item;
    const nextLikes =
      resolvedLikes !== undefined && Number.isFinite(resolvedLikes) ? resolvedLikes : item.likes;
    const nextLikedBy = Array.isArray(item.likedBy) ? [...item.likedBy] : [];
    const uid = String(
      activeUser?.uid || savedProfile?.uid || readStoredSession?.()?.uid || ""
    ).trim();
    let updatedLikedBy = nextLikedBy;
    if (resolvedLiked !== undefined && uid) {
      if (resolvedLiked) {
        if (!updatedLikedBy.includes(uid)) updatedLikedBy.push(uid);
      } else {
        updatedLikedBy = updatedLikedBy.filter((u) => String(u) !== uid);
      }
    }

    return {
      ...item,
      ...(resolvedLiked !== undefined
        ? { liked: resolvedLiked, viewerHasLiked: resolvedLiked, likedBy: updatedLikedBy }
        : {}),
      ...(resolvedLikes !== undefined && Number.isFinite(resolvedLikes)
        ? { likes: nextLikes, likesCount: nextLikes }
        : {}),
      ...(typeof favorited === "boolean" ? { favorited } : {}),
      ...(favorites !== undefined ? { favorites: Number(favorites) } : {}),
      ...(shares !== undefined ? { shares: Number(shares) } : {}),
      ...(commentsCount !== undefined
        ? { commentsCount: Number(commentsCount), comments: Number(commentsCount) }
        : {})
    };
  };

  syncingEngagementKeys.add(guardKey);
  try {
    if (targetKind === "video") {
      clips = clips.map(patchItem);
    } else {
      posts = posts.map(patchItem);
    }

    const listEl =
      activeFeedListEl && activeFeedListEl.isConnected
        ? activeFeedListEl
        : /** @type {HTMLElement | null} */ (document.querySelector("#home-feed-list"));
    const updated =
      targetKind === "video"
        ? clips.find((c) => String(c.id) === cleanId)
        : posts.find((p) => String(p.id) === cleanId);
    if (listEl && updated) {
      updateCardDomInPlace(listEl, targetKind, cleanId, updated);
    }
  } finally {
    queueMicrotask(() => syncingEngagementKeys.delete(guardKey));
  }
}

if (typeof window !== "undefined") {
  const globalEngagementKey = "__vzHomeEngagementListenerBound";
  if (!/** @type {any} */ (window)[globalEngagementKey]) {
    /** @type {any} */ (window)[globalEngagementKey] = true;
    const onGlobalEngagement = (event) => {
      applyExternalEngagementUpdate(event?.detail || {});
    };
    window.addEventListener("vezlivo:engagement-updated", onGlobalEngagement);
    window.addEventListener("vezlivo:like-updated", onGlobalEngagement);

    window.addEventListener("vezlivo:content-deleted", (event) => {
      const detail = event?.detail || {};
      if (detail.source === "home") return;
      const kind = detail.kind === "post" ? "post" : "video";
      const id = String(detail.id || "").trim();
      if (!id) return;
      if (kind === "video") {
        const reason = String(
          detail.moderationReason || detail.restrictedReason || detail.reason || ""
        ).trim();
        const meta =
          detail.mode === "restricted" || detail.restricted
            ? {
                mode: "restricted",
                actorRole: String(detail.actorRole || "moderator"),
                reason: reason || DEFAULT_RESTRICTION_REASON,
                moderatedAt: new Date().toISOString()
              }
            : null;
        rememberDeletedClip(detail.item, id, meta);
        clips = clips.filter((c) => String(c.id) !== id && !isClipDeleted(c));
      } else {
        deletedPostIds.add(id);
        posts = posts.filter((p) => String(p.id) !== id);
      }
    });
  }
}

function getInitials(name) {
  const parts = String(name || "Creator").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "C";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function isRouteHomeSafe() {
  try {
    if (typeof isHomePageActive === "function") {
      return Boolean(isHomePageActive());
    }
  } catch (_) {}
  return !document.hidden;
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

function normalizeUid(uid) {
  return String(uid || "").trim();
}

function resolvePlayableMediaSrc(itemOrSrc) {
  const raw =
    typeof itemOrSrc === "string"
      ? itemOrSrc
      : itemOrSrc?.videoUrl || itemOrSrc?.src || "";
  const clean = String(raw || "").trim();
  if (!clean || clean.startsWith("blob:")) return "";
  return clean;
}

function resolvePosterUrl(item) {
  if (!item || typeof item !== "object") return "";
  const raw =
    item.posterUrl ||
    item.poster ||
    item.thumbUrl ||
    item.thumbnailUrl ||
    item.thumbnail ||
    "";
  const clean = String(raw || "").trim();
  if (!clean || clean.startsWith("blob:")) return "";
  return clean;
}

function resolveAvatarUrl(src) {
  const raw = String(src || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  return raw;
}

function getAnyAvatar(rec) {
  if (!rec || typeof rec !== "object") return "";
  return resolveAvatarUrl(
    extractAvatarUrl?.(rec) ||
      rec.avatarUrl ||
      rec.avatar_url ||
      rec.photoURL ||
      rec.photoUrl ||
      rec.avatar ||
      ""
  );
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
      !clip.videoUrl &&
      clip.mediaType !== "text-reel" &&
      Number(clip.likes || 0) === 0 &&
      Number(clip.comments || 0) === 0)
  );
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

function registerIdentityRecord(rec, { isCurrentUser = false } = {}) {
  if (!rec || typeof rec !== "object") return;
  const name = String(rec.name || rec.author || "").trim();
  const handle = normalizeHandle(rec.handle);
  const email = normalizeEmail(rec.email);
  const uid = normalizeUid(rec.uid || rec.authorUid || rec.userId || (!isCurrentUser ? rec.id : ""));

  const existingByUid = uid ? identityMap.get(`uid:${uid}`) : null;
  const existingByHandle = handle ? identityMap.get(`handle:${handle}`) : null;
  const existingByEmail = !uid && !handle && email ? identityMap.get(`email:${email}`) : null;
  const base = existingByUid || existingByHandle || existingByEmail || {};

  const merged = {
    name: name || base.name || "",
    handle: handle || base.handle || "",
    email: email || base.email || "",
    uid: uid || base.uid || ""
  };

  if (uid) identityMap.set(`uid:${uid}`, merged);
  if (handle) identityMap.set(`handle:${handle}`, merged);
  if (email) identityMap.set(`email:${email}`, merged);

  const avatarSrc = getAnyAvatar(rec);
  if (avatarSrc) {
    if (uid) avatarMap.set(`uid:${uid}`, avatarSrc);
    if (handle) {
      avatarMap.set(`handle:${handle}`, avatarSrc);
      knownAvatarHandles.add(handle);
    }
    if (email) {
      avatarMap.set(`email:${email}`, avatarSrc);
      knownAvatarEmails.add(email);
    }
  }
}

function rebuildAvatarMap() {
  resetIdentityAndAvatarMaps();
  const stored = readStoredSession?.() || null;
  if (stored) registerIdentityRecord(stored, { isCurrentUser: true });
  if (savedProfile) registerIdentityRecord(savedProfile, { isCurrentUser: true });
  if (activeUser) registerIdentityRecord(activeUser, { isCurrentUser: true });

  for (const clip of clips) {
    if (!clip || typeof clip !== "object") continue;
    registerIdentityRecord({
      uid: clip.uid || clip.authorUid || clip.userId,
      handle: clip.handle,
      email: clip.email,
      name: clip.author || clip.name,
      avatarUrl: getAnyAvatar(clip)
    });
  }
  for (const post of posts) {
    if (!post || typeof post !== "object") continue;
    registerIdentityRecord({
      uid: post.uid || post.authorUid || post.userId,
      handle: post.handle,
      email: post.email,
      name: post.author || post.name,
      avatarUrl: getAnyAvatar(post)
    });
  }
}

function isSameAccountAsCurrent(item) {
  const stored = readStoredSession?.() || null;
  const currentUid = normalizeUid(activeUser?.uid || savedProfile?.uid || stored?.uid);
  const currentEmail = normalizeEmail(activeUser?.email || savedProfile?.email || stored?.email);
  const currentHandle = normalizeHandle(activeUser?.handle || savedProfile?.handle || stored?.handle);

  const itemUid = normalizeUid(item?.uid || item?.authorUid || item?.userId);
  const itemEmail = normalizeEmail(item?.email);
  const itemHandle = normalizeHandle(item?.handle);

  if (currentUid && itemUid) return currentUid === itemUid;
  if (currentHandle && itemHandle) return currentHandle === itemHandle;
  if (currentEmail && itemEmail) return currentEmail === itemEmail;
  return false;
}

function isModeratorActionOnOtherUser(item, currentUser) {
  const actorEmail = normalizeEmail(currentUser?.email);
  return actorEmail === OWNER_EMAIL && !isSameAccountAsCurrent(item);
}

function resolveIdentityProfile(item) {
  const uidKey = normalizeUid(item?.uid || item?.authorUid || item?.userId);
  if (uidKey && identityMap.has(`uid:${uidKey}`)) {
    return identityMap.get(`uid:${uidKey}`) || null;
  }

  const handleKey = normalizeHandle(item?.handle);
  if (handleKey && identityMap.has(`handle:${handleKey}`)) {
    return identityMap.get(`handle:${handleKey}`) || null;
  }

  const emailKey = normalizeEmail(item?.email);
  if (emailKey && identityMap.has(`email:${emailKey}`)) {
    return identityMap.get(`email:${emailKey}`) || null;
  }

  return null;
}

function resolveDisplayAuthor(item, fallback = "Creator") {
  if (isSameAccountAsCurrent(item)) {
    const stored = readStoredSession?.() || null;
    const currentName = String(activeUser?.name || savedProfile?.name || stored?.name || "").trim();
    if (currentName) return currentName;
  }

  const profile = resolveIdentityProfile(item);
  return String(item?.author || item?.name || profile?.name || fallback).trim() || fallback;
}

function resolveDisplayHandle(item, fallback = "@member") {
  if (isSameAccountAsCurrent(item)) {
    const stored = readStoredSession?.() || null;
    const currentHandle = normalizeHandle(
      activeUser?.handle || savedProfile?.handle || stored?.handle
    );
    if (currentHandle) return currentHandle;
  }

  const profile = resolveIdentityProfile(item);
  return normalizeHandle(item?.handle || profile?.handle) || fallback;
}

function resolveAvatarSrc(item) {
  const directItemAvatar = getAnyAvatar(item);
  if (directItemAvatar) return directItemAvatar;

  if (isSameAccountAsCurrent(item)) {
    const stored = readStoredSession?.() || null;
    return (
      getAnyAvatar(activeUser) ||
      getAnyAvatar(savedProfile) ||
      getAnyAvatar(stored) ||
      ""
    );
  }

  const profile = resolveIdentityProfile(item);
  const uidKey = normalizeUid(profile?.uid || item?.uid || item?.authorUid || item?.userId);
  const handleKey = normalizeHandle(profile?.handle || item?.handle);
  const emailKey = normalizeEmail(profile?.email || item?.email);

  if (uidKey && avatarMap.has(`uid:${uidKey}`)) {
    return resolveAvatarUrl(avatarMap.get(`uid:${uidKey}`) || "");
  }
  if (handleKey && avatarMap.has(`handle:${handleKey}`)) {
    return resolveAvatarUrl(avatarMap.get(`handle:${handleKey}`) || "");
  }
  if (emailKey && avatarMap.has(`email:${emailKey}`)) {
    return resolveAvatarUrl(avatarMap.get(`email:${emailKey}`) || "");
  }

  return "";
}

function getPublicProfileAttrs(item) {
  const profile = resolveIdentityProfile(item);
  const uid = normalizeUid(item?.uid || item?.authorUid || item?.userId || profile?.uid);
  const handle = normalizeHandle(item?.handle || profile?.handle);
  const targetId = uid || handle;
  if (!targetId) return "";

  const name = resolveDisplayAuthor(item, "Member");
  const avatar = resolveAvatarSrc(item);
  return [
    `data-open-public-profile="${escapeHtml(targetId)}"`,
    uid ? `data-author-uid="${escapeHtml(uid)}"` : "",
    `data-author-name="${escapeHtml(name)}"`,
    handle ? `data-author-handle="${escapeHtml(handle)}"` : "",
    avatar ? `data-author-avatar="${escapeHtml(avatar)}"` : ""
  ]
    .filter(Boolean)
    .join(" ");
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
  if (soundHandleKey && avatarMap.has(`handle:${soundHandleKey}`)) {
    return resolveAvatarUrl(avatarMap.get(`handle:${soundHandleKey}`) || "");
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
  try {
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
  } catch (_) {}
}

export function stopAllHomeVideos() {
  captureCurrentVisibleReel();
  try {
    stopAllReelPlayback("video.reel-video-el", { unload: true });
  } catch (_) {}
  try {
    document.querySelectorAll("video.reel-video-el").forEach((mediaEl) => {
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
  } catch (_) {}
}

function reviveVideoForHome(
  videoEl,
  fallbackSrc = "",
  { attach = true, posterUrl = "", priority = false } = {}
) {
  if (!videoEl) return "";
  delete videoEl.dataset.vzKilled;
  delete videoEl.dataset.vzPausedByUser;
  if (posterUrl) {
    videoEl.setAttribute("poster", posterUrl);
  }
  const restoredSrc =
    String(videoEl.getAttribute("data-vz-src") || "").trim() ||
    String(videoEl.getAttribute("src") || "").trim() ||
    String(fallbackSrc || "").trim();
  if (restoredSrc) {
    videoEl.setAttribute("data-vz-src", restoredSrc);
  }
  if (!attach || !restoredSrc) {
    videoEl.preload = "none";
    if (videoEl.hasAttribute("src")) {
      videoEl.removeAttribute("src");
      try {
        videoEl.load();
      } catch (_) {}
    }
    return restoredSrc;
  }
  videoEl.preload = priority ? "auto" : "metadata";
  const srcChanged = String(videoEl.getAttribute("src") || "").trim() !== restoredSrc;
  if (srcChanged) {
    videoEl.setAttribute("src", restoredSrc);
  }
  if (
    srcChanged ||
    videoEl.readyState === 0 ||
    videoEl.networkState === HTMLMediaElement.NETWORK_NO_SOURCE
  ) {
    try {
      videoEl.load();
    } catch (_) {}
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

function canUserDeleteItem(item, currentUser) {
  if (!item || !currentUser) return false;
  const userEmail = normalizeEmail(currentUser.email);
  const itemEmail = normalizeEmail(item.email);
  if (userEmail === OWNER_EMAIL) return true;
  if (userEmail && itemEmail && userEmail === itemEmail) return true;

  const userHandle = normalizeHandle(currentUser.handle);
  const itemHandle = normalizeHandle(item.handle);
  if (userHandle && itemHandle && userHandle === itemHandle) return true;

  const userName = String(currentUser.name || "").trim().toLowerCase();
  const itemAuthor = String(item.author || "").trim().toLowerCase();
  return Boolean(userName && itemAuthor && userName === itemAuthor);
}

function buildShareUrl(item) {
  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  const srcStr = String(item?.videoUrl || item?.src || "").trim();
  if (!srcStr || srcStr.startsWith("blob:")) return baseUrl;
  if (srcStr.startsWith("http")) return srcStr;
  return baseUrl;
}

async function submitContentReport({ targetType, item, reason, details }) {
  const baseUrl = getBackendBaseSafe();
  if (!baseUrl) {
    throw new Error("Backend URL is not configured.");
  }
  const token = getAuthTokenSafe();
  if (!token) {
    throw new Error("Please sign in to submit a report.");
  }

  const targetId = String(item?.id ?? "").trim();
  const targetOwnerUid = normalizeUid(item?.uid || item?.authorUid || item?.userId) || null;

  const res = await fetch(`${baseUrl.replace(/\/+$/, "")}/reports`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      targetType,
      targetId,
      targetOwnerUid,
      reason,
      details: details || null
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Report failed (${res.status})`);
  }
  return data;
}

async function deleteContentBackend({ kind, item, id, mode = "deleted", reason = "" }) {
  const baseUrl = getBackendBaseSafe();
  if (!baseUrl) {
    throw new Error("Backend URL is not configured.");
  }
  const token = getAuthTokenSafe();
  if (!token) {
    throw new Error("Please sign in to delete content.");
  }

  const targetId =
    kind === "video"
      ? String(item?.id || item?.videoKey || item?.key || id || "").trim()
      : String(item?.id || id || "").trim();

  if (!targetId) {
    throw new Error("Missing item identifier.");
  }

  const endpoint =
    kind === "video"
      ? `${baseUrl.replace(/\/+$/, "")}/videos/${encodeURIComponent(targetId)}`
      : `${baseUrl.replace(/\/+$/, "")}/posts/${encodeURIComponent(targetId)}`;

  const cleanReason =
    mode === "restricted"
      ? String(reason || DEFAULT_RESTRICTION_REASON).trim().slice(0, 300)
      : "";

  const res = await fetch(endpoint, {
    method: "DELETE",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      mode,
      reason: cleanReason || null
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Delete failed (${res.status})`);
  }
  return data;
}

function openShareSheetModal({
  item,
  kind,
  currentUser,
  onIncrementShare,
  onDeleteItem,
  onReportItem
}) {
  stopAllHomeVideos();
  document.getElementById("vz-share-sheet-backdrop")?.remove();

  const shareText = String(
    cleanFeedCaption(item?.caption || item?.text) || "Check this out on Vezlivo!"
  ).trim();
  const shareUrl = buildShareUrl(item);
  const allowDelete = canUserDeleteItem(item, currentUser);
  const isModRestrict = allowDelete && isModeratorActionOnOtherUser(item, currentUser);
  const showReport = !allowDelete && typeof onReportItem === "function";
  const itemLabel = kind === "video" ? "video" : "post";
  const actionButtonLabel = isModRestrict
    ? `Restrict ${kind === "video" ? "Video" : "Post"} (Owner Black Tile)`
    : `Delete ${kind === "video" ? "Video" : "Post"}`;
  const confirmPrompt = isModRestrict
    ? `Choose the restriction reason the user will see on their ${itemLabel}:`
    : `Are you sure you want to delete this ${itemLabel}?`;

  const backdrop = document.createElement("div");
  backdrop.id = "vz-share-sheet-backdrop";
  backdrop.style.cssText =
    "position:fixed;inset:0;background:rgba(15,23,42,0.55);display:flex;align-items:flex-end;justify-content:center;z-index:9999;padding:12px;";

  backdrop.innerHTML = `
    <div style="width:100%;max-width:440px;background:#ffffff;color:#0f172a;border:1px solid #e2e8f0;border-radius:20px;padding:16px;box-shadow:0 18px 44px rgba(15,23,42,0.24);">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
        <div style="font-weight:700;font-size:16px;color:#0f172a;">Share ${kind === "video" ? "Video" : "Post"}</div>
        <button type="button" id="vz-share-close" style="background:#f1f5f9;color:#0f172a;border:1px solid #e2e8f0;border-radius:999px;width:30px;height:30px;font-size:16px;cursor:pointer;">✕</button>
      </div>

      <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:12px;">
        <button type="button" id="vz-share-whatsapp" style="background:#16a34a;color:#fff;border:none;border-radius:12px;padding:12px 8px;font-weight:700;font-size:13px;cursor:pointer;">WhatsApp</button>
        <button type="button" id="vz-share-facebook" style="background:#2563eb;color:#fff;border:none;border-radius:12px;padding:12px 8px;font-weight:700;font-size:13px;cursor:pointer;">Facebook</button>
        <button type="button" id="vz-share-friends" style="background:#f1f5f9;color:#0f172a;border:1px solid #cbd5e1;border-radius:12px;padding:12px 8px;font-weight:700;font-size:13px;cursor:pointer;">Friends</button>
      </div>

      <button type="button" id="vz-share-copy" style="width:100%;background:#f8fafc;color:#0f172a;border:1px solid #cbd5e1;border-radius:12px;padding:11px 12px;font-weight:600;font-size:14px;cursor:pointer;margin-bottom:10px;">
        Copy Link
      </button>

      ${
        showReport
          ? `<button type="button" id="vz-share-report-btn" style="width:100%;background:#fffbeb;color:#92400e;border:1px solid #fcd34d;border-radius:12px;padding:11px 12px;font-weight:700;font-size:14px;cursor:pointer;margin-bottom:10px;">
               Report ${kind === "video" ? "Video" : "Post"}
             </button>
             <div id="vz-report-box" style="display:none;background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:12px;margin-bottom:10px;">
               <div style="font-size:13px;font-weight:700;color:#0f172a;margin-bottom:8px;">Why are you reporting this ${itemLabel}?</div>
               <select id="vz-report-reason" style="width:100%;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:10px;padding:9px 10px;font-size:13px;margin-bottom:8px;">
                 ${REPORT_REASONS.map((r) => `<option value="${r.value}">${r.label}</option>`).join("")}
               </select>
               <textarea id="vz-report-details" rows="2" maxlength="500" placeholder="Optional details..." style="width:100%;box-sizing:border-box;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:10px;padding:9px 10px;font-size:13px;margin-bottom:8px;resize:vertical;"></textarea>
               <div style="display:flex;gap:8px;">
                 <button type="button" id="vz-report-cancel-btn" style="flex:1;background:#f1f5f9;color:#0f172a;border:1px solid #cbd5e1;border-radius:10px;padding:9px 10px;font-weight:600;font-size:13px;cursor:pointer;">Cancel</button>
                 <button type="button" id="vz-report-submit-btn" style="flex:1;background:#d97706;color:#fff;border:none;border-radius:10px;padding:9px 10px;font-weight:700;font-size:13px;cursor:pointer;">Submit Report</button>
               </div>
             </div>`
          : ""
      }

      ${
        allowDelete
          ? `<button type="button" id="vz-share-delete-btn" style="width:100%;background:#dc2626;color:#fff;border:none;border-radius:12px;padding:11px 12px;font-weight:700;font-size:14px;cursor:pointer;margin-bottom:10px;">
               ${actionButtonLabel}
             </button>
             <div id="vz-delete-confirm-box" style="display:none;background:#fef2f2;border:1px solid #fecaca;border-radius:12px;padding:12px;margin-bottom:10px;">
               <div style="font-size:13px;font-weight:700;color:#991b1b;margin-bottom:8px;">${confirmPrompt}</div>
               ${
                 isModRestrict
                   ? `<div id="vz-restrict-options" style="display:flex;flex-direction:column;gap:6px;margin-bottom:8px;">
                        ${RESTRICTION_REASON_OPTIONS.map(
                          (opt, idx) => `
                          <button
                            type="button"
                            class="vz-restrict-reason-opt"
                            data-reason="${escapeHtml(opt)}"
                            style="text-align:left;width:100%;padding:9px 10px;border-radius:10px;border:1px solid ${idx === 0 ? "#dc2626" : "#e2e8f0"};background:${idx === 0 ? "#fee2e2" : "#ffffff"};color:#0f172a;font-size:12px;font-weight:${idx === 0 ? "700" : "500"};cursor:pointer;line-height:1.35;"
                          >${escapeHtml(opt)}</button>
                        `
                        ).join("")}
                      </div>
                      <input type="text" id="vz-delete-reason" maxlength="200" value="${escapeHtml(DEFAULT_RESTRICTION_REASON)}" placeholder="Reason shown on owner's profile" style="width:100%;box-sizing:border-box;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:10px;padding:8px 10px;font-size:13px;margin-bottom:10px;" />`
                   : ""
               }
               <div style="display:flex;gap:8px;">
                 <button type="button" id="vz-delete-cancel-btn" style="flex:1;background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:10px;padding:9px 10px;font-weight:600;font-size:13px;cursor:pointer;">Cancel</button>
                 <button type="button" id="vz-delete-confirm-btn" style="flex:1;background:#dc2626;color:#fff;border:none;border-radius:10px;padding:9px 10px;font-weight:700;font-size:13px;cursor:pointer;">${isModRestrict ? "Confirm Restrict" : "Confirm Delete"}</button>
               </div>
             </div>`
          : ""
      }

      <div id="vz-share-status" style="min-height:18px;font-size:13px;color:#1d4ed8;text-align:center;"></div>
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

  const reportBtn = /** @type {HTMLButtonElement | null} */ (
    backdrop.querySelector("#vz-share-report-btn")
  );
  const reportBox = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-report-box"));
  const reportCancelBtn = /** @type {HTMLButtonElement | null} */ (
    backdrop.querySelector("#vz-report-cancel-btn")
  );
  const reportSubmitBtn = /** @type {HTMLButtonElement | null} */ (
    backdrop.querySelector("#vz-report-submit-btn")
  );
  const reportReasonEl = /** @type {HTMLSelectElement | null} */ (
    backdrop.querySelector("#vz-report-reason")
  );
  const reportDetailsEl = /** @type {HTMLTextAreaElement | null} */ (
    backdrop.querySelector("#vz-report-details")
  );

  if (reportBtn && reportBox) {
    reportBtn.addEventListener("click", () => {
      reportBtn.style.display = "none";
      reportBox.style.display = "block";
    });
  }

  if (reportCancelBtn && reportBtn && reportBox) {
    reportCancelBtn.addEventListener("click", () => {
      reportBox.style.display = "none";
      reportBtn.style.display = "block";
    });
  }

  if (reportSubmitBtn && typeof onReportItem === "function") {
    reportSubmitBtn.addEventListener("click", async () => {
      reportSubmitBtn.disabled = true;
      if (reportCancelBtn) reportCancelBtn.disabled = true;
      reportSubmitBtn.textContent = "Submitting...";
      try {
        const result = await onReportItem({
          reason: reportReasonEl?.value || "other",
          details: reportDetailsEl?.value?.trim() || ""
        });
        if (statusEl) {
          statusEl.style.color = "#15803d";
          statusEl.textContent = result?.message || "Report submitted for review.";
        }
        reportBox?.remove();
        if (reportBtn) {
          reportBtn.disabled = true;
          reportBtn.textContent = "Reported";
          reportBtn.style.display = "block";
        }
        closeTimer = setTimeout(closeSheet, 1100);
      } catch (err) {
        reportSubmitBtn.disabled = false;
        if (reportCancelBtn) reportCancelBtn.disabled = false;
        reportSubmitBtn.textContent = "Submit Report";
        if (statusEl) {
          statusEl.style.color = "#b91c1c";
          statusEl.textContent =
            err instanceof Error ? err.message : `Could not report ${itemLabel}.`;
        }
      }
    });
  }

  const deleteBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-share-delete-btn"));
  const confirmBox = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-delete-confirm-box"));
  const cancelDeleteBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-delete-cancel-btn"));
  const confirmDeleteBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-delete-confirm-btn"));
  const deleteReasonEl = /** @type {HTMLInputElement | null} */ (backdrop.querySelector("#vz-delete-reason"));

  backdrop.querySelectorAll(".vz-restrict-reason-opt").forEach((optBtn) => {
    optBtn.addEventListener("click", () => {
      const picked = optBtn.getAttribute("data-reason") || DEFAULT_RESTRICTION_REASON;
      if (deleteReasonEl) deleteReasonEl.value = picked;
      backdrop.querySelectorAll(".vz-restrict-reason-opt").forEach((el) => {
        const active = el === optBtn;
        /** @type {HTMLElement} */ (el).style.borderColor = active ? "#dc2626" : "#e2e8f0";
        /** @type {HTMLElement} */ (el).style.background = active ? "#fee2e2" : "#ffffff";
        /** @type {HTMLElement} */ (el).style.fontWeight = active ? "700" : "500";
      });
    });
  });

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
      confirmDeleteBtn.textContent = isModRestrict ? "Restricting..." : "Deleting...";
      try {
        const reason = isModRestrict
          ? deleteReasonEl?.value?.trim() || DEFAULT_RESTRICTION_REASON
          : "";
        await onDeleteItem({
          mode: isModRestrict ? "restricted" : "deleted",
          actorRole: isModRestrict ? "moderator" : "owner",
          reason
        });
        closeSheet();
      } catch (err) {
        confirmDeleteBtn.disabled = false;
        if (cancelDeleteBtn) cancelDeleteBtn.disabled = false;
        confirmDeleteBtn.textContent = isModRestrict ? "Confirm Restrict" : "Confirm Delete";
        if (statusEl) {
          statusEl.style.color = "#b91c1c";
          statusEl.textContent =
            err instanceof Error ? err.message : `Could not delete ${itemLabel}.`;
        }
      }
    });
  }
}

function updateCardDomInPlace(listEl, kind, id, item) {
  if (!listEl || !item) return;
  const card = listEl.querySelector(`article[data-kind="${kind}"][data-id="${id}"]`);
  if (!card) return;

  const isLiked = typeof item.liked === "boolean" ? item.liked : isItemLikedByUser(item, activeUser);
  const cleanComments = filterComments(item.commentsList);
  const backendCount = Number(item.commentsCount ?? item.comments ?? cleanComments.length);
  const effectiveCommentCount = Math.max(cleanComments.length, backendCount);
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
    commentCountEl.textContent = formatCommentCount(effectiveCommentCount);
  }

  const panel = card.querySelector(`#home-comments-${kind}-${id}`);
  const isPanelOpen = panel?.classList.contains("open");
  if (panel && !isPanelOpen) {
    const existingRows = panel.querySelectorAll(".vz-comment-row").length;
    const titleEl = panel.querySelector(".comments-sheet-title");
    if (titleEl) {
      titleEl.textContent = `Comments ${formatCommentCount(effectiveCommentCount)}`;
    }
    const listContainer = panel.querySelector(".comments-list");
    if (listContainer && !(cleanComments.length === 0 && existingRows > 0)) {
      listContainer.innerHTML = cleanComments.length
        ? cleanComments
            .map((c) => {
              const author = String(c.authorName || c.author || "Member").trim() || "Member";
              const commentIdentity = {
                uid: c.authorUid || c.uid,
                handle: c.authorHandle || c.handle,
                email: c.authorEmail || c.email,
                author,
                avatarUrl: c.authorAvatar || c.avatarUrl || c.avatar
              };
              const avatarSrc = resolveAvatarSrc(commentIdentity);
              const commentProfileAttrs = getPublicProfileAttrs(commentIdentity);
              const initials = getInitials(author);
              const avatarHtml = avatarSrc
                ? `<img class="vz-comment-avatar-img" src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(author)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><span class="vz-comment-avatar-fallback" style="display:none;" aria-hidden="true">${escapeHtml(initials)}</span>`
                : `<span class="vz-comment-avatar-fallback" aria-hidden="true">${escapeHtml(initials)}</span>`;
              return `
                <div class="vz-comment-row comment-item">
                  <div class="vz-comment-avatar" ${commentProfileAttrs} style="cursor:pointer;">${avatarHtml}</div>
                  <div class="vz-comment-body">
                    <div class="vz-comment-user" ${commentProfileAttrs} style="cursor:pointer;">${escapeHtml(author)}</div>
                    <div class="vz-comment-text">${escapeHtml(c.text || "")}</div>
                  </div>
                </div>
              `;
            })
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
    if (statsSpans[1]) statsSpans[1].textContent = `${formatCommentCount(effectiveCommentCount)} Comments`;
    if (statsSpans[2]) statsSpans[2].textContent = `${Number(item.shares || 0)} Shares`;
  }
}

function getFollowedHandleSet() {
  return new Set(followedHandles.map((entry) => normalizeHandle(entry)).filter(Boolean));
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
        (Array.isArray(a?.commentsList) ? a.commentsList.length : Number(a?.commentsCount || 0)) * 2 +
        Number(a?.shares || 0) * 2;
      const scoreB =
        Number(b?.likes || 0) +
        (Array.isArray(b?.commentsList) ? b.commentsList.length : Number(b?.commentsCount || 0)) * 2 +
        Number(b?.shares || 0) * 2;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return Number(b?.id || 0) - Number(a?.id || 0);
    });
  }
  return sortedByRecency;
}

export function mountHome(container, ctx = {}) {
  if (!container) return;

  if (ctx && Object.keys(ctx).length) {
    setHomeSessionState(ctx);
  }

  if (typeof activeHomeCleanup === "function") {
    try {
      activeHomeCleanup();
    } catch (_) {}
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

  const isObserverActive = () => isHomeStillActive() && !isCommentsSheetOpen();

  clearStaleCommentsOverlayState();
  rebuildAvatarMap();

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
  activeFeedListEl = feedEl;

  let stopFeedObservers = null;
  const setObservers = (fn) => {
    if (typeof stopFeedObservers === "function" && stopFeedObservers !== fn) {
      try {
        stopFeedObservers();
      } catch (_) {}
    }
    stopFeedObservers = fn;
  };

  const reattachHomeReelObservers = () => {
    if (!feedEl || !isHomeStillActive()) return;
    if (typeof stopFeedObservers === "function") {
      try {
        stopFeedObservers();
      } catch (_) {}
      stopFeedObservers = null;
    }
    const reelCards = Array.from(feedEl.querySelectorAll(".reel-card"));
    reelCards.forEach((cardEl, idx) => {
      cardEl.querySelector(".reel-load-error")?.remove();
      const clipId = cardEl.getAttribute("data-id") || "";
      const matchedClip = clips.find((c) => String(c.id) === String(clipId));
      const videoEl = /** @type {HTMLVideoElement | null} */ (
        cardEl.querySelector("video.reel-video-el")
      );
      if (videoEl) {
        const shouldAttach =
          idx === 0 || (lastWatchedClipId && String(clipId) === String(lastWatchedClipId));
        reviveVideoForHome(videoEl, resolvePlayableMediaSrc(matchedClip), {
          attach: shouldAttach,
          posterUrl: resolvePosterUrl(matchedClip),
          priority: idx === 0
        });
        if (idx === 0 && isObserverActive()) {
          const playWhenReady = () => {
            if (isObserverActive()) videoEl.play().catch(() => {});
          };
          if (videoEl.readyState >= 2) {
            playWhenReady();
          } else {
            videoEl.addEventListener("loadeddata", playWhenReady, { once: true });
            videoEl.addEventListener("canplay", playWhenReady, { once: true });
          }
        }
      }
    });
    const detachObserver = observeReelVideos(reelCards, "video.reel-video-el", isObserverActive);
    const detachUnlock = unlockVideosOnFirstTap(feedEl, "video.reel-video-el", isObserverActive);
    setObservers(() => {
      if (typeof detachUnlock === "function") {
        try {
          detachUnlock();
        } catch (_) {}
      }
      if (typeof detachObserver === "function") {
        try {
          detachObserver();
        } catch (_) {}
      }
    });
  };

  const hydrateBackendVideos = async () => {
    if (typeof fetchVideosBackend !== "function") return;
    if (isCommentsSheetOpen()) return;

    const reqSeq = ++hydrateSeq;
    isHydratingFeed = true;

    const stored = readStoredSession?.() || {};
    const uid = String(activeUser?.uid || savedProfile?.uid || stored?.uid || "").trim();
    const token = getAuthTokenSafe();

    try {
      let res = await fetchVideosBackend({ allUsers: true, token });
      let remoteVideos = Array.isArray(res?.videos)
        ? res.videos.filter((v) => !isClipDeleted(v))
        : [];

      if (!remoteVideos.length && (uid || token)) {
        res = await fetchVideosBackend({ uid, token });
        remoteVideos = Array.isArray(res?.videos)
          ? res.videos.filter((v) => !isClipDeleted(v))
          : [];
      }

      if (reqSeq !== hydrateSeq || !isHomeStillActive() || isCommentsSheetOpen()) return;

      if (!remoteVideos.length) {
        clips = clips.filter((c) => !isClipDeleted(c));
        if (!clips.length && !posts.length && feedEl) {
          feedEl.innerHTML = `<div class="empty-state">No videos or posts yet. Tap + to create one.</div>`;
        }
        return;
      }

      const buildSig = (list) =>
        list
          .map(
            (c) =>
              `${clipDedupeKey(c)}:${Number(c.likes || 0)}:${Number(c.commentsCount || c.comments || 0)}:${Boolean(c.liked)}:${Boolean(c.restricted)}`
          )
          .join("|");

      const prevSig = buildSig(clips);
      const remoteMap = new Map(remoteVideos.map((v) => [clipDedupeKey(v), v]));
      clips = mergeUniqueClips(remoteVideos, clips).map((item) => {
        const remote = remoteMap.get(clipDedupeKey(item));
        if (!remote) return item;
        const reason = getRestrictionReason(remote);
        return {
          ...item,
          likes: remote.likes ?? item.likes,
          likesCount: remote.likesCount ?? remote.likes ?? item.likes,
          commentsCount: remote.commentsCount ?? item.commentsCount,
          liked: typeof remote.liked === "boolean" ? remote.liked : item.liked,
          viewerHasLiked:
            typeof remote.viewerHasLiked === "boolean" ? remote.viewerHasLiked : remote.liked,
          restricted: Boolean(remote.restricted || reason),
          restrictedReason: reason || item.restrictedReason || "",
          moderationReason: reason || item.moderationReason || "",
          restrictedAt: remote.restrictedAt ?? item.restrictedAt ?? null
        };
      });
      const nextSig = buildSig(clips);

      if (nextSig !== prevSig || Boolean(feedEl?.querySelector(".empty-state"))) {
        rebuildAvatarMap();
        renderHomeExperience(
          feedEl,
          searchInput?.value || "",
          isHomeStillActive,
          isObserverActive,
          setObservers
        );
      } else if (feedEl) {
        clips.forEach((c) => updateCardDomInPlace(feedEl, "video", c.id, c));
        reattachHomeReelObservers();
      }
    } catch (err) {
      console.warn("[home] hydrateBackendVideos failed:", err);
      if (reqSeq === hydrateSeq && !clips.length && !posts.length && feedEl) {
        feedEl.innerHTML = `<div class="empty-state">Could not load feed. Pull or switch tabs to retry.</div>`;
      }
    } finally {
      if (reqSeq === hydrateSeq) {
        isHydratingFeed = false;
      }
    }
  };

  const onProfileUpdated = (event) => {
    const detail = event?.detail || {};
    if (detail.profile) savedProfile = detail.profile;
    if (detail.user) activeUser = detail.user;
    rebuildAvatarMap();
    if (!isRouteHomeSafe() || !isHomeStillActive()) {
      stopAllHomeVideos();
      return;
    }
    if (isCommentsSheetOpen()) return;
    renderHomeExperience(
      feedEl,
      searchInput?.value || "",
      isHomeStillActive,
      isObserverActive,
      setObservers
    );
  };
  window.addEventListener("vezlivo:profile-updated", onProfileUpdated);

  const onAccountHydrated = (event) => {
    const detail = event?.detail || {};
    const prevUid = normalizeUid(activeUser?.uid || savedProfile?.uid);
    const nextUid = normalizeUid(detail.user?.uid || detail.session?.uid || detail.profile?.uid);

    if (prevUid !== nextUid) {
      clips = clips.map(({ liked, likedBy, ...rest }) => rest);
      posts = posts.map(({ liked, likedBy, ...rest }) => rest);
    }

    setHomeSessionState({
      posts: detail.posts,
      clips: detail.clips,
      user: detail.user,
      profile: detail.profile,
      session: detail.session,
      followed: detail.followed
    });
    if (!isRouteHomeSafe() || !isHomeStillActive()) {
      stopAllHomeVideos();
      return;
    }
    if (isCommentsSheetOpen()) return;
    const hasRenderedFeed = Boolean(feedEl?.querySelector(".reel-card, .post-card"));
    if (prevUid !== nextUid || !hasRenderedFeed) {
      renderHomeExperience(
        feedEl,
        searchInput?.value || "",
        isHomeStillActive,
        isObserverActive,
        setObservers
      );
    }
  };
  window.addEventListener("vezlivo:account-hydrated", onAccountHydrated);

  const onPageShown = () => {
    clearStaleCommentsOverlayState();
    if (!isRouteHomeSafe() || !isHomeStillActive() || isCommentsSheetOpen()) return;
    if (feedEl) {
      const hasCards = Boolean(feedEl.querySelector(".reel-card, .post-card"));
      if (!hasCards && (clips.length || posts.length)) {
        renderHomeExperience(
          feedEl,
          searchInput?.value || "",
          isHomeStillActive,
          isObserverActive,
          setObservers
        );
      } else {
        clips.forEach((c) => updateCardDomInPlace(feedEl, "video", c.id, c));
        posts.forEach((p) => updateCardDomInPlace(feedEl, "post", p.id, p));
        reattachHomeReelObservers();
      }
    }
    void hydrateBackendVideos();
  };
  window.addEventListener("vezlivo:page-shown", onPageShown);

  const onCreateClosed = () => {
    clearStaleCommentsOverlayState();
    if (!isRouteHomeSafe() || !isHomeStillActive()) return;
    reattachHomeReelObservers();
  };
  window.addEventListener("vezlivo:create-closed", onCreateClosed);

  const visibilityObserver = new MutationObserver(() => {
    if (!isHomeStillActive()) {
      stopAllHomeVideos();
    } else if (feedEl && !isCommentsSheetOpen()) {
      clearStaleCommentsOverlayState();
      const hasCards = Boolean(feedEl.querySelector(".reel-card, .post-card"));
      if (!hasCards && (clips.length || posts.length)) {
        renderHomeExperience(
          feedEl,
          searchInput?.value || "",
          isHomeStillActive,
          isObserverActive,
          setObservers
        );
      } else {
        clips.forEach((c) => updateCardDomInPlace(feedEl, "video", c.id, c));
        posts.forEach((p) => updateCardDomInPlace(feedEl, "post", p.id, p));
        reattachHomeReelObservers();
      }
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
          try {
            stopFeedObservers();
          } catch (_) {}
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
    if (activeFeedListEl === feedEl) {
      activeFeedListEl = null;
    }
    if (typeof stopFeedObservers === "function") {
      try {
        stopFeedObservers();
      } catch (_) {}
      stopFeedObservers = null;
    }
    stopAllHomeVideos();
    window.removeEventListener("vezlivo:profile-updated", onProfileUpdated);
    window.removeEventListener("vezlivo:account-hydrated", onAccountHydrated);
    window.removeEventListener("vezlivo:page-shown", onPageShown);
    window.removeEventListener("vezlivo:create-closed", onCreateClosed);
    visibilityObserver.disconnect();
    navStopBindings.forEach(([btn, fn]) => btn.removeEventListener("click", fn));
  };

  container.querySelectorAll(".home-feed-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      if (typeof stopFeedObservers === "function") {
        try {
          stopFeedObservers();
        } catch (_) {}
        stopFeedObservers = null;
      }
      stopAllHomeVideos();
      activeTab = tabBtn.getAttribute("data-tab") || "For You";
      container.querySelectorAll(".home-feed-tab").forEach((b) => {
        b.classList.toggle("active", b === tabBtn);
      });
      renderHomeExperience(
        feedEl,
        searchInput?.value || "",
        isHomeStillActive,
        isObserverActive,
        setObservers
      );
      void hydrateBackendVideos();
    });
  });

  const triggerCreate = async (initialSound = null) => {
    if (typeof stopFeedObservers === "function") {
      try {
        stopFeedObservers();
      } catch (_) {}
      stopFeedObservers = null;
    }
    stopAllHomeVideos();
    await openCreateModal({
      currentUser: activeUser || savedProfile || { name: "Member", handle: "", email: "", avatar: "" },
      initialSound,
      onCreated: (kind, createdItem) => {
        if (!isHomeStillActive()) return;
        if (kind === "video" || kind === "photo") {
          clips = mergeUniqueClips([createdItem], clips);
        } else if (createdItem) {
          posts = [createdItem, ...posts];
        }
        rebuildAvatarMap();
        renderHomeExperience(
          feedEl,
          searchInput?.value || "",
          isHomeStillActive,
          isObserverActive,
          setObservers
        );
      }
    });
    if (isHomeStillActive()) {
      reattachHomeReelObservers();
    }
  };

  /** @type {any} */ (window).openVezlivoCreateModal = triggerCreate;

  searchIconBtn?.addEventListener("click", () => {
    searchBox?.classList.toggle("hidden");
    if (searchBox && !searchBox.classList.contains("hidden")) {
      searchInput?.focus();
    }
  });

  searchClearBtn?.addEventListener("click", () => {
    if (searchInput) searchInput.value = "";
    renderHomeExperience(feedEl, "", isHomeStillActive, isObserverActive, setObservers);
  });

  searchCancelBtn?.addEventListener("click", () => {
    if (searchInput) searchInput.value = "";
    searchBox?.classList.add("hidden");
    renderHomeExperience(feedEl, "", isHomeStillActive, isObserverActive, setObservers);
  });

  searchInput?.addEventListener("input", () => {
    renderHomeExperience(
      feedEl,
      searchInput.value,
      isHomeStillActive,
      isObserverActive,
      setObservers
    );
  });

  void hydrateBackendVideos();
  renderHomeExperience(feedEl, "", isHomeStillActive, isObserverActive, setObservers);
}

function renderHomeExperience(
  listEl,
  query = "",
  isHomeStillActive = () => true,
  isObserverActive = () => true,
  onObserversReady = null
) {
  if (!listEl) return;

  if (!isRouteHomeSafe() || !isHomeStillActive()) {
    stopAllHomeVideos();
    return;
  }

  if (typeof onObserversReady === "function") {
    try {
      onObserversReady(null);
    } catch (_) {}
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

  const orderedClips = applyTabOrderingAndFilter(
    clips.filter((c) => !isClipDeleted(c) && matchesSearch(c, true)),
    activeTab
  );

  const standalonePosts = applyTabOrderingAndFilter(
    posts.filter(
      (p) =>
        p.mediaType !== "text-reel" &&
        !deletedPostIds.has(String(p?.id || "")) &&
        matchesSearch(p, false)
    ),
    activeTab
  );

  if (!orderedClips.length && !standalonePosts.length) {
    listEl.innerHTML = `<div class="empty-state">${
      isHydratingFeed ? "Loading feed..." : "No videos or posts yet. Tap + to create one."
    }</div>`;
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
      const clipProfileAttrs = getPublicProfileAttrs(clip);
      const clipWithCleanComments = { ...clip, commentsList: comments };
      const isFirst = idx === 0;
      const shouldAttachInitial =
        isFirst || (!q && lastWatchedClipId && String(clip.id) === String(lastWatchedClipId));
      const playableSrc = resolvePlayableMediaSrc(clip);
      const posterSrc = resolvePosterUrl(clip);

      const stageMediaHtml = playableSrc
        ? `<video
             class="reel-video-el"
             ${
               shouldAttachInitial
                 ? `src="${escapeHtml(playableSrc)}" preload="${isFirst ? "auto" : "metadata"}" ${isFirst ? "autoplay" : ""}`
                 : `preload="none"`
             }
             ${posterSrc ? `poster="${escapeHtml(posterSrc)}"` : ""}
             data-vz-src="${escapeHtml(playableSrc)}"
             playsinline
             muted
             loop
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
            <span class="reel-ff-badge hidden">⏩ 1.75x</span>
          </div>

          <div class="reel-center-transport hidden">
            <button type="button" class="reel-circle-step reel-rew-10-btn" aria-label="Rewind 10 seconds">↺ 10s</button>
            <button type="button" class="reel-circle-play reel-play-btn" aria-label="Play or pause">▶</button>
            <button type="button" class="reel-circle-step reel-ff-10-btn" aria-label="Fast forward 10 seconds">10s ↻</button>
          </div>

          <div class="reel-right-rail">
            <div class="reel-avatar-wrap" ${clipProfileAttrs} style="cursor:pointer;">
              <div class="reel-avatar" style="overflow:hidden;">${renderAvatarContent(clip, displayAuthor)}</div>
              <span class="reel-follow-plus">+</span>
            </div>

            ${renderReelLikeButton(clipWithCleanComments, activeUser)}
            ${renderReelCommentButton(clipWithCleanComments)}
            ${renderReelFavoriteButton(clipWithCleanComments, activeUser)}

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
              <span class="reel-author" ${clipProfileAttrs} style="cursor:pointer;">${escapeHtml(displayAuthor)}</span>
              <span class="verified-badge">✓</span>
            </div>
            ${captionText ? `<p class="reel-caption">${escapeHtml(captionText)}</p>` : ""}

            <div class="reel-bottom-scrubber hidden">
              <span class="reel-time-pill">0:00 / 0:00</span>
              <input type="range" class="reel-seek-input" min="0" max="100" step="0.1" value="0" aria-label="Seek video" />
            </div>
          </div>

          ${renderCommentsPanel(clipWithCleanComments, "video", { isReel: true })}
        </article>
      `;
    })
    .join("");

  const postCardsHtml = standalonePosts
    .map((item) => {
      const comments = filterComments(item.commentsList);
      const shareCount = Number(item.shares || 0);
      const displayAuthor = resolveDisplayAuthor(item, "Member");
      const postProfileAttrs = getPublicProfileAttrs(item);
      const postBodyText = cleanFeedCaption(item.text);
      const postWithCleanComments = { ...item, commentsList: comments };

      return `
        <article class="post-card" data-id="${escapeHtml(item.id)}" data-kind="post">
          <div class="post-header">
            <div class="post-user" ${postProfileAttrs} style="cursor:pointer;">
              <div class="avatar-circle" style="overflow:hidden;">${renderAvatarContent(item, displayAuthor)}</div>
              <div>
                <div class="post-author">${escapeHtml(displayAuthor)} <span class="verified-badge">✓</span></div>
                ${item.time ? `<div class="post-meta">${escapeHtml(item.time)}</div>` : ""}
              </div>
            </div>
            <button type="button" class="post-more" data-id="${escapeHtml(item.id)}" aria-label="More options" style="background:none;border:none;color:inherit;cursor:pointer;font-size:18px;line-height:1;padding:4px 6px;">•••</button>
          </div>

          ${postBodyText ? `<p class="post-body">${escapeHtml(postBodyText)}</p>` : ""}

          <div class="post-stats">
            <span>${formatLikeCount(item.likes)} Likes</span>
            <span>${formatCommentCount(comments.length)} Comments</span>
            <span>${shareCount} Shares</span>
          </div>

          <div class="post-actions">
            ${renderPostLikeButton(postWithCleanComments, activeUser)}
            ${renderPostCommentButton(postWithCleanComments)}
            ${renderPostFavoriteButton(postWithCleanComments, activeUser)}
            <button type="button" class="action-btn share-btn" data-id="${escapeHtml(item.id)}" data-kind="post">Share</button>
          </div>

          ${renderCommentsPanel(postWithCleanComments, "post")}
        </article>
      `;
    })
    .join("");

  listEl.innerHTML = `${videoCardsHtml}${postCardsHtml}`;

  listEl
    .querySelectorAll(
      ".reel-right-rail, .reel-right-rail button, .like-btn, .favorite-btn, .comment-toggle-btn, .share-btn, .post-more, .reel-avatar-wrap, .reel-author, .post-user, .vz-comment-avatar, .vz-comment-user"
    )
    .forEach((el) => {
      ["pointerdown", "pointerup", "touchstart"].forEach((evt) => {
        el.addEventListener(evt, (e) => {
          e.stopPropagation();
        });
      });
    });

  const gestureCleanups = [];
  const reelCards = Array.from(listEl.querySelectorAll(".reel-card"));
  reelCards.forEach((cardEl, index) => {
    const clipData = orderedClips[index];
    const videoEl = /** @type {HTMLVideoElement | null} */ (
      cardEl.querySelector("video.reel-video-el")
    );
    if (videoEl) {
      const shouldAttachInitial =
        index === 0 || (!q && lastWatchedClipId && String(clipData?.id) === String(lastWatchedClipId));
      reviveVideoForHome(videoEl, resolvePlayableMediaSrc(clipData), {
        attach: shouldAttachInitial,
        posterUrl: resolvePosterUrl(clipData),
        priority: index === 0
      });

      const clearLoadError = () => {
        cardEl.querySelector(".reel-load-error")?.remove();
      };

      videoEl.addEventListener("loadedmetadata", clearLoadError);
      videoEl.addEventListener("loadeddata", clearLoadError);
      videoEl.addEventListener("canplay", clearLoadError);

      if (index === 0 && !lastWatchedClipId && isObserverActive()) {
        const playWhenReady = () => {
          if (isObserverActive()) videoEl.play().catch(() => {});
        };
        if (videoEl.readyState >= 2) {
          playWhenReady();
        } else {
          videoEl.addEventListener("loadeddata", playWhenReady, { once: true });
          videoEl.addEventListener("canplay", playWhenReady, { once: true });
        }
      }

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

      const detachGesture = attachReelGestures(cardEl, videoEl, isObserverActive);
      if (typeof detachGesture === "function") {
        gestureCleanups.push(detachGesture);
      }
    }
  });

  const detachReelObserver = observeReelVideos(reelCards, "video.reel-video-el", isObserverActive);
  const detachUnlock = unlockVideosOnFirstTap(listEl, "video.reel-video-el", isObserverActive);
  if (typeof onObserversReady === "function") {
    onObserversReady(() => {
      gestureCleanups.forEach((fn) => {
        try {
          fn();
        } catch (_) {}
      });
      if (typeof detachUnlock === "function") {
        try {
          detachUnlock();
        } catch (_) {}
      }
      if (typeof detachReelObserver === "function") {
        try {
          detachReelObserver();
        } catch (_) {}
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
    } else {
      posts = posts.map((p) => (String(p.id) === String(id) ? updater(p) : p));
    }
  };

  const storedSession = readStoredSession?.() || null;
  const currentUserObj =
    activeUser || savedProfile || storedSession || { name: "Member", email: "", handle: "" };
  const commentOpts = {
    currentUser: currentUserObj
  };
  const backendBase = getBackendBaseSafe();
  const likeOpts = {
    currentUser: currentUserObj,
    ...(backendBase ? { apiBase: backendBase } : {}),
    getToken: () => getAuthTokenSafe()
  };

  bindLikeButtons(
    listEl,
    mutateItem,
    (kind, id, updatedItem) => {
      if (updatedItem) {
        mutateItem(kind, id, (prev) => ({
          ...prev,
          liked: Boolean(updatedItem.liked),
          likes: Number(updatedItem.likes ?? prev?.likes ?? 0)
        }));
      }
      const next = findItem(kind, id);
      updateCardDomInPlace(listEl, kind, id, next);
      if (next) {
        emitEngagementSync({
          kind,
          id,
          liked: Boolean(next.liked),
          likes: Number(next.likes ?? 0)
        });
      }
    },
    likeOpts
  );

  bindFavoriteButtons(
    listEl,
    mutateItem,
    (kind, id) => {
      const next = findItem(kind, id);
      updateCardDomInPlace(listEl, kind, id, next);
    },
    commentOpts
  );

  bindComments(
    listEl,
    mutateItem,
    (kind, id) => {
      const next = findItem(kind, id);
      updateCardDomInPlace(listEl, kind, id, next);
      if (next) {
        const count = Math.max(
          filterComments(next.commentsList).length,
          Number(next.commentsCount ?? next.comments ?? 0)
        );
        emitEngagementSync({ kind, id, commentsCount: count });
      }
    },
    commentOpts
  );

  const openSoundSheetForClipId = (rawId) => {
    if (typeof onObserversReady === "function") {
      try {
        onObserversReady(null);
      } catch (_) {}
    }
    stopAllHomeVideos();
    const matchedClip = clips.find((c) => String(c.id) === String(rawId));
    if (!matchedClip) return;

    openSoundDetailSheet({
      clip: matchedClip,
      allClips: clips,
      onCreated: (kind, createdItem) => {
        if (!isHomeStillActive()) return;
        if (kind === "video" || kind === "photo") {
          clips = mergeUniqueClips([createdItem], clips);
        } else if (createdItem) {
          posts = [createdItem, ...posts];
        }
        rebuildAvatarMap();
        renderHomeExperience(
          listEl,
          query,
          isHomeStillActive,
          isObserverActive,
          onObserversReady
        );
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

  const openActionsForItem = (kind, id) => {
    const currentItem = findItem(kind, id);
    if (!currentItem) return;

    openShareSheetModal({
      item: currentItem,
      kind,
      currentUser: currentUserObj,
      onIncrementShare: () => {
        mutateItem(kind, id, (item) => ({ ...item, shares: Number(item.shares || 0) + 1 }));
        const next = findItem(kind, id);
        updateCardDomInPlace(listEl, kind, id, next);
        if (next) {
          emitEngagementSync({ kind, id, shares: Number(next.shares || 0) });
        }
      },
      onReportItem: ({ reason, details }) =>
        submitContentReport({
          targetType: kind,
          item: currentItem,
          reason,
          details
        }),
      onDeleteItem: async ({ mode = "deleted", actorRole = "owner", reason = "" } = {}) => {
        await deleteContentBackend({ kind, item: currentItem, id, mode, reason });

        const resolvedReason = String(reason || DEFAULT_RESTRICTION_REASON).trim();
        const restrictionMeta =
          mode === "restricted"
            ? {
                mode: "restricted",
                actorRole,
                reason: resolvedReason,
                moderatedAt: new Date().toISOString()
              }
            : null;

        if (kind === "video") {
          rememberDeletedClip(currentItem, id, restrictionMeta);
          clips = clips.filter((c) => String(c.id) !== String(id) && !isClipDeleted(c));
        } else {
          const cleanPostId = String(currentItem?.id || id || "").trim();
          if (cleanPostId) deletedPostIds.add(cleanPostId);
          posts = posts.filter((p) => String(p.id) !== String(id));
        }

        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent("vezlivo:content-deleted", {
              detail: {
                source: "home",
                kind,
                id: String(id),
                item: currentItem,
                mode,
                actorRole,
                restricted: mode === "restricted",
                moderationReason: mode === "restricted" ? resolvedReason : null,
                restrictedReason: mode === "restricted" ? resolvedReason : null
              }
            })
          );
        }

        if (isHomeStillActive()) {
          renderHomeExperience(
            listEl,
            query,
            isHomeStillActive,
            isObserverActive,
            onObserversReady
          );
        }
      }
    });
  };

  listEl.querySelectorAll(".share-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-id");
      const rawKind = btn.getAttribute("data-kind");
      const kind = rawKind === "video" ? "video" : "post";
      openActionsForItem(kind, id);
    });
  });

  listEl.querySelectorAll(".post-more").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-id") || btn.closest(".post-card")?.getAttribute("data-id");
      openActionsForItem("post", id);
    });
  });
}
