import {
getLikeStateFromDO,
toggleLikeInDO,
getCommentsFromDO,
addCommentInDO,
deleteCommentInDO
} from "./likes-store.js";
export { VideoLikes } from "./videolikes.js";
export { UserActivity } from "./useractivity.js";

const corsHeaders = {
"Access-Control-Allow-Origin": "*",
"Access-Control-Allow-Methods": "GET,HEAD,PUT,POST,PATCH,DELETE,OPTIONS",
"Access-Control-Allow-Headers": "Content-Type,Authorization,X-User-Id,Range,If-None-Match"
};

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
const MAX_INITIAL_RANGE_BYTES = 1.5 * 1024 * 1024;
const SETUP_TOKEN_TTL_SEC = 60 * 15; // 15 minutes
const MAX_NOTIFICATIONS_PER_USER = 100;
const MAX_LIKED_ITEMS_PER_USER = 200;
const MAX_COMMENT_CHARS = 500;

const DEFAULT_AVATAR_KEYS = {
primary: "avatars/default-1.png",
secondary: "avatars/default-2.png"
};

const json = (data, status = 200) =>
new Response(JSON.stringify(data), {
status,
headers: { "Content-Type": "application/json", ...corsHeaders }
});

function getBearerToken(request) {
const auth = (request.headers.get("Authorization") || "").trim();
if (auth.toLowerCase().startsWith("bearer ")) {
return auth.slice(7).trim();
}
return "";
}

function getHeaderUid(request, url) {
const headerUid = (request.headers.get("X-User-Id") || "").trim();
if (headerUid) return headerUid;
const queryUid = (url?.searchParams?.get("uid") || "").trim();
if (queryUid) return queryUid;
return "";
}

function normalizeEmail(raw) {
const email = String(raw || "").trim().toLowerCase();
return /^[^\s@]+@[^\s@]+.[^\s@]+$/.test(email) ? email : "";
}

function normalizeHandle(raw, fallbackEmail = "") {
const cleaned = String(raw || "")
.trim()
.toLowerCase()
.replace(/^@+/, "")
.replace(/[^a-z0-9.-]/g, "");
if (cleaned) return @${cleaned};
const prefix = fallbackEmail.split("@")[0]?.replace(/[^a-z0-9.-]/g, "") || "member";
return @${prefix};
}

function sanitizeAvatarKey(raw, fallback = DEFAULT_AVATAR_KEYS.primary) {
const cleaned = String(raw || "").trim().replace(/^/+/, "");
if (!cleaned || cleaned.includes("..")) return fallback;
return cleaned;
}

function normalizeVideoKey(raw) {
const cleaned = String(raw || "").trim().replace(/^/+/, "");
if (!cleaned || cleaned.includes("..")) return "";
return cleaned.startsWith("videos/") ? cleaned : videos/${cleaned};
}

function normalizePosterKey(raw) {
const cleaned = String(raw || "").trim().replace(/^/+/, "");
if (!cleaned || cleaned.includes("..")) return "";
return cleaned.startsWith("posters/") ? cleaned : posters/${cleaned};
}

function parseRangeHeader(rangeHeader, totalSize) {
if (!rangeHeader || !Number.isFinite(totalSize) || totalSize <= 0) return null;
const trimmed = rangeHeader.trim();
if (trimmed.includes(",")) return null;

const match = /^bytes=(\d*)-(\d*)$/i.exec(trimmed);
if (!match) return null;

const startStr = match[1];
const endStr = match[2];
if (!startStr && !endStr) return null;

if (!startStr) {
const suffixLength = Number(endStr);
if (!Number.isFinite(suffixLength) || suffixLength <= 0) return null;
const length = Math.min(suffixLength, totalSize);
const offset = totalSize - length;
return { offset, length };
}

const offset = Number(startStr);
if (!Number.isFinite(offset) || offset < 0 || offset >= totalSize) return null;

const requestedEnd = endStr ? Math.min(Number(endStr), totalSize - 1) : totalSize - 1;
const end =
!endStr && offset === 0
? Math.min(requestedEnd, MAX_INITIAL_RANGE_BYTES - 1)
: requestedEnd;
if (!Number.isFinite(end) || end < offset) return null;

return { offset, length: end - offset + 1 };
}

