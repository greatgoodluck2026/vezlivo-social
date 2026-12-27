import {
  isNativeApp,
  getBackendUrl,
  getStoredAuthToken,
  readStoredSession
} from "./platform.js";

const commentCache = new Map();
const QUICK_EMOJIS = ["🥰", "😂", "😄", "😳", "😏", "😅"];

const inflightCommentSubmits = new Set();
const recentCommentSubmits = new Map();

let activeViewportCleanup = null;
let lockedScrollContainers = [];
let vvRafId = 0;
let lastVvSig = "";

let latestCommentBinding = {
  rootEl: null,
  mutateItem: null,
  onAfterComment: null,
  options: {}
};

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeAttrSelector(val) {
  const str = String(val ?? "");

  if (typeof CSS !== "undefined" && CSS.escape) {
    return CSS.escape(str);
  }

  return str.replace(/["\\]/g, "\\$&");
}

function resolveActorName(fallbackUser) {
  const session =
    readStoredSession?.() ||
    /** @type {any} */ (window).vezlivoSession ||
    null;

  const candidates = [
    fallbackUser?.name,
    fallbackUser?.displayName,
    session?.name,
    session?.displayName,
    fallbackUser?.handle,
    session?.handle
  ];

  for (const value of candidates) {
    const clean = String(value || "").trim();
    if (clean) return clean;
  }

  return "Member";
}

function resolveCommentAvatarUrl(comment) {
  const raw =
    comment?.authorAvatar ||
    comment?.avatarUrl ||
    comment?.avatar_url ||
    comment?.avatar ||
    comment?.photoURL ||
    comment?.photo_url ||
    comment?.userAvatar ||
    comment?.user_avatar ||
    comment?.profilePic ||
    comment?.profile_pic ||
    "";

  const url = String(raw || "").trim();
  if (/^(https?:\/\/|\/|data:image\/)/i.test(url)) {
    return url;
  }
  return "";
}

function withAvatarCacheBust(url, versionTag) {
  if (!url || !versionTag || /^data:/i.test(url)) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}v=${encodeURIComponent(String(versionTag))}`;
}

function resolveActorProfile(fallbackUser) {
  const session =
    readStoredSession?.() ||
    /** @type {any} */ (window).vezlivoSession ||
    null;

  const uid = String(
    fallbackUser?.uid ||
      fallbackUser?.id ||
      session?.uid ||
      session?.userId ||
      session?.id ||
      ""
  ).trim();

  const name = resolveActorName(fallbackUser);

  const avatar = resolveCommentAvatarUrl({
    authorAvatar:
      fallbackUser?.avatar ||
      fallbackUser?.photoURL ||
      fallbackUser?.avatarUrl,
    avatarUrl:
      session?.avatar ||
      session?.photoURL ||
      session?.avatarUrl
  });

  return { uid, name, avatar };
}

function commentMatchesUser(comment, uid, previousName = "") {
  if (!comment || typeof comment !== "object") return false;

  const commentUid = String(
    comment.authorUid ||
      comment.userId ||
      comment.uid ||
      comment.ownerUid ||
      ""
  ).trim();

  if (uid && commentUid) {
    return commentUid === uid;
  }

  if (previousName) {
    const currentAuthor = String(
      comment.authorName || comment.author || ""
    ).trim();
    return currentAuthor === previousName;
  }

  return false;
}

function applyProfileUpdateToComments(detail = {}) {
  const session =
    readStoredSession?.() ||
    /** @type {any} */ (window).vezlivoSession ||
    null;

  const profileObj = detail?.profile || detail?.user || null;

  const uid = String(
    detail.uid ||
      detail.userId ||
      profileObj?.uid ||
      profileObj?.id ||
      session?.uid ||
      session?.userId ||
      ""
  ).trim();

  const nextName = String(
    detail.name ||
      detail.displayName ||
      profileObj?.name ||
      profileObj?.displayName ||
      session?.name ||
      session?.displayName ||
      ""
  ).trim();

  const previousName = String(detail.previousName || "").trim();
  const versionTag =
    detail.updatedAt ||
    detail.v ||
    profileObj?.avatarUpdatedAt ||
    Date.now();

  const rawAvatar =
    detail.avatar ||
    detail.avatarUrl ||
    detail.photoURL ||
    profileObj?.avatar ||
    profileObj?.avatarUrl ||
    profileObj?.photoURL ||
    session?.avatar ||
    session?.photoURL ||
    session?.avatarUrl ||
    "";

  const resolvedAvatar = resolveCommentAvatarUrl({ avatarUrl: rawAvatar });
  const nextAvatar = resolvedAvatar
    ? withAvatarCacheBust(resolvedAvatar, versionTag)
    : "";

  if (!uid && !previousName) return;

  for (const [key, entry] of commentCache.entries()) {
    if (!entry || !Array.isArray(entry.comments)) continue;

    let changed = false;
    const updatedComments = entry.comments.map((comment) => {
      if (!commentMatchesUser(comment, uid, previousName)) {
        return comment;
      }

      changed = true;
      return {
        ...comment,
        authorName: nextName || comment.authorName || comment.author,
        author: nextName || comment.author || comment.authorName,
        authorAvatar: nextAvatar || comment.authorAvatar,
        avatarUrl: nextAvatar || comment.avatarUrl
      };
    });

    if (!changed) continue;

    commentCache.set(key, {
      ...entry,
      comments: updatedComments
    });

    const [kind, ...idParts] = key.split(":");
    const id = idParts.join(":");
    const panel = findCommentPanel(document.body, kind, id);
    const list = panel?.querySelector(".comments-list");

    if (list) {
      list.innerHTML = renderCommentRowsHtml(updatedComments);
    }
  }
}

function resolveInitials(author) {
  const parts = String(author || "Member")
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (!parts.length) return "M";
  return parts
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("");
}

function findCommentPanel(rootEl, kind, id) {
  if (!id) return null;

  const cleanKind = kind === "post" ? "post" : "video";
  const cleanId = String(id);

  const direct = document.getElementById(
    `home-comments-${cleanKind}-${cleanId}`
  );

  if (direct) return direct;

  const selector =
    `.vz-comments-backdrop[data-kind="${escapeAttrSelector(cleanKind)}"]` +
    `[data-id="${escapeAttrSelector(cleanId)}"]`;

  return (
    rootEl?.querySelector?.(selector) ||
    document.querySelector(selector) ||
    null
  );
}

function apiBase() {
  return String(getBackendUrl?.() || "").replace(/\/+$/, "");
}

function authHeaders() {
  const token = String(
    getStoredAuthToken?.() ||
      readStoredSession?.()?.token ||
      ""
  ).trim();

  const headers = {
    "Content-Type": "application/json"
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  return headers;
}

export function formatCommentCount(num) {
  const n = Number(num || 0);

  if (n >= 1000000) {
    return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  }

  if (n >= 1000) {
    return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  }

  return String(n);
}

export function getCommentCountForItem(item, kind = "video") {
  const key = `${kind}:${String(item?.id ?? "")}`;
  const cached = commentCache.get(key);

  if (cached && typeof cached.count === "number") {
    return cached.count;
  }

  if (typeof item?.commentsCount === "number") {
    return item.commentsCount;
  }

  return Array.isArray(item?.commentsList)
    ? item.commentsList.length
    : 0;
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
    .filter((comment) => comment && typeof comment === "object")
    .map((comment) => {
      const author =
        String(comment.authorName || comment.author || "").trim() ||
        "Member";

      const isReply = Boolean(comment.parentId);
      const avatarUrl = resolveCommentAvatarUrl(comment);
      const initials = resolveInitials(author);

      const avatarHtml = avatarUrl
        ? `<img class="vz-comment-avatar-img" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(author)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><span class="vz-comment-avatar-fallback" style="display:none;" aria-hidden="true">${escapeHtml(initials)}</span>`
        : `<span class="vz-comment-avatar-fallback" aria-hidden="true">${escapeHtml(initials)}</span>`;

      return `
        <div
          class="vz-comment-row comment-item${isReply ? " vz-comment-row--reply" : ""}"
          data-comment-id="${escapeHtml(comment.id || "")}"
        >
          <div class="vz-comment-avatar">${avatarHtml}</div>
          <div class="vz-comment-body">
            <div class="vz-comment-user">${escapeHtml(author)}</div>
            <div class="vz-comment-text">${escapeHtml(comment.text || "")}</div>
          </div>
        </div>
      `;
    })
    .join("");
}

export function renderCommentsPanel(
  item,
  kind = "post",
  { isReel = false } = {}
) {
  const itemId = String(item?.id ?? "");
  const key = `${kind}:${itemId}`;
  const cached = commentCache.get(key);

  const comments =
    cached?.comments ??
    (Array.isArray(item?.commentsList) ? item.commentsList : []);

  const count = getCommentCountForItem(item, kind);

  const sheetClasses = isReel
    ? "vz-comments-sheet vz-comments-sheet--reel"
    : "vz-comments-sheet";

  return `
    <div
      class="vz-comments-backdrop"
      id="home-comments-${escapeHtml(kind)}-${escapeHtml(itemId)}"
      data-kind="${escapeHtml(kind)}"
      data-id="${escapeHtml(itemId)}"
      aria-hidden="true"
    >
      <div class="${sheetClasses}" role="dialog" aria-label="Comments">

        <div class="vz-comments-header">
          <strong class="comments-sheet-title">
            Comments ${formatCommentCount(count)}
          </strong>

          <button
            type="button"
            class="comment-close-btn"
            data-id="${escapeHtml(itemId)}"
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
            ${QUICK_EMOJIS.map((emoji) => `
              <button
                type="button"
                class="vz-emoji-btn"
                data-emoji="${emoji}"
              >${emoji}</button>
            `).join("")}
          </div>

          <div class="vz-comments-bar comment-form-row">

            <input
              type="text"
              class="comment-input"
              placeholder="Add comment..."
              enterkeyhint="send"
              autocomplete="off"
              autocorrect="off"
              autocapitalize="sentences"
              spellcheck="false"
              inputmode="text"
              aria-label="Write a comment"
            />

            <button
              type="button"
              class="vz-comments-send comment-send-btn"
              data-id="${escapeHtml(itemId)}"
              data-kind="${escapeHtml(kind)}"
              aria-label="Send comment"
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

    const response = await fetch(`${base}/comments?${qs.toString()}`);

    if (!response.ok) return null;

    const data = await response.json().catch(() => null);

    if (!data?.ok || !Array.isArray(data.comments)) {
      return null;
    }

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

  const selectors = [
    "#app-view",
    ".home-feed",
    ".reels-feed",
    ".reels-container",
    ".reels-viewport"
  ].join(",");

  const containers = Array.from(
    document.querySelectorAll(selectors)
  );

  lockedScrollContainers = containers.map((element) => {
    const h = /** @type {HTMLElement} */ (element);
    const previous = {
      el: h,
      overflow: h.style.overflow,
      scrollSnapType: h.style.scrollSnapType
    };

    h.style.overflow = "hidden";
    h.style.scrollSnapType = "none";

    return previous;
  });
}

function unlockFeedScroll(anchorCard = null) {
  const card =
    anchorCard ||
    document.querySelector(".vz-active-reel-docked");

  for (const entry of lockedScrollContainers) {
    entry.el.style.overflow = entry.overflow;
    entry.el.style.scrollSnapType = entry.scrollSnapType;
  }

  lockedScrollContainers = [];

  if (card instanceof HTMLElement) {
    card.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant"
    });
  }
}

