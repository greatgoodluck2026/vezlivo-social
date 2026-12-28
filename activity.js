import { isItemLikedByUser } from "./likes.js";
import { getBackendUrl, getStoredAuthToken, readStoredSession } from "./platform.js";

const READ_NOTIFS_KEY = "vz_read_activity_ids_v1";
const READ_CHATS_KEY = "vz_read_chat_ids_v1";

let sessionInboxMessages = [];
let sessionBackendNotifications = [];
let activeNotificationOwnerKey = "";
let activeFilter = "all";
let inboxExpanded = false;
let lastRenderArgs = null;
let catalogCache = { ownerKey: "", fetchedAt: 0, byId: new Map() };
let cleanupActivityListeners = null;
let activityOpenSeq = 0;

function getOwnerScopeKey(user) {
  const u = user || readStoredSession?.() || null;
  if (!u) return "";
  const uid = String(u.uid || "").trim().toLowerCase();
  if (uid) return `uid:${uid}`;
  const email = String(u.email || "").trim().toLowerCase();
  if (email) return `email:${email}`;
  const handle = normalizeHandle(u.handle);
  return handle ? `handle:${handle}` : "";
}

function syncCatalogCacheScope(ownerKey) {
  if (catalogCache.ownerKey !== ownerKey) {
    catalogCache = { ownerKey, fetchedAt: 0, byId: new Map() };
  }
}

export function setActivityNotifications(notifications = [], user = null) {
  const scope = getOwnerScopeKey(user);
  if (scope) {
    activeNotificationOwnerKey = scope;
    syncCatalogCacheScope(scope);
  }
  sessionBackendNotifications = Array.isArray(notifications) ? [...notifications] : [];
}

export function resetActivityClientState() {
  sessionBackendNotifications = [];
  sessionInboxMessages = [];
  catalogCache = { ownerKey: activeNotificationOwnerKey, fetchedAt: 0, byId: new Map() };
  try {
    sessionStorage.removeItem(READ_NOTIFS_KEY);
    sessionStorage.removeItem(READ_CHATS_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function mergeActivityNotifications(existing = [], incoming = []) {
  const map = new Map();
  for (const item of [
    ...(Array.isArray(incoming) ? incoming : []),
    ...(Array.isArray(existing) ? existing : [])
  ]) {
    if (!item || item.id == null) continue;
    const key = String(item.id);
    if (!map.has(key)) map.set(key, item);
  }
  return Array.from(map.values()).sort(
    (a, b) =>
      (parseTimestamp(b?.createdAt) ?? b?.timestamp ?? 0) -
      (parseTimestamp(a?.createdAt) ?? a?.timestamp ?? 0)
  );
}

function safeParseIdSet(storageKey) {
  try {
    const raw = sessionStorage.getItem(storageKey);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  } catch {
    return new Set();
  }
}

function saveIdSet(storageKey, set) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(Array.from(set)));
  } catch {
    // Ignore storage quota/private-mode errors
  }
}

function getReadNotifIds() {
  return safeParseIdSet(READ_NOTIFS_KEY);
}