function etagMatches(ifNoneMatch, etag) {
if (!ifNoneMatch || !etag) return false;
const cleanEtag = String(etag).replace(/^W//, "");
return ifNoneMatch
.split(",")
.map((part) => part.trim().replace(/^W//, ""))
.some((part) => part === "*" || part === cleanEtag);
}

async function serveR2Video(
request,
env,
key,
{ cacheControl = "public, max-age=86400, immutable" } = {}
) {
const isHead = request.method === "HEAD";
const rangeHeader = request.headers.get("Range");
const ifNoneMatch = request.headers.get("If-None-Match");

const headObj = await env.MEDIA_BUCKET.head(key);
if (!headObj) {
return json({ ok: false, error: "Video not found" }, 404);
}

if (!rangeHeader && etagMatches(ifNoneMatch, headObj.httpEtag)) {
return new Response(null, {
status: 304,
headers: {
...corsHeaders,
ETag: headObj.httpEtag,
"Cache-Control": cacheControl
}
});
}

const totalSize = Number(headObj.size || 0);
const contentType = headObj.httpMetadata?.contentType || "video/mp4";
const parsedRange = parseRangeHeader(rangeHeader, totalSize);

if (rangeHeader && !parsedRange) {
return new Response(null, {
status: 416,
headers: {
...corsHeaders,
"Content-Range": bytes */${totalSize},
"Accept-Ranges": "bytes"
}
});
}

const baseHeaders = new Headers(corsHeaders);
headObj.writeHttpMetadata(baseHeaders);
baseHeaders.set("Content-Type", contentType);
baseHeaders.set("Accept-Ranges", "bytes");
baseHeaders.set("ETag", headObj.httpEtag);
baseHeaders.set("Cache-Control", cacheControl);

if (parsedRange) {
const { offset, length } = parsedRange;
const end = offset + length - 1;
baseHeaders.set("Content-Range", bytes ${offset}-${end}/${totalSize});
baseHeaders.set("Content-Length", String(length));

if (isHead) {  
  return new Response(null, { status: 206, headers: baseHeaders });  
}  

const obj = await env.MEDIA_BUCKET.get(key, { range: { offset, length } });  
if (!obj || !obj.body) {  
  return json({ ok: false, error: "Video not found" }, 404);  
}  
return new Response(obj.body, { status: 206, headers: baseHeaders });

}

baseHeaders.set("Content-Length", String(totalSize));

if (isHead) {
return new Response(null, { status: 200, headers: baseHeaders });
}

const obj = await env.MEDIA_BUCKET.get(key);
if (!obj || !obj.body) {
return json({ ok: false, error: "Video not found" }, 404);
}

return new Response(obj.body, { status: 200, headers: baseHeaders });
}

function appendVersionParam(urlStr, version) {
const clean = String(urlStr || "").trim();
if (!clean || !version) return clean;
const sep = clean.includes("?") ? "&" : "?";
return ${clean}${sep}v=${encodeURIComponent(String(version))};
}

function makeHexToken(byteLen = 24) {
const bytes = new Uint8Array(byteLen);
crypto.getRandomValues(bytes);
return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(raw) {
const bytes = new TextEncoder().encode(String(raw || ""));
const digest = await crypto.subtle.digest("SHA-256", bytes);
return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password, saltHex) {
const enc = new TextEncoder();
const keyMaterial = await crypto.subtle.importKey(
"raw",
enc.encode(password),
"PBKDF2",
false,
["deriveBits"]
);
const bits = await crypto.subtle.deriveBits(
{
name: "PBKDF2",
salt: enc.encode(saltHex),
iterations: 100000,
hash: "SHA-256"
},
keyMaterial,
256
);
return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a, b) {
if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
return false;
}
let diff = 0;
for (let i = 0; i < a.length; i++) {
diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
}
return diff === 0;
}

function extFromContentType(ct) {
const clean = String(ct || "").toLowerCase();
if (clean.includes("png")) return "png";
if (clean.includes("webp")) return "webp";
if (clean.includes("gif")) return "gif";
return "jpg";
}

function extFromVideoFilename(filename, contentType) {
const lowerName = String(filename || "").toLowerCase();
if (lowerName.endsWith(".mov")) return "mov";
if (lowerName.endsWith(".webm")) return "webm";
if (lowerName.endsWith(".m4v")) return "m4v";
if (lowerName.endsWith(".mp4")) return "mp4";

const cleanCt = String(contentType || "").toLowerCase();
if (cleanCt.includes("quicktime") || cleanCt.includes("mov")) return "mov";
if (cleanCt.includes("webm")) return "webm";
return "mp4";
}

function buildSingleAvatarUrl(origin, uid, key, version = "") {
const cleanKey = sanitizeAvatarKey(key, DEFAULT_AVATAR_KEYS.primary);
let baseUrl = "";
if (uid && cleanKey.startsWith(${uid}/)) {
baseUrl = ${origin}/profile/avatar?uid=${encodeURIComponent(uid)}&key=${encodeURIComponent(cleanKey)};
} else {
baseUrl = ${origin}/avatars/${encodeURIComponent(cleanKey)};
}
return appendVersionParam(baseUrl, version);
}

function buildAvatarUrls(origin, avatarKey, secondaryAvatarKey, uid = "", version = "") {
return {
avatarUrl: buildSingleAvatarUrl(origin, uid, avatarKey, version),
secondaryAvatarUrl: buildSingleAvatarUrl(origin, uid, secondaryAvatarKey, version)
};
}

function buildPosterUrlFromVideoRecord(env, origin, videoRecord) {
if (!videoRecord || typeof videoRecord !== "object") return "";
const direct = String(
videoRecord.posterUrl || videoRecord.thumbUrl || videoRecord.thumbnailUrl || ""
).trim();
if (direct) return direct;

const publicBase = String(env.MEDIA_PUBLIC_BASE_URL || "").replace(//+$/, "");
const explicitPosterKey = normalizePosterKey(videoRecord.posterKey || "");
if (explicitPosterKey) {
return publicBase
? ${publicBase}/${explicitPosterKey}
: ${origin}/posters/${encodeURIComponent(explicitPosterKey)};
}

const videoKey = normalizeVideoKey(videoRecord.key || videoRecord.videoKey || "");
if (env.MEDIA_BUCKET && videoKey) {
const derivedKey = videoKey
.replace(/^videos//, "posters/")
.replace(/.(mp4|mov|webm|m4v)$/i, ".jpg");
if (derivedKey && derivedKey !== videoKey) {
return publicBase
? ${publicBase}/${derivedKey}
: ${origin}/posters/${encodeURIComponent(derivedKey)};
}
}
return "";
}

async function resolveUid(request, url, kv) {
const token = getBearerToken(request);
if (token && kv) {
const session = await kv.get(session:${token}, "json");
if (session?.uid) {
return { uid: String(session.uid).trim(), token, authenticated: true };
}
return { uid: "", token, authenticated: false };
}
const fallbackUid = getHeaderUid(request, url);
return { uid: fallbackUid, token, authenticated: false };
}

async function loadUsersMap(kv, uids = []) {
const uniqueUids = [...new Set(uids.map((u) => String(u || "").trim()).filter(Boolean))];
if (!kv || !uniqueUids.length) return new Map();

const entries = await Promise.all(
uniqueUids.map(async (uid) => {
try {
const user = await kv.get(user:${uid}, "json");
return [uid, user && typeof user === "object" ? user : null];
} catch (_) {
return [uid, null];
}
})
);
return new Map(entries);
}

async function resolveItemOwnerUid(kv, kind, itemId, fallbackOwnerUid = "", fallbackOwnerHandle = "") {
if (!kv) return String(fallbackOwnerUid || "").trim();

if (kind === "video") {
const rec = await kv.get(video:${itemId}, "json");
if (rec?.uid) return String(rec.uid).trim();
const index = (await kv.get("videos:index", "json")) || [];
const match = Array.isArray(index)
? index.find((v) => String(v?.id || "") === String(itemId))
: null;
if (match?.uid || match?.authorUid) {
return String(match.uid || match.authorUid).trim();
}
} else if (kind === "post") {
const posts = (await kv.get("posts:list", "json")) || [];
const match = Array.isArray(posts)
? posts.find((p) => String(p?.id || "") === String(itemId))
: null;
if (match?.authorUid || match?.uid) {
return String(match.authorUid || match.uid).trim();
}
}

if (fallbackOwnerUid) return String(fallbackOwnerUid).trim();

const cleanHandle = String(fallbackOwnerHandle || "").trim().toLowerCase().replace(/^@+/, "");
if (cleanHandle) {
const mapped = await kv.get(handle:${cleanHandle});
if (mapped) return String(mapped).trim();
}
return "";
}

async function resolveItemPreview(env, kv, url, kind, itemId, body = {}) {
let videoUrl = String(body.videoUrl || body.mediaUrl || "").trim();
let posterUrl = String(body.posterUrl || body.thumbUrl || body.thumbnailUrl || "").trim();
let videoTitle = String(body.videoTitle || "").slice(0, 80);
let thumbText = String(body.thumbText || "").slice(0, 80);

if (kv && itemId) {
if (kind === "video") {
const rec = (await kv.get(video:${itemId}, "json")) || {};
const index = (await kv.get("videos:index", "json")) || [];
const idxMatch = Array.isArray(index)
? index.find((v) => String(v?.id || "") === String(itemId))
: null;
const merged = { ...idxMatch, ...rec };
const key = normalizeVideoKey(merged.key || merged.videoKey || "");
const publicBase = String(env.MEDIA_PUBLIC_BASE_URL || "").replace(//+$/, "");
videoUrl =
videoUrl ||
String(merged.videoUrl || merged.src || "").trim() ||
(key
? publicBase
? ${publicBase}/${key}
: ${url.origin}/videos/${encodeURIComponent(key)}
: "");
posterUrl = posterUrl || buildPosterUrlFromVideoRecord(env, url.origin, merged);
videoTitle = videoTitle || String(merged.caption || merged.text || "Video").slice(0, 80);
thumbText = thumbText || videoTitle;
} else if (kind === "post") {
const posts = (await kv.get("posts:list", "json")) || [];
const match = Array.isArray(posts)
? posts.find((p) => String(p?.id || "") === String(itemId))
: null;
if (match) {
videoUrl = videoUrl || String(match.videoUrl || "").trim();
posterUrl =
posterUrl ||
String(match.imageUrl || match.posterUrl || match.thumbUrl || "").trim();
videoTitle = videoTitle || String(match.text || "Post").slice(0, 80);
thumbText = thumbText || videoTitle;
}
}
}

return { videoUrl, posterUrl, videoTitle, thumbText };
}

function getActivityStub(env, targetUid) {
if (!env?.ACTIVITY_DO || !targetUid) return null;
const id = env.ACTIVITY_DO.idFromName(String(targetUid));
return env.ACTIVITY_DO.get(id);
}

async function fetchUserNotifications(env, kv, targetUid) {
const stub = getActivityStub(env, targetUid);
if (stub) {
try {
const res = await stub.fetch("https://activity-do/notifications", { method: "GET" });
if (res.ok) {
const data = await res.json().catch(() => ({}));
return Array.isArray(data?.notifications) ? data.notifications : [];
}
} catch (_) {
// fall through to KV fallback
}
}
if (!kv) return [];
const raw = (await kv.get(notifs:${targetUid}, "json")) || [];
return Array.isArray(raw) ? raw : [];
}

async function markUserNotificationsRead(env, kv, targetUid, ids = null) {
const stub = getActivityStub(env, targetUid);
if (stub) {
try {
const res = await stub.fetch("https://activity-do/read", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ ids })
});
if (res.ok) {
const data = await res.json().catch(() => ({}));
return typeof data?.unreadCount === "number" ? data.unreadCount : null;
}
} catch (_) {
// fall through to KV fallback
}
}
if (!kv) return null;
const key = notifs:${targetUid};
const raw = (await kv.get(key, "json")) || [];
const list = Array.isArray(raw) ? raw : [];
const idSet = Array.isArray(ids) ? new Set(ids.map(String)) : null;
const next = list.map((n) =>
!idSet || idSet.has(String(n?.id || "")) ? { ...n, read: true } : n
);
await kv.put(key, JSON.stringify(next), { expirationTtl: 60 * 60 * 24 * 60 });
return next.filter((n) => n && n.read !== true).length;
}

async function resetUserNotifications(env, kv, targetUid) {
let doCleared = false;
const stub = getActivityStub(env, targetUid);
if (stub) {
try {
const res = await stub.fetch("https://activity-do/reset", { method: "POST" });
doCleared = res.ok;
} catch (_) {
doCleared = false;
}
}
if (kv) {
await kv.delete(notifs:${targetUid});
}
return { doCleared, kvCleared: Boolean(kv) };
}

async function upsertUserNotification(env, kv, ownerUid, notif, remove = false) {
if (!ownerUid || !notif?.id) return;

const stub = getActivityStub(env, ownerUid);
if (stub) {
try {
const res = await stub.fetch("https://activity-do/upsert", {
method: "POST",
headers: { "Content-Type": "application/json" },
body: JSON.stringify({ notification: notif, remove })
});
if (res.ok) return;
} catch (_) {
// fall through to KV fallback
}
}

if (!kv) return;
const key = notifs:${ownerUid};
const current = (await kv.get(key, "json")) || [];
const list = Array.isArray(current) ? current : [];
const filtered = list.filter((n) => String(n?.id || "") !== String(notif.id));
const next = remove ? filtered : [notif, ...filtered].slice(0, MAX_NOTIFICATIONS_PER_USER);
await kv.put(key, JSON.stringify(next), { expirationTtl: 60 * 60 * 24 * 60 });
}

async function recordUserLike(kv, uid, kind, itemId, liked) {
if (!kv || !uid || !itemId) return;
const cleanKind = String(kind || "video").trim();
const key = liked:${cleanKind}:${uid};
const current = (await kv.get(key, "json")) || [];
const list = Array.isArray(current) ? current : [];
const filtered = list.filter((entry) => String(entry?.id || "") !== String(itemId));
const next = liked
? [{ id: String(itemId), kind: cleanKind, likedAt: Date.now() }, ...filtered].slice(
0,
MAX_LIKED_ITEMS_PER_USER
)
: filtered;
await kv.put(key, JSON.stringify(next));
}

function enrichFeedItemWithProfile(item, usersMap, origin) {
if (!item || typeof item !== "object") return item;
const uid = String(item.uid || item.authorUid || "").trim();
const user = uid ? usersMap.get(uid) : null;
if (!user) return item;

const avatarKey = sanitizeAvatarKey(
user.avatarKey || item.avatarKey,
DEFAULT_AVATAR_KEYS.primary
);
const version = user.avatarUpdatedAt || user.updatedAt || item.avatarUpdatedAt || "";
const publicAvatarUrl = buildSingleAvatarUrl(origin, uid, avatarKey, version);

return {
...item,
uid,
author: user.name || item.author || "Member",
handle: user.handle || item.handle || "",
email: user.email || item.email || "",
avatarKey,
avatar: publicAvatarUrl,
avatarUrl: publicAvatarUrl,
avatarUpdatedAt: version
};
}

async function attachLikesToItems(items, env, kind, viewerUid = "", authenticated = false) {
if (!env.LIKES_DO || !Array.isArray(items) || !items.length) return items;
const effectiveViewerUid = authenticated ? String(viewerUid || "").trim() : "";

return Promise.all(
items.map(async (item) => {
if (!item?.id) return { ...item, liked: false };
try {
const state = await getLikeStateFromDO(env, {
kind,
itemId: item.id,
userId: effectiveViewerUid
});
if (!state || state.ok === false) {
return { ...item, liked: false };
}
return {
...item,
likes: Number(state.count ?? item.likes ?? 0),
commentsCount: Number(state.commentsCount ?? item.commentsCount ?? 0),
liked: effectiveViewerUid ? Boolean(state.liked) : false
};
} catch (_) {
return { ...item, liked: false };
}
})
);
}

async function handleEmailAuth(request, url, kv, mode) {
if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
const body = await request.json().catch(() => ({}));
const email = normalizeEmail(body.email);
const password = String(body.password || "");
const name = String(body.name || "").trim() || "Member";
const handle = normalizeHandle(body.handle || body.username, email);

if (!email) {
return json({ ok: false, error: "Valid email required" }, 400);
}

const primaryKey = sanitizeAvatarKey(body.avatarKey || body.avatar, DEFAULT_AVATAR_KEYS.primary);
const secondaryKey = sanitizeAvatarKey(
body.secondaryAvatarKey || body.secondaryAvatar,
DEFAULT_AVATAR_KEYS.secondary
);

const authKey = auth:email:${email};
const existingAuth = await kv.get(authKey, "json");
const now = Date.now();

if (mode === "register") {
if (existingAuth) {
return json({ ok: false, code: "EMAIL_EXISTS", error: "Email already registered" }, 409);
}
if (password.length < 6) {
return json({ ok: false, error: "Password must be at least 6 characters" }, 400);
}

const uid = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;  
const token = makeHexToken(24);  
const salt = makeHexToken(8);  
const passwordHash = await hashPassword(password, salt);  
const authRecord = { uid, email, handle, salt, passwordHash, createdAt: now };  

const { avatarUrl, secondaryAvatarUrl } = buildAvatarUrls(  
  url.origin,  
  primaryKey,  
  secondaryKey,  
  uid,  
  now  
);  

const user = {  
  uid,  
  email,  
  name,  
  handle,  
  avatar: avatarUrl,  
  avatarUrl,  
  avatarKey: primaryKey,  
  avatarUpdatedAt: now,  
  secondaryAvatarKey: secondaryKey,  
  secondaryAvatarUrl,  
  createdAt: now,  
  updatedAt: now  
};  

await kv.put(authKey, JSON.stringify(authRecord));  
await kv.put(`user:${uid}`, JSON.stringify(user));  
await kv.put(`handle:${handle.replace(/^@+/, "")}`, uid);  
await kv.put(`session:${token}`, JSON.stringify({ uid, email, createdAt: now }), {  
  expirationTtl: 60 * 60 * 24 * 30  
});  

return json(  
  {  
    ok: true,  
    uid,  
    token,  
    email,  
    avatarKey: primaryKey,  
    secondaryAvatarKey: secondaryKey,  
    avatarUrl,  
    secondaryAvatarUrl,  
    source: "kv",  
    user  
  },  
  201  
);

}

const failKey = auth:fail:${email};
const failState = (await kv.get(failKey, "json")) || { count: 0, lockedUntil: 0 };

if (failState.lockedUntil && now < failState.lockedUntil) {
const retryAfterSec = Math.ceil((failState.lockedUntil - now) / 1000);
return json(
{ ok: false, error: Too many failed attempts. Try again in ${retryAfterSec}s. },
429
);
}

if (!existingAuth) {
return json(
{
ok: false,
code: "ACCOUNT_NOT_FOUND",
error: "No account found with that email. Please sign up."
},
404
);
}

if (!existingAuth.passwordHash || !existingAuth.salt) {
return json(
{
ok: false,
code: "PASSWORD_SETUP_REQUIRED",
error: "This account needs a password setup or reset before signing in."
},
403
);
}

if (!password) {
return json({ ok: false, error: "Password required" }, 401);
}

const candidateHash = await hashPassword(password, existingAuth.salt);
const validPassword = timingSafeEqualHex(candidateHash, existingAuth.passwordHash);
if (!validPassword) {
const nextCount = (failState.count || 0) + 1;
const lockedUntil = nextCount >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : 0;
await kv.put(failKey, JSON.stringify({ count: nextCount, lockedUntil }), {
expirationTtl: 60 * 60
});
return json(
{
ok: false,
error:
lockedUntil > 0
? "Too many failed attempts. Locked for 15 minutes."
: "Invalid email or password"
},
lockedUntil > 0 ? 429 : 401
);
}

await kv.delete(failKey);

const uid = existingAuth.uid;
const token = makeHexToken(24);
const currentUser = (await kv.get(user:${uid}, "json")) || { uid };

const resolvedPrimaryKey = sanitizeAvatarKey(
currentUser.avatarKey || (body.avatarKey ? primaryKey : DEFAULT_AVATAR_KEYS.primary),
DEFAULT_AVATAR_KEYS.primary
);
const resolvedSecondaryKey = sanitizeAvatarKey(
currentUser.secondaryAvatarKey ||
(body.secondaryAvatarKey ? secondaryKey : DEFAULT_AVATAR_KEYS.secondary),
DEFAULT_AVATAR_KEYS.secondary
);
const version = currentUser.avatarUpdatedAt || currentUser.updatedAt || now;
const resolvedUrls = buildAvatarUrls(
url.origin,
resolvedPrimaryKey,
resolvedSecondaryKey,
uid,
version
);

const user = {
...currentUser,
uid,
email,
name: currentUser.name || name,
handle: currentUser.handle || existingAuth.handle || handle,
avatarKey: resolvedPrimaryKey,
secondaryAvatarKey: resolvedSecondaryKey,
avatar: resolvedUrls.avatarUrl,
avatarUrl: resolvedUrls.avatarUrl,
secondaryAvatarUrl: resolvedUrls.secondaryAvatarUrl,
avatarUpdatedAt: version,
lastSignInAt: now,
updatedAt: currentUser.updatedAt || now
};

await kv.put(user:${uid}, JSON.stringify(user));
await kv.put(handle:${String(user.handle || "").replace(/^@+/, "")}, uid);
await kv.put(session:${token}, JSON.stringify({ uid, email, createdAt: now }), {
expirationTtl: 60 * 60 * 24 * 30
});

return json({
ok: true,
uid,
token,
email,
avatarKey: resolvedPrimaryKey,
secondaryAvatarKey: resolvedSecondaryKey,
avatarUrl: resolvedUrls.avatarUrl,
secondaryAvatarUrl: resolvedUrls.secondaryAvatarUrl,
source: "kv",
user
});
}

async function handleRequestPasswordSetup(request, kv) {
if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
const body = await request.json().catch(() => ({}));
const email = normalizeEmail(body.email);
if (!email) return json({ ok: false, error: "Valid email required" }, 400);

const authRecord = await kv.get(auth:email:${email}, "json");
if (authRecord) {
const rawToken = makeHexToken(24);
const tokenHash = await sha256Hex(rawToken);
await kv.put(
auth:setup:${tokenHash},
JSON.stringify({ email, uid: authRecord.uid, createdAt: Date.now() }),
{ expirationTtl: SETUP_TOKEN_TTL_SEC }
);
}

return json({ ok: true, message: "If that account exists, a verification code was sent." });
}

async function handleCompletePasswordSetup(request, kv) {
if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
const body = await request.json().catch(() => ({}));
const email = normalizeEmail(body.email);
const rawToken = String(body.token || "").trim();
const newPassword = String(body.password || "");

if (!email || !rawToken || newPassword.length < 6) {
return json({ ok: false, error: "Email, valid token, and 6+ char password required" }, 400);
}

const tokenHash = await sha256Hex(rawToken);
const setupKey = auth:setup:${tokenHash};
const challenge = await kv.get(setupKey, "json");
if (!challenge || challenge.email !== email) {
return json({ ok: false, error: "Invalid or expired verification token" }, 400);
}

const authKey = auth:email:${email};
const authRecord = await kv.get(authKey, "json");
if (!authRecord) {
await kv.delete(setupKey);
return json({ ok: false, error: "Account not found" }, 404);
}

const salt = makeHexToken(8);
const passwordHash = await hashPassword(newPassword, salt);

await kv.delete(setupKey);
await kv.put(
authKey,
JSON.stringify({ ...authRecord, salt, passwordHash, passwordUpdatedAt: Date.now() })
);

return json({ ok: true, message: "Password updated. You can now sign in." });
}

async function handleGoogleAuth(request, url, kv, env) {
if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
const body = await request.json().catch(() => ({}));
const accessToken = String(body.access_token || "").trim();
const credential = String(body.credential || "").trim();

let googleUser = null;

if (accessToken) {
const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
headers: { Authorization: Bearer ${accessToken} }
});
if (!infoRes.ok) {
return json({ ok: false, error: "Invalid Google access token" }, 401);
}
googleUser = await infoRes.json();
} else if (credential) {
const verifyRes = await fetch(
https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}
);
if (!verifyRes.ok) {
return json({ ok: false, error: "Invalid Google token" }, 401);
}
googleUser = await verifyRes.json();
if (env.GOOGLE_CLIENT_ID && googleUser.aud !== env.GOOGLE_CLIENT_ID) {
return json({ ok: false, error: "Token audience mismatch" }, 401);
}
} else {
return json({ ok: false, error: "Missing Google token" }, 400);
}

if (googleUser.email_verified !== "true" && googleUser.email_verified !== true) {
return json({ ok: false, error: "Google email not verified" }, 403);
}

const email = normalizeEmail(googleUser.email);
if (!email) {
return json({ ok: false, error: "No valid email from Google" }, 400);
}

const now = Date.now();
const authKey = auth:email:${email};
let existingAuth = await kv.get(authKey, "json");
let uid;
let user;

if (existingAuth) {
uid = existingAuth.uid;
const currentUser = (await kv.get(user:${uid}, "json")) || { uid };
const avatarKey = sanitizeAvatarKey(currentUser.avatarKey, DEFAULT_AVATAR_KEYS.primary);
const version = currentUser.avatarUpdatedAt || currentUser.updatedAt || now;
const urls = buildAvatarUrls(
url.origin,
avatarKey,
currentUser.secondaryAvatarKey || DEFAULT_AVATAR_KEYS.secondary,
uid,
version
);
user = {
...currentUser,
uid,
email,
name: currentUser.name || googleUser.name || "Member",
avatarKey,
avatar: urls.avatarUrl,
avatarUrl: urls.avatarUrl,
avatarUpdatedAt: version,
lastSignInAt: now,
updatedAt: currentUser.updatedAt || now
};
} else {
uid = usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)};
const handle = normalizeHandle(googleUser.name, email);
const urls = buildAvatarUrls(
url.origin,
DEFAULT_AVATAR_KEYS.primary,
DEFAULT_AVATAR_KEYS.secondary,
uid,
now
);
existingAuth = {
uid,
email,
handle,
provider: "google",
googleSub: googleUser.sub,
createdAt: now
};
user = {
uid,
email,
name: googleUser.name || "Member",
handle,
avatar: googleUser.picture || urls.avatarUrl,
avatarUrl: googleUser.picture || urls.avatarUrl,
avatarKey: DEFAULT_AVATAR_KEYS.primary,
avatarUpdatedAt: now,
secondaryAvatarKey: DEFAULT_AVATAR_KEYS.secondary,
secondaryAvatarUrl: urls.secondaryAvatarUrl,
createdAt: now,
updatedAt: now
};
await kv.put(authKey, JSON.stringify(existingAuth));
}