function findReelCardById(itemId) {
  if (!itemId) return null;

  const id = escapeAttrSelector(itemId);

  return (
    document.querySelector(`.reel-card[data-id="${id}"]`) ||
    document.querySelector(`.vz-reel-item[data-id="${id}"]`) ||
    document
      .querySelector(`[data-id="${id}"] video`)
      ?.closest(".reel-item, .reel-card, article, .vz-reel") ||
    null
  );
}

function setDockedReelClass(panel, active) {
  document.querySelectorAll(".vz-active-reel-docked").forEach((element) => {
    element.classList.remove("vz-active-reel-docked");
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

  const input = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));
  const button = /** @type {HTMLButtonElement | null} */ (panel.querySelector(".comment-send-btn"));

  if (!input || !button) return;

  const itemId = String(panel.getAttribute("data-id") || "").trim();
  const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
  const submitKey = `${kind}:${itemId}`;
  const isSending = inflightCommentSubmits.has(submitKey);

  button.disabled = isSending;
  button.setAttribute("aria-busy", isSending ? "true" : "false");
  button.classList.toggle(
    "is-ready",
    !isSending && input.value.trim().length > 0
  );
}

function applyDockMetricsImmediately(
  panel,
  { scrollToBottom = false } = {}
) {
  if (!panel?.classList.contains("open")) return;

  const viewport = window.visualViewport;
  const layoutHeight = window.innerHeight;

  const viewportTop = viewport
    ? Math.max(0, Math.round(viewport.offsetTop))
    : 0;

  const viewportHeight = viewport
    ? Math.round(viewport.height)
    : layoutHeight;

  const keyboardOpen = layoutHeight - viewportHeight > 120;

  const dockHeight = Math.max(
    130,
    Math.round(viewportHeight * 0.28)
  );

  const sheetTop = viewportTop + dockHeight;
  const sheetHeight = Math.max(
    180,
    viewportHeight - dockHeight
  );

  const signature =
    `${viewportTop}|${dockHeight}|${sheetTop}|${sheetHeight}`;

  if (signature !== lastVvSig) {
    lastVvSig = signature;

    document.documentElement.style.setProperty(
      "--vz-vv-top",
      `${viewportTop}px`
    );

    document.documentElement.style.setProperty(
      "--vz-video-dock-h",
      `${dockHeight}px`
    );

    document.documentElement.style.setProperty(
      "--vz-sheet-top",
      `${sheetTop}px`
    );

    document.documentElement.style.setProperty(
      "--vz-sheet-h",
      `${sheetHeight}px`
    );
  }

  const panelEl = /** @type {HTMLElement} */ (panel);
  panelEl.classList.toggle("vz-keyboard-open", keyboardOpen);

  panelEl.style.display = "flex";
  panelEl.style.position = "fixed";
  panelEl.style.left = "0";
  panelEl.style.right = "0";
  panelEl.style.top = `${sheetTop}px`;
  panelEl.style.bottom = "auto";
  panelEl.style.height = `${sheetHeight}px`;
  panelEl.style.zIndex = "99999";
  panelEl.style.visibility = "visible";
  panelEl.style.opacity = "1";
  panelEl.style.pointerEvents = "auto";

  const list = panelEl.querySelector(".comments-list");

  if (scrollToBottom && list) {
    list.scrollTop = list.scrollHeight;
  }
}

