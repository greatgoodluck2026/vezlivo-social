import {
  isNativeApp,
  getBackendUrl,
  getStoredAuthToken,
  readStoredSession
} from "./platform.js";

const QUICK_EMOJIS = ["🥰", "😂", "😄", "😳", "😏", "😅"];

let activeState = null; // { kind, id, ownerUid, comments, count, replyTo, onCountChange }
let inflight = false;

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
  const avatar = String(
    session?.avatar || session?.photoURL || session?.avatarUrl || ""
  ).trim();
  return { uid, name, avatar };
}

function formatCount(n) {
  const num = Number(n || 0);
  if (num >= 1000000) return `${(num / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(num);
}

function renderCommentsList(comments = [], ownerUid = "") {
  if (!Array.isArray(comments) || !comments.length) {
    return `<div class="vz-pcom-empty">No comments yet.</div>`;
  }
  return comments
    .map((c) => {
      const author = String(c.authorName || c.author || "Member").trim() || "Member";
      const authorUid = String(c.authorUid || c.uid || "").trim();
      const isAuthor = Boolean(ownerUid && authorUid && ownerUid === authorUid);
      return `
        <div class="vz-pcom-row" data-id="${escapeHtml(c.id || "")}">
          <div class="vz-pcom-avatar">${escapeHtml(author.slice(0, 2).toUpperCase())}</div>
          <div class="vz-pcom-body">
            <div class="vz-pcom-meta">
              <strong>${escapeHtml(author)}</strong>
              ${isAuthor ? `<span class="vz-pcom-badge">Author</span>` : ""}
            </div>
            <div class="vz-pcom-text">${escapeHtml(c.text || "")}</div>
            <button
              type="button"
              class="vz-pcom-reply"
              data-comment-id="${escapeHtml(c.id || "")}"
              data-author="${escapeHtml(author)}"
              data-author-uid="${escapeHtml(authorUid)}"
            >Reply</button>
          </div>
        </div>
      `;
    })
    .join("");
}

function ensureSheetDom() {
  let root = document.getElementById("vz-profile-comments-sheet");
  if (root) return root;

  root = document.createElement("div");
  root.id = "vz-profile-comments-sheet";
  root.className = "vz-pcom-backdrop hidden";
  root.setAttribute("aria-hidden", "true");
  root.style.position = "fixed";
  root.style.left = "0";
  root.style.right = "0";
  root.style.zIndex = "10050";
  root.innerHTML = `
    <div class="vz-pcom-panel" role="dialog" aria-label="Comments">
      <div class="vz-pcom-header">
        <strong class="vz-pcom-title">Comments 0</strong>
        <button type="button" class="vz-pcom-close" aria-label="Close comments">✕</button>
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

  root.querySelector(".vz-pcom-close")?.addEventListener("click", closeProfileCommentsSheet);
  root.addEventListener("click", (e) => {
    if (e.target === root) closeProfileCommentsSheet();
  });

  root.querySelector(".vz-pcom-list")?.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest(".vz-pcom-reply") : null;
    if (!btn || !activeState) return;
    activeState.replyTo = {
      id: btn.getAttribute("data-comment-id") || "",
      authorName: btn.getAttribute("data-author") || "Member",
      authorUid: btn.getAttribute("data-author-uid") || ""
    };
    renderSheet();
    root.querySelector(".vz-pcom-input")?.focus();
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
        return;
      }

      activeState.replyTo = null;
      activeState.comments = [data.comment, ...activeState.comments];
      activeState.count = Number(data.count ?? activeState.comments.length);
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
      : `Comment as ${resolveActor().name}...`;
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
  return { comments: data.comments, count: Number(data.count ?? data.comments.length) };
}

export function openProfileCommentsSheet(item = {}, { onCountChange = null } = {}) {
  const id = String(item?.id ?? item?.itemId ?? "").trim();
  if (!id) return;
  const kind = item?.kind === "post" ? "post" : "video";
  const ownerUid = String(item?.uid || item?.authorUid || "").trim();

  activeState = {
    kind,
    id,
    ownerUid,
    comments: Array.isArray(item?.commentsList) ? item.commentsList : [],
    count: Number(item?.commentsCount ?? item?.comments ?? 0),
    replyTo: null,
    onCountChange
  };

  const root = ensureSheetDom();
  root._cleanupVv?.();
  root.classList.remove("hidden");
  root.setAttribute("aria-hidden", "false");
  document.body?.classList?.add("comments-open");
  syncSheetViewport(root);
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
  const root = document.getElementById("vz-profile-comments-sheet");
  if (!root) return;
  root._cleanupVv?.();
  root._cleanupVv = null;
  root.classList.add("hidden");
  root.setAttribute("aria-hidden", "true");
  document.body?.classList?.remove("comments-open");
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