function getReadChatIds() {
  return safeParseIdSet(READ_CHATS_KEY);
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function normalizeHandle(handle) {
  const clean = String(handle || "").trim().toLowerCase();
  if (!clean) return "";
  return clean.startsWith("@") ? clean : `@${clean}`;
}

function extractSlugFromIdLikeString(raw) {
  let s = String(raw || "").trim();
  s = s.replace(/^(email|uid|user|id)[_:\s-]+/i, "").trim();
  if (s.includes("@")) s = s.split("@")[0] || s;
  return s.replace(/^@+/, "").trim();
}

function toCleanNickname(rawVal) {
  const original = String(rawVal || "").trim();
  if (!original) return "Member";

  let cleaned = original.replace(/^(email|uid|user|id)[_:\s-]+/i, "").trim();
  if (cleaned.includes("@") && !cleaned.includes(" ")) {
    cleaned = cleaned.split("@")[0] || cleaned;
  }

  cleaned = cleaned
    .replace(/^@+/, "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "Member";

  if (
    !original.includes(" ") &&
    (original.includes(":") || original.includes("@") || original.includes("_"))
  ) {
    return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  return cleaned;
}

function extractComparableKeys(val) {
  const keys = new Set();
  const raw = String(val || "").trim().toLowerCase();
  if (!raw) return keys;

  keys.add(raw);
  const stripped = raw.replace(/^(email|uid|user|id)[_:\s-]+/i, "").trim();
  if (stripped) {
    keys.add(stripped);
    keys.add(stripped.replace(/^@+/, ""));
    if (stripped.includes("@")) {
      const localPart = stripped.split("@")[0].trim();
      if (localPart) keys.add(localPart);
    }
  }
  return keys;
}

function hasKeyOverlap(keysA, keysB) {
  for (const k of keysA) {
    if (k && keysB.has(k)) return true;
  }
  return false;
}

function isSelfLikeNotification(notif, currentUser, matchedMedia = null) {
  const kind = String(notif?.type || notif?.kind || "").toLowerCase();
  if (kind !== "like") return false;

  const user = currentUser || readStoredSession?.() || null;
  const actorKeys = new Set([
    ...extractComparableKeys(notif?.actorUid),
    ...extractComparableKeys(notif?.actorEmail),
    ...extractComparableKeys(notif?.actorHandle),
    ...extractComparableKeys(notif?.actorName),
    ...extractComparableKeys(notif?.actor)
  ]);

  if (user) {
    const myKeys = new Set([
      ...extractComparableKeys(user?.uid),
      ...extractComparableKeys(user?.id),
      ...extractComparableKeys(user?.email),
      ...extractComparableKeys(user?.handle),
      ...extractComparableKeys(user?.name)
    ]);
    if (hasKeyOverlap(actorKeys, myKeys)) return true;
  }

  const ownerKeys = new Set([
    ...extractComparableKeys(notif?.ownerUid),
    ...extractComparableKeys(notif?.ownerEmail),
    ...extractComparableKeys(notif?.ownerHandle),
    ...extractComparableKeys(matchedMedia?.uid),
    ...extractComparableKeys(matchedMedia?.authorUid),
    ...extractComparableKeys(matchedMedia?.email),
    ...extractComparableKeys(matchedMedia?.handle),
    ...extractComparableKeys(matchedMedia?.author)
  ]);
  if (hasKeyOverlap(actorKeys, ownerKeys)) return true;

  return false;
}

function parseTimestamp(input) {
  if (!input || input === "Recent" || input === "Just now") return null;
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  const parsed = Date.parse(String(input));
  return Number.isFinite(parsed) ? parsed : null;
}

export function formatTimeAgo(input) {
  if (!input || input === "Recent" || input === "Just now") {
    return input === "Just now" ? "Just now" : "Recent";
  }
  const parsed = parseTimestamp(input);
  if (parsed == null) return String(input);

  const diffSec = Math.max(0, Math.floor((Date.now() - parsed) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  const diffWk = Math.floor(diffDay / 7);
  return `${diffWk}w ago`;
}

function getDateBucketLabel(timestampMs) {
  if (timestampMs == null) return "Today";
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;

  if (timestampMs >= startOfToday) return "Today";
  if (timestampMs >= startOfYesterday) return "Yesterday";

  return new Date(timestampMs).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric"
  });
}

function isSameActorAsCreator(actor, item) {
  const creatorKeys = new Set([
    ...extractComparableKeys(item?.email),
    ...extractComparableKeys(item?.handle),
    ...extractComparableKeys(item?.author),
    ...extractComparableKeys(item?.name),
    ...extractComparableKeys(item?.uid),
    ...extractComparableKeys(item?.authorUid)
  ]);

  const actorKeys = new Set([
    ...extractComparableKeys(actor?.raw),
    ...extractComparableKeys(actor?.email),
    ...extractComparableKeys(actor?.handle),
    ...extractComparableKeys(actor?.name),
    ...extractComparableKeys(actor?.uid)
  ]);

  return hasKeyOverlap(actorKeys, creatorKeys);
}

function extractLikeActors(item, currentUser) {
  const actors = [];
  const seenDedupKey = new Set();

  const pushActor = (entry, fallbackKey = "") => {
    if (!entry) return;
    let actorObj = null;

    if (typeof entry === "string") {
      const clean = entry.trim();
      if (!clean) return;
      actorObj = {
        raw: clean,
        name: toCleanNickname(clean),
        handle: normalizeHandle(extractSlugFromIdLikeString(clean)),
        email: clean.includes("@")
          ? clean.replace(/^email[:_\s-]*/i, "").trim().toLowerCase()
          : "",
        uid: "",
        likedAt: item.likedAt || item.updatedAt || item.createdAt || item.time || ""
      };
    } else if (typeof entry === "object") {
      const rawCandidate =
        entry.name ||
        entry.author ||
        entry.userName ||
        entry.nickname ||
        entry.handle ||
        entry.email ||
        entry.uid ||
        fallbackKey ||
        "Member";
      actorObj = {
        raw: String(rawCandidate),
        name: toCleanNickname(rawCandidate),
        handle: normalizeHandle(entry.handle || entry.userHandle || ""),
        email: String(entry.email || entry.userEmail || "").trim().toLowerCase(),
        uid: String(entry.uid || fallbackKey || "").trim().toLowerCase(),
        likedAt:
          entry.likedAt ||
          entry.timestamp ||
          entry.time ||
          item.likedAt ||
          item.updatedAt ||
          item.time ||
          ""
      };
    }

    if (!actorObj || isSameActorAsCreator(actorObj, item)) return;
    if (currentUser && isSameActorAsCreator(actorObj, currentUser)) return;
    const dedupKey = actorObj.name.toLowerCase();
    if (!dedupKey || seenDedupKey.has(dedupKey)) return;
    seenDedupKey.add(dedupKey);
    actors.push(actorObj);
  };

  if (Array.isArray(item?.likeDetails)) {
    item.likeDetails.forEach((e, i) => pushActor(e, `like-${i}`));
  }
  if (Array.isArray(item?.likedByDetails)) {
    item.likedByDetails.forEach((e, i) => pushActor(e, `likedByDetail-${i}`));
  }
  if (Array.isArray(item?.likedBy)) {
    item.likedBy.forEach((e, i) => pushActor(e, `likedBy-${i}`));
  } else if (item?.likedBy && typeof item.likedBy === "object") {
    Object.entries(item.likedBy).forEach(([key, val]) => {
      if (val) pushActor(typeof val === "object" ? val : { uid: key }, key);
    });
  }

  // Intentionally do NOT synthesize a self-like notification when currentUser likes their own item
  void isItemLikedByUser;

  return actors;
}

export function getInboxMessages() {
  return Array.isArray(sessionInboxMessages) ? [...sessionInboxMessages] : [];
}

export function saveInboxMessages(messages) {
  sessionInboxMessages = Array.isArray(messages) ? [...messages] : [];
}

export function mergeInboxMessages(localList, remoteList) {
  const map = new Map();
  for (const msg of Array.isArray(remoteList) ? remoteList : []) {
    if (msg && msg.id != null) map.set(String(msg.id), msg);
  }
  for (const msg of Array.isArray(localList) ? localList : []) {
    if (!msg || msg.id == null) continue;
    if (!map.has(String(msg.id))) map.set(String(msg.id), msg);
  }
  return Array.from(map.values()).sort((a, b) => {
    const timeA = Date.parse(a?.createdAt || 0) || 0;
    const timeB = Date.parse(b?.createdAt || 0) || 0;
    return timeB - timeA;
  });
}

function isMessageUnread(msg, readChatIds, currentUser) {
  if (!msg || msg.id == null) return false;
  if (msg.read === true || msg.isRead === true) return false;
  if (readChatIds.has(String(msg.id))) return false;
  const myKeys = new Set([
    ...extractComparableKeys(currentUser?.email),
    ...extractComparableKeys(currentUser?.handle),
    ...extractComparableKeys(currentUser?.name),
    ...extractComparableKeys(currentUser?.uid)
  ]);
  const senderKeys = extractComparableKeys(msg.senderEmail || msg.sender);
  for (const k of senderKeys) {
    if (k && myKeys.has(k)) return false;
  }
  return true;
}

export function getUnreadMessagesCount(messages = getInboxMessages(), currentUser = null) {
  const readChatIds = getReadChatIds();
  return (Array.isArray(messages) ? messages : []).filter((m) =>
    isMessageUnread(m, readChatIds, currentUser)
  ).length;
}

export function markMessagesAsRead(messageIds = null) {
  const readChatIds = getReadChatIds();
  const targets = Array.isArray(messageIds)
    ? messageIds
    : getInboxMessages()
        .map((m) => m?.id)
        .filter((id) => id != null);
  targets.forEach((id) => readChatIds.add(String(id)));
  saveIdSet(READ_CHATS_KEY, readChatIds);
}

function collectProfileDomThumbnails() {
  const map = new Map();
  if (typeof document === "undefined") return map;

  document
    .querySelectorAll(".vz-profile-tile[data-id], [data-video-id], [data-clip-id], [data-post-id]")
    .forEach((el) => {
      const kindAttr = String(el.getAttribute("data-kind") || "").toLowerCase();
      const vid =
        el.getAttribute("data-video-id") ||
        el.getAttribute("data-clip-id") ||
        (kindAttr === "video" ? el.getAttribute("data-id") : "");
      const pid =
        el.getAttribute("data-post-id") ||
        (kindAttr === "post" ? el.getAttribute("data-id") : "");
      const img = el.querySelector("img[src]");
      const video = el.querySelector("video[poster]");
      const poster =
        el.getAttribute("data-poster-url") ||
        video?.getAttribute("poster") ||
        img?.getAttribute("src") ||
        "";
      if (!poster) return;
      if (vid) {
        const key = `video:${vid}`;
        map.set(key, poster);
        if (!catalogCache.byId.has(key)) {
          catalogCache.byId.set(key, {
            itemKind: "video",
            itemId: String(vid),
            videoUrl: "",
            posterUrl: poster,
            title: "Video"
          });
        }
      }
      if (pid) {
        const key = `post:${pid}`;
        map.set(key, poster);
        if (!catalogCache.byId.has(key)) {
          catalogCache.byId.set(key, {
            itemKind: "post",
            itemId: String(pid),
            videoUrl: "",
            posterUrl: poster,
            title: "Post"
          });
        }
      }
    });

  return map;
}

function buildMediaLookup(posts = [], clips = []) {
  const map = new Map();
  for (const clip of Array.isArray(clips) ? clips : []) {
    if (!clip?.id) continue;
    const videoUrl = String(clip.videoUrl || clip.src || clip.url || "").trim();
    const posterUrl = String(clip.posterUrl || clip.thumbUrl || clip.thumbnailUrl || "").trim();
    const title = String(clip.caption || clip.text || clip.title || "Video").trim();
    const entry = {
      itemKind: "video",
      itemId: String(clip.id),
      videoUrl,
      posterUrl,
      title,
      uid: clip.uid || clip.authorUid || "",
      authorUid: clip.authorUid || clip.uid || "",
      email: clip.email || "",
      handle: clip.handle || "",
      author: clip.author || ""
    };
    map.set(`video:${String(clip.id)}`, entry);
    if (videoUrl || posterUrl) catalogCache.byId.set(`video:${String(clip.id)}`, entry);
  }
  for (const post of Array.isArray(posts) ? posts : []) {
    if (!post?.id) continue;
    const entry = {
      itemKind: "post",
      itemId: String(post.id),
      videoUrl: String(post.videoUrl || "").trim(),
      posterUrl: String(post.imageUrl || post.posterUrl || post.thumbUrl || "").trim(),
      title: String(post.text || post.caption || "Post").trim(),
      uid: post.uid || post.authorUid || "",
      authorUid: post.authorUid || post.uid || "",
      email: post.email || "",
      handle: post.handle || "",
      author: post.author || ""
    };
    map.set(`post:${String(post.id)}`, entry);
  }
  return map;
}

function normalizePlayableVideoUrl(rawUrl) {
  const clean = String(rawUrl || "").trim();
  if (!clean) return "";
  if (
    clean.startsWith("http://") ||
    clean.startsWith("https://") ||
    clean.startsWith("/videos/")
  ) {
    return clean;
  }
  return "";
}

async function resolveFreshVideoMeta(item, signal = null, ownerKey = "", user = null) {
  const kind = String(item?.itemKind || item?.kind || "video").toLowerCase();
  const id = String(item?.itemId || "").trim();
  const cacheKey = `${kind}:${id}`;
  const existingUrl = normalizePlayableVideoUrl(item?.videoUrl);

  if (ownerKey) syncCatalogCacheScope(ownerKey);

  if (id && catalogCache.byId.has(cacheKey)) {
    const cached = catalogCache.byId.get(cacheKey);
    if (cached?.videoUrl || cached?.posterUrl) {
      return {
        videoUrl: cached.videoUrl || existingUrl,
        posterUrl: item?.posterUrl || cached.posterUrl || "",
        title: item?.videoTitle || cached.title || ""
      };
    }
  }

  const apiBase = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  const session = readStoredSession?.() || null;
  const uid = String(user?.uid || session?.uid || "").trim();
  const token = String(getStoredAuthToken?.() || session?.token || "").trim();
  if (!apiBase || !id) {
    return {
      videoUrl: existingUrl,
      posterUrl: String(item?.posterUrl || "").trim(),
      title: String(item?.videoTitle || "").trim()
    };
  }

  const now = Date.now();
  if (now - catalogCache.fetchedAt > 30_000) {
    catalogCache.fetchedAt = now;
    try {
      const headers = token ? { Authorization: `Bearer ${token}` } : {};
      const fetchOpts = signal ? { headers, signal } : { headers };
      const requests = [fetch(`${apiBase}/videos`, fetchOpts)];
      if (uid) {
        requests.push(fetch(`${apiBase}/videos?uid=${encodeURIComponent(uid)}`, fetchOpts));
      }
      if (token) {
        requests.push(fetch(`${apiBase}/me/likes?kind=video`, fetchOpts));
      }
      const results = await Promise.allSettled(requests);

      const collect = (list) => {
        if (!Array.isArray(list)) return;
        for (const v of list) {
          if (!v?.id) continue;
          const vUrl = normalizePlayableVideoUrl(v.videoUrl || v.src || v.url || "");
          const pUrl = String(v.posterUrl || v.thumbUrl || v.thumbnailUrl || "").trim();
          if (!vUrl && !pUrl) continue;
          catalogCache.byId.set(`video:${String(v.id)}`, {
            itemKind: "video",
            itemId: String(v.id),
            videoUrl: vUrl,
            posterUrl: pUrl,
            title: String(v.caption || v.text || v.title || "Video").trim(),
            uid: v.uid || v.authorUid || "",
            authorUid: v.authorUid || v.uid || "",
            email: v.email || "",
            handle: v.handle || "",
            author: v.author || ""
          });
        }
      };

      for (const res of results) {
        if (res.status === "fulfilled" && res.value?.ok) {
          const d = await res.value.json().catch(() => ({}));
          collect(d?.videos);
        }
      }
    } catch {
      // Keep existing URL if lookup fails
    }
  }

  const fresh = id ? catalogCache.byId.get(cacheKey) : null;
  return {
    videoUrl: fresh?.videoUrl || existingUrl,
    posterUrl: String(item?.posterUrl || fresh?.posterUrl || "").trim(),
    title: String(item?.videoTitle || fresh?.title || "").trim()
  };
}

function getNotifActionIcon(kind) {
  switch (String(kind || "").toLowerCase()) {
    case "comment_like":
      return "❤️";
    case "like":
      return "👍";
    case "reply":
      return "↩️";
    case "comment":
      return "💬";
    case "follow":
      return "➕";
    case "mention":
      return "@";
    default:
      return "▶";
  }
}

function collectActivityNotifications(
  posts = [],
  clips = [],
  follows = [],
  mentions = [],
  currentUser = null,
  backendNotifications = sessionBackendNotifications
) {
  const scope = getOwnerScopeKey(currentUser);
  if (scope) syncCatalogCacheScope(scope);

  const items = [];
  const seenIds = new Set();
  const readNotifIds = getReadNotifIds();
  const mediaLookup = buildMediaLookup(posts, clips);
  const domThumbs = collectProfileDomThumbnails();

  const pushUnique = (item) => {
    const idStr = String(item.id);
    if (seenIds.has(idStr)) return;
    seenIds.add(idStr);
    items.push({ ...item, read: item.read === true || readNotifIds.has(idStr) });
  };

  for (const [idx, n] of (Array.isArray(backendNotifications) ? backendNotifications : []).entries()) {
    const kind = String(n?.type || n?.kind || "like").toLowerCase();
    const itemKind = String(n?.itemKind || n?.kind || "video").toLowerCase();
    const itemId = String(n?.itemId || "").trim();
    const matched = itemId
      ? mediaLookup.get(`${itemKind}:${itemId}`) || catalogCache.byId.get(`${itemKind}:${itemId}`)
      : null;

    if (isSelfLikeNotification(n, currentUser, matched)) continue;

    const rawActor = n?.actorName || n?.actor || n?.handle || "";
    const actor = rawActor ? toCleanNickname(rawActor) : "Member";
    const rawTime = n?.createdAt || n?.time || n?.timestamp;
    const isVideo = itemKind === "video";
    const videoTitle = String(n?.videoTitle || matched?.title || (isVideo ? "Video" : "Post")).trim();
    const quoteText = String(n?.detail || n?.thumbText || "").trim();

    const defaultSummary =
      kind === "like"
        ? `${actor} liked your ${isVideo ? "video" : "post"}`
        : kind === "comment_like"
          ? quoteText
            ? `${actor} liked your comment: "${quoteText}"`
            : `${actor} liked your comment`
          : kind === "reply"
            ? quoteText
              ? `${actor} replied to your comment: "${quoteText}"`
              : `${actor} replied to your comment`
            : kind === "comment"
              ? quoteText
                ? `${actor} commented: "${quoteText}"`
                : `${actor} commented on your ${isVideo ? "video" : "post"}`
              : kind === "follow"
                ? `${actor} started following you`
                : `${actor} interacted with your ${isVideo ? "video" : "post"}`;

    const badge =
      kind === "comment_like"
        ? "Comment like"
        : kind === "reply"
          ? "Reply"
          : kind.charAt(0).toUpperCase() + kind.slice(1);

    const domPoster = itemId ? domThumbs.get(`${itemKind}:${itemId}`) || "" : "";
    const posterUrl = String(
      n?.posterUrl ||
        n?.thumbUrl ||
        n?.thumbnailUrl ||
        n?.imageUrl ||
        n?.mediaPosterUrl ||
        matched?.posterUrl ||
        domPoster ||
        ""
    ).trim();

    pushUnique({
      id: n?.id || `srv-${kind}-${itemId || idx}-${actor}`,
      kind,
      itemKind,
      itemId,
      commentId: String(n?.commentId || "").trim(),
      badge,
      actor,
      avatar: String(n?.actorAvatar || n?.avatar || "").trim(),
      summary: n?.summary || defaultSummary,
      detail: quoteText,
      videoTitle,
      timestamp: parseTimestamp(rawTime) ?? Date.now() - idx * 30_000,
      timeLabel: formatTimeAgo(rawTime),
      thumbText: videoTitle,
      videoUrl: normalizePlayableVideoUrl(n?.videoUrl || n?.mediaUrl || matched?.videoUrl || ""),
      posterUrl,
      read: Boolean(n?.read)
    });
  }

  for (const clip of Array.isArray(clips) ? clips : []) {
    const label = String(clip.caption || clip.text || "Video").trim();
    const clipVideoUrl = normalizePlayableVideoUrl(clip.videoUrl || clip.src || clip.url || "");
    const clipPosterUrl = String(clip.posterUrl || clip.thumbUrl || clip.thumbnailUrl || "").trim();
    for (const [idx, c] of (Array.isArray(clip.commentsList) ? clip.commentsList : []).entries()) {
      const commenterNickname = toCleanNickname(c.author || "Member");
      const commentUid = c.id ?? c.createdAt ?? c.time ?? idx;
      const rawTime = c.createdAt || c.time || clip.createdAt || clip.time;
      pushUnique({
        id: `vc-${clip.id}-${commentUid}-${idx}`,
        kind: "comment",
        itemKind: "video",
        itemId: String(clip.id || ""),
        badge: "Comment",
        actor: commenterNickname,
        summary: `${commenterNickname} commented: "${c.text || label}"`,
        detail: String(c.text || "").trim(),
        videoTitle: label,
        timestamp: parseTimestamp(rawTime) ?? Date.now() - idx * 60_000,
        timeLabel: formatTimeAgo(rawTime),
        thumbText: label,
        videoUrl: clipVideoUrl,
        posterUrl: clipPosterUrl,
        read: Boolean(c.read)
      });
    }
    extractLikeActors(clip, currentUser).forEach((liker, idx) => {
      const rawTime = liker.likedAt || clip.updatedAt || clip.createdAt || clip.time;
      pushUnique({
        id: `vl-${clip.id}-${liker.name}-${idx}`,
        kind: "like",
        itemKind: "video",
        itemId: String(clip.id || ""),
        badge: "Like",
        actor: liker.name,
        summary: `${liker.name} liked your video`,
        detail: "",
        videoTitle: label,
        timestamp: parseTimestamp(rawTime) ?? Date.now() - idx * 90_000,
        timeLabel: formatTimeAgo(rawTime),
        thumbText: label,
        videoUrl: clipVideoUrl,
        posterUrl: clipPosterUrl,
        read: false
      });
    });
  }

  for (const post of Array.isArray(posts) ? posts : []) {
    const label = String(post.text || "Post").slice(0, 48);
    const postPosterUrl = String(post.imageUrl || post.posterUrl || post.thumbUrl || "").trim();
    for (const [idx, c] of (Array.isArray(post.commentsList) ? post.commentsList : []).entries()) {
      const commenterNickname = toCleanNickname(c.author || "Member");
      const commentUid = c.id ?? c.createdAt ?? c.time ?? idx;
      const rawTime = c.createdAt || c.time || post.createdAt || post.time;
      pushUnique({
        id: `pc-${post.id}-${commentUid}-${idx}`,
        kind: "comment",
        itemKind: "post",
        itemId: String(post.id || ""),
        badge: "Comment",
        actor: commenterNickname,
        summary: `${commenterNickname} commented: "${c.text || label}"`,
        detail: String(c.text || "").trim(),
        videoTitle: label,
        timestamp: parseTimestamp(rawTime) ?? Date.now() - idx * 60_000,
        timeLabel: formatTimeAgo(rawTime),
        thumbText: label,
        posterUrl: postPosterUrl,
        read: Boolean(c.read)
      });
    }
    extractLikeActors(post, currentUser).forEach((liker, idx) => {
      const rawTime = liker.likedAt || post.updatedAt || post.createdAt || post.time;
      pushUnique({
        id: `pl-${post.id}-${liker.name}-${idx}`,
        kind: "like",
        itemKind: "post",
        itemId: String(post.id || ""),
        badge: "Like",
        actor: liker.name,
        summary: `${liker.name} liked your post`,
        detail: "",
        videoTitle: label,
        timestamp: parseTimestamp(rawTime) ?? Date.now() - idx * 90_000,
        timeLabel: formatTimeAgo(rawTime),
        thumbText: label,
        posterUrl: postPosterUrl,
        read: false
      });
    });
  }

  for (const [idx, f] of (Array.isArray(follows) ? follows : []).entries()) {
    const actor = toCleanNickname(f?.actor || f?.name || f?.handle || "Member");
    const rawTime = f?.createdAt || f?.time;
    pushUnique({
      id: f?.id || `follow-${actor}-${idx}`,
      kind: "follow",
      badge: "Follow",
      actor,
      summary: `${actor} started following you`,
      detail: "",
      timestamp: parseTimestamp(rawTime) ?? Date.now() - idx * 120_000,
      timeLabel: formatTimeAgo(rawTime),
      read: Boolean(f?.read)
    });
  }

  for (const [idx, m] of (Array.isArray(mentions) ? mentions : []).entries()) {
    const actor = toCleanNickname(m?.actor || m?.author || m?.handle || "Member");
    const rawTime = m?.createdAt || m?.time;
    pushUnique({
      id: m?.id || `mention-${actor}-${idx}`,
      kind: "mention",
      badge: "Mention",
      actor,
      summary: `${actor} mentioned you in a comment`,
      detail: m?.text || "",
      timestamp: parseTimestamp(rawTime) ?? Date.now() - idx * 120_000,
      timeLabel: formatTimeAgo(rawTime),
      read: Boolean(m?.read)
    });
  }

  return items.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
}

async function fetchNotificationsFromBackend(user) {
  const apiBase = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  const token = String(getStoredAuthToken?.() || readStoredSession?.()?.token || "").trim();
  if (!apiBase || !token) return null;

  try {
    const res = await fetch(`${apiBase}/notifications`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    const list = Array.isArray(data?.notifications)
      ? data.notifications
      : Array.isArray(data)
        ? data
        : null;
    if (!list) return null;
    setActivityNotifications(list, user);
    return list;
  } catch {
    return null;
  }
}

export function getUnreadActivityCount({
  posts = [],
  clips = [],
  follows = [],
  mentions = [],
  currentUser = null
} = {}) {
  const items = collectActivityNotifications(posts, clips, follows, mentions, currentUser);
  return items.filter((item) => !item.read).length;
}

function syncReadNotificationsToBackend(ids) {
  const cleanIds = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))];
  if (!cleanIds.length) return;
  const apiBase = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  const token = String(getStoredAuthToken?.() || readStoredSession?.()?.token || "").trim();
  if (!apiBase || !token) return;

  void fetch(`${apiBase}/notifications/read`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({ ids: cleanIds }),
    keepalive: true
  }).catch(() => {});
}