const token = makeHexToken(24);
await kv.put(user:${uid}, JSON.stringify(user));
await kv.put(handle:${String(user.handle || "").replace(/^@+/, "")}, uid);
await kv.put(session:${token}, JSON.stringify({ uid, email, createdAt: now }), {
expirationTtl: 60 * 60 * 24 * 30
});

return json({
ok: true,
uid,
token,
email,
avatarKey: user.avatarKey,
avatarUrl: user.avatarUrl,
source: "kv",
user
});
}

export default {
async fetch(request, env) {
if (request.method === "OPTIONS") {
return new Response(null, { status: 204, headers: corsHeaders });
}

const url = new URL(request.url);  
const kv = env.VEZLIVO_KV || env.KV;  
const path = url.pathname;  
const ifNoneMatch = request.headers.get("If-None-Match");  

if (path === "/health" && request.method === "GET") {  
  return json({  
    ok: true,  
    store: kv ? "kv" : "none",  
    bindings: {  
      kv: Boolean(kv),  
      r2: Boolean(env.MEDIA_BUCKET),  
      likesDo: Boolean(env.LIKES_DO),  
      activityDo: Boolean(env.ACTIVITY_DO),  
      queue: Boolean(env.NOTIFICATIONS_QUEUE),  
      streamConfigured: Boolean(env.STREAM_ACCOUNT_ID && env.STREAM_API_TOKEN)  
    }  
  });  
}  

if (path.startsWith("/avatars/") && request.method === "GET") {  
  if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);  
  const rawKey = decodeURIComponent(path.slice("/avatars/".length)).replace(/^\/+/, "");  
  if (!rawKey || rawKey.includes("..")) {  
    return json({ ok: false, error: "Invalid avatar key" }, 400);  
  }  

  const candidates = rawKey.startsWith("avatars/")  
    ? [rawKey, rawKey.slice("avatars/".length)]  
    : [rawKey, `avatars/${rawKey}`];  

  let head = null;  
  let matchedKey = "";  
  for (const candidate of candidates) {  
    head = await env.MEDIA_BUCKET.head(candidate);  
    if (head) {  
      matchedKey = candidate;  
      break;  
    }  
  }  
  if (!head) return json({ ok: false, error: "Avatar not found" }, 404);  

  if (etagMatches(ifNoneMatch, head.httpEtag)) {  
    return new Response(null, {  
      status: 304,  
      headers: { ...corsHeaders, ETag: head.httpEtag, "Cache-Control": "public, max-age=86400" }  
    });  
  }  

  const obj = await env.MEDIA_BUCKET.get(matchedKey);  
  if (!obj) return json({ ok: false, error: "Avatar not found" }, 404);  

  const headers = new Headers(corsHeaders);  
  obj.writeHttpMetadata(headers);  
  headers.set("ETag", obj.httpEtag);  
  headers.set("Cache-Control", "public, max-age=86400");  
  return new Response(obj.body, { headers });  
}  

if (path.startsWith("/posters/") && (request.method === "GET" || request.method === "HEAD")) {  
  if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);  
  const rawKey = decodeURIComponent(path.slice("/posters/".length)).replace(/^\/+/, "");  
  const key = normalizePosterKey(rawKey);  
  if (!key.startsWith("posters/") || key.includes("..")) {  
    return json({ ok: false, error: "Invalid poster key" }, 400);  
  }  

  const head = await env.MEDIA_BUCKET.head(key);  
  if (!head) return json({ ok: false, error: "Poster not found" }, 404);  

  if (etagMatches(ifNoneMatch, head.httpEtag)) {  
    return new Response(null, {  
      status: 304,  
      headers: { ...corsHeaders, ETag: head.httpEtag, "Cache-Control": "public, max-age=86400" }  
    });  
  }  

  const obj = await env.MEDIA_BUCKET.get(key);  
  if (!obj) return json({ ok: false, error: "Poster not found" }, 404);  

  const headers = new Headers(corsHeaders);  
  obj.writeHttpMetadata(headers);  
  headers.set("ETag", obj.httpEtag);  
  headers.set("Cache-Control", "public, max-age=86400");  
  return new Response(request.method === "HEAD" ? null : obj.body, { headers });  
}  

