import { getCurrentUser } from "./auth.js";
import { isItemLikedByUser } from "./likes.js";
import { getGatewayUrl, safeReadJson, safeWriteJson } from "./platform.js";

const GATEWAY_URL = getGatewayUrl(3000);
const POSTS_KEY = "vezlivo_home_posts";
const VIDEOS_KEY = "vezlivo_short_videos";
const INBOX_KEY = "vezlivo_inbox_messages";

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
  if (s.includes("@")) {
    s = s.split("@")[0] || s;
  }
  s = s.replace(/^@+/, "").trim();
  return s;
}

function toCleanNickname(rawVal) {
  const original = String(rawVal || "").trim();
  if (!original) return "Member";

  let cleaned = original
    .replace(/^(email|uid|user|id)[_:\s-]+/i, "")
    .trim();

  if (cleaned.includes("@") && !cleaned.includes(" ")) {
    cleaned = cleaned.split("@")[0] || cleaned;
  }

  cleaned = cleaned
    .replace(/^@+/, "")
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "Member";

  if (!original.includes(" ") && (original.includes(":") || original.includes("@") || original.includes("_"))) {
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

export function formatTimeAgo(input) {
  if (!input || input === "Recent" || input === "Just now") {
    return input === "Just now" ? "Just now" : "Recent";
  }
  const parsed = typeof input === "number" ? input : Date.parse(String(input));
  if (!Number.isFinite(parsed)) {
    return String(input);
  }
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

function renderVideoIconBadge() {
  return `
    <span
      title="Video"
      aria-label="Video"
      style="display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;border-radius:6px;background:rgba(139,92,246,0.22);color:#c4b5fd;margin-right:6px;vertical-align:middle;"
    >
      <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z"></path>
      </svg>
    </span>
  `;
}

function isSameActorAsCreator(actor, item) {
  const creatorKeys = new Set([
    ...extractComparableKeys(item?.email),
    ...extractComparableKeys(item?.handle),
    ...extractComparableKeys(item?.author),
    ...extractComparableKeys(item?.name),
    ...extractComparableKeys(item?.uid)
  ]);

  const actorKeys = new Set([
    ...extractComparableKeys(actor?.raw),
    ...extractComparableKeys(actor?.email),
    ...extractComparableKeys(actor?.handle),
    ...extractComparableKeys(actor?.name),
    ...extractComparableKeys(actor?.uid)
  ]);

  for (const k of actorKeys) {
    if (k && creatorKeys.has(k)) {
      return true;
    }
  }
  return false;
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
        email: clean.includes("@") ? clean.replace(/^email[:_\s-]*/i, "").trim().toLowerCase() : "",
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

    if (!actorObj) return;
    if (isSameActorAsCreator(actorObj, item)) return;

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

  if (currentUser && isItemLikedByUser(item, currentUser)) {
    pushActor({
      name: currentUser.name || currentUser.handle || "Member",
      handle: currentUser.handle || "",
      email: currentUser.email || "",
      uid: currentUser.uid || "",
      likedAt: item.likedAt || item.updatedAt || item.time || Date.now()
    });
  }

  return actors;
}

export function getInboxMessages() {
  const raw = safeReadJson(INBOX_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

export function saveInboxMessages(messages) {
  safeWriteJson(INBOX_KEY, messages);
}

export function mergeInboxMessages(localList, remoteList) {
  const map = new Map();
  for (const msg of Array.isArray(remoteList) ? remoteList : []) {
    if (msg && msg.id != null) map.set(String(msg.id), msg);
  }
  for (const msg of Array.isArray(localList) ? localList : []) {
    if (!msg || msg.id == null) continue;
    if (!map.has(String(msg.id))) {
      map.set(String(msg.id), msg);
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const timeA = Date.parse(a?.createdAt || 0) || 0;
    const timeB = Date.parse(b?.createdAt || 0) || 0;
    return timeB - timeA;
  });
}

export async function syncInboxFromGateway() {
  try {
    const res = await fetch(`${GATEWAY_URL}/inbox`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return false;
    const data = await res.json().catch(() => ({}));
    if (!Array.isArray(data?.messages)) return false;
    const currentMessages = getInboxMessages();
    const merged = mergeInboxMessages(currentMessages, data.messages);
    saveInboxMessages(merged);
    return true;
  } catch {
    return false;
  }
}

async function sendInboxMessageToGateway(message) {
  try {
    const res = await fetch(`${GATEWAY_URL}/inbox`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(message)
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => ({}));
    return data?.message || message;
  } catch {
    return null;
  }
}

function collectLikesAndComments() {
  const posts = safeReadJson(POSTS_KEY, []);
  const clips = safeReadJson(VIDEOS_KEY, []);
  const currentUser = getCurrentUser();
  const items = [];

  for (const clip of Array.isArray(clips) ? clips : []) {
    const label = clip.caption || clip.text || "Reel";
    const comments = Array.isArray(clip.commentsList) ? clip.commentsList : [];
    comments.forEach((c, idx) => {
      const commenterNickname = toCleanNickname(c.author || "Member");
      const commentUid = c.id ?? c.createdAt ?? c.time ?? idx;
      items.push({
        id: `vc-${clip.id}-${commentUid}-${idx}`,
        kind: "comment",
        isVideo: true,
        badge: "Comment",
        accent: "#38bdf8",
        title: `${commenterNickname} commented on "${label}"`,
        detail: c.text || "",
        time: formatTimeAgo(c.createdAt || c.time || clip.createdAt || clip.time)
      });
    });

    const likers = extractLikeActors(clip, currentUser);
    likers.forEach((liker, idx) => {
      items.push({
        id: `vl-${clip.id}-${liker.name}-${idx}`,
        kind: "like",
        isVideo: true,
        badge: "Like",
        accent: "#f43f5e",
        title: `${liker.name} liked "${label}"`,
        detail: "",
        time: formatTimeAgo(liker.likedAt || clip.updatedAt || clip.createdAt || clip.time)
      });
    });
  }

  for (const post of Array.isArray(posts) ? posts : []) {
    const label = String(post.text || "Post").slice(0, 48);
    const comments = Array.isArray(post.commentsList) ? post.commentsList : [];
    comments.forEach((c, idx) => {
      const commenterNickname = toCleanNickname(c.author || "Member");
      const commentUid = c.id ?? c.createdAt ?? c.time ?? idx;
      items.push({
        id: `pc-${post.id}-${commentUid}-${idx}`,
        kind: "comment",
        isVideo: false,
        badge: "Comment",
        accent: "#38bdf8",
        title: `${commenterNickname} commented on "${label}"`,
        detail: c.text || "",
        time: formatTimeAgo(c.createdAt || c.time || post.createdAt || post.time)
      });
    });

    const likers = extractLikeActors(post, currentUser);
    likers.forEach((liker, idx) => {
      items.push({
        id: `pl-${post.id}-${liker.name}-${idx}`,
        kind: "like",
        isVideo: false,
        badge: "Like",
        accent: "#f43f5e",
        title: `${liker.name} liked "${label}"`,
        detail: "",
        time: formatTimeAgo(liker.likedAt || post.updatedAt || post.createdAt || post.time)
      });
    });
  }

  return items;
}

function renderInboxThreadsHtml(messages) {
  if (!messages.length) {
    return `<div style="font-size:13px;color:#cbd5e1;background:rgba(15,23,42,0.55);border-radius:12px;padding:10px 12px;">
      No inbox messages yet. Type a nickname above to start a chat.
    </div>`;
  }

  return messages
    .map(
      (msg) => `
      <div style="background:rgba(15,23,42,0.72);border-left:4px solid #f472b6;border-radius:12px;padding:10px 12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;">
          <span style="font-size:13px;font-weight:700;color:#f9a8d4;">${escapeHtml(toCleanNickname(msg.recipient || msg.sender || "Chat"))}</span>
          <span style="font-size:11px;color:#94a3b8;">${escapeHtml(formatTimeAgo(msg.createdAt || msg.time || "Just now"))}</span>
        </div>
        <div style="font-size:13px;color:#f1f5f9;">${escapeHtml(msg.text || "")}</div>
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

export function renderActivityList(container, { preserveDraft = false } = {}) {
  if (!container) return;

  const messages = getInboxMessages();
  const activityItems = collectLikesAndComments();

  if (preserveDraft && isUserTypingInContainer(container)) {
    const threadsEl = container.querySelector("#vz-inbox-threads");
    if (threadsEl) threadsEl.innerHTML = renderInboxThreadsHtml(messages);
    return;
  }

  container.innerHTML = `
    <section style="padding:12px;">
      <div style="background:linear-gradient(135deg,#1e1b4b 0%,#311042 48%,#0f172a 100%);border:1px solid rgba(244,114,182,0.35);border-radius:18px;padding:14px;margin-bottom:16px;box-shadow:0 10px 28px rgba(0,0,0,0.35);">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:8px;">
            <span style="display:inline-block;width:10px;height:10px;border-radius:999px;background:#22d3ee;"></span>
            <span style="display:inline-block;width:10px;height:10px;border-radius:999px;background:#f472b6;"></span>
            <span style="display:inline-block;width:10px;height:10px;border-radius:999px;background:#facc15;"></span>
            <strong style="font-size:16px;color:#fff;margin-left:4px;">Inbox</strong>
          </div>
          <span style="font-size:12px;font-weight:700;color:#67e8f9;background:rgba(34,211,238,0.14);padding:3px 9px;border-radius:999px;">
            ${messages.length} ${messages.length === 1 ? "Chat" : "Chats"}
          </span>
        </div>

        <div id="vz-inbox-compose" style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px;">
          <input
            id="vz-inbox-to"
            type="text"
            placeholder="Recipient nickname (e.g. Greatgoodluckp)"
            style="width:100%;box-sizing:border-box;background:rgba(15,23,42,0.8);color:#f8fafc;border:1px solid rgba(129,140,248,0.45);border-radius:10px;padding:9px 11px;font-size:13px;"
          />
          <div style="display:flex;gap:8px;">
            <input
              id="vz-inbox-text"
              type="text"
              placeholder="Write a message..."
              style="flex:1;background:rgba(15,23,42,0.8);color:#f8fafc;border:1px solid rgba(244,114,182,0.45);border-radius:10px;padding:9px 11px;font-size:13px;"
            />
            <button
              type="button"
              id="vz-inbox-send-btn"
              style="background:linear-gradient(135deg,#ec4899,#8b5cf6,#06b6d4);color:#fff;border:none;border-radius:10px;padding:0 15px;font-weight:700;font-size:13px;cursor:pointer;"
            >
              Send
            </button>
          </div>
        </div>

        <div id="vz-inbox-threads" style="display:flex;flex-direction:column;gap:8px;max-height:240px;overflow-y:auto;">
          ${renderInboxThreadsHtml(messages)}
        </div>
      </div>

      <div class="section-label" style="margin-bottom:10px;">Comments &amp; Likes</div>
      <div class="feed-list">
        ${
          activityItems.length
            ? activityItems
                .map(
                  (entry) => `
                <article class="post-card" data-activity-id="${escapeHtml(entry.id)}" style="border-left:4px solid ${escapeHtml(entry.accent)};">
                  <div class="post-header">
                    <div class="post-author">
                      ${entry.isVideo ? renderVideoIconBadge() : ""}
                      <span style="display:inline-block;font-size:11px;font-weight:700;color:#fff;background:${escapeHtml(entry.accent)};padding:2px 8px;border-radius:999px;margin-right:6px;">${escapeHtml(entry.badge)}</span>
                      ${escapeHtml(entry.title)}
                    </div>
                    <div class="post-meta">${escapeHtml(entry.time)}</div>
                  </div>
                  ${entry.detail ? `<p class="post-body">${escapeHtml(entry.detail)}</p>` : ""}
                </article>
              `
                )
                .join("")
            : `<div class="empty-state">No comments or likes yet. Likes and comments on Home will appear here.</div>`
        }
      </div>
    </section>
  `;

  const toInput = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-inbox-to"));
  const textInput = /** @type {HTMLInputElement | null} */ (container.querySelector("#vz-inbox-text"));
  const sendBtn = /** @type {HTMLButtonElement | null} */ (container.querySelector("#vz-inbox-send-btn"));

  const handleSendMessage = async () => {
    const recipient = String(toInput?.value || "").trim() || "Member";
    const text = String(textInput?.value || "").trim();
    if (!text) return;

    const currentUser = getCurrentUser();
    const newMsg = {
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sender: toCleanNickname(currentUser?.name || currentUser?.handle || "You"),
      senderEmail: String(currentUser?.email || "").trim().toLowerCase(),
      recipient: toCleanNickname(recipient),
      text,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      createdAt: new Date().toISOString()
    };

    const nextList = [newMsg, ...getInboxMessages()];
    saveInboxMessages(nextList);
    if (textInput) textInput.value = "";
    renderActivityList(container);

    const savedRemote = await sendInboxMessageToGateway(newMsg);
    if (savedRemote) {
      const updatedList = mergeInboxMessages(getInboxMessages(), [savedRemote]);
      saveInboxMessages(updatedList);
      if (container.isConnected) {
        renderActivityList(container, { preserveDraft: true });
      }
    }
  };

  sendBtn?.addEventListener("click", handleSendMessage);
  textInput?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleSendMessage();
    }
  });
}

export async function mountActivity(container, onSyncFeed) {
  if (!container) return;
  renderActivityList(container);

  const onHydrated = (event) => {
    if (!container.isConnected) return;
    const detail = event?.detail || {};
    if (Array.isArray(detail.messages) && detail.messages.length) {
      saveInboxMessages(mergeInboxMessages(getInboxMessages(), detail.messages));
    }
    renderActivityList(container, { preserveDraft: true });
  };
  window.addEventListener("vezlivo:account-hydrated", onHydrated);

  if (typeof onSyncFeed === "function") {
    const synced = await onSyncFeed();
    if (synced && container.isConnected) {
      renderActivityList(container, { preserveDraft: true });
    }
  }
}