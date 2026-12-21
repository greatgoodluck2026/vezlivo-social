import { isNativeApp } from "./platform.js";

export function formatCommentCount(num) {
  const n = Number(num || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export function renderReelCommentButton(item) {
  const comments = Array.isArray(item?.commentsList) ? item.commentsList : [];
  return `
    <button
      type="button"
      class="reel-rail-btn comment-toggle-btn"
      data-id="${item.id}"
      data-kind="video"
      aria-label="Comments"
    >
      <span class="reel-rail-icon">💬</span>
      <span class="reel-rail-count">${formatCommentCount(comments.length)}</span>
    </button>
  `;
}

export function renderPostCommentButton(item) {
  return `
    <button
      type="button"
      class="action-btn comment-toggle-btn"
      data-id="${item.id}"
      data-kind="post"
    >
      💬 Comment
    </button>
  `;
}

export function renderCommentsPanel(item, kind = "post", { isReel = false } = {}) {
  const comments = Array.isArray(item?.commentsList) ? item.commentsList : [];
  const sheetClasses = isReel
    ? "vz-comments-sheet vz-comments-sheet--reel"
    : "vz-comments-sheet";

  return `
    <div class="vz-comments-backdrop" id="home-comments-${kind}-${item.id}" data-kind="${kind}" data-id="${item.id}">
      <div class="${sheetClasses}" role="dialog" aria-label="Comments">
        <div class="vz-comments-header">
          <strong class="comments-sheet-title">Comments ${formatCommentCount(comments.length)}</strong>
          <button
            type="button"
            class="comment-close-btn"
            data-id="${item.id}"
            data-kind="${kind}"
            aria-label="Close comments"
          >
            ✕
          </button>
        </div>
        <div class="vz-comments-list comments-list">
          ${
            comments.length
              ? comments
                  .map(
                    (c) => `
                <div class="vz-comment-row comment-item">
                  <div class="vz-comment-avatar">${String(c.author || "V").trim().charAt(0).toUpperCase() || "V"}</div>
                  <div class="vz-comment-body">
                    <div class="vz-comment-user">${escapeHtml(c.author || "Member")}</div>
                    <div class="vz-comment-text">${escapeHtml(c.text || "")}</div>
                  </div>
                </div>
              `
                  )
                  .join("")
              : `<div class="vz-comments-empty post-meta">No comments yet.</div>`
          }
        </div>
        <div class="vz-comments-bar comment-form-row">
          <input type="text" class="comment-input" placeholder="Add comment..." />
          <button
            type="button"
            class="vz-comments-send comment-send-btn"
            data-id="${item.id}"
            data-kind="${kind}"
          >
            Send
          </button>
        </div>
      </div>
    </div>
  `;
}

export function bindComments(rootEl, mutateItem, onAfterComment, options = {}) {
  if (!rootEl) return;

  function openPanel(kind, id) {
    const panel = rootEl.querySelector(`#home-comments-${kind}-${id}`);
    if (!panel) return;
    panel.classList.add("open");
    const inputEl = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));
    if (inputEl) {
      setTimeout(() => inputEl.focus(), 40);
    }
  }

  function closePanel(kind, id) {
    const panel = rootEl.querySelector(`#home-comments-${kind}-${id}`);
    if (panel) {
      panel.classList.remove("open");
    }
  }

  rootEl.querySelectorAll(".comment-toggle-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-id");
      const kind = btn.getAttribute("data-kind");
      const panel = rootEl.querySelector(`#home-comments-${kind}-${id}`);
      if (!panel) return;

      if (panel.classList.contains("open")) {
        closePanel(kind, id);
      } else {
        openPanel(kind, id);
      }
    });
  });

  rootEl.querySelectorAll(".comment-close-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const id = btn.getAttribute("data-id");
      const kind = btn.getAttribute("data-kind");
      closePanel(kind, id);
    });
  });

  rootEl.querySelectorAll(".vz-comments-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        e.stopPropagation();
        backdrop.classList.remove("open");
      }
    });
  });

  function submitComment(btn) {
    const activeUser = options?.currentUser || { name: "Member", email: "", handle: "" };

    const rawId = btn.getAttribute("data-id");
    const id = Number.isFinite(Number(rawId)) && String(rawId).trim() !== "" ? Number(rawId) : rawId;
    const kind = btn.getAttribute("data-kind") === "video" ? "video" : "post";
    const panel = rootEl.querySelector(`#home-comments-${kind}-${id}`);
    const inputEl = /** @type {HTMLInputElement | null} */ (panel?.querySelector(".comment-input"));
    const text = inputEl?.value.trim();
    if (!text) return;

    const platformName = isNativeApp() ? "native" : "web";
    const commentId = `cmt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const newComment = {
      id: commentId,
      author: activeUser.name || "Member",
      authorEmail: String(activeUser.email || "").trim().toLowerCase(),
      authorHandle: String(activeUser.handle || "").trim(),
      text,
      platform: platformName,
      createdAt: new Date().toISOString()
    };

    mutateItem(kind, id, (item) => {
      const nextComments = [
        ...(Array.isArray(item.commentsList) ? item.commentsList : []),
        newComment
      ];
      return { ...item, commentsList: nextComments };
    });

    if (inputEl) inputEl.value = "";

    if (typeof onAfterComment === "function") {
      onAfterComment(kind, id);
    }

    window.dispatchEvent(
      new CustomEvent("vezlivo:comments-changed", {
        detail: { kind, itemId: id, comment: newComment }
      })
    );

    openPanel(kind, id);
  }

  rootEl.querySelectorAll(".comment-send-btn").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      submitComment(btn);
    });
  });

  rootEl.querySelectorAll(".comment-input").forEach((inputEl) => {
    inputEl.addEventListener("click", (e) => e.stopPropagation());
    inputEl.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const sendBtn = inputEl.closest(".vz-comments-sheet")?.querySelector(".comment-send-btn");
        if (sendBtn) submitComment(sendBtn);
      }
    });
  });
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