if (path === "/profile/avatar" && request.method === "GET") {  
  if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);  
  const queryUid = (url.searchParams.get("uid") || "").trim();  
  let key = (url.searchParams.get("key") || "").trim().replace(/^\/+/, "");  

  if (!key && queryUid && kv) {  
    const user = (await kv.get(`user:${queryUid}`, "json")) || {};  
    key = String(user.avatarKey || "").trim();  
  }  
  if (!key && queryUid) key = `${queryUid}/avatar.jpg`;  
  if (!key || key.includes("..")) {  
    return json({ ok: false, error: "Invalid avatar key" }, 400);  
  }  

  const head = await env.MEDIA_BUCKET.head(key);  
  if (!head) return json({ ok: false, error: "Not found" }, 404);  

  if (etagMatches(ifNoneMatch, head.httpEtag)) {  
    return new Response(null, {  
      status: 304,  
      headers: { ...corsHeaders, ETag: head.httpEtag, "Cache-Control": "public, max-age=86400" }  
    });  
  }  

  const obj = await env.MEDIA_BUCKET.get(key);  
  if (!obj) return json({ ok: false, error: "Not found" }, 404);  

  const headers = new Headers(corsHeaders);  
  obj.writeHttpMetadata(headers);  
  headers.set("ETag", obj.httpEtag);  
  headers.set("Cache-Control", "public, max-age=86400");  
  return new Response(obj.body, { headers });  
}  