function attachViewportKeyboardSync(panel) {
  activeViewportCleanup?.();
  lastVvSig = "";

  const viewport = window.visualViewport;

  applyDockMetricsImmediately(panel);

  if (!viewport) {
    activeViewportCleanup = null;
    return;
  }

  const scheduleMetrics = () => {
    if (vvRafId) return;

    vvRafId = window.requestAnimationFrame(() => {
      vvRafId = 0;
      applyDockMetricsImmediately(panel);
    });
  };

  viewport.addEventListener("resize", scheduleMetrics);
  viewport.addEventListener("scroll", scheduleMetrics);

  activeViewportCleanup = () => {
    if (vvRafId) {
      window.cancelAnimationFrame(vvRafId);
      vvRafId = 0;
    }

    viewport.removeEventListener("resize", scheduleMetrics);
    viewport.removeEventListener("scroll", scheduleMetrics);

    lastVvSig = "";

    [
      "--vz-vv-top",
      "--vz-video-dock-h",
      "--vz-sheet-top",
      "--vz-sheet-h"
    ].forEach((property) => {
      document.documentElement.style.removeProperty(property);
    });

    const panelEl = /** @type {HTMLElement} */ (panel);
    panelEl.classList.remove("vz-keyboard-open");
    panelEl.style.top = "";
    panelEl.style.height = "";
    panelEl.style.bottom = "";
  };
}

