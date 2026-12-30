import {
  isNativeApp,
  getBackendUrl,
  getStoredAuthToken,
  readStoredSession
} from "./platform.js";

const QUICK_EMOJIS = ["🥰", "😂", "😄", "😳", "😏", "😅"];
const LONG_PRESS_MS = 480;
const MOVE_CANCEL_PX = 10;

let activeState = null; // { kind, id, ownerUid, comments, count, replyTo, onCountChange }
let activeMenuTarget = null; // { comment, isReply }
let inflight = false;
let deleteInflight = false;
let reportInflight = false;
const voteInflight = new Set();

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function apiBase() {
  try {
    return String(getBackendUrl?.() || "").replace(/\/+$/, "");
  } catch (_) {
    return "";
  }
}

function resolveAvatarUrl(raw) {
  const clean = String(raw || "").trim();
  if (!clean || clean.startsWith("blob:")) return "";
  if (clean.startsWith("avatars/")) {
    const base = apiBase();
    return base ? `${base}/avatars/${encodeURIComponent(clean)}` : "";
  }
  return clean;
}

function authHeaders() {
  let token = "";
  try {
    token = String(
      getStoredAuthToken?.() || readStoredSession?.()?.token || ""
    ).trim();
  } catch (_) {}

  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function resolveActor() {
  const session = readStoredSession?.() || window.vezlivoSession || null;
  const uid = String(session?.uid || session?.userId || session?.id || "").trim();
  const name =
    String(session?.name || session?.displayName || session?.handle || "Member").trim() ||
    "Member";
  const avatar = resolveAvatarUrl(
    session?.avatar || session?.photoURL || session?.avatarUrl || ""
  );
  return { uid, name, avatar };
}

function formatCount(n) {
  const num = Number(n || 0);
  if (num >= 1000000) return `${(num / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(num);
}

function renderThumbIcon(direction = "up", active = false) {
  const rot = direction === "down" ? `transform="rotate(180 12 12)"` : "";
  const fill = active ? "currentColor" : "none";
  return `
    <svg width="18" height="18" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <g ${rot}>
        <path d="M7 10v11"/>
        <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>
      </g>
    </svg>
  `;
}

function ensureCommentStyles() {
  if (typeof document === "undefined") return;
  const existing = document.getElementById("vz-pcom-style");
  const style = existing || document.createElement("style");
  style.id = "vz-pcom-style";
  style.textContent = `
    #vz-profile-comments-sheet.vz-pcom-backdrop {
      position: fixed;
      inset: 0;
      width: 100vw;
      height: 100dvh;
      max-width: none;
      z-index: 10050;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    #vz-profile-comments-sheet.hidden {
      display: none;
    }
    #vz-profile-comments-sheet .vz-pcom-panel {
      position: relative;
      width: 100%;
      height: 100%;
      max-width: none;
      max-height: none;
      background: #ffffff;
      color: #0f172a;
      border-radius: 0;
      display: flex;
      flex-direction: column;
      overflow: hidden;
      will-change: transform;
    }
    #vz-profile-comments-sheet .vz-pcom-header {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 8px 16px 12px;
      border-bottom: 1px solid #e2e8f0;
      background: #ffffff;
      touch-action: none;
      user-select: none;
      cursor: grab;
    }
    #vz-profile-comments-sheet .vz-pcom-handle {
      width: 40px;
      height: 4px;
      border-radius: 999px;
      background: #cbd5e1;
      margin-bottom: 8px;
    }
    #vz-profile-comments-sheet .vz-pcom-header-row {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    #vz-profile-comments-sheet .vz-pcom-title {
      font-size: 17px;
      font-weight: 700;
      color: #0f172a;
    }
    #vz-profile-comments-sheet .vz-pcom-cancel {
      background: none;
      border: none;
      color: #475569;
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      padding: 4px 2px;
    }
    #vz-profile-comments-sheet .vz-pcom-close {
      background: #f1f5f9;
      border: none;
      width: 34px;
      height: 34px;
      border-radius: 999px;
      color: #0f172a;
      font-size: 18px;
      line-height: 1;
      cursor: pointer;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #vz-profile-comments-sheet .vz-pcom-list {
      flex: 1;
      overflow-y: auto;
      -webkit-overflow-scrolling: touch;
      padding: 8px 16px 16px;
      background: #ffffff;
    }
    #vz-profile-comments-sheet .vz-pcom-empty {
      color: #64748b;
      font-size: 14px;
      text-align: center;
      padding: 36px 0;
    }
    #vz-profile-comments-sheet .vz-pcom-row {
      display: flex;
      gap: 12px;
      align-items: flex-start;
      padding: 12px 8px;
      border-radius: 12px;
      -webkit-user-select: none;
      user-select: none;
      -webkit-touch-callout: none;
      transition: background-color 140ms ease;
    }
    #vz-profile-comments-sheet .vz-pcom-row.is-pressed {
      background: #f1f5f9;
    }
    #vz-profile-comments-sheet .vz-pcom-avatar {
      position: relative;
      width: 36px;
      height: 36px;
      border-radius: 999px;
      background: #e2e8f0;
      color: #0f172a;
      font-size: 12px;
      font-weight: 800;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      flex-shrink: 0;
    }
    #vz-profile-comments-sheet .vz-pcom-avatar--sm {
      width: 26px;
      height: 26px;
      font-size: 10px;
    }
    #vz-profile-comments-sheet .vz-pcom-avatar img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    #vz-profile-comments-sheet .vz-pcom-body {
      flex: 1;
      min-width: 0;
    }
    #vz-profile-comments-sheet .vz-pcom-meta {
      display: flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
      font-size: 14px;
      color: #0f172a;
    }
    #vz-profile-comments-sheet .vz-pcom-time {
      color: #64748b;
      font-size: 13px;
    }
    #vz-profile-comments-sheet .vz-pcom-badge {
      color: #2563eb;
      font-weight: 600;
      font-size: 13px;
    }
    #vz-profile-comments-sheet .vz-pcom-text {
      font-size: 15px;
      color: #0f172a;
      margin-top: 2px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    #vz-profile-comments-sheet .vz-pcom-actions-row {
      margin-top: 6px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
    }
    #vz-profile-comments-sheet .vz-pcom-reply {
      background: none;
      border: none;
      padding: 0;
      font-size: 13px;
      font-weight: 600;
      color: #475569;
      cursor: pointer;
    }
    #vz-profile-comments-sheet .vz-pcom-votes {
      display: inline-flex;
      align-items: center;
      gap: 14px;
    }
    #vz-profile-comments-sheet .vz-pcom-vote-btn {
      display: inline-flex;
      align-items: center;
      gap: 4px;
      background: none;
      border: none;
      padding: 2px;
      color: #475569;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    #vz-profile-comments-sheet .vz-pcom-vote-btn.active-like {
      color: #2563eb;
    }
    #vz-profile-comments-sheet .vz-pcom-vote-btn.active-dislike {
      color: #dc2626;
    }
    #vz-profile-comments-sheet .vz-pcom-replies-toggle {
      margin-top: 8px;
      background: none;
      border: none;
      padding: 0;
      font-size: 13px;
      font-weight: 600;
      color: #475569;
      cursor: pointer;
    }
    #vz-profile-comments-sheet .vz-pcom-replies {
      margin-top: 6px;
      padding-left: 4px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    #vz-profile-comments-sheet .vz-pcom-notice {
      margin: 0 16px 8px;
      padding: 8px 12px;
      border-radius: 10px;
      font-size: 13px;
      font-weight: 600;
      background: #eff6ff;
      color: #1d4ed8;
      border: 1px solid #bfdbfe;
    }
    #vz-profile-comments-sheet .vz-pcom-notice--error {
      background: #fef2f2;
      color: #b91c1c;
      border-color: #fecaca;
    }
    #vz-profile-comments-sheet .vz-pcom-reply-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 16px;
      background: #f8fafc;
      border-top: 1px solid #e2e8f0;
      font-size: 13px;
      color: #334155;
    }
    #vz-profile-comments-sheet .vz-pcom-reply-cancel {
      background: none;
      border: none;
      color: #475569;
      font-size: 16px;
      cursor: pointer;
    }
    #vz-profile-comments-sheet .vz-pcom-emojis {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 8px 16px 4px;
      border-top: 1px solid #e2e8f0;
      background: #ffffff;
    }
    #vz-profile-comments-sheet .vz-pcom-emoji {
      background: none;
      border: none;
      font-size: 25px;
      line-height: 1;
      cursor: pointer;
      padding: 2px;
    }
    #vz-profile-comments-sheet .vz-pcom-form {
      display: flex;
      align-items: center;
      gap: 10px;
      padding: 8px 14px calc(12px + env(safe-area-inset-bottom, 0px));
      background: #ffffff;
    }
    #vz-profile-comments-sheet .vz-pcom-input {
      flex: 1;
      border-radius: 999px;
      border: 1px solid #e2e8f0;
      background: #f1f5f9;
      color: #0f172a;
      padding: 12px 16px;
      font-size: 15px;
      outline: none;
    }
    #vz-profile-comments-sheet .vz-pcom-send {
      width: 42px;
      height: 42px;
      border: none;
      border-radius: 999px;
      background: #2563eb;
      color: #ffffff;
      font-weight: 700;
      font-size: 18px;
      cursor: pointer;
      flex-shrink: 0;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #vz-pcom-action-sheet.vz-pcom-menu-backdrop {
      position: absolute;
      inset: 0;
      z-index: 10100;
      background: rgba(15, 23, 42, 0.42);
      display: flex;
      align-items: flex-end;
      justify-content: center;
    }
    #vz-pcom-action-sheet.hidden {
      display: none;
    }
    #vz-pcom-action-sheet .vz-pcom-menu-card {
      width: 100%;
      max-width: 560px;
      background: #ffffff;
      color: #0f172a;
      border-radius: 20px 20px 0 0;
      padding: 10px 14px calc(18px + env(safe-area-inset-bottom, 0px));
      box-shadow: 0 -10px 30px rgba(0, 0, 0, 0.18);
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    #vz-pcom-action-sheet .vz-pcom-menu-preview {
      padding: 8px 12px 12px;
      border-bottom: 1px solid #e2e8f0;
      margin-bottom: 4px;
    }
    #vz-pcom-action-sheet .vz-pcom-menu-author {
      font-size: 12px;
      font-weight: 700;
      color: #64748b;
    }
    #vz-pcom-action-sheet .vz-pcom-menu-quote {
      font-size: 14px;
      color: #0f172a;
      margin-top: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    #vz-pcom-action-sheet .vz-pcom-menu-btn {
      width: 100%;
      border: none;
      background: #f8fafc;
      color: #0f172a;
      font-size: 15px;
      font-weight: 600;
      padding: 13px 14px;
      border-radius: 12px;
      text-align: left;
      cursor: pointer;
    }
    #vz-pcom-action-sheet .vz-pcom-menu-btn:active {
      background: #e2e8f0;
    }
    #vz-pcom-action-sheet .vz-pcom-menu-btn--warn {
      color: #b45309;
      background: #fffbeb;
      border: 1px solid #fde68a;
    }
    #vz-pcom-action-sheet .vz-pcom-menu-btn--danger {
      color: #dc2626;
      background: #fef2f2;
      border: 1px solid #fecaca;
    }
    #vz-pcom-action-sheet .vz-pcom-report-box {
      display: none;
      flex-direction: column;
      gap: 8px;
      padding: 10px 12px;
      border-radius: 12px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
    }
    #vz-pcom-action-sheet .vz-pcom-report-box.is-open {
      display: flex;
    }
    #vz-pcom-action-sheet .vz-pcom-report-title {
      font-size: 12px;
      font-weight: 700;
      color: #334155;
    }
    #vz-pcom-action-sheet .vz-pcom-report-reasons {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    #vz-pcom-action-sheet .vz-pcom-reason-btn {
      border: 1px solid #cbd5e1;
      background: #ffffff;
      color: #0f172a;
      border-radius: 999px;
      padding: 6px 12px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    #vz-pcom-action-sheet .vz-pcom-reason-btn:active {
      background: #fef3c7;
    }
    #vz-pcom-action-sheet .vz-pcom-menu-cancel {
      margin-top: 4px;
      background: #e2e8f0;
      color: #0f172a;
      text-align: center;
      font-weight: 700;
    }
  `;
  if (!existing) document.head.appendChild(style);
}

function showSheetNotice(message, isError = false) {
  const root = document.getElementById("vz-profile-comments-sheet");
  if (!root || !message) return;
  const replyBar = root.querySelector(".vz-pcom-reply-bar");
  if (!replyBar) return;

  let notice = root.querySelector(".vz-pcom-notice");
  if (!notice) {
    notice = document.createElement("div");
    notice.className = "vz-pcom-notice";
    replyBar.parentNode?.insertBefore(notice, replyBar);
  }
  notice.className = `vz-pcom-notice${isError ? " vz-pcom-notice--error" : ""}`;
  notice.textContent = message;
}

function normalizeComment(raw, actor) {
  const author = String(raw?.authorName || raw?.author || raw?.user || "Member").trim() || "Member";
  const authorUid = String(raw?.authorUid || raw?.uid || "").trim();
  const isSelf = Boolean(actor?.uid && authorUid && actor.uid === authorUid);
  const avatarUrl =
    resolveAvatarUrl(
      raw?.authorAvatar || raw?.avatarUrl || raw?.avatar || raw?.avatar_url || raw?.photoURL || ""
    ) || (isSelf ? actor?.avatar || "" : "");

  const likes = Math.max(0, Number(raw?.likes ?? raw?.likeCount ?? 0));
  const dislikes = Math.max(0, Number(raw?.dislikes ?? raw?.dislikeCount ?? 0));
  const userVote =
    raw?.userVote === "like" || raw?.userVote === "dislike"
      ? raw.userVote
      : raw?.liked
        ? "like"
        : raw?.disliked
          ? "dislike"
          : "";

  const replies = Array.isArray(raw?.replies)
    ? raw.replies.map((r) => normalizeComment(r, actor))
    : [];

  return {
    ...raw,
    id: String(raw?.id ?? ""),
    authorName: author,
    authorUid,
    avatarUrl,
    text: String(raw?.text ?? raw?.body ?? ""),
    timeLabel: String(raw?.timeLabel || raw?.time || ""),
    likes,
    dislikes,
    userVote,
    replies,
    repliesExpanded: Boolean(raw?.repliesExpanded)
  };
}

function canDeleteComment(comment, ownerUid) {
  const actor = resolveActor();
  if (!actor.uid) return false;
  const authorUid = String(comment?.authorUid || comment?.uid || "").trim();
  const postOwnerUid = String(ownerUid || activeState?.ownerUid || "").trim();
  return Boolean((authorUid && actor.uid === authorUid) || (postOwnerUid && actor.uid === postOwnerUid));
}

function canReportComment(comment, ownerUid) {
  const actor = resolveActor();
  const authorUid = String(comment?.authorUid || comment?.uid || "").trim();
  const postOwnerUid = String(ownerUid || activeState?.ownerUid || "").trim();
  if (!actor.uid) return true;
  return actor.uid !== authorUid && actor.uid !== postOwnerUid;
}

function findCommentById(list, commentId) {
  if (!Array.isArray(list)) return null;
  for (const item of list) {
    if (String(item.id) === String(commentId)) return item;
    if (Array.isArray(item.replies) && item.replies.length) {
      const found = findCommentById(item.replies, commentId);
      if (found) return found;
    }
  }
  return null;
}

function countTreeNodes(list) {
  if (!Array.isArray(list)) return 0;
  let total = 0;
  for (const item of list) {
    total += 1;
    if (Array.isArray(item.replies) && item.replies.length) {
      total += countTreeNodes(item.replies);
    }
  }
  return total;
}

function removeCommentById(list, commentId) {
  if (!Array.isArray(list)) return { next: [], removedCount: 0 };
  const next = [];
  let removedCount = 0;
  for (const item of list) {
    if (String(item.id) === String(commentId)) {
      removedCount += 1 + countTreeNodes(item.replies || []);
      continue;
    }
    if (Array.isArray(item.replies) && item.replies.length) {
      const childRes = removeCommentById(item.replies, commentId);
      removedCount += childRes.removedCount;
      next.push({ ...item, replies: childRes.next });
    } else {
      next.push(item);
    }
  }
  return { next, removedCount };
}

function renderSingleComment(c, ownerUid, isReply = false) {
  const author = String(c.authorName || c.author || "Member").trim() || "Member";
  const authorUid = String(c.authorUid || c.uid || "").trim();
  const isAuthor = Boolean(ownerUid && authorUid && ownerUid === authorUid);
  const avatarUrl = resolveAvatarUrl(c.avatarUrl || c.authorAvatar || c.avatar || "");
  const isLiked = c.userVote === "like";
  const isDisliked = c.userVote === "dislike";
  const replies = Array.isArray(c.replies) ? c.replies : [];

  return `
    <div class="vz-pcom-row" data-id="${escapeHtml(c.id || "")}" data-is-reply="${isReply ? "1" : "0"}">
      <div class="vz-pcom-avatar ${isReply ? "vz-pcom-avatar--sm" : ""}">
        <span>${escapeHtml(author.slice(0, 2).toUpperCase())}</span>
        ${
          avatarUrl
            ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(author)}" loading="lazy" onerror="this.remove();" />`
            : ""
        }
      </div>
      <div class="vz-pcom-body">
        <div class="vz-pcom-meta">
          <strong>${escapeHtml(author)}</strong>
          ${c.timeLabel ? `<span class="vz-pcom-time">· ${escapeHtml(c.timeLabel)}</span>` : ""}
          ${isAuthor ? `<span class="vz-pcom-badge">Author</span>` : ""}
        </div>
        <div class="vz-pcom-text">${escapeHtml(c.text || "")}</div>
        <div class="vz-pcom-actions-row">
          <button
            type="button"
            class="vz-pcom-reply"
            data-comment-id="${escapeHtml(c.id || "")}"
            data-author="${escapeHtml(author)}"
            data-author-uid="${escapeHtml(authorUid)}"
          >Reply</button>
          <div class="vz-pcom-votes">
            <button
              type="button"
              class="vz-pcom-vote-btn ${isLiked ? "active-like" : ""}"
              data-vote="like"
              data-comment-id="${escapeHtml(c.id || "")}"
              aria-label="Like comment"
            >
              ${renderThumbIcon("up", isLiked)}
              ${c.likes > 0 ? `<span>${formatCount(c.likes)}</span>` : ""}
            </button>
            <button
              type="button"
              class="vz-pcom-vote-btn ${isDisliked ? "active-dislike" : ""}"
              data-vote="dislike"
              data-comment-id="${escapeHtml(c.id || "")}"
              aria-label="Dislike comment"
            >
              ${renderThumbIcon("down", isDisliked)}
              ${c.dislikes > 0 ? `<span>${formatCount(c.dislikes)}</span>` : ""}
            </button>
          </div>
        </div>
        ${
          !isReply && replies.length
            ? `
              <button
                type="button"
                class="vz-pcom-replies-toggle"
                data-toggle-replies="${escapeHtml(c.id || "")}"
              >${c.repliesExpanded ? "Hide replies" : `▾ View ${replies.length} ${replies.length === 1 ? "reply" : "replies"}`}</button>
              ${
                c.repliesExpanded
                  ? `<div class="vz-pcom-replies">${replies
                      .map((r) => renderSingleComment(r, ownerUid, true))
                      .join("")}</div>`
                  : ""
              }
            `
            : ""
        }
      </div>
    </div>
  `;
}

function renderCommentsList(comments = [], ownerUid = "") {
  if (!Array.isArray(comments) || !comments.length) {
    return `<div class="vz-pcom-empty">No comments yet.</div>`;
  }
  return comments.map((c) => renderSingleComment(c, ownerUid, false)).join("");
}

function findAndMutateComment(list, commentId, fn) {
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (String(item.id) === String(commentId)) {
      list[i] = fn(item);
      return true;
    }
    if (Array.isArray(item.replies) && item.replies.length) {
      if (findAndMutateComment(item.replies, commentId, fn)) return true;
    }
  }
  return false;
}

async function syncCommentVote(commentId, vote) {
  const base = apiBase();
  if (!base || !commentId || !activeState) return null;
  try {
    const res = await fetch(`${base}/comments/${encodeURIComponent(commentId)}/vote`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        kind: activeState.kind,
        itemId: activeState.id,
        vote
      })
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch (_) {
    return null;
  }
}

async function reportCommentOnBackend(comment, reason) {
  const base = apiBase();
  if (!base || !comment?.id || !activeState) return { ok: false, error: "Backend unavailable." };
  try {
    const res = await fetch(`${base}/comments/${encodeURIComponent(comment.id)}/report`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        kind: activeState.kind,
        itemId: activeState.id,
        reportedUid: comment.authorUid || comment.uid || "",
        reason
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      return { ok: false, error: data.error || "Could not report comment." };
    }
    return {
      ok: true,
      duplicate: Boolean(data.duplicate),
      message: data.message || "Comment reported for moderation review."
    };
  } catch (_) {
    return { ok: false, error: "Network error — could not report comment." };
  }
}

async function deleteCommentOnBackend(commentId) {
  const base = apiBase();
  if (!base || !commentId || !activeState) return { ok: false };

  const qs = new URLSearchParams({
    kind: activeState.kind,
    itemId: String(activeState.id),
    ownerUid: String(activeState.ownerUid || "")
  });

  try {
    const res = await fetch(`${base}/comments/${encodeURIComponent(commentId)}?${qs.toString()}`, {
      method: "DELETE",
      headers: authHeaders(),
      body: JSON.stringify({
        kind: activeState.kind,
        itemId: activeState.id,
        ownerUid: activeState.ownerUid || ""
      })
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      return { ok: true, count: typeof data?.count === "number" ? data.count : undefined };
    }
    if (res.status === 404 || res.status === 405) {
      const fallback = await fetch(`${base}/comments/${encodeURIComponent(commentId)}/delete`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          kind: activeState.kind,
          itemId: activeState.id,
          ownerUid: activeState.ownerUid || ""
        })
      });
      if (fallback.ok) {
        const data = await fallback.json().catch(() => ({}));
        return { ok: true, count: typeof data?.count === "number" ? data.count : undefined };
      }
    }
    return { ok: false, status: res.status };
  } catch (_) {
    return { ok: false };
  }
}

function ensureActionMenuDom() {
  ensureCommentStyles();
  const sheetHost = document.querySelector("#vz-profile-comments-sheet .vz-pcom-panel") || document.body;
  let menu = document.getElementById("vz-pcom-action-sheet");
  if (menu) return menu;

  menu = document.createElement("div");
  menu.id = "vz-pcom-action-sheet";
  menu.className = "vz-pcom-menu-backdrop hidden";
  menu.setAttribute("aria-hidden", "true");
  menu.innerHTML = `
    <div class="vz-pcom-menu-card" role="dialog" aria-label="Comment options">
      <div class="vz-pcom-menu-preview">
        <div class="vz-pcom-menu-author" data-menu-author="1"></div>
        <div class="vz-pcom-menu-quote" data-menu-quote="1"></div>
      </div>
      <button type="button" class="vz-pcom-menu-btn" data-menu-action="reply">Reply</button>
      <button type="button" class="vz-pcom-menu-btn" data-menu-action="reply-video">Reply with video</button>
      <button type="button" class="vz-pcom-menu-btn" data-menu-action="copy">Copy comment</button>
      <button type="button" class="vz-pcom-menu-btn vz-pcom-menu-btn--warn hidden" data-menu-action="report">Report comment</button>
      <div class="vz-pcom-report-box" data-report-box="1">
        <div class="vz-pcom-report-title">Select report reason</div>
        <div class="vz-pcom-report-reasons">
          <button type="button" class="vz-pcom-reason-btn" data-report-reason="harassment">Harassment</button>
          <button type="button" class="vz-pcom-reason-btn" data-report-reason="spam">Spam</button>
          <button type="button" class="vz-pcom-reason-btn" data-report-reason="hate">Hate</button>
          <button type="button" class="vz-pcom-reason-btn" data-report-reason="other">Other</button>
        </div>
      </div>
      <button type="button" class="vz-pcom-menu-btn vz-pcom-menu-btn--danger hidden" data-menu-action="delete">Delete comment</button>
      <button type="button" class="vz-pcom-menu-btn vz-pcom-menu-cancel" data-menu-action="cancel">Cancel</button>
    </div>
  `;

  sheetHost.appendChild(menu);

  menu.addEventListener("click", (e) => {
    if (e.target === menu) closeActionMenu();
  });

  menu.addEventListener("click", async (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    const reasonBtn = target.closest("[data-report-reason]");
    if (reasonBtn) {
      if (reportInflight || !activeMenuTarget || !activeState) return;
      const reason = String(reasonBtn.getAttribute("data-report-reason") || "other");
      const comment = activeMenuTarget.comment;
      reportInflight = true;
      menu.querySelectorAll("[data-report-reason]").forEach((el) => el.setAttribute("disabled", "true"));
      try {
        const result = await reportCommentOnBackend(comment, reason);
        closeActionMenu();
        if (result.ok) {
          showSheetNotice(
            result.duplicate
              ? "You already reported this comment."
              : result.message || "Comment reported for moderation review.",
            false
          );
        } else {
          showSheetNotice(result.error || "Could not report comment.", true);
        }
      } finally {
        reportInflight = false;
        menu.querySelectorAll("[data-report-reason]").forEach((el) => el.removeAttribute("disabled"));
      }
      return;
    }

    const btn = target.closest("[data-menu-action]");
    const action = btn?.getAttribute("data-menu-action");
    if (!action) return;

    if (action === "report") {
      const box = menu.querySelector("[data-report-box='1']");
      box?.classList.toggle("is-open");
      return;
    }

    const targetComment = activeMenuTarget;
    closeActionMenu();
    if (!targetComment || !activeState) return;

    const comment = targetComment.comment;
    if (action === "cancel") return;

    if (action === "reply") {
      activeState.replyTo = {
        id: comment.id,
        authorName: comment.authorName || comment.author || "Member",
        authorUid: comment.authorUid || comment.uid || ""
      };
      renderSheet();
      document.querySelector("#vz-profile-comments-sheet .vz-pcom-input")?.focus();
      return;
    }

    if (action === "reply-video") {
      const detail = {
        kind: activeState.kind,
        itemId: activeState.id,
        ownerUid: activeState.ownerUid,
        replyToComment: comment
      };
      if (typeof window.vezlivoReplyWithVideo === "function") {
        window.vezlivoReplyWithVideo(detail);
      }
      window.dispatchEvent(new CustomEvent("vezlivo:reply-with-video", { detail }));
      return;
    }

    if (action === "copy") {
      const text = String(comment.text || "");
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
        }
      } catch (_) {}
      return;
    }

    if (action === "delete") {
      if (deleteInflight) return;
      deleteInflight = true;
      try {
        const result = await deleteCommentOnBackend(comment.id);
        if (!result?.ok) return;

        const { next, removedCount } = removeCommentById(activeState.comments, comment.id);
        activeState.comments = next;
        if (activeState.replyTo && String(activeState.replyTo.id) === String(comment.id)) {
          activeState.replyTo = null;
        }
        activeState.count =
          typeof result.count === "number"
            ? Math.max(0, result.count)
            : Math.max(0, activeState.count - Math.max(1, removedCount));

        activeState.onCountChange?.(activeState.count);
        window.dispatchEvent(
          new CustomEvent("vezlivo:engagement-updated", {
            detail: {
              kind: activeState.kind,
              id: activeState.id,
              commentsCount: activeState.count,
              deletedCommentId: comment.id,
              source: "profile-comments"
            }
          })
        );
        renderSheet();
      } finally {
        deleteInflight = false;
      }
    }
  });

  return menu;
}

function openActionMenu(comment, isReply = false) {
  if (!comment || !activeState) return;
  activeMenuTarget = { comment, isReply };
  const menu = ensureActionMenuDom();
  const authorEl = menu.querySelector("[data-menu-author='1']");
  const quoteEl = menu.querySelector("[data-menu-quote='1']");
  const reportBtn = menu.querySelector("[data-menu-action='report']");
  const reportBox = menu.querySelector("[data-report-box='1']");
  const deleteBtn = menu.querySelector("[data-menu-action='delete']");

  if (authorEl) {
    authorEl.textContent = comment.authorName || comment.author || "Member";
  }
  if (quoteEl) {
    quoteEl.textContent = comment.text || "";
  }
  if (reportBox) {
    reportBox.classList.remove("is-open");
  }
  if (reportBtn) {
    reportBtn.classList.toggle("hidden", !canReportComment(comment, activeState.ownerUid));
  }
  if (deleteBtn) {
    deleteBtn.classList.toggle("hidden", !canDeleteComment(comment, activeState.ownerUid));
  }

  menu.classList.remove("hidden");
  menu.setAttribute("aria-hidden", "false");
}

function closeActionMenu() {
  const menu = document.getElementById("vz-pcom-action-sheet");
  if (!menu) return;
  menu.querySelector("[data-report-box='1']")?.classList.remove("is-open");
  menu.classList.add("hidden");
  menu.setAttribute("aria-hidden", "true");
  activeMenuTarget = null;
}

function ensureSheetDom() {
  ensureCommentStyles();
  let root = document.getElementById("vz-profile-comments-sheet");
  if (root) {
    ensureActionMenuDom();
    return root;
  }

  root = document.createElement("div");
  root.id = "vz-profile-comments-sheet";
  root.className = "vz-pcom-backdrop hidden";
  root.setAttribute("aria-hidden", "true");
  root.innerHTML = `
    <div class="vz-pcom-panel" role="dialog" aria-label="Comments">
      <div class="vz-pcom-header">
        <div class="vz-pcom-handle" aria-hidden="true"></div>
        <div class="vz-pcom-header-row">
          <button type="button" class="vz-pcom-cancel">Cancel</button>
          <strong class="vz-pcom-title">Comments 0</strong>
          <button type="button" class="vz-pcom-close" aria-label="Close comments">✕</button>
        </div>
      </div>
      <div class="vz-pcom-list"></div>
      <div class="vz-pcom-reply-bar hidden"></div>
      <div class="vz-pcom-emojis">
        ${QUICK_EMOJIS.map(
          (e) => `<button type="button" class="vz-pcom-emoji" data-emoji="${e}">${e}</button>`
        ).join("")}
      </div>
      <form class="vz-pcom-form">
        <input type="text" class="vz-pcom-input" placeholder="Add a comment..." autocomplete="off" />
        <button type="submit" class="vz-pcom-send" aria-label="Send comment">↑</button>
      </form>
    </div>
  `;

  document.body.appendChild(root);
  ensureActionMenuDom();

  root.querySelector(".vz-pcom-cancel")?.addEventListener("click", closeProfileCommentsSheet);
  root.querySelector(".vz-pcom-close")?.addEventListener("click", closeProfileCommentsSheet);
  root.addEventListener("click", (e) => {
    if (e.target === root) closeProfileCommentsSheet();
  });

  const panel = /** @type {HTMLElement | null} */ (root.querySelector(".vz-pcom-panel"));
  const header = /** @type {HTMLElement | null} */ (root.querySelector(".vz-pcom-header"));
  let dragging = false;
  let startY = 0;
  let startTime = 0;
  let offsetY = 0;

  header?.addEventListener("pointerdown", (e) => {
    if (e.target instanceof Element && e.target.closest("button")) return;
    dragging = true;
    startY = e.clientY;
    startTime = Date.now();
    offsetY = 0;
    header.setPointerCapture?.(e.pointerId);
    if (panel) panel.style.transition = "none";
  });

  header?.addEventListener("pointermove", (e) => {
    if (!dragging || !panel) return;
    offsetY = Math.max(0, e.clientY - startY);
    panel.style.transform = `translateY(${offsetY}px)`;
  });

  const finishDrag = (e) => {
    if (!dragging || !panel) return;
    dragging = false;
    header?.releasePointerCapture?.(e.pointerId);
    const velocity = offsetY / Math.max(1, Date.now() - startTime);
    if (offsetY > 130 || (offsetY > 48 && velocity > 0.65)) {
      closeProfileCommentsSheet();
    } else {
      panel.style.transition = "transform 200ms cubic-bezier(0.22, 1, 0.36, 1)";
      panel.style.transform = "translateY(0)";
    }
  };

  header?.addEventListener("pointerup", finishDrag);
  header?.addEventListener("pointercancel", finishDrag);

  const listEl = root.querySelector(".vz-pcom-list");
  let pressTimer = null;
  let pressStartX = 0;
  let pressStartY = 0;
  let pressedRow = null;
  let suppressNextClick = false;

  const clearPress = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
    if (pressedRow) {
      pressedRow.classList.remove("is-pressed");
      pressedRow = null;
    }
  };

  listEl?.addEventListener("pointerdown", (e) => {
    if (!activeState) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target || target.closest("button")) return;
    const row = /** @type {HTMLElement | null} */ (target.closest(".vz-pcom-row"));
    if (!row) return;
    const cid = row.getAttribute("data-id") || "";
    if (!cid) return;

    clearPress();
    pressStartX = e.clientX;
    pressStartY = e.clientY;
    pressedRow = row;
    row.classList.add("is-pressed");

    pressTimer = setTimeout(() => {
      pressTimer = null;
      suppressNextClick = true;
      const comment = findCommentById(activeState?.comments || [], cid);
      const isReply = row.getAttribute("data-is-reply") === "1";
      clearPress();
      if (comment) openActionMenu(comment, isReply);
    }, LONG_PRESS_MS);
  });

  listEl?.addEventListener("pointermove", (e) => {
    if (!pressTimer) return;
    const dx = Math.abs(e.clientX - pressStartX);
    const dy = Math.abs(e.clientY - pressStartY);
    if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
      clearPress();
    }
  });

  listEl?.addEventListener("pointerup", clearPress);
  listEl?.addEventListener("pointercancel", clearPress);

  listEl?.addEventListener("contextmenu", (e) => {
    if (!activeState) return;
    const target = e.target instanceof Element ? e.target : null;
    const row = target?.closest(".vz-pcom-row");
    const cid = row?.getAttribute("data-id") || "";
    if (!cid) return;
    const comment = findCommentById(activeState.comments, cid);
    if (!comment) return;
    e.preventDefault();
    clearPress();
    suppressNextClick = true;
    openActionMenu(comment, row?.getAttribute("data-is-reply") === "1");
  });

  listEl?.addEventListener("click", async (e) => {
    if (suppressNextClick) {
      suppressNextClick = false;
      e.preventDefault();
      e.stopPropagation();
      return;
    }

    const target = e.target instanceof Element ? e.target : null;
    if (!target || !activeState) return;

    const toggleBtn = target.closest("[data-toggle-replies]");
    if (toggleBtn) {
      const cid = toggleBtn.getAttribute("data-toggle-replies") || "";
      findAndMutateComment(activeState.comments, cid, (c) => ({
        ...c,
        repliesExpanded: !c.repliesExpanded
      }));
      renderSheet();
      return;
    }

    const voteBtn = target.closest(".vz-pcom-vote-btn");
    if (voteBtn) {
      const cid = voteBtn.getAttribute("data-comment-id") || "";
      const voteType = voteBtn.getAttribute("data-vote") || "";
      if (!cid || (voteType !== "like" && voteType !== "dislike")) return;
      if (voteInflight.has(cid)) return;

      let nextVote = voteType;
      findAndMutateComment(activeState.comments, cid, (c) => {
        const prev = c.userVote || "";
        let likes = Number(c.likes || 0);
        let dislikes = Number(c.dislikes || 0);

        if (prev === "like") likes = Math.max(0, likes - 1);
        if (prev === "dislike") dislikes = Math.max(0, dislikes - 1);

        nextVote = prev === voteType ? "" : voteType;
        if (nextVote === "like") likes += 1;
        if (nextVote === "dislike") dislikes += 1;

        return { ...c, userVote: nextVote, likes, dislikes };
      });
      renderSheet();

      voteInflight.add(cid);
      const serverData = await syncCommentVote(cid, nextVote);
      voteInflight.delete(cid);

      if (serverData && activeState) {
        findAndMutateComment(activeState.comments, cid, (c) => ({
          ...c,
          userVote: serverData.userVote ?? c.userVote,
          likes: typeof serverData.likes === "number" ? serverData.likes : c.likes,
          dislikes: typeof serverData.dislikes === "number" ? serverData.dislikes : c.dislikes
        }));
        renderSheet();
      }
      return;
    }

    const replyBtn = target.closest(".vz-pcom-reply");
    if (replyBtn) {
      activeState.replyTo = {
        id: replyBtn.getAttribute("data-comment-id") || "",
        authorName: replyBtn.getAttribute("data-author") || "Member",
        authorUid: replyBtn.getAttribute("data-author-uid") || ""
      };
      renderSheet();
      root.querySelector(".vz-pcom-input")?.focus();
    }
  });

  root.querySelector(".vz-pcom-emojis")?.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest("[data-emoji]") : null;
    const emoji = btn?.getAttribute("data-emoji");
    const input = /** @type {HTMLInputElement | null} */ (root.querySelector(".vz-pcom-input"));
    if (!emoji || !input) return;
    input.value += emoji;
    input.focus();
  });

  root.querySelector(".vz-pcom-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!activeState || inflight) return;
    const input = /** @type {HTMLInputElement | null} */ (root.querySelector(".vz-pcom-input"));
    const text = input?.value.trim() || "";
    if (!text) return;

    const base = apiBase();
    if (!base) return;

    inflight = true;
    const actor = resolveActor();
    const replyTo = activeState.replyTo;
    if (input) input.value = "";

    try {
      const res = await fetch(`${base}/comments`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          kind: activeState.kind,
          itemId: activeState.id,
          parentId: replyTo?.id || null,
          parentAuthorUid: replyTo?.authorUid || "",
          text,
          authorName: actor.name,
          authorAvatar: actor.avatar,
          authorUid: actor.uid,
          ownerUid: activeState.ownerUid,
          platform: isNativeApp?.() ? "native" : "web"
        })
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.comment) {
        if (input && !input.value) input.value = text;
        showSheetNotice(data?.error || "Could not post comment.", true);
        return;
      }

      const normalized = normalizeComment(
        {
          ...data.comment,
          authorAvatar:
            data.comment.authorAvatar || data.comment.avatarUrl || data.comment.avatar || actor.avatar,
          timeLabel: data.comment.timeLabel || "Just now"
        },
        actor
      );

      activeState.replyTo = null;
      if (replyTo?.id) {
        const attached = findAndMutateComment(activeState.comments, replyTo.id, (c) => ({
          ...c,
          repliesExpanded: true,
          replies: [...(c.replies || []), normalized]
        }));
        if (!attached) activeState.comments = [normalized, ...activeState.comments];
      } else {
        activeState.comments = [normalized, ...activeState.comments];
      }

      activeState.count = Number(data.count ?? activeState.count + 1);
      activeState.onCountChange?.(activeState.count);

      window.dispatchEvent(
        new CustomEvent("vezlivo:engagement-updated", {
          detail: {
            kind: activeState.kind,
            id: activeState.id,
            commentsCount: activeState.count,
            source: "profile-comments"
          }
        })
      );

      renderSheet();
    } finally {
      inflight = false;
    }
  });

  return root;
}

function syncSheetViewport(root) {
  const vv = window.visualViewport;
  const top = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
  const height = vv ? Math.round(vv.height) : window.innerHeight;
  root.style.top = `${top}px`;
  root.style.height = `${height}px`;
}

function renderSheet() {
  const root = ensureSheetDom();
  if (!activeState) return;

  const title = root.querySelector(".vz-pcom-title");
  const list = root.querySelector(".vz-pcom-list");
  const replyBar = root.querySelector(".vz-pcom-reply-bar");
  const input = /** @type {HTMLInputElement | null} */ (root.querySelector(".vz-pcom-input"));

  if (title) title.textContent = `Comments ${formatCount(activeState.count)}`;
  if (list) list.innerHTML = renderCommentsList(activeState.comments, activeState.ownerUid);

  if (replyBar) {
    if (activeState.replyTo) {
      replyBar.classList.remove("hidden");
      replyBar.innerHTML = `
        <span>Replying to <strong>${escapeHtml(activeState.replyTo.authorName)}</strong></span>
        <button type="button" class="vz-pcom-reply-cancel">✕</button>
      `;
      replyBar.querySelector(".vz-pcom-reply-cancel")?.addEventListener("click", () => {
        if (!activeState) return;
        activeState.replyTo = null;
        renderSheet();
      });
    } else {
      replyBar.classList.add("hidden");
      replyBar.innerHTML = "";
    }
  }

  if (input) {
    input.placeholder = activeState.replyTo
      ? `Reply to ${activeState.replyTo.authorName}...`
      : `Add another comment as ${resolveActor().name}.`;
  }
}

async function fetchComments(kind, id) {
  const base = apiBase();
  if (!base || !id) return null;
  const qs = new URLSearchParams({ kind, itemId: String(id), limit: "50" });
  const res = await fetch(`${base}/comments?${qs.toString()}`);
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data?.ok || !Array.isArray(data.comments)) return null;
  const actor = resolveActor();
  return {
    comments: data.comments.map((c) => normalizeComment(c, actor)),
    count: Number(data.count ?? data.comments.length)
  };
}

export function openProfileCommentsSheet(item = {}, { onCountChange = null } = {}) {
  const id = String(item?.id ?? item?.itemId ?? "").trim();
  if (!id) return;
  const kind = item?.kind === "post" ? "post" : "video";
  const ownerUid = String(item?.uid || item?.authorUid || "").trim();
  const actor = resolveActor();

  const initialComments = Array.isArray(item?.commentsList)
    ? item.commentsList.map((c) => normalizeComment(c, actor))
    : [];

  activeState = {
    kind,
    id,
    ownerUid,
    comments: initialComments,
    count: Number(item?.commentsCount ?? item?.comments ?? initialComments.length ?? 0),
    replyTo: null,
    onCountChange
  };

  const root = ensureSheetDom();
  root.querySelector(".vz-pcom-notice")?.remove();
  const panel = /** @type {HTMLElement | null} */ (root.querySelector(".vz-pcom-panel"));
  root._cleanupVv?.();
  root.classList.remove("hidden");
  root.setAttribute("aria-hidden", "false");
  document.body?.classList.add("comments-open");
  syncSheetViewport(root);

  if (panel) {
    panel.style.transition = "none";
    panel.style.transform = "translateY(100%)";
    requestAnimationFrame(() => {
      panel.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
      panel.style.transform = "translateY(0)";
    });
  }
  renderSheet();

  const onVv = () => syncSheetViewport(root);
  window.visualViewport?.addEventListener("resize", onVv);
  window.visualViewport?.addEventListener("scroll", onVv);
  root._cleanupVv = () => {
    window.visualViewport?.removeEventListener("resize", onVv);
    window.visualViewport?.removeEventListener("scroll", onVv);
  };

  void fetchComments(kind, id).then((remote) => {
    if (!remote || !activeState || activeState.id !== id) return;
    activeState.comments = remote.comments;
    activeState.count = remote.count;
    activeState.onCountChange?.(remote.count);
    renderSheet();
  });
}

export function closeProfileCommentsSheet() {
  closeActionMenu();
  const root = document.getElementById("vz-profile-comments-sheet");
  if (!root) return;
  root._cleanupVv?.();
  root._cleanupVv = null;
  root.querySelector(".vz-pcom-notice")?.remove();
  root.classList.add("hidden");
  root.setAttribute("aria-hidden", "true");
  document.body?.classList?.remove("comments-open");
  const panel = /** @type {HTMLElement | null} */ (root.querySelector(".vz-pcom-panel"));
  if (panel) panel.style.transform = "";
  activeState = null;
}

function findProfileItemFromEl(el) {
  const host = el.closest(
    "[data-profile-viewer], .profile-viewer, .reel-card, .post-card, [data-id]"
  );
  const id =
    el.getAttribute("data-id") ||
    el.getAttribute("data-item-id") ||
    host?.getAttribute("data-id") ||
    "";
  if (!id) return null;

  const kind =
    el.getAttribute("data-kind") ||
    host?.getAttribute("data-kind") ||
    (host?.matches(".post-card, [data-kind='post']") ? "post" : "video");

  const ownerUid =
    el.getAttribute("data-owner-uid") ||
    host?.getAttribute("data-owner-uid") ||
    host?.getAttribute("data-uid") ||
    "";

  return { id, kind, ownerUid };
}

function isInsideProfileSurface(el) {
  return Boolean(
    el.closest(
      "#profile-view, [data-page='profile'], [data-view='profile'], .profile-page, .vz-profile-modal, .vz-profile-viewer"
    )
  );
}

if (typeof window !== "undefined" && !window.__vzProfileCommentsBound) {
  window.__vzProfileCommentsBound = true;
  window.openProfileCommentsSheet = openProfileCommentsSheet;
  window.closeProfileCommentsSheet = closeProfileCommentsSheet;

  const onOpenEvent = (event) => {
    const detail = event?.detail || {};
    const item = detail.item || detail;
    if (!item?.id && !item?.itemId) return;
    openProfileCommentsSheet(item, {
      onCountChange: typeof detail.onCountChange === "function" ? detail.onCountChange : null
    });
  };

  window.addEventListener("vezlivo:open-profile-comments", onOpenEvent);
  window.addEventListener("vezlivo:open-comments", onOpenEvent);

  document.addEventListener(
    "click",
    (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target || !isInsideProfileSurface(target)) return;

      const btn = target.closest(
        ".comment-toggle-btn, [data-open-comments], [data-action='comments']"
      );
      if (!btn) return;

      const item = findProfileItemFromEl(btn);
      if (!item?.id) return;

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      openProfileCommentsSheet(item, {
        onCountChange: (nextCount) => {
          const countEl = btn.querySelector(".reel-rail-count");
          if (countEl) countEl.textContent = String(nextCount);
        }
      });
    },
    true
  );

  window.addEventListener("vezlivo:account-logged-out", closeProfileCommentsSheet);
}