export function markNotificationAsRead(notifId) {
  if (!notifId) return;
  const idStr = String(notifId);
  const readNotifIds = getReadNotifIds();
  readNotifIds.add(idStr);
  saveIdSet(READ_NOTIFS_KEY, readNotifIds);
  syncReadNotificationsToBackend([idStr]);
}

export function markAllNotificationsAsRead(items = []) {
  const readNotifIds = getReadNotifIds();
  const ids = [];
  items.forEach((item) => {
    if (item?.id != null) {
      const idStr = String(item.id);
      readNotifIds.add(idStr);
      ids.push(idStr);
    }
  });
  saveIdSet(READ_NOTIFS_KEY, readNotifIds);
  syncReadNotificationsToBackend(ids);
}

function emitBadgeCounts(unreadMessages, unreadActivity) {
  window.dispatchEvent(
    new CustomEvent("vezlivo:activity-counts", {
      detail: { unreadMessages, unreadActivity, totalUnread: unreadActivity }
    })
  );
}

function recoverEvictedImages(container) {
  if (!container) return;
  container.querySelectorAll("img[data-notif-img]").forEach((img) => {
    const baseSrc = img.getAttribute("data-base-src") || img.getAttribute("src");
    if (baseSrc && img.complete && img.naturalWidth === 0) {
      const bust = baseSrc.includes("?") ? "&" : "?";
      img.setAttribute("src", `${baseSrc}${bust}_r=${Date.now()}`);
    }
  });
}

