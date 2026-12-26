import { isNativeApp, getBackendUrl, getStoredAuthToken, readStoredSession } from "./platform.js";

const commentCache = new Map(); // `${kind}:${itemId}` -> { comments, count }
let activeViewportCleanup = null;
let lockedScrollContainers = [];
let vvRafId = 0;
let lastVvSig = "";

function apiBase() {
  return String(getBackendUrl?.() || "").replace(/\/+$/, "");
}

function authHeaders() {
  const token = String(getStoredAuthToken?.() || readStoredSession?.()?.token || "").trim();
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

export function formatCommentCount(num) {
  const n = Number(num || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

export function getCommentCountForItem(item, kind = "video") {
  const key = `${kind}:${String(item?.id ?? "")}`;
  const cached = commentCache.get(key);
  if (cached && typeof cached.count === "number") return cached.count;
  if (typeof item?.commentsCount === "number") return item.commentsCount;
  return Array.isArray(item?.commentsList) ? item.commentsList.length : 0;
}

export function renderReelCommentButton(item) {
  const count = getCommentCountForItem(item, "video");
  return `
    <button
      type="button"
      class="reel-rail-btn comment-toggle-btn"
      data-id="${escapeHtml(item.id)}"
      data-kind="video"
      aria-label="Comments"
    >
      <span class="reel-rail-icon">💬</span>
      <span class="reel-rail-count">${formatCommentCount(count)}</span>
    </button>
  `;
}

export function renderPostCommentButton(item) {
  const count = getCommentCountForItem(item, "post");
  return `
    <button
      type="button"
      class="action-btn comment-toggle-btn"
      data-id="${escapeHtml(item.id)}"
      data-kind="post"
    >
      💬 Comment${count > 0 ? ` (${formatCommentCount(count)})` : ""}
    </button>
  `;
}

function renderCommentRowsHtml(comments = []) {
  if (!Array.isArray(comments) || !comments.length) {
    return `<div class="vz-comments-empty post-meta">No comments yet.</div>`;
  }
  return comments
    .map((c) => {
      const author = c.authorName || c.author || "Member";
      const isReply = Boolean(c.parentId);
      return `
        <div class="vz-comment-row comment-item${isReply ? " vz-comment-row--reply" : ""}" data-comment-id="${escapeHtml(c.id || "")}">
          <div class="vz-comment-body">
            <div class="vz-comment-user">${escapeHtml(author)}</div>
            <div class="vz-comment-text">${escapeHtml(c.text || "")}</div>
          </div>
        </div>
      `;
    })
    .join("");
}

export function renderCommentsPanel(item, kind = "post", { isReel = false } = {}) {
  const key = `${kind}:${String(item?.id ?? "")}`;
  const cached = commentCache.get(key);
  const comments = cached?.comments ?? (Array.isArray(item?.commentsList) ? item.commentsList : []);
  const count = getCommentCountForItem(item, kind);
  const sheetClasses = isReel
    ? "vz-comments-sheet vz-comments-sheet--reel"
    : "vz-comments-sheet";

  return `
    <div class="vz-comments-backdrop" id="home-comments-${kind}-${item.id}" data-kind="${kind}" data-id="${item.id}">
      <div class="${sheetClasses}" role="dialog" aria-label="Comments">
        <div class="vz-comments-header">
          <strong class="comments-sheet-title">Comments ${formatCommentCount(count)}</strong>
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
          ${renderCommentRowsHtml(comments)}
        </div>
        <div class="vz-comments-bar comment-form-row">
          <input type="text" class="comment-input" placeholder="Add comment..." />
          <button
            type="button"
            class="vz-comments-send comment-send-btn"
            data-id="${item.id}"
            data-kind="${kind}"
            aria-label="Send"
          >
            ➤
          </button>
        </div>
      </div>
    </div>
  `;
}

async function fetchCommentsFromBackend(kind, itemId) {
  const base = apiBase();
  if (!base || !itemId) return null;
  const qs = new URLSearchParams({ kind, itemId: String(itemId), limit: "50" });
  const res = await fetch(`${base}/comments?${qs.toString()}`);
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data?.ok || !Array.isArray(data.comments)) return null;
  return {
    comments: data.comments,
    count: Number(data.count ?? data.comments.length)
  };
}

function lockFeedScroll() {
  if (lockedScrollContainers.length) return;
  const selectors = "#app-view, .home-feed, .reels-feed, .reels-container, .reels-viewport";
  const containers = Array.from(document.querySelectorAll(selectors));
  lockedScrollContainers = containers.map((el) => {
    const h = /** @type {HTMLElement} */ (el);
    const prev = {
      el: h,
      overflow: h.style.overflow,
      scrollTop: h.scrollTop,
      scrollSnapType: h.style.scrollSnapType
    };
    h.style.overflow = "hidden";
    h.style.scrollSnapType = "none";
    return prev;
  });
}

function unlockFeedScroll() {
  for (const entry of lockedScrollContainers) {
    entry.el.style.overflow = entry.overflow;
    entry.el.style.scrollSnapType = entry.scrollSnapType;
    entry.el.scrollTop = entry.scrollTop;
  }
  lockedScrollContainers = [];
}

function setDockedReelClass(panel, active) {
  document.querySelectorAll(".vz-active-reel-docked").forEach((el) => {
    el.classList.remove("vz-active-reel-docked");
  });
  if (!active || !panel) return;

  const itemId = panel.getAttribute("data-id");
  const kind = panel.getAttribute("data-kind");
  if (kind !== "video" || !itemId) return;

  const escapedId = typeof CSS !== "undefined" && CSS.escape ? CSS.escape(itemId) : itemId;
  const reelCard =
    document.querySelector(`.reel-card[data-id="${escapedId}"]`) ||
    document.querySelector(`.vz-reel-item[data-id="${escapedId}"]`) ||
    document.querySelector(`[data-id="${escapedId}"] video`)?.closest(".reel-item, .reel-card, article, .vz-reel") ||
    document.querySelector("video")?.closest(".reel-item, .reel-card, article, .vz-reel");

  if (reelCard instanceof HTMLElement) {
    reelCard.classList.add("vz-active-reel-docked");
  }
}

function attachViewportKeyboardSync(panel) {
  activeViewportCleanup?.();
  lastVvSig = "";

  const vv = window.visualViewport;
  const listEl = panel?.querySelector(".comments-list");

  const applyMetrics = () => {
    vvRafId = 0;
    if (!panel?.classList.contains("open")) return;

    const vh = vv ? vv.height : window.innerHeight;
    const topOffset = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
    const keyboardOpen = window.innerHeight - vh > 120;
    const dockHeight = keyboardOpen
      ? Math.max(140, Math.round(vh * 0.28))
      : Math.max(190, Math.round(vh * 0.34));
    const panelHeight = Math.max(160, Math.round(vh - dockHeight));
    const panelTop = topOffset + dockHeight;

    const sig = `${topOffset}|${dockHeight}|${panelTop}|${panelHeight}`;
    if (sig === lastVvSig) return;
    lastVvSig = sig;

    document.documentElement.style.setProperty("--vz-vv-top", `${topOffset}px`);
    document.documentElement.style.setProperty("--vz-video-dock-h", `${dockHeight}px`);

    if (panel instanceof HTMLElement) {
      panel.style.top = `${panelTop}px`;
      panel.style.height = `${panelHeight}px`;
      panel.style.bottom = "auto";
    }
    if (listEl instanceof HTMLElement) {
      listEl.scrollTop = listEl.scrollHeight;
    }
  };

  const scheduleMetrics = () => {
    if (!vvRafId) {
      vvRafId = window.requestAnimationFrame(applyMetrics);
    }
  };

  scheduleMetrics();

  if (!vv) {
    activeViewportCleanup = null;
    return;
  }

  vv.addEventListener("resize", scheduleMetrics, { passive: true });
  vv.addEventListener("scroll", scheduleMetrics, { passive: true });

  activeViewportCleanup = () => {
    if (vvRafId) {
      window.cancelAnimationFrame(vvRafId);
      vvRafId = 0;
    }
    vv.removeEventListener("resize", scheduleMetrics);
    vv.removeEventListener("scroll", scheduleMetrics);
    lastVvSig = "";
    document.documentElement.style.removeProperty("--vz-vv-top");
    document.documentElement.style.removeProperty("--vz-video-dock-h");
    if (panel instanceof HTMLElement) {
      panel.style.top = "";
      panel.style.height = "";
      panel.style.bottom = "";
    }
  };
}

function syncBottomNavVisibility(rootEl) {
  const anyOpen = Boolean(rootEl.querySelector(".vz-comments-backdrop.open"));
  document.documentElement?.classList.toggle("vz-comments-open", anyOpen);
  document.body?.classList.toggle("vz-comments-open", anyOpen);
  const nav = document.getElementById("main-nav");
  if (nav instanceof HTMLElement) {
    nav.style.display = anyOpen ? "none" : "";
  }
  if (anyOpen) {
    lockFeedScroll();
  } else {
    activeViewportCleanup?.();
    activeViewportCleanup = null;
    setDockedReelClass(null, false);
    unlockFeedScroll();
  }
}

export function bindComments(rootEl, mutateItem, onAfterComment, options = {}) {
  if (!rootEl || rootEl.dataset.vzCommentsBound === "1") return;
  rootEl.dataset.vzCommentsBound = "1";

  function syncPanelAndBadge(kind, id, comments, count) {
    const key = `${kind}:${String(id)}`;
    commentCache.set(key, { comments, count });

    const panel = rootEl.querySelector(`#home-comments-${kind}-${id}`);
    if (panel) {
      const titleEl = panel.querySelector(".comments-sheet-title");
      if (titleEl) titleEl.textContent = `Comments ${formatCommentCount(count)}`;
      const listEl = panel.querySelector(".comments-list");
      if (listEl) listEl.innerHTML = renderCommentRowsHtml(comments);
    }

    rootEl
      .querySelectorAll(`.comment-toggle-btn[data-kind="${kind}"][data-id="${id}"] .reel-rail-count`)
      .forEach((el) => {
        el.textContent = formatCommentCount(count);
      });
  }

  async function loadAndRenderComments(kind, id) {
    const remote = await fetchCommentsFromBackend(kind, id);
    if (!remote) return;
    syncPanelAndBadge(kind, id, remote.comments, remote.count);
    if (typeof mutateItem === "function") {
      mutateItem(kind, id, (item) => ({
        ...item,
        commentsCount: remote.count,
        commentsList: remote.comments
      }));
    }
  }

  function openPanel(kind, id, { focusInput = false } = {}) {
    const panel = rootEl.querySelector(`#home-comments-${kind}-${id}`);
    if (!panel) return;
    rootEl.querySelectorAll(".vz-comments-backdrop.open").forEach((other) => {
      if (other !== panel) other.classList.remove("open");
    });
    panel.classList.add("open");
    syncBottomNavVisibility(rootEl);
    setDockedReelClass(panel, true);
    attachViewportKeyboardSync(panel);
    void loadAndRenderComments(kind, id);
    if (focusInput) {
      const inputEl = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));
      if (inputEl) {
        setTimeout(() => {
          inputEl.focus();
          const listEl = panel.querySelector(".comments-list");
          if (listEl) listEl.scrollTop = listEl.scrollHeight;
        }, 80);
      }
    }
  }

  function closePanel(kind, id) {
    const panel = id
      ? rootEl.querySelector(`#home-comments-${kind}-${id}`)
      : rootEl.querySelector(".vz-comments-backdrop.open");
    if (!panel) return;
    const inputEl = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));
    if (inputEl && document.activeElement === inputEl) {
      inputEl.blur();
    }
    panel.classList.remove("open");
    syncBottomNavVisibility(rootEl);
  }

  // Hydrate visible comment counts on initial mount
  rootEl.querySelectorAll(".comment-toggle-btn").forEach((btn) => {
    const id = btn.getAttribute("data-id");
    const kind = btn.getAttribute("data-kind") === "video" ? "video" : "post";
    if (!id) return;
    const key = `${kind}:${id}`;
    if (!commentCache.has(key)) {
      void fetchCommentsFromBackend(kind, id).then((remote) => {
        if (remote) syncPanelAndBadge(kind, id, remote.comments, remote.count);
      });
    }
  });

  async function submitComment(btn) {
    const activeUser = options?.currentUser || readStoredSession?.() || { name: "Member" };
    const rawId = btn.getAttribute("data-id");
    const id = String(rawId || "").trim();
    const kind = btn.getAttribute("data-kind") === "video" ? "video" : "post";
    const panel = rootEl.querySelector(`#home-comments-${kind}-${id}`);
    const inputEl = /** @type {HTMLInputElement | null} */ (panel?.querySelector(".comment-input"));
    const text = inputEl?.value.trim();
    if (!text || !id) return;

    const base = apiBase();
    const headers = authHeaders();
    if (!headers.Authorization) return;

    const ownerUid =
      panel?.getAttribute("data-owner-uid") ||
      rootEl.querySelector(`[data-id="${id}"]`)?.getAttribute("data-owner-uid") ||
      "";

    const res = await fetch(`${base}/comments`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        kind,
        itemId: id,
        text,
        ownerUid,
        platform: isNativeApp() ? "native" : "web"
      })
    });

    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok || !data.comment) return;

    const savedComment = data.comment;
    const key = `${kind}:${id}`;
    const prev = commentCache.get(key)?.comments || [];
    const nextComments = [savedComment, ...prev.filter((c) => c.id !== savedComment.id)];
    const nextCount = Number(data.count ?? nextComments.length);

    syncPanelAndBadge(kind, id, nextComments, nextCount);

    if (typeof mutateItem === "function") {
      mutateItem(kind, id, (item) => ({
        ...item,
        commentsCount: nextCount,
        commentsList: nextComments
      }));
    }

    if (inputEl) inputEl.value = "";
    const listEl = panel?.querySelector(".comments-list");
    if (listEl instanceof HTMLElement) listEl.scrollTop = listEl.scrollHeight;

    if (typeof onAfterComment === "function") {
      onAfterComment(kind, id);
    }

    window.dispatchEvent(
      new CustomEvent("vezlivo:comments-changed", {
        detail: { kind, itemId: id, comment: savedComment, count: nextCount, actor: activeUser }
      })
    );
  }

  rootEl.addEventListener("pointerdown", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    const closeBtn = target?.closest(".comment-close-btn");
    if (closeBtn) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      closePanel(closeBtn.getAttribute("data-kind"), closeBtn.getAttribute("data-id"));
    }
  }, { passive: false });

  rootEl.addEventListener("click", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    const closeBtn = target.closest(".comment-close-btn");
    if (closeBtn) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      closePanel(closeBtn.getAttribute("data-kind"), closeBtn.getAttribute("data-id"));
      return;
    }

    const toggleBtn = target.closest(".comment-toggle-btn");
    if (toggleBtn) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      const id = toggleBtn.getAttribute("data-id");
      const kind = toggleBtn.getAttribute("data-kind");
      const panel = rootEl.querySelector(`#home-comments-${kind}-${id}`);
      if (!panel) return;
      if (panel.classList.contains("open")) {
        closePanel(kind, id);
      } else {
        openPanel(kind, id, { focusInput: false });
      }
      return;
    }

    const sendBtn = target.closest(".comment-send-btn");
    if (sendBtn) {
      e.stopPropagation();
      void submitComment(sendBtn);
      return;
    }

    const backdrop = target.closest(".vz-comments-backdrop");
    if (backdrop && e.target === backdrop) {
      e.preventDefault();
      e.stopPropagation();
      closePanel(backdrop.getAttribute("data-kind"), backdrop.getAttribute("data-id"));
    }
  });

  rootEl.addEventListener("focusin", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target?.matches(".comment-input")) return;
    const panel = target.closest(".vz-comments-backdrop");
    if (panel) attachViewportKeyboardSync(panel);
    setTimeout(() => {
      const listEl = panel?.querySelector(".comments-list");
      if (listEl) listEl.scrollTop = listEl.scrollHeight;
    }, 120);
  });

  rootEl.addEventListener("keydown", (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (e.key === "Enter" && target?.matches(".comment-input")) {
      e.preventDefault();
      e.stopPropagation();
      const sendBtn = target.closest(".vz-comments-sheet")?.querySelector(".comment-send-btn");
      if (sendBtn) void submitComment(sendBtn);
    }
  });
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
