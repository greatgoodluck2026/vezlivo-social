import { isNativeApp, getBackendUrl, getStoredAuthToken, readStoredSession } from "./platform.js";

const commentCache = new Map();
const QUICK_EMOJIS = ["🥰", "😂", "😄", "😳", "😏", "😅"];
let activeViewportCleanup = null;
let lockedScrollContainers = [];
let vvRafId = 0;
let lastVvSig = "";

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttrSelector(val) {
  const str = String(val ?? "");
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(str);
  }
  return str.replace(/["\\]/g, "\\$&");
}

function resolveActorName(fallbackUser) {
  const session = readStoredSession?.() || /** @type {any} */ (window).vezlivoSession || null;
  const candidates = [
    fallbackUser?.name,
    fallbackUser?.displayName,
    session?.name,
    session?.displayName,
    fallbackUser?.handle,
    session?.handle
  ];

  for (const raw of candidates) {
    const clean = String(raw || "").trim();
    if (clean) return clean;
  }

  return "Member";
}

function findCommentPanel(rootEl, kind, id) {
  if (!rootEl || !id) return null;

  const cleanKind = kind === "post" ? "post" : "video";
  const cleanId = String(id);
  const direct = document.getElementById(`home-comments-${cleanKind}-${cleanId}`);

  if (direct && (rootEl.contains(direct) || direct.closest(".vz-comments-backdrop"))) {
    return direct;
  }

  return rootEl.querySelector(
    `.vz-comments-backdrop[data-kind="${escapeAttrSelector(cleanKind)}"][data-id="${escapeAttrSelector(cleanId)}"]`
  );
}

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
    .filter((c) => c && typeof c === "object")
    .map((c) => {
      const author = String(c.authorName || c.author || "").trim() || "Member";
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
    <div class="vz-comments-backdrop" id="home-comments-${escapeHtml(kind)}-${escapeHtml(item.id)}" data-kind="${escapeHtml(kind)}" data-id="${escapeHtml(item.id)}">
      <div class="${sheetClasses}" role="dialog" aria-label="Comments">
        <div class="vz-comments-header">
          <strong class="comments-sheet-title">Comments ${formatCommentCount(count)}</strong>
          <button
            type="button"
            class="comment-close-btn"
            data-id="${escapeHtml(item.id)}"
            data-kind="${escapeHtml(kind)}"
            aria-label="Close comments"
          >
            ✕
          </button>
        </div>

        <div class="vz-comments-list comments-list">
          ${renderCommentRowsHtml(comments)}
        </div>

        <div class="vz-comments-composer">
          <div class="vz-emoji-strip" aria-label="Quick emojis">
            ${QUICK_EMOJIS.map(
              (emoji) =>
                `<button type="button" class="vz-emoji-btn" data-emoji="${emoji}">${emoji}</button>`
            ).join("")}
          </div>

          <div class="vz-comments-bar comment-form-row">
            <input
              type="text"
              class="comment-input"
              placeholder="Add comment..."
              enterkeyhint="send"
              autocomplete="off"
            />
          </div>

          <div class="vz-composer-tools">
            <div class="vz-composer-tool-group">
              <button type="button" class="vz-composer-icon-btn" data-tool="media" aria-label="Media">🖼️</button>
              <button type="button" class="vz-composer-icon-btn" data-tool="sticker" aria-label="Sticker">☺</button>
              <button type="button" class="vz-composer-icon-btn" data-tool="mention" aria-label="Mention">@</button>
              <button type="button" class="vz-composer-icon-btn" data-tool="voice" aria-label="Voice">🎤</button>
            </div>

            <button
              type="button"
              class="vz-comments-send comment-send-btn"
              data-id="${escapeHtml(item.id)}"
              data-kind="${escapeHtml(kind)}"
              aria-label="Send"
            >
              ↑
            </button>
          </div>
        </div>
      </div>
    </div>
  `;
}

async function fetchCommentsFromBackend(kind, itemId) {
  const base = apiBase();
  if (!base || !itemId) return null;

  try {
    const qs = new URLSearchParams({
      kind,
      itemId: String(itemId),
      limit: "50"
    });

    const res = await fetch(`${base}/comments?${qs.toString()}`);
    if (!res.ok) return null;

    const data = await res.json().catch(() => null);

    if (!data?.ok || !Array.isArray(data.comments)) return null;

    return {
      comments: data.comments,
      count: Number(data.count ?? data.comments.length)
    };
  } catch (error) {
    console.error("Vezlivo comments loading error:", error);
    return null;
  }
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
      scrollSnapType: h.style.scrollSnapType
    };

    h.style.overflow = "hidden";
    h.style.scrollSnapType = "none";

    return prev;
  });
}

function unlockFeedScroll(anchorCard = null) {
  const cardToKeep = anchorCard || document.querySelector(".vz-active-reel-docked");

  for (const entry of lockedScrollContainers) {
    entry.el.style.overflow = entry.overflow;
    entry.el.style.scrollSnapType = entry.scrollSnapType;
  }

  lockedScrollContainers = [];

  if (cardToKeep instanceof HTMLElement) {
    cardToKeep.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant"
    });
  }
}

function findReelCardById(itemId) {
  if (!itemId) return null;

  const escapedId = escapeAttrSelector(itemId);

  return (
    document.querySelector(`.reel-card[data-id="${escapedId}"]`) ||
    document.querySelector(`.vz-reel-item[data-id="${escapedId}"]`) ||
    document.querySelector(`[data-id="${escapedId}"] video`)?.closest(".reel-item, .reel-card, article, .vz-reel") ||
    null
  );
}

function setDockedReelClass(panel, active) {
  document.querySelectorAll(".vz-active-reel-docked").forEach((el) => {
    el.classList.remove("vz-active-reel-docked");
  });

  if (!active || !panel) return;

  const itemId = panel.getAttribute("data-id");
  const kind = panel.getAttribute("data-kind");

  if (kind !== "video" || !itemId) return;

  const reelCard = findReelCardById(itemId);

  if (reelCard instanceof HTMLElement) {
    reelCard.classList.add("vz-active-reel-docked");
  }
}

function syncSendButtonState(panel) {
  if (!panel) return;

  const inputEl = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));
  const sendBtn = panel.querySelector(".comment-send-btn");

  if (!inputEl || !sendBtn) return;

  sendBtn.classList.toggle("is-ready", inputEl.value.trim().length > 0);
}

function applyDockMetricsImmediately(panel, { scrollToBottom = false } = {}) {
  if (!panel?.classList.contains("open")) return;

  const vv = window.visualViewport;
  const layoutH = window.innerHeight;
  const vvTop = vv ? Math.max(0, Math.round(vv.offsetTop)) : 0;
  const vvHeight = vv ? Math.round(vv.height) : layoutH;
  const keyboardOpen = layoutH - vvHeight > 120;

  // Keep the video at 28% of the available screen immediately.
  const dockHeight = Math.max(130, Math.round(vvHeight * 0.28));

  const sheetTop = vvTop + dockHeight;
  const sheetHeight = Math.max(180, vvHeight - dockHeight);

  const sig = `${vvTop}|${dockHeight}|${sheetTop}|${sheetHeight}|${keyboardOpen ? 1 : 0}`;

  if (sig !== lastVvSig) {
    lastVvSig = sig;

    document.documentElement.style.setProperty("--vz-vv-top", `${vvTop}px`);
    document.documentElement.style.setProperty("--vz-video-dock-h", `${dockHeight}px`);
    document.documentElement.style.setProperty("--vz-sheet-top", `${sheetTop}px`);
    document.documentElement.style.setProperty("--vz-sheet-h", `${sheetHeight}px`);
  }

  if (panel instanceof HTMLElement) {
    panel.classList.toggle("vz-keyboard-open", keyboardOpen);
    panel.style.display = "flex";
    panel.style.top = `${sheetTop}px`;
    panel.style.bottom = "auto";
    panel.style.height = `${sheetHeight}px`;
  }

  const listEl = panel.querySelector(".comments-list");

  if (scrollToBottom && listEl instanceof HTMLElement) {
    listEl.scrollTop = listEl.scrollHeight;
  }

  const composerEl = panel.querySelector(".vz-comments-composer, .vz-comments-bar, .comment-form-row");

  if (keyboardOpen && composerEl instanceof HTMLElement) {
    try {
      composerEl.scrollIntoView({ block: "nearest" });
    } catch (_) {}
  }
}

function attachViewportKeyboardSync(panel) {
  activeViewportCleanup?.();
  lastVvSig = "";

  const vv = window.visualViewport;

  applyDockMetricsImmediately(panel, { scrollToBottom: false });

  if (!vv) {
    activeViewportCleanup = null;
    return;
  }

  const scheduleMetrics = () => {
    if (!vvRafId) {
      vvRafId = window.requestAnimationFrame(() => {
        vvRafId = 0;
        applyDockMetricsImmediately(panel, { scrollToBottom: false });
      });
    }
  };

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
    document.documentElement.style.removeProperty("--vz-sheet-top");
    document.documentElement.style.removeProperty("--vz-sheet-h");

    if (panel instanceof HTMLElement) {
      panel.classList.remove("vz-keyboard-open");
      panel.style.top = "";
      panel.style.height = "";
      panel.style.bottom = "";
    }
  };
}

function syncBottomNavVisibility(rootEl, anchorCard = null) {
  const anyOpen = Boolean(document.querySelector(".vz-comments-backdrop.open"));
  const wasOpen = document.body?.classList.contains("vz-comments-open");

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
    unlockFeedScroll(anchorCard);
    setDockedReelClass(null, false);
  }

  if (wasOpen !== anyOpen) {
    try {
      window.dispatchEvent(
        new CustomEvent("vezlivo:comments-open-change", {
          detail: { open: anyOpen }
        })
      );
    } catch (_) {}
  }
}

export function bindComments(rootEl, mutateItem, onAfterComment, options = {}) {
  if (!rootEl || rootEl.dataset.vzCommentsBound === "1") return;

  rootEl.dataset.vzCommentsBound = "1";

  function syncPanelAndBadge(kind, id, comments, count) {
    const key = `${kind}:${String(id)}`;

    commentCache.set(key, { comments, count });

    const panel = findCommentPanel(rootEl, kind, id);

    if (panel) {
      const titleEl = panel.querySelector(".comments-sheet-title");

      if (titleEl) {
        titleEl.textContent = `Comments ${formatCommentCount(count)}`;
      }

      const listEl = panel.querySelector(".comments-list");

      if (listEl) {
        listEl.innerHTML = renderCommentRowsHtml(comments);
      }

      syncSendButtonState(panel);
    }

    rootEl.querySelectorAll(
      `.comment-toggle-btn[data-kind="${escapeAttrSelector(kind)}"][data-id="${escapeAttrSelector(id)}"] .reel-rail-count`
    ).forEach((el) => {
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
    const cleanKind = kind === "post" ? "post" : "video";
    const panel = findCommentPanel(rootEl, cleanKind, id);

    if (!panel) return;

    rootEl.querySelectorAll(".vz-comments-backdrop.open").forEach((other) => {
      if (other !== panel) {
        other.classList.remove("open");

        if (other instanceof HTMLElement) {
          other.style.display = "";
        }
      }
    });

    panel.classList.add("open");

    if (panel instanceof HTMLElement) {
      panel.style.display = "flex";
    }

    syncSendButtonState(panel);
    setDockedReelClass(panel, true);
    attachViewportKeyboardSync(panel);
    syncBottomNavVisibility(rootEl);

    void loadAndRenderComments(cleanKind, id);

    if (focusInput) {
      const inputEl = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));

      if (inputEl) {
        setTimeout(() => {
          inputEl.focus();

          const listEl = panel.querySelector(".comments-list");

          if (listEl) {
            listEl.scrollTop = listEl.scrollHeight;
          }
        }, 60);
      }
    }
  }

  function closePanel(kind, id) {
    const panel = id
      ? findCommentPanel(rootEl, kind, id)
      : rootEl.querySelector(".vz-comments-backdrop.open");

    if (!panel) return;

    const panelId = panel.getAttribute("data-id");
    const panelKind = panel.getAttribute("data-kind");
    const anchorCard = panelKind === "video" ? findReelCardById(panelId) : null;

    const inputEl = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));

    if (inputEl && document.activeElement === inputEl) {
      inputEl.blur();
    }

    panel.classList.remove("open");
    panel.classList.remove("vz-keyboard-open");

    if (panel instanceof HTMLElement) {
      panel.style.display = "";
    }

    syncBottomNavVisibility(rootEl, anchorCard);

    if (anchorCard instanceof HTMLElement) {
      anchorCard.scrollIntoView({
        block: "nearest",
        inline: "nearest",
        behavior: "instant"
      });
    }
  }

  async function submitComment(btn) {
    const actorName = resolveActorName(options?.currentUser);
    const activeUser = {
      ...(options?.currentUser || {}),
      name: actorName
    };

    const rawId = btn.getAttribute("data-id");
    const id = String(rawId || "").trim();
    const kind = btn.getAttribute("data-kind") === "video" ? "video" : "post";

    const panel = findCommentPanel(rootEl, kind, id);
    const inputEl = /** @type {HTMLInputElement | null} */ (panel?.querySelector(".comment-input"));
    const text = inputEl?.value.trim();

    if (!text || !id) return;

    const base = apiBase();
    const headers = authHeaders();

    if (!base) return;

    const ownerUid =
      panel?.getAttribute("data-owner-uid") ||
      rootEl.querySelector(`[data-id="${escapeAttrSelector(id)}"]`)?.getAttribute("data-owner-uid") ||
      "";

    try {
      const res = await fetch(`${base}/comments`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          kind,
          itemId: id,
          text,
          authorName: actorName,
          ownerUid,
          platform: isNativeApp() ? "native" : "web"
        })
      });

      const data = await res.json().catch(() => null);

      if (!res.ok || !data?.ok || !data.comment) {
        window.dispatchEvent(
          new CustomEvent("vezlivo:comments-error", {
            detail: {
              kind,
              itemId: id,
              status: res.status,
              error: data?.error || "post_failed"
            }
          })
        );

        return;
      }

      const savedComment = {
        ...data.comment,
        authorName: data.comment.authorName || data.comment.author || actorName,
        author: data.comment.author || data.comment.authorName || actorName
      };

      const key = `${kind}:${id}`;
      const prev = commentCache.get(key)?.comments || [];

      const nextComments = [
        savedComment,
        ...prev.filter((c) => c.id !== savedComment.id)
      ];

      const nextCount = Number(data.count ?? nextComments.length);

      syncPanelAndBadge(kind, id, nextComments, nextCount);

      if (typeof mutateItem === "function") {
        mutateItem(kind, id, (item) => ({
          ...item,
          commentsCount: nextCount,
          commentsList: nextComments
        }));
      }

      if (inputEl) {
        inputEl.value = "";
      }

      syncSendButtonState(panel);

      const listEl = panel?.querySelector(".comments-list");

      if (listEl instanceof HTMLElement) {
        listEl.scrollTop = listEl.scrollHeight;
      }

      if (typeof onAfterComment === "function") {
        onAfterComment(kind, id);
      }

      window.dispatchEvent(
        new CustomEvent("vezlivo:comments-changed", {
          detail: {
            kind,
            itemId: id,
            comment: savedComment,
            count: nextCount,
            actor: activeUser
          }
        })
      );
    } catch (error) {
      console.error("Vezlivo comment submission error:", error);

      window.dispatchEvent(
        new CustomEvent("vezlivo:comments-error", {
          detail: {
            kind,
            itemId: id,
            error: "network_error"
          }
        })
      );
    }
  }

  rootEl.addEventListener("click", (e) => {
    const target = e.target instanceof Element ? e.target : null;

    if (!target) return;

    const closeBtn = target.closest(".comment-close-btn");

    if (closeBtn) {
      e.preventDefault();
      e.stopPropagation();

      closePanel(
        closeBtn.getAttribute("data-kind"),
        closeBtn.getAttribute("data-id")
      );

      return;
    }

    const toggleBtn = target.closest(".comment-toggle-btn");

    if (toggleBtn) {
      e.preventDefault();
      e.stopPropagation();

      const id = toggleBtn.getAttribute("data-id");
      const kind = toggleBtn.getAttribute("data-kind") === "post" ? "post" : "video";
      const panel = findCommentPanel(rootEl, kind, id);

      if (!panel) return;

      if (panel.classList.contains("open")) {
        closePanel(kind, id);
      } else {
        openPanel(kind, id, { focusInput: false });
      }

      return;
    }

    const emojiBtn = target.closest("[data-emoji]");

    if (emojiBtn) {
      e.preventDefault();
      e.stopPropagation();

      const emoji = emojiBtn.getAttribute("data-emoji") || "";
      const panel = emojiBtn.closest(".vz-comments-backdrop");
      const inputEl = /** @type {HTMLInputElement | null} */ (panel?.querySelector(".comment-input"));

      if (inputEl && emoji) {
        inputEl.value = `${inputEl.value}${emoji}`;
        inputEl.focus();
        syncSendButtonState(panel);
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

      closePanel(
        backdrop.getAttribute("data-kind"),
        backdrop.getAttribute("data-id")
      );
    }
  }, true);

  rootEl.addEventListener("input", (e) => {
    const target = e.target instanceof Element ? e.target : null;

    if (!target?.matches(".comment-input")) return;

    syncSendButtonState(target.closest(".vz-comments-backdrop"));
  }, true);

  rootEl.addEventListener("focusin", (e) => {
    const target = e.target instanceof Element ? e.target : null;

    if (!target?.matches(".comment-input")) return;

    const panel = target.closest(".vz-comments-backdrop");

    if (panel) {
      applyDockMetricsImmediately(panel, { scrollToBottom: false });
    }

    setTimeout(() => {
      try {
        target.scrollIntoView({ block: "nearest" });
      } catch (_) {}
    }, 100);
  });

  rootEl.addEventListener("keydown", (e) => {
    const target = e.target instanceof Element ? e.target : null;

    if (e.key === "Enter" && target?.matches(".comment-input")) {
      e.preventDefault();
      e.stopPropagation();

      const sendBtn = target.closest(".vz-comments-sheet")?.querySelector(".comment-send-btn");

      if (sendBtn) {
        void submitComment(sendBtn);
      }
    }
  });
}

const DEFAULT_BLOCKED_WORDS = [];

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesBlockedTerm(normalizedText, rawWord) {
  const term = String(rawWord || "").trim().toLowerCase();

  if (!term) return false;

  if (/\s+/.test(term)) {
    return normalizedText.includes(term);
  }

  const pattern = new RegExp(
    `(^|[^a-z0-9_@])${escapeRegExp(term)}([^a-z0-9_@]|$)`,
    "i"
  );

  return pattern.test(normalizedText);
}

export function normalizeCommentText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

export function isCommentAllowed(text, blockedWords = DEFAULT_BLOCKED_WORDS) {
  const clean = normalizeCommentText(text).toLowerCase();

  if (!clean) return false;

  if (!Array.isArray(blockedWords) || !blockedWords.length) {
    return true;
  }

  return !blockedWords.some((word) => matchesBlockedTerm(clean, word));
}

export function filterComments(
  comments,
  { query = "", author = "", blockedWords = DEFAULT_BLOCKED_WORDS } = {}
) {
  if (!Array.isArray(comments)) return [];

  const q = String(query || "").trim().toLowerCase();
  const a = String(author || "").trim().toLowerCase();

  return comments.filter((c) => {
    if (!c || typeof c !== "object") return false;

    const text = normalizeCommentText(c.text);
    const commentAuthor = String(c.author || "").trim();
    const commentHandle = String(c.authorHandle || c.handle || "").trim();
    const commentEmail = String(c.authorEmail || c.email || "").trim();

    const authorCombined =
      `${commentAuthor} ${commentHandle} ${commentEmail}`.toLowerCase();

    if (!isCommentAllowed(text, blockedWords)) return false;
    if (a && !authorCombined.includes(a)) return false;

    if (q) {
      const matchesText = text.toLowerCase().includes(q);
      const matchesAuthor = authorCombined.includes(q);

      if (!matchesText && !matchesAuthor) return false;
    }

    return true;
  });
}

export function sortComments(comments, order = "oldest") {
  if (!Array.isArray(comments)) return [];

  const indexed = comments.map((item, idx) => ({ item, idx }));

  if (order === "newest") {
    return indexed
      .sort((a, b) => {
        const timeA = Date.parse(String(a.item?.createdAt || "")) || 0;
        const timeB = Date.parse(String(b.item?.createdAt || "")) || 0;

        if (timeA && timeB && timeA !== timeB) {
          return timeB - timeA;
        }

        return b.idx - a.idx;
      })
      .map((entry) => entry.item);
  }

  if (order === "author") {
    return indexed
      .sort((a, b) => {
        const cmp = String(a.item?.author || "").localeCompare(
          String(b.item?.author || "")
        );

        return cmp !== 0 ? cmp : a.idx - b.idx;
      })
      .map((entry) => entry.item);
  }

  return indexed.map((entry) => entry.item);
}