function groupByDateBucket(items) {
  const buckets = new Map();
  for (const item of items) {
    const label = getDateBucketLabel(item.timestamp);
    if (!buckets.has(label)) buckets.set(label, []);
    buckets.get(label).push(item);
  }
  return Array.from(buckets.entries());
}

function renderInboxThreadsHtml(messages, readChatIds, currentUser) {
  if (!messages.length) {
    return `<div style="font-size:13px;color:#a1a1aa;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);border-radius:14px;padding:12px;">
      No private chats yet. Enter a nickname below to start one.
    </div>`;
  }

  return messages
    .map((msg) => {
      const unread = isMessageUnread(msg, readChatIds, currentUser);
      const peer = toCleanNickname(msg.recipient || msg.sender || "Chat");
      return `
        <button
          type="button"
          data-chat-id="${escapeHtml(msg.id)}"
          style="width:100%;text-align:left;background:${unread ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.03)"};border:1px solid ${unread ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.08)"};border-radius:14px;padding:10px 12px;color:#fff;cursor:pointer;"
        >
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:3px;">
            <span style="font-size:13px;font-weight:700;color:#fff;">
              ${escapeHtml(peer)}
              ${unread ? `<span style="display:inline-block;width:7px;height:7px;border-radius:999px;background:#ef4444;margin-left:6px;vertical-align:middle;"></span>` : ""}
            </span>
            <span style="font-size:11px;color:#a1a1aa;">${escapeHtml(formatTimeAgo(msg.createdAt || msg.time || "Just now"))}</span>
          </div>
          <div style="font-size:13px;color:#d4d4d8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(msg.text || "")}</div>
        </button>
      `;
    })
    .join("");
}