function syncBottomNavVisibility(anchorCard = null) {
  const anyOpen = Boolean(
    document.querySelector(".vz-comments-backdrop.open")
  );

  const wasOpen = document.body.classList.contains("vz-comments-open");

  document.documentElement.classList.toggle(
    "vz-comments-open",
    anyOpen
  );

  document.body.classList.toggle(
    "vz-comments-open",
    anyOpen
  );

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
    window.dispatchEvent(
      new CustomEvent("vezlivo:comments-open-change", {
        detail: { open: anyOpen }
      })
    );
  }
}

function getActiveRootEl() {
  const boundRoot = latestCommentBinding.rootEl;
  if (boundRoot && boundRoot.isConnected) return boundRoot;
  return document.getElementById("home-feed-list") || document.body;
}

function syncPanelAndBadge(kind, id, comments, count) {
  const key = `${kind}:${String(id)}`;
  commentCache.set(key, { comments, count });

  const rootEl = getActiveRootEl();
  const panel = findCommentPanel(rootEl, kind, id);

  if (panel) {
    const title = panel.querySelector(".comments-sheet-title");
    const list = panel.querySelector(".comments-list");

    if (title) {
      title.textContent = `Comments ${formatCommentCount(count)}`;
    }

    if (list) {
      list.innerHTML = renderCommentRowsHtml(comments);
    }

    syncSendButtonState(panel);
  }

  document
    .querySelectorAll(
      `.comment-toggle-btn[data-kind="${escapeAttrSelector(kind)}"]` +
        `[data-id="${escapeAttrSelector(id)}"] .reel-rail-count`
    )
    .forEach((element) => {
      element.textContent = formatCommentCount(count);
    });
}