if (path === "/videos" && request.method === "GET") {  
  const { uid: viewerUid, authenticated } = await resolveUid(request, url, kv);  
  if (!kv) return json({ ok: true, videos: [], hasMore: false });  
  const filterUid = (url.searchParams.get("uid") || "").trim();  
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 12), 1), 30);  
  const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);  

  const list = (await kv.get("videos:index", "json")) || [];  
  const filtered = Array.isArray(list)  
    ? filterUid  
      ? list.filter((v) => String(v?.uid || "") === filterUid)  
      : list  
    : [];  

  const page = filtered.slice(offset, offset + limit);  
  const usersMap = await loadUsersMap(  
    kv,  
    page.map((v) => v?.uid || v?.authorUid)  
  );  
  const enriched = page.map((v) => enrichFeedItemWithProfile(v, usersMap, url.origin));  
  const videos = await attachLikesToItems(enriched, env, "video", viewerUid, authenticated);  
  return json({  
    ok: true,  
    videos,  
    offset,  
    limit,  
    hasMore: offset + limit < filtered.length  
  });  
}  

if (  
  path.startsWith("/videos/") &&  
  path !== "/videos/upload" &&  
  (request.method === "GET" || request.method === "HEAD")  
) {  
  if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);  
  const rawKey = decodeURIComponent(path.slice("/videos/".length)).replace(/^\/+/, "");  
  const key = normalizeVideoKey(rawKey);  
  if (!key.startsWith("videos/") || key.includes("..")) {  
    return json({ ok: false, error: "Invalid video key" }, 400);  
  }  

  return serveR2Video(request, env, key, {  
    cacheControl: "public, max-age=86400, immutable"  
  });  
}  

if (path === "/posts" && request.method === "GET") {  
  const { uid: viewerUid, authenticated } = await resolveUid(request, url, kv);  
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);  
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 15), 1), 50);  
  const offset = Math.max(Number(url.searchParams.get("offset") || 0), 0);  

  const rawPosts = (await kv.get("posts:list", "json")) || [];  
  const list = Array.isArray(rawPosts) ? rawPosts : [];  
  const page = list.slice(offset, offset + limit);  
  const usersMap = await loadUsersMap(  
    kv,  
    page.map((p) => p?.authorUid || p?.uid)  
  );  
  const enriched = page.map((p) => enrichFeedItemWithProfile(p, usersMap, url.origin));  
  const posts = await attachLikesToItems(enriched, env, "post", viewerUid, authenticated);  
  return json({  
    ok: true,  
    posts,  
    offset,  
    limit,  
    hasMore: offset + limit < list.length  
  });  
}  

if (path === "/comments" && request.method === "GET") {  
  if (!env.LIKES_DO) return json({ ok: false, error: "LIKES_DO not bound" }, 501);  
  const kind = (url.searchParams.get("kind") || "video").trim();  
  const itemId = (url.searchParams.get("itemId") || "").trim();  
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 50), 1), 100);  
  const cursor = (url.searchParams.get("cursor") || "").trim();  
  if (!itemId) return json({ ok: false, error: "itemId required" }, 400);  

  const data = await getCommentsFromDO(env, { kind, itemId, limit, cursor });  
  const rawComments = Array.isArray(data?.comments) ? data.comments : [];  
  const usersMap = await loadUsersMap(  
    kv,  
    rawComments.map((c) => c?.authorUid)  
  );  

  const comments = rawComments.map((c) => {  
    const u = usersMap.get(c.authorUid);  
    if (!u) return c;  
    const version = u.avatarUpdatedAt || u.updatedAt || "";  
    const authorAvatar = u.avatarKey  
      ? buildSingleAvatarUrl(url.origin, c.authorUid, u.avatarKey, version)  
      : c.authorAvatar;  
    return {  
      ...c,  
      authorName: u.name || c.authorName || "Member",  
      authorHandle: u.handle || c.authorHandle || "",  
      authorAvatar: authorAvatar || c.authorAvatar  
    };  
  });  

  return json({  
    ok: true,  
    comments,  
    count: Number(data?.count ?? comments.length),  
    nextCursor: data?.nextCursor ?? null  
  });  
}  

if (path === "/auth/register-email" && request.method === "POST") {  
  return handleEmailAuth(request, url, kv, "register");  
}  

if (path === "/auth/login-email" && request.method === "POST") {  
  return handleEmailAuth(request, url, kv, "login");  
}  

if (path === "/auth/google" && request.method === "POST") {  
  return handleGoogleAuth(request, url, kv, env);  
}  

if (path === "/auth/request-password-setup" && request.method === "POST") {  
  return handleRequestPasswordSetup(request, kv);  
}  

if (path === "/auth/complete-password-setup" && request.method === "POST") {  
  return handleCompletePasswordSetup(request, kv);  
}  

if (path === "/auth/register" && request.method === "POST") {  
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);  
  const body = await request.json().catch(() => ({}));  
  const email = normalizeEmail(body.email);  
  const password = String(body.password || "");  
  const name = String(body.name || "").trim() || "Member";  
  const handle = normalizeHandle(body.handle || body.username, email);  

  if (!email || password.length < 6) {  
    return json({ ok: false, error: "Valid email and 6+ char password required" }, 400);  
  }  

  const authKey = `auth:email:${email}`;  
  const existing = await kv.get(authKey, "json");  
  if (existing) {  
    return json({ ok: false, error: "Email already registered" }, 409);  
  }  

  const uid = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;  
  const salt = makeHexToken(8);  
  const passwordHash = await hashPassword(password, salt);  
  const token = makeHexToken(24);  
  const now = Date.now();  
  const urls = buildAvatarUrls(  
    url.origin,  
    DEFAULT_AVATAR_KEYS.primary,  
    DEFAULT_AVATAR_KEYS.secondary,  
    uid,  
    now  
  );  

  const user = {  
    uid,  
    email,  
    name,  
    handle,  
    avatar: urls.avatarUrl,  
    avatarUrl: urls.avatarUrl,  
    avatarKey: DEFAULT_AVATAR_KEYS.primary,  
    avatarUpdatedAt: now,  
    secondaryAvatarKey: DEFAULT_AVATAR_KEYS.secondary,  
    secondaryAvatarUrl: urls.secondaryAvatarUrl,  
    createdAt: now,  
    updatedAt: now  
  };  

  await kv.put(authKey, JSON.stringify({ uid, email, handle, salt, passwordHash, createdAt: now }));  
  await kv.put(`user:${uid}`, JSON.stringify(user));  
  await kv.put(`handle:${handle.replace(/^@+/, "")}`, uid);  
  await kv.put(`session:${token}`, JSON.stringify({ uid, email, createdAt: now }), {  
    expirationTtl: 60 * 60 * 24 * 30  
  });  

  return json({ ok: true, uid, token, source: "kv", user }, 201);  
}  

if (path === "/auth/login" && request.method === "POST") {  
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);  
  const body = await request.json().catch(() => ({}));  
  const email = normalizeEmail(body.email);  
  const password = String(body.password || "");  

  if (!email || !password) {  
    return json({ ok: false, error: "Email and password required" }, 400);  
  }  

  const failKey = `auth:fail:${email}`;  
  const failState = (await kv.get(failKey, "json")) || { count: 0, lockedUntil: 0 };  
  const now = Date.now();  

  if (failState.lockedUntil && now < failState.lockedUntil) {  
    const retryAfterSec = Math.ceil((failState.lockedUntil - now) / 1000);  
    return json(  
      { ok: false, error: `Too many failed attempts. Try again in ${retryAfterSec}s.` },  
      429  
    );  
  }  

  const authRecord = await kv.get(`auth:email:${email}`, "json");  
  if (!authRecord || !authRecord.passwordHash || !authRecord.salt) {  
    const nextCount = (failState.count || 0) + 1;  
    const lockedUntil = nextCount >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : 0;  
    await kv.put(failKey, JSON.stringify({ count: nextCount, lockedUntil }), {  
      expirationTtl: 60 * 60  
    });  
    return json({ ok: false, error: "Invalid email or password" }, 401);  
  }  

  const candidateHash = await hashPassword(password, authRecord.salt);  
  const validPassword = timingSafeEqualHex(candidateHash, authRecord.passwordHash);  

  if (!validPassword) {  
    const nextCount = (failState.count || 0) + 1;  
    const lockedUntil = nextCount >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : 0;  
    await kv.put(failKey, JSON.stringify({ count: nextCount, lockedUntil }), {  
      expirationTtl: 60 * 60  
    });  
    return json(  
      {  
        ok: false,  
        error:  
          lockedUntil > 0  
            ? "Too many failed attempts. Locked for 15 minutes."  
            : "Invalid email or password"  
      },  
      lockedUntil > 0 ? 429 : 401  
    );  
  }  

  await kv.delete(failKey);  

  const token = makeHexToken(24);  
  await kv.put(`session:${token}`, JSON.stringify({ uid: authRecord.uid, email, createdAt: now }), {  
    expirationTtl: 60 * 60 * 24 * 30  
  });  

  const currentUser = (await kv.get(`user:${authRecord.uid}`, "json")) || { uid: authRecord.uid };  
  const avatarKey = sanitizeAvatarKey(  
    currentUser.avatarKey,  
    DEFAULT_AVATAR_KEYS.primary  
  );  
  const version = currentUser.avatarUpdatedAt || currentUser.updatedAt || now;  
  const urls = buildAvatarUrls(  
    url.origin,  
    avatarKey,  
    currentUser.secondaryAvatarKey || DEFAULT_AVATAR_KEYS.secondary,  
    authRecord.uid,  
    version  
  );  
  const user = {  
    ...currentUser,  
    uid: authRecord.uid,  
    email,  
    handle: currentUser.handle || authRecord.handle,  
    avatarKey,  
    avatar: urls.avatarUrl,  
    avatarUrl: urls.avatarUrl,  
    avatarUpdatedAt: version,  
    lastSignInAt: now  
  };  
  await kv.put(`user:${authRecord.uid}`, JSON.stringify(user));  

  return json({  
    ok: true,  
    uid: authRecord.uid,  
    token,  
    avatarKey,  
    avatarUrl: urls.avatarUrl,  
    source: "kv",  
    user  
  });  
}  