function renderFilterPillsHtml() {
  const filters = [
    { id: "all", label: "All" },
    { id: "like", label: "Likes" },
    { id: "comment", label: "Comments" },
    { id: "reply", label: "Replies" },
    { id: "follow", label: "Follows" },
    { id: "mention", label: "Mentions" }
  ];

  return `
    <div style="display:flex;gap:8px;overflow-x:auto;padding:0 12px 4px;margin-bottom:14px;scrollbar-width:none;">
      ${filters
        .map((f) => {
          const active = activeFilter === f.id;
          return `
            <button
              type="button"
              data-activity-filter="${f.id}"
              style="flex-shrink:0;padding:8px 14px;border-radius:999px;font-size:13px;font-weight:700;cursor:pointer;border:1px solid ${active ? "#ffffff" : "rgba(255,255,255,0.16)"};background:${active ? "#ffffff" : "rgba(20,20,24,0.88)"};color:${active ? "#09090b" : "#e4e4e7"};"
            >
              ${escapeHtml(f.label)}
            </button>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderNotificationMediaTileHtml(item) {
  const isMediaNotif =
    item.kind === "like" ||
    item.kind === "comment" ||
    item.kind === "reply" ||
    item.kind === "comment_like";
  const hasTarget = Boolean(item.itemId || item.videoUrl || item.posterUrl);
  if (!hasTarget && !item.videoTitle && !isMediaNotif) return "";

  const actionIcon = getNotifActionIcon(item.kind);
  const label = escapeHtml(
    String(item.videoTitle || (item.itemKind === "post" ? "Post" : "Video")).slice(0, 14)
  );
  const cursorStyle = hasTarget ? "pointer" : "default";
  const baseBtn = `type="button" data-open-notif-media="${escapeHtml(item.id)}" aria-label="Open ${escapeHtml(item.itemKind || "video")}" style="width:52px;height:66px;border-radius:10px;background:linear-gradient(160deg,#27272a 0%,#111115 100%);border:1px solid rgba(255,255,255,0.18);padding:0;overflow:hidden;position:relative;flex-shrink:0;cursor:${cursorStyle};display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;color:#fff;"`;
  const badgeHtml = `<span style="position:absolute;top:4px;left:4px;width:18px;height:18px;border-radius:999px;background:rgba(0,0,0,0.72);display:flex;align-items:center;justify-content:center;font-size:10px;pointer-events:none;">${actionIcon}</span>`;

  if (item.posterUrl) {
    const safePoster = escapeHtml(item.posterUrl);
    return `
      <button ${baseBtn}>
        <img
          data-notif-img="1"
          data-base-src="${safePoster}"
          src="${safePoster}"
          alt="${label}"
          decoding="async"
          style="width:100%;height:100%;object-fit:cover;display:block;"
          onerror="this.style.display='none';var fb=this.parentElement&&this.parentElement.querySelector('[data-tile-fallback]');if(fb)fb.style.display='flex';"
        />
        <span data-tile-fallback style="display:none;flex-direction:column;align-items:center;justify-content:center;gap:3px;padding:0 4px;"><span style="font-size:15px;line-height:1;">${actionIcon}</span><span style="font-size:9px;font-weight:700;color:#e4e4e7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46px;">${label}</span></span>
        ${badgeHtml}
        <span style="position:absolute;inset:0;background:linear-gradient(180deg,transparent 55%,rgba(0,0,0,0.72));display:flex;align-items:flex-end;justify-content:flex-end;padding:4px;font-size:10px;pointer-events:none;">▶</span>
      </button>
    `;
  }

  return `
    <button ${baseBtn}>
      <span data-tile-fallback style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;padding:0 4px;"><span style="font-size:15px;line-height:1;">${actionIcon}</span><span style="font-size:9px;font-weight:700;color:#e4e4e7;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:46px;">${label}</span></span>
    </button>
  `;
}

function renderGroupedNotificationsHtml(items) {
  const filtered =
    activeFilter === "all"
      ? items
      : activeFilter === "comment"
        ? items.filter((item) => item.kind === "comment" || item.kind === "comment_like")
        : items.filter((item) => item.kind === activeFilter);

  if (!filtered.length) {
    return `<div class="empty-state" style="margin:0 12px;">No ${activeFilter === "all" ? "activity" : `${activeFilter}s`} yet.</div>`;
  }

  return groupByDateBucket(filtered)
    .map(
      ([bucket, groupItems]) => `
        <div style="margin-bottom:16px;">
          <div style="font-size:13px;font-weight:700;color:#d4d4d8;margin-bottom:8px;padding:0 12px;">${escapeHtml(bucket)}</div>
          <div style="display:flex;flex-direction:column;gap:0;">
            ${groupItems
              .map((item) => {
                const initials = escapeHtml(
                  (item.actor || "M")
                    .split(" ")
                    .map((p) => p[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase() || "M"
                );
                const avatarHtml = item.avatar
                  ? `<img src="${escapeHtml(item.avatar)}" alt="${escapeHtml(item.actor)}" decoding="async" style="width:100%;height:100%;object-fit:cover;border-radius:999px;display:block;" onerror="this.remove();this.parentElement.textContent='${initials}';" />`
                  : initials;
                return `
                  <article
                    data-notif-id="${escapeHtml(item.id)}"
                    style="display:flex;align-items:center;gap:12px;padding:12px;border-radius:0;background:${item.read ? "rgba(14,14,18,0.72)" : "rgba(28,28,34,0.94)"};border-bottom:1px solid rgba(255,255,255,0.08);cursor:pointer;"
                  >
                    <div style="position:relative;width:44px;height:44px;border-radius:999px;background:#27272a;color:#fff;font-weight:800;font-size:14px;display:flex;align-items:center;justify-content:center;flex-shrink:0;overflow:visible;">
                      <div style="width:100%;height:100%;border-radius:999px;overflow:hidden;display:flex;align-items:center;justify-content:center;">${avatarHtml}</div>
                      ${!item.read ? `<span style="position:absolute;top:-1px;right:-1px;width:9px;height:9px;border-radius:999px;background:#ef4444;border:2px solid #09090b;"></span>` : ""}
                    </div>
                    <div style="min-width:0;flex:1;">
                      <div style="font-size:14px;font-weight:${item.read ? "600" : "700"};color:#fff;line-height:1.3;">
                        ${escapeHtml(item.summary)}
                      </div>
                      <div style="display:flex;align-items:center;gap:8px;margin-top:3px;font-size:12px;color:#a1a1aa;">
                        <span>${escapeHtml(item.badge)}</span>
                        <span>·</span>
                        <span>${escapeHtml(item.timeLabel)}</span>
                      </div>
                    </div>
                    ${renderNotificationMediaTileHtml(item)}
                  </article>
                `;
              })
              .join("")}
          </div>
        </div>
      `
    )
    .join("");
}

function isUserTypingInContainer(container) {
  const active = document.activeElement;
  if (!active || !container.contains(active)) return false;
  return active.tagName === "INPUT" || active.tagName === "TEXTAREA";
}

export function renderActivityList(
  container,
  {
    preserveDraft = false,
    posts = [],
    clips = [],
    follows = [],
    mentions = [],
    currentUser = null
  } = {}
) {
  if (!container) return;
  const activeUser = currentUser || readStoredSession?.() || null;
  lastRenderArgs = { posts, clips, follows, mentions, currentUser: activeUser };

  const messages = getInboxMessages();
  const readChatIds = getReadChatIds();
  const unreadMessages = getUnreadMessagesCount(messages, activeUser);
  const notifications = collectActivityNotifications(posts, clips, follows, mentions, activeUser);
  const unreadActivity = notifications.filter((n) => !n.read).length;

  emitBadgeCounts(unreadMessages, unreadActivity);

  if (preserveDraft && isUserTypingInContainer(container)) {
    const threadsEl = container.querySelector("#vz-inbox-threads");
    if (threadsEl) threadsEl.innerHTML = renderInboxThreadsHtml(messages, readChatIds, activeUser);
    return;
  }

  container.innerHTML = `
    <section style="padding:12px 0 96px;width:100%;color:#fff;transform:translateZ(0);backface-visibility:hidden;">
      <button
        type="button"
        id="vz-messages-card-btn"
        style="width:100%;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border-radius:0;background:rgba(18,18,22,0.92);border-top:1px solid rgba(255,255,255,0.14);border-bottom:1px solid rgba(255,255,255,0.14);border-left:none;border-right:none;color:#fff;cursor:pointer;margin-bottom:16px;text-align:left;"
      >
        <div style="display:flex;align-items:center;gap:12px;">
          <div style="position:relative;width:48px;height:48px;border-radius:999px;background:#18181b;border:1px solid rgba(255,255,255,0.16);display:flex;align-items:center;justify-content:center;font-size:18px;">
            💬
            ${
              unreadMessages > 0
                ? `<span style="position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:#ef4444;color:#fff;font-size:11px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;">${unreadMessages}</span>`
                : ""
            }
          </div>
          <div>
            <div style="font-size:17px;font-weight:800;line-height:1.2;">Messages</div>
            <div style="font-size:13px;color:#a1a1aa;margin-top:2px;">Your private chats</div>
          </div>
        </div>
        <span style="font-size:20px;color:#a1a1aa;">${inboxExpanded ? "⌄" : "›"}</span>
      </button>

      <div id="vz-inbox-drawer" style="display:${inboxExpanded ? "flex" : "none"};flex-direction:column;gap:10px;padding:12px;margin:-8px 0 16px;border-radius:0;background:rgba(12,12,16,0.94);border-bottom:1px solid rgba(255,255,255,0.12);">
        <input
          id="vz-inbox-to"
          type="text"
          placeholder="Recipient nickname (e.g. Greatgoodluckp)"
          style="width:100%;box-sizing:border-box;background:#18181b;color:#fff;border:1px solid rgba(255,255,255,0.16);border-radius:12px;padding:10px 12px;font-size:13px;"
        />
        <div style="display:flex;gap:8px;">
          <input
            id="vz-inbox-text"
            type="text"
            placeholder="Write a message..."
            style="flex:1;background:#18181b;color:#fff;border:1px solid rgba(255,255,255,0.16);border-radius:12px;padding:10px 12px;font-size:13px;"
          />
          <button
            type="button"
            id="vz-inbox-send-btn"
            style="background:#ffffff;color:#09090b;border:none;border-radius:12px;padding:0 16px;font-weight:800;font-size:13px;cursor:pointer;"
          >
            Send
          </button>
        </div>
        <div id="vz-inbox-threads" style="display:flex;flex-direction:column;gap:8px;max-height:240px;overflow-y:auto;">
          ${renderInboxThreadsHtml(messages, readChatIds, activeUser)}
        </div>
      </div>

      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;margin:0 12px 12px;">
        <h2 style="font-size:28px;font-weight:800;letter-spacing:-0.02em;margin:0;">Activity</h2>
        <button
          type="button"
          id="vz-activity-bell-btn"
          title="Mark all notifications as read"
          style="position:relative;width:42px;height:42px;border-radius:999px;background:rgba(24,24,28,0.9);border:1px solid rgba(255,255,255,0.16);color:#fff;font-size:18px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;"
        >
          🔔
          ${
            unreadActivity > 0
              ? `<span style="position:absolute;top:-3px;right:-3px;min-width:19px;height:19px;padding:0 5px;border-radius:999px;background:#ef4444;color:#fff;font-size:11px;font-weight:800;display:inline-flex;align-items:center;justify-content:center;">${unreadActivity}</span>`
              : ""
          }
        </button>
      </div>

      ${renderFilterPillsHtml()}

      <div id="vz-activity-groups">
        ${renderGroupedNotificationsHtml(notifications)}
      </div>
    </section>
  `;

  const notifById = new Map(notifications.map((n) => [String(n.id), n]));
  let openController = null;

  const openNotificationItem = (item) => {
    if (!item || !container.isConnected) return;
    markNotificationAsRead(item.id);
    renderActivityList(container, lastRenderArgs);

    if (!item.itemId && !item.videoUrl) return;

    window.dispatchEvent(
      new CustomEvent("vezlivo:open-item", {
        detail: {
          id: item.itemId,
          kind: item.itemKind || "video",
          videoUrl: item.videoUrl || "",
          commentId: item.commentId || "",
          sourcePage: "activity",
          item
        }
      })
    );

    openController?.abort();
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    openController = controller;
    const seqAtStart = ++activityOpenSeq;
    const ownerKey = getOwnerScopeKey(activeUser);

    void resolveFreshVideoMeta(item, controller?.signal || null, ownerKey, activeUser).then(
      (resolved) => {
        if (seqAtStart !== activityOpenSeq || !container.isConnected) return;
        const freshUrl = resolved.videoUrl || item.videoUrl || "";
        const freshPoster = resolved.posterUrl || item.posterUrl || "";
        const freshTitle = resolved.title || item.videoTitle || "";
        if (!freshUrl && !freshPoster && !freshTitle) return;

        const mergedItem = {
          ...item,
          videoUrl: freshUrl,
          posterUrl: freshPoster,
          videoTitle: freshTitle
        };
        window.dispatchEvent(
          new CustomEvent("vezlivo:open-item-meta", {
            detail: {
              id: mergedItem.itemId,
              kind: mergedItem.itemKind || "video",
              videoUrl: mergedItem.videoUrl,
              posterUrl: mergedItem.posterUrl,
              commentId: mergedItem.commentId || "",
              sourcePage: "activity",
              item: mergedItem
            }
          })
        );
      }
    );
  };

  container.querySelector("#vz-messages-card-btn")?.addEventListener("click", () => {
    inboxExpanded = !inboxExpanded;
    if (inboxExpanded) markMessagesAsRead();
    renderActivityList(container, lastRenderArgs);
  });

  container.querySelectorAll("[data-chat-id]").forEach((el) => {
    el.addEventListener("click", () => {
      const chatId = el.getAttribute("data-chat-id");
      if (chatId) markMessagesAsRead([chatId]);
      renderActivityList(container, lastRenderArgs);
    });
  });

  container.querySelector("#vz-activity-bell-btn")?.addEventListener("click", () => {
    markAllNotificationsAsRead(notifications);
    renderActivityList(container, lastRenderArgs);
  });

  container.querySelectorAll("[data-activity-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      activeFilter = btn.getAttribute("data-activity-filter") || "all";
      renderActivityList(container, lastRenderArgs);
    });
  });

  container.querySelectorAll("[data-open-notif-media]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-open-notif-media");
      openNotificationItem(notifById.get(String(id)));
    });
  });

  container.querySelectorAll("[data-notif-id]").forEach((row) => {
    row.addEventListener("click", () => {
      const id = row.getAttribute("data-notif-id");
      const item = notifById.get(String(id));
      if (!item) return;
      if (item.itemId || item.videoUrl) {
        openNotificationItem(item);
        return;
      }
      markNotificationAsRead(id);
      renderActivityList(container, lastRenderArgs);
    });
  });

  const toInput = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-inbox-to"));
  const textInput = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-inbox-text"));
  const sendBtn = /** @type {HTMLButtonElement | null} */ (container.querySelector("#vz-inbox-send-btn"));

  const handleSendMessage = () => {
    const recipient = String(toInput?.value || "").trim() || "Member";
    const text = String(textInput?.value || "").trim();
    if (!text) return;

    const newMsg = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sender: toCleanNickname(activeUser?.name || activeUser?.handle || "You"),
      senderEmail: String(activeUser?.email || "").trim().toLowerCase(),
      recipient: toCleanNickname(recipient),
      text,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      createdAt: new Date().toISOString(),
      read: true
    };

    saveInboxMessages([newMsg, ...getInboxMessages()]);
    if (textInput) textInput.value = "";
    renderActivityList(container, { ...(lastRenderArgs || {}), currentUser: activeUser });
  };

  sendBtn?.addEventListener("click", handleSendMessage);
  textInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleSendMessage();
    }
  });
}