async function loadAndRenderComments(kind, id) {
  const remote = await fetchCommentsFromBackend(kind, id);
  if (!remote) return;

  syncPanelAndBadge(kind, id, remote.comments, remote.count);

  const mutateItem = latestCommentBinding.mutateItem;
  if (typeof mutateItem === "function") {
    mutateItem(kind, id, (item) => ({
      ...item,
      commentsCount: remote.count,
      commentsList: remote.comments
    }));
  }
}

function openPanel(kind, id, { focusInput = false } = {}) {
  if (!id) return;

  const cleanKind = kind === "post" ? "post" : "video";
  const rootEl = getActiveRootEl();
  const panel = findCommentPanel(rootEl, cleanKind, id);

  if (!panel) {
    console.error("Vezlivo: comments panel not found:", cleanKind, id);
    return;
  }

  document
    .querySelectorAll(".vz-comments-backdrop.open")
    .forEach((other) => {
      if (other !== panel) {
        other.classList.remove("open");
        other.setAttribute("aria-hidden", "true");
        /** @type {HTMLElement} */ (other).style.display = "none";
      }
    });

  const panelEl = /** @type {HTMLElement} */ (panel);
  panelEl.classList.add("open");
  panelEl.setAttribute("aria-hidden", "false");

  panelEl.style.display = "flex";
  panelEl.style.position = "fixed";
  panelEl.style.inset = "0";
  panelEl.style.zIndex = "99999";
  panelEl.style.visibility = "visible";
  panelEl.style.opacity = "1";
  panelEl.style.pointerEvents = "auto";

  const sheet = /** @type {HTMLElement | null} */ (
    panelEl.querySelector(".vz-comments-sheet")
  );

  if (sheet) {
    sheet.style.visibility = "visible";
    sheet.style.opacity = "1";
    sheet.style.pointerEvents = "auto";
  }

  syncSendButtonState(panelEl);
  setDockedReelClass(panelEl, true);
  attachViewportKeyboardSync(panelEl);
  syncBottomNavVisibility();

  requestAnimationFrame(() => {
    applyDockMetricsImmediately(panelEl);
  });

  void loadAndRenderComments(cleanKind, id);

  if (focusInput) {
    const input = /** @type {HTMLInputElement | null} */ (
      panelEl.querySelector(".comment-input")
    );

    if (input) {
      setTimeout(() => input.focus(), 100);
    }
  }
}