if (path === "/auth/logout" && request.method === "POST") {  
  const token = getBearerToken(request);  
  if (token && kv) {  
    await kv.delete(`session:${token}`);  
  }  
  return json({ ok: true });  
}  

const { uid, authenticated } = await resolveUid(request, url, kv);  
if (!authenticated || !uid) {  
  return json({ ok: false, error: "Authentication required" }, 401);  
}  

if (path === "/me/likes" && request.method === "GET") {  
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);  
  const kind = (url.searchParams.get("kind") || "video").trim();  
  const entries = (await kv.get(`liked:${kind}:${uid}`, "json")) || [];  
  const ids = Array.isArray(entries)  
    ? entries.map((e) => String(e?.id || "").trim()).filter(Boolean)  
    : [];  

  if (!ids.length) {  
    return json({ ok: true, videos: [], posts: [], count: 0 });  
  }  

  if (kind === "post") {  
    const rawPosts = (await kv.get("posts:list", "json")) || [];  
    const postMap = new Map(  
      (Array.isArray(rawPosts) ? rawPosts : []).map((p) => [String(p?.id || ""), p])  
    );  
    const matched = ids.map((id) => postMap.get(id)).filter(Boolean);  
    const usersMap = await loadUsersMap(  
      kv,  
      matched.map((p) => p?.authorUid || p?.uid)  
    );  
    const enriched = matched.map((p) => enrichFeedItemWithProfile(p, usersMap, url.origin));  
    const hydrated = await attachLikesToItems(enriched, env, "post", uid, true);  
    return json({ ok: true, posts: hydrated, count: hydrated.length });  
  }  

  const index = (await kv.get("videos:index", "json")) || [];  
  const indexMap = new Map(  
    (Array.isArray(index) ? index : []).map((v) => [String(v?.id || ""), v])  
  );  

  const rawItems = await Promise.all(  
    ids.map(async (id) => {  
      const rec = await kv.get(`video:${id}`, "json");  
      return rec || indexMap.get(id) || null;  
    })  
  );  

  const existing = rawItems.filter(Boolean);  
  const usersMap = await loadUsersMap(  
    kv,  
    existing.map((v) => v?.uid || v?.authorUid)  
  );  
  const enriched = existing.map((v) => enrichFeedItemWithProfile(v, usersMap, url.origin));  
  const hydrated = await attachLikesToItems(enriched, env, "video", uid, true);  

  return json({ ok: true, videos: hydrated, count: hydrated.length });  
}  

if (path === "/notifications" && request.method === "GET") {  
  const raw = await fetchUserNotifications(env, kv, uid);  
  const filtered = raw.filter((n) => String(n?.actorUid || "") !== uid);  
  const usersMap = await loadUsersMap(  
    kv,  
    filtered.map((n) => n?.actorUid)  
  );  
  const videoIds = [  
    ...new Set(  
      filtered  
        .filter((n) => (n?.itemKind || n?.kind) === "video" && n?.itemId && !n?.posterUrl)  
        .map((n) => String(n.itemId))  
    )  
  ];  
  const videosMap = new Map();  
  if (kv && videoIds.length) {  
    const idx = (await kv.get("videos:index", "json")) || [];  
    if (Array.isArray(idx)) {  
      for (const v of idx) {  
        if (v?.id && videoIds.includes(String(v.id))) {  
          videosMap.set(String(v.id), v);  
        }  
      }  
    }  
    await Promise.all(  
      videoIds.map(async (id) => {  
        const rec = await kv.get(`video:${id}`, "json");  
        if (rec) videosMap.set(id, { ...videosMap.get(id), ...rec });  
      })  
    );  
  }  

  const notifications = filtered.map((n) => {  
    const actorUid = String(n?.actorUid || "").trim();  
    const u = actorUid ? usersMap.get(actorUid) : null;  
    const existingName = String(n?.actorName || "").trim();  
    const actorName =  
      !existingName || existingName.toLowerCase() === "member"  
        ? u?.name || u?.handle || "Member"  
        : existingName;  
    const version = u?.avatarUpdatedAt || u?.updatedAt || "";  
    const hydratedAvatar = u?.avatarKey  
      ? buildSingleAvatarUrl(url.origin, actorUid, u.avatarKey, version)  
      : "";  
    const actorAvatar = n?.actorAvatar || hydratedAvatar || "";  

    let posterUrl = String(n?.posterUrl || "").trim();  
    if (!posterUrl && n?.itemId) {  
      const v = videosMap.get(String(n.itemId));  
      posterUrl = buildPosterUrlFromVideoRecord(env, url.origin, v);  
    }  

    return {  
      ...n,  
      actorName,  
      actorHandle: n?.actorHandle || u?.handle || "",  
      actorAvatar,  
      posterUrl  
    };  
  });  
  const unreadCount = notifications.filter((n) => n && n.read !== true).length;  
  return json({ ok: true, notifications, unreadCount });  
}  

if (path === "/notifications/read" && request.method === "POST") {  
  const body = await request.json().catch(() => ({}));  
  const ids = Array.isArray(body.ids) ? body.ids.map(String) : null;  
  const unreadCount = await markUserNotificationsRead(env, kv, uid, ids);  
  return json({ ok: true, unreadCount });  
}  

if (path === "/notifications/reset" && request.method === "POST") {  
  const status = await resetUserNotifications(env, kv, uid);  
  return json({ ok: true, notifications: [], unreadCount: 0, ...status });  
}  

if (path === "/likes/state" && request.method === "GET") {  
  if (!env.LIKES_DO) return json({ ok: false, error: "LIKES_DO not bound" }, 501);  
  const itemId = (url.searchParams.get("itemId") || "").trim();  
  const kind = (url.searchParams.get("kind") || "video").trim();  
  if (!itemId) return json({ ok: false, error: "itemId required" }, 400);  
  const state = await getLikeStateFromDO(env, { kind, itemId, userId: uid });  
  return json({ ...state, liked: Boolean(state?.liked) });  
}  

if (path === "/likes/toggle" && request.method === "POST") {  
  if (!env.LIKES_DO) return json({ ok: false, error: "LIKES_DO not bound" }, 501);  
  const body = await request.json().catch(() => ({}));  
  const itemId = String(body.itemId ?? body.videoId ?? "").trim();  
  const kind = String(body.kind || "video").trim();  
  if (!itemId) return json({ ok: false, error: "itemId required" }, 400);  

  const state = await toggleLikeInDO(env, { kind, itemId, userId: uid });  
  const liked = Boolean(state?.liked);  

  await recordUserLike(kv, uid, kind, itemId, liked);  

  const ownerUid = await resolveItemOwnerUid(  
    kv,  
    kind,  
    itemId,  
    body.ownerUid,  
    body.ownerHandle  
  );  

  if (!ownerUid || ownerUid === uid) {  
    return json({ ...state, liked });  
  }  

  const notifId = `like:${kind}:${itemId}:${uid}`;  
  const actorRecord = kv ? (await kv.get(`user:${uid}`, "json")) || {} : {};  
  const actorName = String(  
    body.actor?.name || actorRecord.name || actorRecord.handle || "Member"  
  ).trim();  
  const actorHandle = String(body.actor?.handle || actorRecord.handle || "").trim();  
  const actorAvatar = String(  
    actorRecord.avatarUrl ||  
      actorRecord.avatar ||  
      (actorRecord.avatarKey  
        ? buildSingleAvatarUrl(  
            url.origin,  
            uid,  
            actorRecord.avatarKey,  
            actorRecord.avatarUpdatedAt || ""  
          )  
        : body.actor?.avatar || "")  
  ).trim();  

  const { videoUrl, posterUrl, videoTitle, thumbText } = await resolveItemPreview(  
    env,  
    kv,  
    url,  
    kind,  
    itemId,  
    body  
  );  

  const notif = {  
    id: notifId,  
    type: "like",  
    itemKind: kind,  
    itemId,  
    actorUid: uid,  
    actorName,  
    actorHandle,  
    actorAvatar,  
    videoUrl,  
    posterUrl,  
    videoTitle,  
    thumbText,  
    createdAt: Date.now(),  
    read: false  
  };  

  await upsertUserNotification(env, kv, ownerUid, notif, !liked);  

  if (liked && env.NOTIFICATIONS_QUEUE) {  
    await env.NOTIFICATIONS_QUEUE.send({  
      type: "like.created",  
      ownerUid,  
      actorUid: uid,  
      kind,  
      itemId  
    });  
  }  

  return json({ ...state, liked });  
}  