export async function mountActivity(container, onSyncFeed, ctx = {}) {
  if (!container) return;

  cleanupActivityListeners?.();
  activityOpenSeq += 1;

  const initialUser = ctx.currentUser || readStoredSession?.() || null;
  const nextScope = getOwnerScopeKey(initialUser);
  if (nextScope && activeNotificationOwnerKey && nextScope !== activeNotificationOwnerKey) {
    sessionBackendNotifications = [];
    sessionInboxMessages = [];
  }
  if (nextScope) {
    activeNotificationOwnerKey = nextScope;
    syncCatalogCacheScope(nextScope);
  }

  const currentCtx = {
    posts: ctx.posts || [],
    clips: ctx.clips || [],
    follows: ctx.follows || [],
    mentions: ctx.mentions || [],
    currentUser: initialUser
  };

  renderActivityList(container, currentCtx);

  const repaintOnReturn = () => {
    if (!container.isConnected) return;
    requestAnimationFrame(() => {
      if (!container.isConnected) return;
      recoverEvictedImages(container);
      renderActivityList(container, { preserveDraft: true, ...(lastRenderArgs || currentCtx) });
    });
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") repaintOnReturn();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pageshow", repaintOnReturn);
  window.addEventListener("vezlivo:modal-closed", repaintOnReturn);

  const onHydrated = (event) => {
    if (!container.isConnected) return;
    const detail = event?.detail || {};
    const hydratedUser = detail.user || detail.session || currentCtx.currentUser;
    const hydratedScope = getOwnerScopeKey(hydratedUser);
    if (hydratedScope && activeNotificationOwnerKey && hydratedScope !== activeNotificationOwnerKey) {
      sessionBackendNotifications = [];
      sessionInboxMessages = [];
    }
    if (hydratedScope) {
      activeNotificationOwnerKey = hydratedScope;
      syncCatalogCacheScope(hydratedScope);
    }

    if (Array.isArray(detail.messages) && detail.messages.length) {
      saveInboxMessages(mergeInboxMessages(getInboxMessages(), detail.messages));
    }
    if (Array.isArray(detail.notifications)) {
      setActivityNotifications(detail.notifications, hydratedUser);
    }
    currentCtx.posts = detail.posts || currentCtx.posts;
    currentCtx.clips = detail.clips || currentCtx.clips;
    currentCtx.follows = detail.follows || currentCtx.follows;
    currentCtx.mentions = detail.mentions || currentCtx.mentions;
    currentCtx.currentUser = hydratedUser;

    renderActivityList(container, { preserveDraft: true, ...currentCtx });
  };
  window.addEventListener("vezlivo:account-hydrated", onHydrated);

  const onLikeToggled = (event) => {
    if (!container.isConnected) return;
    const detail = event?.detail || {};
    const activeUser = currentCtx.currentUser || readStoredSession?.() || null;
    const myUid = String(activeUser?.uid || "").trim().toLowerCase();
    const myHandle = normalizeHandle(activeUser?.handle);
    const myEmail = String(activeUser?.email || "").trim().toLowerCase();
    const myName = String(activeUser?.name || "").trim().toLowerCase();

    const ownerUid = String(detail.ownerUid || "").trim().toLowerCase();
    const ownerHandle = normalizeHandle(detail.ownerHandle);
    const isOwner = Boolean(
      (myUid && ownerUid && myUid === ownerUid) ||
        (myHandle && ownerHandle && myHandle === ownerHandle)
    );

    const actorUid = String(detail.actor?.uid || "").trim().toLowerCase();
    const actorHandle = normalizeHandle(detail.actor?.handle);
    const actorEmail = String(detail.actor?.email || "").trim().toLowerCase();
    const actorNameRaw = String(detail.actor?.name || "").trim().toLowerCase();
    const isActorSelf = Boolean(
      (myUid && actorUid && myUid === actorUid) ||
        (myHandle && actorHandle && myHandle === actorHandle) ||
        (myEmail && actorEmail && myEmail === actorEmail) ||
        (myName && actorNameRaw && myName === actorNameRaw)
    );

    if (detail.liked && isOwner && !isActorSelf) {
      const actorName = toCleanNickname(detail.actor?.name || detail.actor?.handle || "Member");
      const entry = {
        id: `like:${detail.kind || "video"}:${detail.itemId}:${detail.actor?.uid || actorName}`,
        type: "like",
        itemKind: detail.kind || "video",
        itemId: detail.itemId,
        actorUid,
        actorEmail,
        actorHandle,
        actorName,
        actorAvatar: detail.actor?.avatar || "",
        videoUrl: detail.videoUrl || "",
        posterUrl: detail.posterUrl || detail.thumbUrl || "",
        videoTitle: detail.videoTitle || detail.thumbText || "",
        thumbText: detail.thumbText || "",
        createdAt: new Date().toISOString()
      };
      sessionBackendNotifications = mergeActivityNotifications(sessionBackendNotifications, [entry]);
      renderActivityList(container, { preserveDraft: true, ...currentCtx });
    }
  };
  window.addEventListener("vezlivo:like-toggled", onLikeToggled);

  const onCommentsChanged = (event) => {
    if (!container.isConnected) return;
    const detail = event?.detail || {};
    const comment = detail.comment;
    if (!comment?.id || comment.parentId) return;

    const activeUser = currentCtx.currentUser || readStoredSession?.() || null;
    const myUid = String(activeUser?.uid || "").trim().toLowerCase();
    const actorUid = String(comment.authorUid || detail.actor?.uid || "").trim().toLowerCase();
    if (myUid && actorUid && myUid === actorUid) return;

    const ownerUid = String(detail.ownerUid || "").trim().toLowerCase();
    const ownerHandle = normalizeHandle(detail.ownerHandle);
    const myHandle = normalizeHandle(activeUser?.handle);
    const isOwner = Boolean(
      (myUid && ownerUid && myUid === ownerUid) ||
        (myHandle && ownerHandle && myHandle === ownerHandle) ||
        !ownerUid
    );

    if (!isOwner) return;

    const actorName = toCleanNickname(
      comment.authorName || comment.author || detail.actor?.name || "Member"
    );
    const entry = {
      id: `comment:${comment.id}`,
      type: "comment",
      itemKind: detail.kind || "video",
      itemId: String(detail.itemId || ""),
      actorUid,
      actorName,
      actorAvatar: comment.authorAvatar || detail.actor?.avatar || "",
      videoTitle: detail.videoTitle || "",
      detail: String(comment.text || "").slice(0, 80),
      thumbText: String(comment.text || "").slice(0, 80),
      createdAt: comment.createdAt || new Date().toISOString()
    };
    sessionBackendNotifications = mergeActivityNotifications(sessionBackendNotifications, [entry]);
    renderActivityList(container, { preserveDraft: true, ...currentCtx });
  };
  window.addEventListener("vezlivo:comments-changed", onCommentsChanged);

  cleanupActivityListeners = () => {
    activityOpenSeq += 1;
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pageshow", repaintOnReturn);
    window.removeEventListener("vezlivo:modal-closed", repaintOnReturn);
    window.removeEventListener("vezlivo:account-hydrated", onHydrated);
    window.removeEventListener("vezlivo:like-toggled", onLikeToggled);
    window.removeEventListener("vezlivo:comments-changed", onCommentsChanged);
  };

  const remoteNotifs = await fetchNotificationsFromBackend(initialUser);
  if (remoteNotifs && container.isConnected) {
    renderActivityList(container, { preserveDraft: true, ...currentCtx });
  }

  if (typeof onSyncFeed === "function") {
    const synced = await onSyncFeed();
    if (synced && typeof synced === "object" && container.isConnected) {
      currentCtx.posts = synced.posts || currentCtx.posts;
      currentCtx.clips = synced.clips || currentCtx.clips;
      currentCtx.follows = synced.follows || currentCtx.follows;
      currentCtx.mentions = synced.mentions || currentCtx.mentions;
      renderActivityList(container, { preserveDraft: true, ...currentCtx });
    }
  }
}