function closePanel(kind, id) {
  const rootEl = getActiveRootEl();
  const panel = id
    ? findCommentPanel(rootEl, kind, id)
    : document.querySelector(".vz-comments-backdrop.open");

  if (!panel) return;

  const panelEl = /** @type {HTMLElement} */ (panel);
  const panelId = panelEl.getAttribute("data-id");
  const panelKind = panelEl.getAttribute("data-kind");

  const anchorCard = panelKind === "video" ? findReelCardById(panelId) : null;

  const input = /** @type {HTMLInputElement | null} */ (
    panelEl.querySelector(".comment-input")
  );

  if (input && document.activeElement === input) {
    input.blur();
  }

  panelEl.classList.remove("open");
  panelEl.classList.remove("vz-keyboard-open");
  panelEl.setAttribute("aria-hidden", "true");

  panelEl.style.display = "none";
  panelEl.style.visibility = "";
  panelEl.style.opacity = "";
  panelEl.style.pointerEvents = "";

  syncBottomNavVisibility(anchorCard);

  if (anchorCard instanceof HTMLElement) {
    anchorCard.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: "instant"
    });
  }
}

async function submitComment(button) {
  const id = String(button.getAttribute("data-id") || "").trim();
  const kind = button.getAttribute("data-kind") === "video" ? "video" : "post";

  const rootEl = getActiveRootEl();
  const panel = findCommentPanel(rootEl, kind, id);

  const input = /** @type {HTMLInputElement | null} */ (
    panel?.querySelector(".comment-input")
  );
  const text = input?.value.trim() || "";

  if (!text || !id) return;

  const submitKey = `${kind}:${id}`;
  if (inflightCommentSubmits.has(submitKey)) return;

  const dedupeKey = `${submitKey}:${text}`;
  const now = Date.now();
  const lastSentAt = recentCommentSubmits.get(dedupeKey) || 0;
  if (now - lastSentAt < 2000) return;

  const base = apiBase();
  if (!base) {
    console.error("Vezlivo comments: backend URL is missing.");
    return;
  }

  inflightCommentSubmits.add(submitKey);
  recentCommentSubmits.set(dedupeKey, now);
  if (input) {
    input.value = "";
  }
  syncSendButtonState(panel);

  const { mutateItem, onAfterComment, options } = latestCommentBinding;
  const actor = resolveActorProfile(options?.currentUser);
  const actorName = actor.name;

  const ownerUid =
    panel?.getAttribute("data-owner-uid") ||
    document
      .querySelector(`[data-id="${escapeAttrSelector(id)}"]`)
      ?.getAttribute("data-owner-uid") ||
    "";

  try {
    const response = await fetch(`${base}/comments`, {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({
        kind,
        itemId: id,
        text,
        authorName: actorName,
        authorAvatar: actor.avatar || "",
        authorUid: actor.uid || "",
        ownerUid,
        platform: isNativeApp() ? "native" : "web"
      })
    });

    const data = await response.json().catch(() => null);

    if (!response.ok || !data?.ok || !data.comment) {
      recentCommentSubmits.delete(dedupeKey);
      if (input && !input.value) {
        input.value = text;
      }
      window.dispatchEvent(
        new CustomEvent("vezlivo:comments-error", {
          detail: {
            kind,
            itemId: id,
            status: response.status,
            error: data?.error || "post_failed"
          }
        })
      );
      return;
    }

    const savedComment = {
      ...data.comment,
      authorName: data.comment.authorName || data.comment.author || actorName,
      author: data.comment.author || data.comment.authorName || actorName,
      authorAvatar:
        data.comment.authorAvatar || data.comment.avatarUrl || actor.avatar || "",
      authorUid: data.comment.authorUid || data.comment.uid || actor.uid || ""
    };

    const key = `${kind}:${id}`;
    const previous = commentCache.get(key)?.comments || [];

    const nextComments = [
      savedComment,
      ...previous.filter((comment) => comment.id !== savedComment.id)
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

    const list = panel?.querySelector(".comments-list");
    if (list) {
      list.scrollTop = list.scrollHeight;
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
          actor: {
            ...(options?.currentUser || {}),
            uid: actor.uid,
            name: actorName,
            avatar: actor.avatar
          }
        }
      })
    );
  } catch (error) {
    recentCommentSubmits.delete(dedupeKey);
    if (input && !input.value) {
      input.value = text;
    }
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
  } finally {
    inflightCommentSubmits.delete(submitKey);
    syncSendButtonState(panel);
  }
}

function handleGlobalCommentClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const closeButton = target.closest(".comment-close-btn");
  if (closeButton) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    closePanel(
      closeButton.getAttribute("data-kind"),
      closeButton.getAttribute("data-id")
    );
    return;
  }

  const toggleButton = target.closest(".comment-toggle-btn");
  if (toggleButton) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const id = toggleButton.getAttribute("data-id");
    const kind = toggleButton.getAttribute("data-kind") === "post" ? "post" : "video";
    const panel = findCommentPanel(getActiveRootEl(), kind, id);

    if (panel?.classList.contains("open")) {
      closePanel(kind, id);
    } else {
      openPanel(kind, id);
    }
    return;
  }

  const emojiButton = target.closest("[data-emoji]");
  if (emojiButton) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    const emoji = emojiButton.getAttribute("data-emoji") || "";
    const panel = emojiButton.closest(".vz-comments-backdrop");
    const input = /** @type {HTMLInputElement | null} */ (
      panel?.querySelector(".comment-input")
    );

    if (input && emoji) {
      input.value += emoji;
      input.focus();
      syncSendButtonState(panel);
    }
    return;
  }

  const sendButton = target.closest(".comment-send-btn");
  if (sendButton) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    void submitComment(sendButton);
    return;
  }

  const backdrop = target.closest(".vz-comments-backdrop");
  if (backdrop && target === backdrop) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();

    closePanel(
      backdrop.getAttribute("data-kind"),
      backdrop.getAttribute("data-id")
    );
  }
}