if (path === "/comments" && request.method === "POST") {  
  if (!env.LIKES_DO) return json({ ok: false, error: "LIKES_DO not bound" }, 501);  
  const body = await request.json().catch(() => ({}));  
  const kind = String(body.kind || "video").trim();  
  const itemId = String(body.itemId ?? body.videoId ?? "").trim();  
  const parentId = String(body.parentId || "").trim() || null;  
  const text = String(body.text || "").trim().slice(0, MAX_COMMENT_CHARS);  

  if (!itemId) return json({ ok: false, error: "itemId required" }, 400);  
  if (!text) return json({ ok: false, error: "Comment text required" }, 400);  

  let parentComment = null;  
  if (parentId) {  
    const existingData = await getCommentsFromDO(env, { kind, itemId, limit: 100 });  
    const list = Array.isArray(existingData?.comments) ? existingData.comments : [];  
    parentComment = list.find((c) => String(c?.id || "") === parentId) || null;  
  }  

  const actorRecord = kv ? (await kv.get(`user:${uid}`, "json")) || {} : {};  
  const actorName = String(actorRecord.name || actorRecord.handle || "Member").trim();  
  const actorHandle = String(actorRecord.handle || "").trim();  
  const actorAvatar = String(  
    actorRecord.avatarUrl ||  
      actorRecord.avatar ||  
      (actorRecord.avatarKey  
        ? buildSingleAvatarUrl(  
            url.origin,  
            uid,  
            actorRecord.avatarKey,  
            actorRecord.avatarUpdatedAt || ""  
          )  
        : "")  
  ).trim();  

  const saved = await addCommentInDO(env, {  
    kind,  
    itemId,  
    comment: {  
      parentId,  
      authorUid: uid,  
      authorName: actorName,  
      authorHandle: actorHandle,  
      authorAvatar: actorAvatar,  
      text  
    }  
  });  

  if (!saved?.ok || !saved.comment) {  
    return json({ ok: false, error: saved?.error || "Failed to save comment" }, 500);  
  }  

  const { videoUrl, posterUrl, videoTitle, thumbText } = await resolveItemPreview(  
    env,  
    kv,  
    url,  
    kind,  
    itemId,  
    body  
  );  

  if (parentId) {  
    const parentAuthorUid = String(  
      parentComment?.authorUid || body.parentAuthorUid || ""  
    ).trim();  

    if (parentAuthorUid && parentAuthorUid !== uid) {  
      const notif = {  
        id: `reply:${saved.comment.id}`,  
        type: "reply",  
        itemKind: kind,  
        itemId,  
        commentId: saved.comment.id,  
        parentId,  
        actorUid: uid,  
        actorName,  
        actorHandle,  
        actorAvatar,  
        videoUrl,  
        posterUrl,  
        videoTitle,  
        thumbText: videoTitle || thumbText,  
        detail: text.slice(0, 80),  
        text: `replied to your comment: "${text.slice(0, 80)}"`,  
        createdAt: Date.now(),  
        read: false  
      };  
      await upsertUserNotification(env, kv, parentAuthorUid, notif, false);  

      if (env.NOTIFICATIONS_QUEUE) {  
        await env.NOTIFICATIONS_QUEUE.send({  
          type: "reply.created",  
          recipientUid: parentAuthorUid,  
          actorUid: uid,  
          kind,  
          itemId,  
          commentId: saved.comment.id,  
          parentId  
        });  
      }  
    }  
  } else {  
    const ownerUid = await resolveItemOwnerUid(  
      kv,  
      kind,  
      itemId,  
      body.ownerUid,  
      body.ownerHandle  
    );  

    if (ownerUid && ownerUid !== uid) {  
      const notif = {  
        id: `comment:${saved.comment.id}`,  
        type: "comment",  
        itemKind: kind,  
        itemId,  
        commentId: saved.comment.id,  
        actorUid: uid,  
        actorName,  
        actorHandle,  
        actorAvatar,  
        videoUrl,  
        posterUrl,  
        videoTitle,  
        thumbText: videoTitle || thumbText,  
        detail: text.slice(0, 80),  
        text: `commented: "${text.slice(0, 80)}"`,  
        createdAt: Date.now(),  
        read: false  
      };  
      await upsertUserNotification(env, kv, ownerUid, notif, false);  

      if (env.NOTIFICATIONS_QUEUE) {  
        await env.NOTIFICATIONS_QUEUE.send({  
          type: "comment.created",  
          ownerUid,  
          actorUid: uid,  
          kind,  
          itemId,  
          commentId: saved.comment.id  
        });  
      }  
    }  
  }  

  return json(  
    { ok: true, comment: saved.comment, count: Number(saved.count ?? 0) },  
    201  
  );  
}  

if (path === "/comments/like" && request.method === "POST") {  
  if (!env.LIKES_DO) return json({ ok: false, error: "LIKES_DO not bound" }, 501);  
  const body = await request.json().catch(() => ({}));  
  const kind = String(body.kind || "video").trim();  
  const itemId = String(body.itemId ?? body.videoId ?? "").trim();  
  const commentId = String(body.commentId || "").trim();  
  const liked = body.liked !== false;  

  if (!itemId || !commentId) {  
    return json({ ok: false, error: "itemId and commentId required" }, 400);  
  }  

  let commentAuthorUid = String(body.commentAuthorUid || "").trim();  
  let commentText = "";  

  if (env.LIKES_DO) {  
    const existingData = await getCommentsFromDO(env, { kind, itemId, limit: 100 });  
    const list = Array.isArray(existingData?.comments) ? existingData.comments : [];  
    const match = list.find((c) => String(c?.id || "") === commentId);  
    if (match) {  
      commentAuthorUid = String(match.authorUid || commentAuthorUid || "").trim();  
      commentText = String(match.text || "").slice(0, 80);  
    }  
  }  

  if (!commentAuthorUid || commentAuthorUid === uid) {  
    return json({ ok: true, liked, notified: false });  
  }  

  const actorRecord = kv ? (await kv.get(`user:${uid}`, "json")) || {} : {};  
  const actorName = String(actorRecord.name || actorRecord.handle || "Member").trim();  
  const actorHandle = String(actorRecord.handle || "").trim();  
  const actorAvatar = String(  
    actorRecord.avatarUrl ||  
      actorRecord.avatar ||  
      (actorRecord.avatarKey  
        ? buildSingleAvatarUrl(  
            url.origin,  
            uid,  
            actorRecord.avatarKey,  
            actorRecord.avatarUpdatedAt || ""  
          )  
        : "")  
  ).trim();  

  const { videoUrl, posterUrl, videoTitle, thumbText } = await resolveItemPreview(  
    env,  
    kv,  
    url,  
    kind,  
    itemId,  
    body  
  );  

  const notifId = `comment_like:${commentId}:${uid}`;  
  const notif = {  
    id: notifId,  
    type: "comment_like",  
    itemKind: kind,  
    itemId,  
    commentId,  
    actorUid: uid,  
    actorName,  
    actorHandle,  
    actorAvatar,  
    videoUrl,  
    posterUrl,  
    videoTitle,  
    thumbText: videoTitle || thumbText,  
    detail: commentText,  
    text: "liked your comment",  
    createdAt: Date.now(),  
    read: false  
  };  

  await upsertUserNotification(env, kv, commentAuthorUid, notif, !liked);  

  if (liked && env.NOTIFICATIONS_QUEUE) {  
    await env.NOTIFICATIONS_QUEUE.send({  
      type: "comment.liked",  
      recipientUid: commentAuthorUid,  
      actorUid: uid,  
      kind,  
      itemId,  
      commentId  
    });  
  }  

  return json({ ok: true, liked, notified: true });  
}  

if (path === "/comments/delete" && request.method === "POST") {  
  if (!env.LIKES_DO) return json({ ok: false, error: "LIKES_DO not bound" }, 501);  
  const body = await request.json().catch(() => ({}));  
  const kind = String(body.kind || "video").trim();  
  const itemId = String(body.itemId ?? body.videoId ?? "").trim();  
  const commentId = String(body.commentId || "").trim();  

  if (!itemId || !commentId) {  
    return json({ ok: false, error: "itemId and commentId required" }, 400);  
  }  

  const ownerUid = await resolveItemOwnerUid(  
    kv,  
    kind,  
    itemId,  
    body.ownerUid,  
    body.ownerHandle  
  );  

  const deleted = await deleteCommentInDO(env, {  
    kind,  
    itemId,  
    commentId,  
    requesterUid: uid,  
    ownerUid  
  });  

  if (!deleted?.ok) {  
    const status =  
      deleted?.error === "Forbidden"  
        ? 403  
        : deleted?.error === "Comment not found"  
        ? 404  
        : 500;  
    return json({ ok: false, error: deleted?.error || "Failed to delete comment" }, status);  
  }  

  if (ownerUid && ownerUid !== uid) {  
    await upsertUserNotification(env, kv, ownerUid, { id: `comment:${commentId}` }, true);  
    await upsertUserNotification(env, kv, ownerUid, { id: `reply:${commentId}` }, true);  
  }  

  return json({  
    ok: true,  
    deletedId: commentId,  
    count: Number(deleted.count ?? 0)  
  });  
}  

if (path === "/videos/upload" && request.method === "PUT") {  
  if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);  
  const contentType = request.headers.get("Content-Type") || "video/mp4";  
  if (!contentType.startsWith("video/")) {  
    return json({ ok: false, error: "Only video uploads are allowed" }, 400);  
  }  

  const body = await request.arrayBuffer();  
  if (!body || body.byteLength === 0) {  
    return json({ ok: false, error: "Empty video file" }, 400);  
  }  
  if (body.byteLength > MAX_VIDEO_BYTES) {  
    return json({ ok: false, error: "Video exceeds 80MB direct upload limit" }, 413);  
  }  

  const filename = (url.searchParams.get("filename") || "clip.mp4").trim();  
  const posterKeyParam = normalizePosterKey(url.searchParams.get("posterKey") || "");  
  const posterUrlParam = String(url.searchParams.get("posterUrl") || "").trim();  
  const ext = extFromVideoFilename(filename, contentType);  
  const createdAt = Date.now();  
  const videoId = `vid_${createdAt}_${crypto.randomUUID().slice(0, 8)}`;  
  const key = `videos/${uid}/${videoId}.${ext}`;  

  await env.MEDIA_BUCKET.put(key, body, {  
    httpMetadata: {  
      contentType,  
      cacheControl: "public, max-age=31536000, immutable"  
    }  
  });  

  const userRecord = kv ? (await kv.get(`user:${uid}`, "json")) || {} : {};  
  const publicBase = String(env.MEDIA_PUBLIC_BASE_URL || "").replace(/\/+$/, "");  
  const videoUrl = publicBase  
    ? `${publicBase}/${key}`  
    : `${url.origin}/videos/${encodeURIComponent(key)}`;  

  const posterUrl = posterKeyParam  
    ? publicBase  
      ? `${publicBase}/${posterKeyParam}`  
      : `${url.origin}/posters/${encodeURIComponent(posterKeyParam)}`  
    : posterUrlParam;  

  const record = {  
    id: videoId,  
    uid,  
    author: userRecord.name || "Member",  
    handle: userRecord.handle || "",  
    email: userRecord.email || "",  
    avatar: userRecord.avatarUrl || userRecord.avatar || "",  
    key,  
    videoKey: key,  
    videoUrl,  
    src: videoUrl,  
    posterKey: posterKeyParam || "",  
    posterUrl,  
    mediaType: "video",  
    kind: "video",  
    createdAt  
  };  

  if (kv) {  
    await kv.put(`video:${videoId}`, JSON.stringify(record));  
    const currentIndex = (await kv.get("videos:index", "json")) || [];  
    const nextIndex = [  
      record,  
      ...(Array.isArray(currentIndex)  
        ? currentIndex.filter((v) => String(v?.id || "") !== videoId)  
        : [])  
    ].slice(0, 100);  
    await kv.put("videos:index", JSON.stringify(nextIndex));  
  }  

  return json({ ok: true, ...record }, 201);  
}  

if (path === "/me" && request.method === "GET") {  
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);  
  const rawUser = (await kv.get(`user:${uid}`, "json")) || { uid };  
  const avatarKey = sanitizeAvatarKey(rawUser.avatarKey, DEFAULT_AVATAR_KEYS.primary);  
  const version = rawUser.avatarUpdatedAt || rawUser.updatedAt || "";  
  const avatarUrl = buildSingleAvatarUrl(url.origin, uid, avatarKey, version);  
  const user = {  
    ...rawUser,  
    uid,  
    avatarKey,  
    avatar: avatarUrl,  
    avatarUrl,  
    avatarUpdatedAt: version  
  };  
  const settings = (await kv.get(`settings:${uid}`, "json")) || {};  
  return json({ ok: true, user, avatarKey, avatarUrl, settings });  
}  

if (path === "/profile" && request.method === "PATCH") {  
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);  
  const body = await request.json().catch(() => ({}));  
  const current = (await kv.get(`user:${uid}`, "json")) || { uid };  
  const avatarKey = sanitizeAvatarKey(  
    body.avatarKey || current.avatarKey,  
    DEFAULT_AVATAR_KEYS.primary  
  );  
  const updatedAt = Date.now();  
  const avatarUrl = buildSingleAvatarUrl(url.origin, uid, avatarKey, updatedAt);  
  const next = {  
    ...current,  
    ...body,  
    uid,  
    avatarKey,  
    avatar: avatarUrl,  
    avatarUrl,  
    avatarUpdatedAt: updatedAt,  
    updatedAt  
  };  
  await kv.put(`user:${uid}`, JSON.stringify(next));  
  return json({ ok: true, user: next, avatarKey, avatarUrl, updatedAt });  
}  

if (path === "/profile/avatar" && request.method === "PUT") {  
  if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);  
  const contentType = request.headers.get("Content-Type") || "image/jpeg";  
  if (!contentType.startsWith("image/")) {  
    return json({ ok: false, error: "Only image uploads are allowed" }, 400);  
  }  

  const bytes = await request.arrayBuffer();  
  if (!bytes || bytes.byteLength === 0) {  
    return json({ ok: false, error: "Empty image body" }, 400);  
  }  
  if (bytes.byteLength > 5 * 1024 * 1024) {  
    return json({ ok: false, error: "Avatar must be 5MB or smaller" }, 413);  
  }  

  const updatedAt = Date.now();  
  const ext = extFromContentType(contentType);  
  const key = `${uid}/avatars/avatar-${updatedAt}.${ext}`;  

  await env.MEDIA_BUCKET.put(key, bytes, {  
    httpMetadata: {  
      contentType,  
      cacheControl: "public, max-age=31536000, immutable"  
    }  
  });  

  const avatarUrl = buildSingleAvatarUrl(url.origin, uid, key, updatedAt);  

  if (kv) {  
    const current = (await kv.get(`user:${uid}`, "json")) || { uid };  
    const nextUser = {  
      ...current,  
      uid,  
      avatarKey: key,  
      avatar: avatarUrl,  
      avatarUrl,  
      avatarUpdatedAt: updatedAt,  
      updatedAt  
    };  
    await kv.put(`user:${uid}`, JSON.stringify(nextUser));  
  }  

  return json({ ok: true, uid, key, avatarUrl, updatedAt });  
}  

if (path === "/settings" && request.method === "GET") {  
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);  
  const settings = (await kv.get(`settings:${uid}`, "json")) || {};  
  return json({ ok: true, settings });  
}  

if (path === "/settings" && request.method === "PUT") {  
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);  
  const body = await request.json().catch(() => ({}));  
  const current = (await kv.get(`settings:${uid}`, "json")) || {};  
  const next = { ...current, ...body };  
  await kv.put(`settings:${uid}`, JSON.stringify(next));  
  return json({ ok: true, settings: next });  
}  

if (path === "/posts" && request.method === "POST") {  
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);  
  const body = await request.json().catch(() => ({}));  
  const posts = (await kv.get("posts:list", "json")) || [];  
  const item = { id: body.id || crypto.randomUUID(), authorUid: uid, createdAt: Date.now(), ...body };  
  await kv.put("posts:list", JSON.stringify([item, ...posts].slice(0, 200)));  
  if (env.NOTIFICATIONS_QUEUE) {  
    await env.NOTIFICATIONS_QUEUE.send({ type: "post.created", postId: item.id, authorUid: uid });  
  }  
  return json({ ok: true, post: item }, 201);  
}  

if (path.startsWith("/media/")) {  
  if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);  
  const rawSubKey = path.slice("/media/".length).replace(/^\/+/, "");  
  if (!rawSubKey || rawSubKey.includes("..")) {  
    return json({ ok: false, error: "Invalid media key" }, 400);  
  }  
  const key = `${uid}/${rawSubKey}`;  
  if (request.method === "PUT") {  
    const contentType = request.headers.get("Content-Type") || "application/octet-stream";  
    await env.MEDIA_BUCKET.put(key, request.body, { httpMetadata: { contentType } });  
    return json({ ok: true, key });  
  }  
  if (request.method === "GET" || request.method === "HEAD") {  
    const head = await env.MEDIA_BUCKET.head(key);  
    if (!head) return json({ ok: false, error: "Not found" }, 404);  
    if (etagMatches(ifNoneMatch, head.httpEtag)) {  
      return new Response(null, {  
        status: 304,  
        headers: { ...corsHeaders, ETag: head.httpEtag, "Cache-Control": "public, max-age=86400" }  
      });  
    }  
    const obj = await env.MEDIA_BUCKET.get(key);  
    if (!obj) return json({ ok: false, error: "Not found" }, 404);  
    const headers = new Headers(corsHeaders);  
    obj.writeHttpMetadata(headers);  
    headers.set("ETag", obj.httpEtag);  
    headers.set("Cache-Control", "public, max-age=86400");  
    return new Response(request.method === "HEAD" ? null : obj.body, { headers });  
  }  
}  

return json({ ok: false, error: "Not found" }, 404);

}
};