export function bindComments(
  rootEl,
  mutateItem,
  onAfterComment,
  options = {}
) {
  if (!rootEl) return;

  latestCommentBinding = {
    rootEl,
    mutateItem,
    onAfterComment,
    options
  };

  if (!window.__vzCommentsGlobalBound) {
    window.__vzCommentsGlobalBound = true;

    document.addEventListener("click", handleGlobalCommentClick, true);

    document.addEventListener(
      "input",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.matches(".comment-input")) return;
        syncSendButtonState(target.closest(".vz-comments-backdrop"));
      },
      true
    );

    document.addEventListener(
      "focusin",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.matches(".comment-input")) return;

        const panel = target.closest(".vz-comments-backdrop");
        if (panel) {
          applyDockMetricsImmediately(panel);
        }

        setTimeout(() => {
          try {
            target.scrollIntoView({ block: "nearest" });
          } catch (_) {}
        }, 100);
      }
    );

    document.addEventListener("keydown", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (event.key !== "Enter" || !target?.matches(".comment-input")) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();

      if (event.repeat) return;

      const button = /** @type {HTMLButtonElement | null} */ (
        target
          .closest(".vz-comments-sheet")
          ?.querySelector(".comment-send-btn")
      );

      if (button && !button.disabled) {
        void submitComment(button);
      }
    }, true);
  }

  if (!window.__vzCommentsProfileSyncBound) {
    window.__vzCommentsProfileSyncBound = true;

    const handleProfileEvent = (event) => {
      applyProfileUpdateToComments(event?.detail || {});
    };

    window.addEventListener("vezlivo:profile-updated", handleProfileEvent);
    window.addEventListener("vezlivo:session-updated", handleProfileEvent);

    window.addEventListener("storage", (event) => {
      if (!event.key) return;
      if (/session|profile|user|auth/i.test(event.key)) {
        applyProfileUpdateToComments({ v: Date.now() });
      }
    });
  }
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

export function isCommentAllowed(
  text,
  blockedWords = DEFAULT_BLOCKED_WORDS
) {
  const clean = normalizeCommentText(text).toLowerCase();

  if (!clean) return false;

  if (!Array.isArray(blockedWords) || !blockedWords.length) {
    return true;
  }

  return !blockedWords.some((word) =>
    matchesBlockedTerm(clean, word)
  );
}

export function filterComments(
  comments,
  {
    query = "",
    author = "",
    blockedWords = DEFAULT_BLOCKED_WORDS
  } = {}
) {
  if (!Array.isArray(comments)) return [];

  const q = String(query || "").trim().toLowerCase();
  const a = String(author || "").trim().toLowerCase();

  return comments.filter((comment) => {
    if (!comment || typeof comment !== "object") {
      return false;
    }

    const text = normalizeCommentText(comment.text);

    const commentAuthor = String(
      comment.author || ""
    ).trim();

    const handle = String(
      comment.authorHandle || comment.handle || ""
    ).trim();

    const email = String(
      comment.authorEmail || comment.email || ""
    ).trim();

    const authorCombined =
      `${commentAuthor} ${handle} ${email}`.toLowerCase();

    if (!isCommentAllowed(text, blockedWords)) {
      return false;
    }

    if (a && !authorCombined.includes(a)) {
      return false;
    }

    if (q) {
      const matchesText = text.toLowerCase().includes(q);
      const matchesAuthor = authorCombined.includes(q);

      if (!matchesText && !matchesAuthor) {
        return false;
      }
    }

    return true;
  });
}

export function sortComments(comments, order = "oldest") {
  if (!Array.isArray(comments)) return [];

  const indexed = comments.map((item, index) => ({
    item,
    index
  }));

  if (order === "newest") {
    return indexed
      .sort((a, b) => {
        const timeA =
          Date.parse(String(a.item?.createdAt || "")) || 0;

        const timeB =
          Date.parse(String(b.item?.createdAt || "")) || 0;

        if (timeA && timeB && timeA !== timeB) {
          return timeB - timeA;
        }

        return b.index - a.index;
      })
      .map((entry) => entry.item);
  }

  if (order === "author") {
    return indexed
      .sort((a, b) => {
        const comparison = String(
          a.item?.author || ""
        ).localeCompare(String(b.item?.author || ""));

        return comparison || a.index - b.index;
      })
      .map((entry) => entry.item);
  }

  return indexed.map((entry) => entry.item);
}
