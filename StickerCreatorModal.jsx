// StickerCreatorModal.jsx
import {
  deleteSavedSticker,
  // Export these two from comments.js (or keep the local fallback below)
} from "./comments.js";

/**
 * Opens the Create Sticker sheet for a comment panel.
 * Supports:
 *  - From Image (file input -> square crop)
 *  - From Video (captures current frame from active <video> -> square crop)
 *  - Use in Comment (attaches pending sticker without polluting Saved)
 *  - Save & Use (uploads to Worker/R2, saves to Saved stickers, attaches to comment)
 */
export function createStickerModal({
  panel,
  kind = "video",
  itemId = "",
  videoEl = null,
  apiBase,
  authHeaders,
  prepareImageForUpload,
  uploadMediaToR2,
  uploadStickerFileToBackend,
  addSavedSticker,
  recordRecentSticker,
  setPendingAttachment,
  syncAttachmentPreview,
  syncSendButtonState,
  toggleStickerDrawer,
  setStickerDrawerTab,
  focusComposerAndOpenKeyboard,
  showComposerNotice
}) {
  if (!panel) return null;

  document.getElementById("vz-create-sticker-sheet")?.remove();

  let objectUrl = "";
  let label = "Sticker";
  let cropSize = 1; // 0.35 .. 1.0 of min(width, height)
  let offsetX = 0;  // -100 .. 100
  let offsetY = 0;  // -100 .. 100
  let hasSource = false;

  const cleanup = () => {
    if (objectUrl?.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch (_) {}
    }
    objectUrl = "";
    document.getElementById("vz-create-sticker-sheet")?.remove();
  };

  const backdrop = document.createElement("div");
  backdrop.id = "vz-create-sticker-sheet";
  backdrop.style.cssText =
    "position:fixed;inset:0;z-index:100002;background:rgba(15,23,42,0.58);display:flex;align-items:flex-end;";

  backdrop.innerHTML = `
    <div style="width:100%;background:#ffffff;color:#161823;border-radius:18px 18px 0 0;padding:14px 16px 22px;display:flex;flex-direction:column;gap:12px;max-height:88dvh;overflow-y:auto;">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <strong style="font-size:15px;">Create Sticker</strong>
        <button type="button" id="vz-cs-close" style="border:0;background:#f1f2f4;color:#161823;width:30px;height:30px;border-radius:999px;font-weight:700;cursor:pointer;">✕</button>
      </div>

      <div style="display:flex;gap:8px;">
        <button type="button" id="vz-cs-photo" style="flex:1;padding:10px 12px;border-radius:12px;border:1px solid #d1d5db;background:#f9fafb;color:#161823;font-size:13px;font-weight:600;cursor:pointer;">From Image</button>
        <button type="button" id="vz-cs-video" style="flex:1;padding:10px 12px;border-radius:12px;border:1px solid #d1d5db;background:#f9fafb;color:#161823;font-size:13px;font-weight:600;cursor:pointer;" ${videoEl ? "" : "disabled"}>From Video</button>
      </div>

      <div style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:10px;border-radius:14px;background:#f4f5f7;">
        <canvas id="vz-cs-canvas" width="240" height="240" style="width:220px;height:220px;border-radius:14px;background:#ffffff;border:1px solid #e5e7eb;"></canvas>
        <img id="vz-cs-source" alt="" style="display:none;" />
        <div id="vz-cs-empty" style="font-size:12px;color:#73767d;">Choose a photo or capture a frame from the video.</div>
      </div>

      <div id="vz-cs-controls" style="display:none;flex-direction:column;gap:8px;">
        <label style="display:flex;align-items:center;gap:10px;font-size:12px;color:#374151;">
          <span style="width:52px;font-weight:600;">Zoom</span>
          <input id="vz-cs-zoom" type="range" min="35" max="100" value="100" style="flex:1;" />
        </label>
        <label style="display:flex;align-items:center;gap:10px;font-size:12px;color:#374151;">
          <span style="width:52px;font-weight:600;">Pan X</span>
          <input id="vz-cs-px" type="range" min="-100" max="100" value="0" style="flex:1;" />
        </label>
        <label style="display:flex;align-items:center;gap:10px;font-size:12px;color:#374151;">
          <span style="width:52px;font-weight:600;">Pan Y</span>
          <input id="vz-cs-py" type="range" min="-100" max="100" value="0" style="flex:1;" />
        </label>
        <input id="vz-cs-label" type="text" maxlength="20" placeholder="Sticker label (optional)" style="padding:9px 12px;border-radius:10px;border:1px solid #d1d5db;font-size:13px;" />
      </div>

      <div id="vz-cs-status" style="font-size:12px;color:#991b1b;min-height:16px;"></div>

      <div style="display:flex;gap:8px;">
        <button type="button" id="vz-cs-use" disabled style="flex:1;padding:11px 12px;border-radius:12px;border:0;background:#fef08a;color:#161823;font-size:13px;font-weight:700;cursor:pointer;">Use in Comment</button>
        <button type="button" id="vz-cs-save" disabled style="flex:1;padding:11px 12px;border-radius:12px;border:0;background:#161823;color:#ffffff;font-size:13px;font-weight:700;cursor:pointer;">Save &amp; Use</button>
      </div>
    </div>
  `;

  const canvas = /** @type {HTMLCanvasElement} */ (backdrop.querySelector("#vz-cs-canvas"));
  const sourceImg = /** @type {HTMLImageElement} */ (backdrop.querySelector("#vz-cs-source"));
  const emptyEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-empty"));
  const controlsEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-controls"));
  const statusEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-status"));
  const useBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-cs-use"));
  const saveBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-cs-save"));
  const labelInput = /** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-label"));

  const drawPreview = () => {
    if (!hasSource || !sourceImg.complete || !sourceImg.naturalWidth) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const iw = sourceImg.naturalWidth;
    const ih = sourceImg.naturalHeight;
    const cropSide = Math.max(40, Math.round(Math.min(iw, ih) * cropSize));
    const sx = Math.round(Math.max(0, iw - cropSide) * ((offsetX + 100) / 200));
    const sy = Math.round(Math.max(0, ih - cropSide) * ((offsetY + 100) / 200));

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(sourceImg, sx, sy, cropSide, cropSide, 0, 0, canvas.width, canvas.height);
  };

  const loadImageSource = (src, nextLabel = "Sticker", revokePrev = false) => {
    if (revokePrev && objectUrl?.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch (_) {}
    }
    objectUrl = src.startsWith("blob:") ? src : "";
    cropSize = 1;
    offsetX = 0;
    offsetY = 0;
    label = nextLabel || "Sticker";

    labelInput.value = label;
    /** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-zoom")).value = "100";
    /** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-px")).value = "0";
    /** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-py")).value = "0";

    sourceImg.onload = () => {
      hasSource = true;
      emptyEl.style.display = "none";
      controlsEl.style.display = "flex";
      useBtn.disabled = false;
      saveBtn.disabled = false;
      statusEl.textContent = "";
      drawPreview();
    };
    sourceImg.onerror = () => {
      hasSource = false;
      statusEl.textContent = "Could not load that image.";
    };
    sourceImg.src = src;
  };

  const exportStickerFile = async () => {
    const out = document.createElement("canvas");
    out.width = 512;
    out.height = 512;
    const ctx = out.getContext("2d");
    if (!ctx || !hasSource) return null;

    const iw = sourceImg.naturalWidth;
    const ih = sourceImg.naturalHeight;
    const cropSide = Math.max(40, Math.round(Math.min(iw, ih) * cropSize));
    const sx = Math.round(Math.max(0, iw - cropSide) * ((offsetX + 100) / 200));
    const sy = Math.round(Math.max(0, ih - cropSide) * ((offsetY + 100) / 200));

    ctx.drawImage(sourceImg, sx, sy, cropSide, cropSide, 0, 0, 512, 512);
    const blob = await new Promise((resolve) => out.toBlob(resolve, "image/png", 0.92));
    if (!blob) return null;

    const safeName = (label || "sticker").toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "sticker";
    return new File([blob], `${safeName}.png`, { type: "image/png" });
  };

  const finalize = async ({ saveToPack }) => {
    if (!hasSource) return;
    useBtn.disabled = true;
    saveBtn.disabled = true;
    statusEl.textContent = saveToPack ? "Saving to R2..." : "Attaching...";

    try {
      const file = await exportStickerFile();
      if (!file) throw new Error("Failed to export sticker.");

      const key = `${kind}:${itemId}`;
      const localPreviewUrl = URL.createObjectURL(file);
      let finalUrl = "";
      let finalId = `vz-custom-${Date.now()}`;

      if (saveToPack) {
        const base = apiBase?.();
        if (!base) throw new Error("Backend URL is not configured.");

        const uploaded = prepareImageForUpload ? await prepareImageForUpload(file) : file;
        const persisted = uploadStickerFileToBackend
          ? await uploadStickerFileToBackend(uploaded, { label, source: "sticker_modal" })
          : null;

        const r2Url =
          persisted?.url ||
          (uploadMediaToR2
            ? await uploadMediaToR2(base, uploaded, { kind, itemId, scope: "sticker" })
            : "");

        if (!r2Url) throw new Error("Upload failed — sticker was not saved.");

        finalUrl = r2Url;
        finalId = persisted?.id || finalId;
        const savedSticker = { id: finalId, label: persisted?.label || label, emoji: "", url: r2Url };
        addSavedSticker?.(savedSticker);
        recordRecentSticker?.(savedSticker);
      }

      setPendingAttachment?.(key, {
        type: "sticker",
        stickerId: finalId,
        emoji: "",
        stickerUrl: finalUrl || localPreviewUrl,
        previewUrl: finalUrl || localPreviewUrl,
        name: label
      });

      syncAttachmentPreview?.(panel);
      syncSendButtonState?.(panel);
      toggleStickerDrawer?.(panel, false);
      setStickerDrawerTab?.(panel, "saved", { skipHydrate: true });

      cleanup();
      focusComposerAndOpenKeyboard?.(panel);
    } catch (err) {
      useBtn.disabled = false;
      saveBtn.disabled = false;
      statusEl.textContent = err instanceof Error ? err.message : "Could not create sticker.";
      showComposerNotice?.(panel, statusEl.textContent);
    }
  };

  backdrop.querySelector("#vz-cs-close")?.addEventListener("click", cleanup);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) cleanup();
  });

  backdrop.querySelector("#vz-cs-photo")?.addEventListener("click", () => {
    /** @type {HTMLInputElement | null} */ (panel.querySelector(".vz-custom-sticker-input"))?.click();
  });

  backdrop.querySelector("#vz-cs-video")?.addEventListener("click", () => {
    const activeVideo = /** @type {HTMLVideoElement | null} */ (
      videoEl || panel.closest("[data-id]")?.querySelector("video") || document.querySelector("video")
    );
    if (!activeVideo || !activeVideo.videoWidth || !activeVideo.videoHeight) {
      statusEl.textContent = "Play or seek the video first so a frame is available.";
      return;
    }
    try {
      const snap = document.createElement("canvas");
      snap.width = activeVideo.videoWidth;
      snap.height = activeVideo.videoHeight;
      const ctx = snap.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(activeVideo, 0, 0, snap.width, snap.height);
      loadImageSource(snap.toDataURL("image/png"), "Frame", true);
    } catch (_) {
      statusEl.textContent = "Video frame blocked by CORS; use From Image instead.";
    }
  });

  const onControlsChange = () => {
    cropSize = Math.max(0.35, Math.min(1, Number(/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-zoom")).value || 100) / 100));
    offsetX = Math.max(-100, Math.min(100, Number(/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-px")).value || 0)));
    offsetY = Math.max(-100, Math.min(100, Number(/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-py")).value || 0)));
    label = (labelInput.value || "Sticker").trim() || "Sticker";
    drawPreview();
  };

  backdrop.querySelector("#vz-cs-zoom")?.addEventListener("input", onControlsChange);
  backdrop.querySelector("#vz-cs-px")?.addEventListener("input", onControlsChange);
  backdrop.querySelector("#vz-cs-py")?.addEventListener("input", onControlsChange);
  labelInput.addEventListener("input", onControlsChange);

  useBtn.addEventListener("click", () => void finalize({ saveToPack: false }));
  saveBtn.addEventListener("click", () => void finalize({ saveToPack: true }));

  /** @type {any} */ (backdrop)._loadCropFile = (file) => {
    const url = URL.createObjectURL(file);
    const name = (file.name || "Sticker").replace(/\.[^.]+$/, "").slice(0, 14);
    loadImageSource(url, name || "Sticker", true);
  };

  document.body.appendChild(backdrop);
  return backdrop;
}

export { deleteSavedSticker };

import {
  isNativeApp,
  getBackendUrl,
  getStoredAuthToken,
  readStoredSession
} from "./platform.js";

const commentCache = new Map();
const expandedReplies = new Set();
const commentReactions = new Map(); // commentId -> "up" | "down"
const activeReplyTarget = new Map(); // `${kind}:${id}` -> { id, authorName, authorUid }
const pendingAttachments = new Map(); // `${kind}:${id}` -> { type: "image" | "sticker", file?: File, previewUrl: string, stickerId?: string, stickerUrl?: string, emoji?: string, name?: string }

const QUICK_EMOJIS = ["🥰", "😂", "😄", "😳", "😏", "😅"];

const COMMENT_STICKERS = [
  { id: "vz-fire", label: "Fire", emoji: "🔥", url: "" },
  { id: "vz-clap", label: "Clap", emoji: "👏", url: "" },
  { id: "vz-skull", label: "Skull", emoji: "💀", url: "" },
  { id: "vz-heart-eyes", label: "Love", emoji: "😍", url: "" },
  { id: "vz-100", label: "100", emoji: "💯", url: "" },
  { id: "vz-eyes", label: "Watching", emoji: "👀", url: "" },
  { id: "vz-salute", label: "Respect", emoji: "🫡", url: "" },
  { id: "vz-party", label: "Party", emoji: "🥳", url: "" }
];

const MAX_RECENT_STICKERS = 12;
const MAX_SAVED_STICKERS = 24;
const MAX_COMMENT_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_COMMENT_VIDEO_BYTES = 40 * 1024 * 1024;
const COMPRESS_IMAGE_THRESHOLD_BYTES = 1.5 * 1024 * 1024;
const MAX_IMAGE_DIMENSION = 1600;
const ALLOWED_COMMENT_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif"
]);
const ALLOWED_STICKER_VIDEO_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime"
]);

const THUMB_UP_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10v11H4a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3zm3 11h7.28a2 2 0 0 0 1.97-1.66l1.2-7A2 2 0 0 0 18.48 10H14V6.5A2.5 2.5 0 0 0 11.5 4L8.6 10.3A2 2 0 0 0 10 13v8z"/></svg>`;
const THUMB_DOWN_SVG = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M17 14V3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-3zm-3-11H6.72a2 2 0 0 0-1.97 1.66l-1.2 7A2 2 0 0 0 5.52 14H10v3.5A2.5 2.5 0 0 0 12.5 20l2.9-6.3A2 2 0 0 0 14 11V3z"/></svg>`;

const MEDIA_ICON_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="8.5" cy="9.5" r="1.3"/><path d="M3 16.5l5-4.5 4 3.5 3-2.5 6 4.5"/></svg>`;
const STICKER_ICON_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9c0-2-.7-3.3-2.2-4.8L15.2 4.4A9 9 0 0 0 12 3z"/><path d="M15 3.6V7.5a2 2 0 0 0 2 2h3.6"/><circle cx="9.2" cy="11.2" r="1" fill="currentColor" stroke="none"/><circle cx="14.2" cy="11.2" r="1" fill="currentColor" stroke="none"/><path d="M8.8 14.5c.9 1.2 2 1.8 3.2 1.8s2.3-.6 3.2-1.8"/></svg>`;
const MENTION_ICON_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-3.92 7.94"/></svg>`;

const inflightCommentSubmits = new Set();
const inflightDeletes = new Set();
const recentCommentSubmits = new Map();

// Backend sticker hydration state (keyed by viewer uid or "guest")
const stickerHydrationState = new Map(); // uid -> { loaded: boolean, inflight: Promise|null }

// Create Sticker sheet state
let createStickerDraft = null; // { panel, kind, itemId, sourceUrl, objectUrl, videoObjectUrl, cropSize, offsetX, offsetY, label, videoUrl, trimStartSec, trimEndSec, durationSec }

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

function dedupeCommentsById(comments = []) {
  const seen = new Set();
  const out = [];
  for (const c of Array.isArray(comments) ? comments : []) {
    if (!c || typeof c !== "object") continue;
    const normalizedParent = String(c.parentId ?? c.parent_id ?? "").trim() || null;
    const normalized = { ...c, parentId: normalizedParent };
    const key = String(
      normalized.id ||
        `${normalized.authorUid || ""}:${normalized.createdAt || ""}:${normalized.text || ""}:${normalized.mediaUrl || normalized.stickerId || ""}`
    );
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(normalized);
  }
  return out;
}

function resolveMediaUrl(raw, { allowBlob = false } = {}) {
  const url = String(raw || "").trim();
  if (!url) return "";
  if (allowBlob) {
    return /^(https?:\/\/|\/|blob:|data:image\/)/i.test(url) ? url : "";
  }
  return /^(https?:\/\/|\/|data:image\/)/i.test(url) ? url : "";
}

function resolveCommentMedia(comment) {
  if (!comment || typeof comment !== "object") return null;

  const stickerId = String(comment.stickerId || comment.sticker_id || "").trim();
  const stickerUrl = resolveMediaUrl(comment.stickerUrl || comment.sticker_url || "");
  const stickerMeta = COMMENT_STICKERS.find((s) => s.id === stickerId);

  if (stickerUrl || stickerMeta) {
    return {
      kind: "sticker",
      stickerId: stickerId || stickerMeta?.id || "",
      url: stickerUrl || stickerMeta?.url || "",
      emoji: comment.stickerEmoji || comment.sticker_emoji || stickerMeta?.emoji || "✨",
      label: stickerMeta?.label || "Sticker"
    };
  }

  const mediaType = String(comment.mediaType || comment.media_type || "").toLowerCase();
  const mediaUrl = resolveMediaUrl(
    comment.mediaUrl ||
      comment.media_url ||
      comment.imageUrl ||
      comment.image_url ||
      comment.url ||
      ""
  );

  if (mediaUrl && (mediaType === "image" || !mediaType)) {
    return {
      kind: "image",
      url: mediaUrl,
      label: "Comment image"
    };
  }

  if (mediaType === "image") {
    return {
      kind: "image",
      url: "",
      label: "Comment image"
    };
  }

  return null;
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
    comment?.author_avatar ||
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

  return resolveMediaUrl(raw);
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

function getViewerUid() {
  return resolveActorProfile(latestCommentBinding.options?.currentUser).uid;
}

function apiBase() {
  try {
    return String(getBackendUrl?.() || "").replace(/\/+$/, "");
  } catch (_) {
    return "";
  }
}

function authHeaders({ json = true } = {}) {
  let token = "";
  try {
    token = String(
      getStoredAuthToken?.() || readStoredSession?.()?.token || ""
    ).trim();
  } catch (_) {}

  const headers = {};
  if (json) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function normalizeStickerRecord(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || raw.stickerId || raw.sticker_id || "").trim();
  const url = resolveMediaUrl(
    raw.url || raw.stickerUrl || raw.sticker_url || raw.imageUrl || raw.image_url || ""
  );
  const emoji = String(raw.emoji || raw.stickerEmoji || raw.sticker_emoji || "").trim();
  const label = String(raw.label || raw.name || "Sticker").trim() || "Sticker";
  if (!id && !url && !emoji) return null;
  return {
    id: id || `vz-sticker-${Date.now()}`,
    label,
    emoji,
    url
  };
}

function stickerStorageKey(kind) {
  const uid = getViewerUid() || "guest";
  return `vz_${kind}_stickers_v1:${uid}`;
}

function readStoredStickers(kind) {
  try {
    const raw = localStorage.getItem(stickerStorageKey(kind));
    const parsed = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (s) => s && typeof s === "object" && !/^data:/i.test(String(s.url || ""))
    );
  } catch (_) {
    return [];
  }
}

function writeStoredStickers(kind, list) {
  try {
    const safeList = (Array.isArray(list) ? list : []).filter(
      (s) => s && typeof s === "object" && !/^data:/i.test(String(s.url || ""))
    );
    localStorage.setItem(stickerStorageKey(kind), JSON.stringify(safeList));
  } catch (_) {}
}

function recordRecentSticker(sticker) {
  if (!sticker?.id) return;
  const cleanUrl = resolveMediaUrl(sticker.url || "");
  if (/^data:/i.test(cleanUrl)) return;
  const clean = {
    id: String(sticker.id),
    label: String(sticker.label || "Sticker"),
    emoji: String(sticker.emoji || "✨"),
    url: cleanUrl
  };
  const next = [
    clean,
    ...readStoredStickers("recent").filter((s) => s?.id !== clean.id)
  ].slice(0, MAX_RECENT_STICKERS);
  writeStoredStickers("recent", next);
}

function addSavedSticker(sticker) {
  if (!sticker?.id) return [];
  const cleanUrl = resolveMediaUrl(sticker.url || "");
  if (/^data:/i.test(cleanUrl)) return readStoredStickers("saved");
  const clean = {
    id: String(sticker.id),
    label: String(sticker.label || "Custom"),
    emoji: String(sticker.emoji || ""),
    url: cleanUrl
  };
  const next = [
    clean,
    ...readStoredStickers("saved").filter(
      (s) => s?.id !== clean.id && (!cleanUrl || s?.url !== cleanUrl)
    )
  ].slice(0, MAX_SAVED_STICKERS);
  writeStoredStickers("saved", next);
  return next;
}

function mergeSavedStickersFromBackend(remoteStickers = []) {
  const normalized = (Array.isArray(remoteStickers) ? remoteStickers : [])
    .map(normalizeStickerRecord)
    .filter((s) => s && !/^data:/i.test(String(s.url || "")));

  const localSaved = readStoredStickers("saved");
  const merged = [];
  const seenIds = new Set();
  const seenUrls = new Set();

  for (const s of [...normalized, ...localSaved]) {
    if (seenIds.has(s.id) || (s.url && seenUrls.has(s.url))) continue;
    seenIds.add(s.id);
    if (s.url) seenUrls.add(s.url);
    merged.push(s);
    if (merged.length >= MAX_SAVED_STICKERS) break;
  }

  writeStoredStickers("saved", merged);
  return merged;
}

async function fetchUserStickersFromBackend() {
  const base = apiBase();
  const headers = authHeaders({ json: true });
  if (!base || !headers.Authorization) return null;

  const res = await fetch(`${base}/stickers`, {
    method: "GET",
    headers
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const list = Array.isArray(data?.stickers)
    ? data.stickers
    : Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data)
        ? data
        : null;
  return list;
}

async function hydrateSavedStickers(panel = null, { force = false } = {}) {
  const uid = getViewerUid() || "guest";
  const current = stickerHydrationState.get(uid) || { loaded: false, inflight: null };
  if (!force && current.loaded) return readStoredStickers("saved");
  if (!force && current.inflight) return current.inflight;

  const promise = (async () => {
    try {
      const remote = await fetchUserStickersFromBackend();
      if (!remote) return readStoredStickers("saved");
      const merged = mergeSavedStickersFromBackend(remote);
      stickerHydrationState.set(uid, { loaded: true, inflight: null });

      if (panel) {
        const drawer = /** @type {HTMLElement | null} */ (panel.querySelector(".vz-sticker-drawer"));
        if (drawer?.style.display === "block") {
          setStickerDrawerTab(panel, drawer.getAttribute("data-active-tab") || "all", {
            skipHydrate: true
          });
        }
      }
      return merged;
    } catch (_) {
      stickerHydrationState.set(uid, { loaded: false, inflight: null });
      return readStoredStickers("saved");
    }
  })();

  stickerHydrationState.set(uid, { loaded: current.loaded, inflight: promise });
  return promise;
}

async function saveStickerToBackend(payload) {
  const base = apiBase();
  const headers = authHeaders({ json: true });
  if (!base || !headers.Authorization) {
    throw new Error("Sign in to save stickers across devices.");
  }

  const res = await fetch(`${base}/stickers`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload)
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Failed to save sticker (${res.status})`);
  }
  return normalizeStickerRecord(data?.sticker || data?.data || data) || payload;
}

async function uploadStickerFileToBackend(file, { label = "", source = "upload" } = {}) {
  const base = apiBase();
  const headers = authHeaders({ json: false });
  if (!base || !headers.Authorization) return null;

  const fd = new FormData();
  fd.append("file", file, file.name || "sticker.png");
  fd.append("source", source);
  if (label) fd.append("label", label);

  const res = await fetch(`${base}/stickers`, {
    method: "POST",
    headers,
    body: fd
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return normalizeStickerRecord(data?.sticker || data?.data || data);
}

export async function deleteSavedSticker(stickerId) {
  const cleanId = String(stickerId || "").trim();
  if (!cleanId) return;

  const base = apiBase();
  const headers = authHeaders({ json: true });
  if (base && headers.Authorization) {
    const res = await fetch(`${base}/stickers/${encodeURIComponent(cleanId)}`, {
      method: "DELETE",
      headers
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `Failed to delete sticker (${res.status})`);
    }
  }

  const nextSaved = readStoredStickers("saved").filter((s) => s.id !== cleanId);
  writeStoredStickers("saved", nextSaved);

  const nextRecent = readStoredStickers("recent").filter((s) => s.id !== cleanId);
  writeStoredStickers("recent", nextRecent);
}

function renderStickerTileHtml(s, { showDelete = false } = {}) {
  const visual = s.url
    ? `<img src="${escapeHtml(s.url)}" alt="${escapeHtml(s.label || "Sticker")}" style="width:48px;height:48px;object-fit:contain;border-radius:8px;" />`
    : `<span style="font-size:30px;line-height:1;">${escapeHtml(s.emoji || "✨")}</span>`;

  const deleteBtnHtml = showDelete
    ? `<button
        type="button"
        class="vz-sticker-delete-btn"
        data-sticker-id="${escapeHtml(s.id)}"
        aria-label="Delete saved sticker"
        title="Delete"
        style="position:absolute;top:2px;right:2px;width:20px;height:20px;border-radius:999px;border:0;background:rgba(22,24,35,0.78);color:#ffffff;font-size:12px;font-weight:700;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;z-index:2;"
      >×</button>`
    : "";

  return `
    <div style="position:relative;display:flex;align-items:stretch;min-height:64px;">
      <button
        type="button"
        class="vz-sticker-btn"
        data-sticker-id="${escapeHtml(s.id)}"
        data-sticker-emoji="${escapeHtml(s.emoji || "")}"
        data-sticker-url="${escapeHtml(s.url || "")}"
        data-sticker-label="${escapeHtml(s.label || "Sticker")}"
        style="flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;padding:6px 4px;border-radius:10px;border:0;background:transparent;cursor:pointer;min-height:64px;"
      >
        ${visual}
      </button>
      ${deleteBtnHtml}
    </div>
  `;
}

function renderStickerDrawerBody(tab = "all") {
  const recents = readStoredStickers("recent");
  const saved = readStoredStickers("saved");

  if (tab === "recents") {
    return recents.length
      ? `<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;">${recents.map((s) => renderStickerTileHtml(s)).join("")}</div>`
      : `<div style="font-size:12px;color:#73767d;text-align:center;padding:18px 8px;">No recently used stickers yet.</div>`;
  }

  if (tab === "saved") {
    return `
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;">
        <button
          type="button"
          class="vz-sticker-add-btn"
          aria-label="Create custom sticker"
          style="position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:8px 4px;border-radius:10px;border:0;background:#f1f2f4;color:#161823;cursor:pointer;min-height:68px;"
        >
          <span style="position:absolute;top:0;left:0;background:#161823;color:#ffffff;font-size:9px;font-weight:700;padding:2px 5px;border-radius:8px 0 6px 0;">New</span>
          <span style="font-size:24px;font-weight:500;line-height:1;">+</span>
        </button>
        ${saved.map((s) => renderStickerTileHtml(s, { showDelete: true })).join("")}
      </div>
    `;
  }

  return `
    <div style="margin-bottom:10px;">
      <div style="font-size:12px;font-weight:600;color:#73767d;margin:0 0 6px 2px;">Recently used</div>
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;">
        ${
          recents.length
            ? recents.slice(0, 4).map((s) => renderStickerTileHtml(s)).join("")
            : `<div style="height:64px;border-radius:10px;background:#f4f5f7;"></div><div style="height:64px;border-radius:10px;background:#f4f5f7;"></div>`
        }
      </div>
    </div>
    <div style="margin-bottom:10px;">
      <div style="font-size:12px;font-weight:600;color:#73767d;margin:0 0 6px 2px;">Saved</div>
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;">
        <button
          type="button"
          class="vz-sticker-add-btn"
          aria-label="Create custom sticker"
          style="position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:8px 4px;border-radius:10px;border:0;background:#f1f2f4;color:#161823;cursor:pointer;min-height:68px;"
        >
          <span style="position:absolute;top:0;left:0;background:#161823;color:#ffffff;font-size:9px;font-weight:700;padding:2px 5px;border-radius:8px 0 6px 0;">New</span>
          <span style="font-size:24px;font-weight:500;line-height:1;">+</span>
        </button>
        ${saved.slice(0, 3).map((s) => renderStickerTileHtml(s, { showDelete: true })).join("")}
      </div>
    </div>
    <div>
      <div style="font-size:12px;font-weight:600;color:#73767d;margin:0 0 6px 2px;">Stickers</div>
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;">
        ${COMMENT_STICKERS.map((s) => renderStickerTileHtml(s)).join("")}
      </div>
    </div>
  `;
}

function setStickerDrawerTab(panel, tab = "all", { skipHydrate = false } = {}) {
  const drawer = /** @type {HTMLElement | null} */ (panel?.querySelector(".vz-sticker-drawer"));
  if (!drawer) return;
  drawer.setAttribute("data-active-tab", tab);

  drawer.querySelectorAll(".vz-sticker-tab-btn").forEach((btn) => {
    const active = btn.getAttribute("data-sticker-tab") === tab;
    btn.classList.toggle("is-active", active);
    if (btn instanceof HTMLElement) {
      btn.style.background = active ? "#f1f2f4" : "transparent";
      btn.style.color = active ? "#161823" : "#73767d";
    }
  });

  const body = drawer.querySelector(".vz-sticker-drawer-body");
  if (body) body.innerHTML = renderStickerDrawerBody(tab);

  if (!skipHydrate && (tab === "saved" || tab === "all")) {
    void hydrateSavedStickers(panel);
  }
}

function findActiveVideoSourceUrl(panel, itemId) {
  const reelCard = findReelCardById(itemId);
  const videoEl = /** @type {HTMLVideoElement | null} */ (
    reelCard?.querySelector("video") ||
      document.querySelector(".vz-active-reel-docked video") ||
      document.querySelector("video")
  );
  const src =
    videoEl?.currentSrc ||
    videoEl?.src ||
    panel?.getAttribute("data-video-url") ||
    "";
  return { url: src, videoEl };
}

function revokeDraftUrl(url) {
  if (typeof url === "string" && url.startsWith("blob:")) {
    try {
      URL.revokeObjectURL(url);
    } catch (_) {}
  }
}

function closeCreateStickerSheet() {
  if (createStickerDraft) {
    revokeDraftUrl(createStickerDraft.objectUrl);
    revokeDraftUrl(createStickerDraft.videoObjectUrl);
  }
  createStickerDraft = null;
  document.getElementById("vz-create-sticker-sheet")?.remove();
}

function renderCropPreview(sheet) {
  if (!createStickerDraft) return;
  const canvas = /** @type {HTMLCanvasElement | null} */ (sheet.querySelector("#vz-sticker-crop-canvas"));
  const img = /** @type {HTMLImageElement | null} */ (sheet.querySelector("#vz-sticker-source-img"));
  if (!canvas || !img || !img.complete || !img.naturalWidth) return;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const size = 220;
  canvas.width = size;
  canvas.height = size;
  ctx.clearRect(0, 0, size, size);

  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const minSide = Math.min(iw, ih);
  const cropSide = Math.max(40, Math.round(minSide * (createStickerDraft.cropSize || 1)));

  const maxX = Math.max(0, iw - cropSide);
  const maxY = Math.max(0, ih - cropSide);
  const sx = Math.round(maxX * ((createStickerDraft.offsetX + 100) / 200));
  const sy = Math.round(maxY * ((createStickerDraft.offsetY + 100) / 200));

  ctx.drawImage(img, sx, sy, cropSide, cropSide, 0, 0, size, size);
}

async function exportCroppedStickerFile() {
  const sheet = document.getElementById("vz-create-sticker-sheet");
  const canvas = /** @type {HTMLCanvasElement | null} */ (sheet?.querySelector("#vz-sticker-crop-canvas"));
  if (!canvas || !createStickerDraft) return null;

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png", 0.92));
  if (!blob) return null;

  const label = (createStickerDraft.label || "Sticker").trim() || "Sticker";
  const safeName = label.toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "sticker";
  return new File([blob], `${safeName}.png`, { type: "image/png" });
}

function openCreateStickerSheet(panel) {
  if (!panel) return;
  closeCreateStickerSheet();

  const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
  const itemId = resolveItemId(panel, null);
  const videoInfo = findActiveVideoSourceUrl(panel, itemId);

  createStickerDraft = {
    panel,
    kind,
    itemId,
    sourceUrl: "",
    objectUrl: "",
    videoObjectUrl: "",
    cropSize: 1,
    offsetX: 0,
    offsetY: 0,
    label: "Sticker",
    videoUrl: videoInfo.url,
    trimStartSec: 0,
    trimEndSec: 5,
    durationSec: 5
  };

  const backdrop = document.createElement("div");
  backdrop.id = "vz-create-sticker-sheet";
  backdrop.style.cssText =
    "position:fixed;inset:0;z-index:100002;background:rgba(15,23,42,0.55);display:flex;align-items:flex-end;";

  backdrop.innerHTML = `
    <div style="width:100%;background:#ffffff;color:#161823;border-radius:18px 18px 0 0;padding:14px 16px 22px;display:flex;flex-direction:column;gap:12px;max-height:88dvh;overflow-y:auto;">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <strong style="font-size:15px;">Create Sticker</strong>
        <button type="button" id="vz-create-sticker-close" style="border:0;background:#f1f2f4;color:#161823;width:30px;height:30px;border-radius:999px;font-weight:700;cursor:pointer;">✕</button>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" id="vz-sticker-pick-media" style="flex:1;min-width:140px;padding:10px 12px;border-radius:12px;border:1px solid #d1d5db;background:#f9fafb;color:#161823;font-size:13px;font-weight:600;cursor:pointer;">Photo or Video</button>
        <button type="button" id="vz-sticker-capture-frame" style="flex:1;min-width:140px;padding:10px 12px;border-radius:12px;border:1px solid #d1d5db;background:#f9fafb;color:#161823;font-size:13px;font-weight:600;cursor:pointer;" ${videoInfo.videoEl ? "" : "disabled"}>Capture Reel Frame</button>
      </div>

      <div id="vz-sticker-video-scrub" style="display:none;flex-direction:column;gap:8px;padding:10px;border-radius:12px;background:#f9fafb;border:1px solid #e5e7eb;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <span style="font-size:12px;font-weight:700;color:#161823;">Trim clip (max 5s)</span>
          <span id="vz-sticker-video-time" style="font-size:11px;font-weight:600;color:#374151;font-variant-numeric:tabular-nums;">0:00 – 0:05</span>
        </div>

        <video id="vz-sticker-source-video" playsinline muted loop preload="metadata" style="width:100%;max-height:170px;border-radius:10px;background:#000;object-fit:contain;"></video>

        <!-- WhatsApp-style sliding trim track -->
        <div id="vz-trim-track" style="position:relative;height:38px;border-radius:8px;background:#e5e7eb;overflow:hidden;touch-action:none;user-select:none;">
          <div id="vz-trim-window" style="position:absolute;top:0;bottom:0;left:0%;width:100%;background:rgba(250,204,21,0.28);border:2px solid #161823;border-radius:8px;box-sizing:border-box;cursor:grab;">
            <div id="vz-trim-handle-start" style="position:absolute;left:-2px;top:0;bottom:0;width:12px;background:#161823;border-radius:6px 0 0 6px;cursor:ew-resize;"></div>
            <div id="vz-trim-handle-end" style="position:absolute;right:-2px;top:0;bottom:0;width:12px;background:#161823;border-radius:0 6px 6px 0;cursor:ew-resize;"></div>
          </div>
          <div id="vz-trim-playhead" style="position:absolute;top:0;bottom:0;left:0%;width:2px;background:#dc2626;pointer-events:none;"></div>
        </div>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <button type="button" id="vz-sticker-video-play" style="padding:6px 10px;border-radius:8px;border:1px solid #d1d5db;background:#fff;color:#161823;font-size:12px;font-weight:700;cursor:pointer;">Play / Pause</button>
          <button type="button" id="vz-sticker-use-video-frame" style="padding:6px 12px;border-radius:8px;border:0;background:#161823;color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;white-space:nowrap;">Use Frame Here</button>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:10px;border-radius:14px;background:#f4f5f7;">
        <canvas id="vz-sticker-crop-canvas" width="220" height="220" style="width:220px;height:220px;border-radius:14px;background:#ffffff;border:1px solid #e5e7eb;"></canvas>
        <img id="vz-sticker-source-img" alt="" style="display:none;" />
        <div id="vz-sticker-crop-empty" style="font-size:12px;color:#73767d;">Pick a photo or video, or capture a frame from the reel.</div>
      </div>

      <div id="vz-sticker-crop-controls" style="display:none;flex-direction:column;gap:8px;">
        <label style="display:flex;align-items:center;gap:10px;font-size:12px;color:#374151;">
          <span style="width:52px;font-weight:600;">Zoom</span>
          <input id="vz-sticker-zoom" type="range" min="35" max="100" value="100" style="flex:1;" />
        </label>
        <label style="display:flex;align-items:center;gap:10px;font-size:12px;color:#374151;">
          <span style="width:52px;font-weight:600;">Pan X</span>
          <input id="vz-sticker-pan-x" type="range" min="-100" max="100" value="0" style="flex:1;" />
        </label>
        <label style="display:flex;align-items:center;gap:10px;font-size:12px;color:#374151;">
          <span style="width:52px;font-weight:600;">Pan Y</span>
          <input id="vz-sticker-pan-y" type="range" min="-100" max="100" value="0" style="flex:1;" />
        </label>
        <input id="vz-sticker-label-input" type="text" maxlength="20" placeholder="Sticker label (optional)" style="padding:9px 12px;border-radius:10px;border:1px solid #d1d5db;font-size:13px;" />
      </div>

      <div id="vz-sticker-create-status" style="font-size:12px;color:#991b1b;min-height:16px;"></div>

      <div style="display:flex;gap:8px;">
        <button type="button" id="vz-sticker-use-only" disabled style="flex:1;padding:11px 12px;border-radius:12px;border:0;background:#fef08a;color:#161823;font-size:13px;font-weight:700;cursor:pointer;">Use in Comment</button>
        <button type="button" id="vz-sticker-save-use" disabled style="flex:1;padding:11px 12px;border-radius:12px;border:0;background:#161823;color:#ffffff;font-size:13px;font-weight:700;cursor:pointer;">Save &amp; Use</button>
      </div>
    </div>
  `;

  const statusEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-sticker-create-status"));
  const imgEl = /** @type {HTMLImageElement} */ (backdrop.querySelector("#vz-sticker-source-img"));
  const emptyEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-sticker-crop-empty"));
  const controlsEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-sticker-crop-controls"));
  const videoScrubEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-sticker-video-scrub"));
  const videoEl = /** @type {HTMLVideoElement} */ (backdrop.querySelector("#vz-sticker-source-video"));
  const videoTimeEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-sticker-video-time"));
  const useVideoFrameBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-sticker-use-video-frame"));
  const useBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-sticker-use-only"));
  const saveBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-sticker-save-use"));

  const formatDuration = (sec) => {
    const s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, "0")}`;
  };

  const loadSourceIntoCropper = (src, label = "Sticker") => {
    if (!createStickerDraft) return;
    createStickerDraft.cropSize = 1;
    createStickerDraft.offsetX = 0;
    createStickerDraft.offsetY = 0;
    createStickerDraft.label = label;
    const labelInput = /** @type {HTMLInputElement | null} */ (backdrop.querySelector("#vz-sticker-label-input"));
    if (labelInput) labelInput.value = label;
    const zoomInput = /** @type {HTMLInputElement | null} */ (backdrop.querySelector("#vz-sticker-zoom"));
    if (zoomInput) zoomInput.value = "100";
    const pxInput = /** @type {HTMLInputElement | null} */ (backdrop.querySelector("#vz-sticker-pan-x"));
    if (pxInput) pxInput.value = "0";
    const pyInput = /** @type {HTMLInputElement | null} */ (backdrop.querySelector("#vz-sticker-pan-y"));
    if (pyInput) pyInput.value = "0";

    imgEl.onload = () => {
      emptyEl.style.display = "none";
      controlsEl.style.display = "flex";
      useBtn.disabled = false;
      saveBtn.disabled = false;
      statusEl.textContent = "";
      renderCropPreview(backdrop);
    };
    imgEl.onerror = () => {
      statusEl.textContent = "Could not load image for cropping.";
    };
    imgEl.src = src;
  };

  const captureVideoElementFrame = (srcVideo, label = "Frame") => {
    if (!srcVideo || !srcVideo.videoWidth || !srcVideo.videoHeight) {
      statusEl.textContent = "Video frame not ready yet.";
      return;
    }
    try {
      const cap = document.createElement("canvas");
      cap.width = srcVideo.videoWidth;
      cap.height = srcVideo.videoHeight;
      const ctx = cap.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(srcVideo, 0, 0, cap.width, cap.height);
      const dataUrl = cap.toDataURL("image/png");
      loadSourceIntoCropper(dataUrl, label);
    } catch (_) {
      statusEl.textContent = "Cannot capture frame from this video due to CORS.";
    }
  };

  const MAX_TRIM_SEC = 5;
  const MIN_TRIM_SEC = 0.5;
  let videoDuration = 0;
  let trimStart = 0;
  let trimEnd = 5;

  const trimTrack = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-trim-track"));
  const trimWindow = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-trim-window"));
  const trimPlayhead = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-trim-playhead"));
  const playBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-sticker-video-play"));

  const syncTrimUI = () => {
    if (!videoDuration) return;
    const leftPct = (trimStart / videoDuration) * 100;
    const widthPct = ((trimEnd - trimStart) / videoDuration) * 100;
    trimWindow.style.left = `${leftPct}%`;
    trimWindow.style.width = `${Math.max(4, widthPct)}%`;
    const dur = Math.max(0.1, trimEnd - trimStart).toFixed(1);
    videoTimeEl.textContent = `${formatDuration(trimStart)} – ${formatDuration(trimEnd)} (${dur}s)`;

    if (createStickerDraft) {
      createStickerDraft.trimStartSec = Number(trimStart.toFixed(2));
      createStickerDraft.trimEndSec = Number(trimEnd.toFixed(2));
      createStickerDraft.durationSec = Number((trimEnd - trimStart).toFixed(2));
    }
  };

  videoEl.addEventListener("loadedmetadata", () => {
    videoDuration = Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : 0;
    trimStart = 0;
    trimEnd = Math.min(videoDuration || MAX_TRIM_SEC, MAX_TRIM_SEC);
    syncTrimUI();
    try {
      videoEl.currentTime = trimStart;
      void videoEl.play().catch(() => {});
    } catch (_) {}
  });

  videoEl.addEventListener("timeupdate", () => {
    if (!videoDuration) return;
    if (videoEl.currentTime >= trimEnd || videoEl.currentTime < trimStart) {
      videoEl.currentTime = trimStart;
    }
    const pct = Math.max(0, Math.min(100, (videoEl.currentTime / videoDuration) * 100));
    trimPlayhead.style.left = `${pct}%`;
  });

  playBtn.addEventListener("click", () => {
    if (videoEl.paused) {
      if (videoEl.currentTime < trimStart || videoEl.currentTime >= trimEnd) {
        videoEl.currentTime = trimStart;
      }
      void videoEl.play().catch(() => {});
    } else {
      videoEl.pause();
    }
  });

  let dragMode = ""; // "move" | "start" | "end"
  let dragOriginX = 0;
  let dragOriginStart = 0;
  let dragOriginEnd = 0;

  trimTrack.addEventListener("pointerdown", (e) => {
    if (!videoDuration) return;
    const target = /** @type {HTMLElement} */ (e.target);
    if (target.id === "vz-trim-handle-start") dragMode = "start";
    else if (target.id === "vz-trim-handle-end") dragMode = "end";
    else dragMode = "move";

    dragOriginX = e.clientX;
    dragOriginStart = trimStart;
    dragOriginEnd = trimEnd;
    trimTrack.setPointerCapture?.(e.pointerId);
  });

  trimTrack.addEventListener("pointermove", (e) => {
    if (!dragMode || !videoDuration) return;
    const rect = trimTrack.getBoundingClientRect();
    if (!rect.width) return;
    const deltaSec = ((e.clientX - dragOriginX) / rect.width) * videoDuration;

    if (dragMode === "move") {
      const span = dragOriginEnd - dragOriginStart;
      trimStart = Math.max(0, Math.min(videoDuration - span, dragOriginStart + deltaSec));
      trimEnd = trimStart + span;
    } else if (dragMode === "start") {
      const maxStart = dragOriginEnd - MIN_TRIM_SEC;
      const minStart = Math.max(0, dragOriginEnd - MAX_TRIM_SEC);
      trimStart = Math.max(minStart, Math.min(maxStart, dragOriginStart + deltaSec));
    } else if (dragMode === "end") {
      const minEnd = dragOriginStart + MIN_TRIM_SEC;
      const maxEnd = Math.min(videoDuration, dragOriginStart + MAX_TRIM_SEC);
      trimEnd = Math.max(minEnd, Math.min(maxEnd, dragOriginEnd + deltaSec));
    }

    syncTrimUI();
    try {
      videoEl.currentTime = dragMode === "end" ? Math.max(trimStart, trimEnd - 0.15) : trimStart;
    } catch (_) {}
  });

  const stopDrag = () => {
    dragMode = "";
  };
  trimTrack.addEventListener("pointerup", stopDrag);
  trimTrack.addEventListener("pointercancel", stopDrag);

  useVideoFrameBtn.addEventListener("click", () => {
    captureVideoElementFrame(videoEl, createStickerDraft?.label || "Frame");
  });

  backdrop.querySelector("#vz-create-sticker-close")?.addEventListener("click", closeCreateStickerSheet);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeCreateStickerSheet();
  });

  backdrop.querySelector("#vz-sticker-pick-media")?.addEventListener("click", () => {
    const stickerInput = /** @type {HTMLInputElement | null} */ (panel.querySelector(".vz-custom-sticker-input"));
    stickerInput?.click();
  });

  backdrop.querySelector("#vz-sticker-capture-frame")?.addEventListener("click", () => {
    const { videoEl: reelVideo } = findActiveVideoSourceUrl(panel, itemId);
    captureVideoElementFrame(reelVideo, "Frame");
  });

  const syncSliders = () => {
    if (!createStickerDraft) return;
    const zoom = Number((/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-sticker-zoom")))?.value || 100);
    const px = Number((/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-sticker-pan-x")))?.value || 0);
    const py = Number((/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-sticker-pan-y")))?.value || 0);
    const lbl = String((/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-sticker-label-input")))?.value || "Sticker").trim();
    createStickerDraft.cropSize = Math.max(0.35, Math.min(1, zoom / 100));
    createStickerDraft.offsetX = Math.max(-100, Math.min(100, px));
    createStickerDraft.offsetY = Math.max(-100, Math.min(100, py));
    createStickerDraft.label = lbl || "Sticker";
    renderCropPreview(backdrop);
  };

  backdrop.querySelector("#vz-sticker-zoom")?.addEventListener("input", syncSliders);
  backdrop.querySelector("#vz-sticker-pan-x")?.addEventListener("input", syncSliders);
  backdrop.querySelector("#vz-sticker-pan-y")?.addEventListener("input", syncSliders);
  backdrop.querySelector("#vz-sticker-label-input")?.addEventListener("input", syncSliders);

  const finalizeSticker = async ({ saveToPack }) => {
    if (!createStickerDraft) return;
    useBtn.disabled = true;
    saveBtn.disabled = true;
    statusEl.textContent = saveToPack ? "Saving sticker..." : "Attaching...";

    try {
      const file = await exportCroppedStickerFile();
      if (!file) throw new Error("Could not export sticker.");

      const key = `${kind}:${itemId}`;
      const actor = resolveActorProfile(latestCommentBinding.options?.currentUser);
      const base = apiBase();
      const label = createStickerDraft.label || "Sticker";
      const localPreviewUrl = URL.createObjectURL(file);

      let finalUrl = "";
      let finalId = `vz-custom-${Date.now()}`;

      if (saveToPack && base) {
        const uploaded = await prepareImageForUpload(file);
        const persisted = await uploadStickerFileToBackend(uploaded, {
          label,
          source: "create_sheet"
        });
        const r2Url =
          persisted?.url ||
          (await uploadMediaToR2(base, uploaded, {
            kind,
            itemId,
            scope: "sticker",
            authorUid: actor.uid
          }));

        if (r2Url) {
          finalUrl = r2Url;
          finalId = persisted?.id || finalId;
          const savedSticker = { id: finalId, label: persisted?.label || label, emoji: "", url: r2Url };
          addSavedSticker(savedSticker);
          recordRecentSticker(savedSticker);
          stickerHydrationState.set(getViewerUid() || "guest", { loaded: true, inflight: null });
        } else {
          statusEl.textContent = "Cloud save failed — attaching for this comment only.";
        }
      }

      setPendingAttachment(key, {
        type: "sticker",
        stickerId: finalId,
        emoji: "",
        stickerUrl: finalUrl || localPreviewUrl,
        previewUrl: finalUrl || localPreviewUrl,
        name: label
      });

      const drawer = /** @type {HTMLElement | null} */ (panel.querySelector(".vz-sticker-drawer"));
      if (drawer?.style.display === "block") {
        setStickerDrawerTab(panel, drawer.getAttribute("data-active-tab") || "all", {
          skipHydrate: true
        });
      }

      closeCreateStickerSheet();
      focusComposerAndOpenKeyboard(panel);
    } catch (err) {
      useBtn.disabled = false;
      saveBtn.disabled = false;
      statusEl.textContent = err instanceof Error && err.message ? err.message : "Failed to create sticker.";
    }
  };

  useBtn.addEventListener("click", () => void finalizeSticker({ saveToPack: false }));
  saveBtn.addEventListener("click", () => void finalizeSticker({ saveToPack: true }));

  document.body.appendChild(backdrop);

  /** @type {any} */ (backdrop)._loadCropFile = (file) => {
    if (!createStickerDraft) return;
    const baseName = (file.name || "Sticker").replace(/\.[^.]+$/, "").slice(0, 14) || "Sticker";
    createStickerDraft.label = baseName;

    if (file.type && file.type.startsWith("video/")) {
      revokeDraftUrl(createStickerDraft.videoObjectUrl);
      const vidUrl = URL.createObjectURL(file);
      createStickerDraft.videoObjectUrl = vidUrl;
      videoScrubEl.style.display = "flex";
      emptyEl.style.display = "none";
      statusEl.textContent = "Loading video frame...";
      videoEl.src = vidUrl;
      videoEl.load();
      return;
    }

    videoScrubEl.style.display = "none";
    revokeDraftUrl(createStickerDraft.objectUrl);
    const objUrl = URL.createObjectURL(file);
    createStickerDraft.objectUrl = objUrl;
    loadSourceIntoCropper(objUrl, baseName);
  };
}

function resolveComposerPlaceholder(ownerUid, fallbackUser) {
  const actor = resolveActorProfile(fallbackUser);
  const cleanOwnerUid = String(ownerUid || "").trim();
  const isOwner = Boolean(cleanOwnerUid && actor.uid && cleanOwnerUid === actor.uid);
  return isOwner ? `Add another comment as ${actor.name}...` : "Add comment...";
}

function formatRelativeTime(createdAt) {
  if (!createdAt) return "now";
  const ts = typeof createdAt === "number" ? createdAt : Date.parse(String(createdAt));
  if (!Number.isFinite(ts)) return "now";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d`;
  const diffWk = Math.floor(diffDay / 7);
  return `${diffWk}w`;
}

function commentMatchesUser(comment, uid, previousName = "") {
  if (!comment || typeof comment !== "object") return false;
  const commentUid = String(
    comment.authorUid || comment.userId || comment.uid || comment.ownerUid || ""
  ).trim();
  if (uid && commentUid) return commentUid === uid;
  if (previousName) {
    const currentAuthor = String(comment.authorName || comment.author || "").trim();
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
    detail.uid || detail.userId || profileObj?.uid || profileObj?.id || session?.uid || ""
  ).trim();

  const nextName = String(
    detail.name || detail.displayName || profileObj?.name || session?.name || ""
  ).trim();

  const previousName = String(detail.previousName || "").trim();
  const versionTag = detail.updatedAt || detail.v || profileObj?.avatarUpdatedAt || Date.now();

  const rawAvatar =
    detail.avatar ||
    detail.avatarUrl ||
    detail.photoURL ||
    profileObj?.avatar ||
    profileObj?.avatarUrl ||
    session?.avatar ||
    "";

  const resolvedAvatar = resolveCommentAvatarUrl({ avatarUrl: rawAvatar });
  const nextAvatar = resolvedAvatar ? withAvatarCacheBust(resolvedAvatar, versionTag) : "";

  if (!uid && !previousName) return;

  for (const [key, entry] of commentCache.entries()) {
    if (!entry || !Array.isArray(entry.comments)) continue;

    let changed = false;
    const updatedComments = entry.comments.map((comment) => {
      if (!commentMatchesUser(comment, uid, previousName)) return comment;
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
    commentCache.set(key, { ...entry, comments: updatedComments });

    const [kind, ...idParts] = key.split(":");
    const id = idParts.join(":");
    const panel = findCommentPanel(document.body, kind, id);
    const list = panel?.querySelector(".comments-list");
    const ownerUid = panel?.getAttribute("data-owner-uid") || "";

    if (list) {
      list.innerHTML = renderCommentRowsHtml(updatedComments, { ownerUid });
    }
  }
}

function resolveInitials(author) {
  const parts = String(author || "Member").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "M";
  return parts.slice(0, 2).map((part) => part[0].toUpperCase()).join("");
}

function findCommentPanel(rootEl, kind, id) {
  if (!id) return null;
  const cleanKind = kind === "post" ? "post" : "video";
  const cleanId = String(id);
  const direct = document.getElementById(`home-comments-${cleanKind}-${cleanId}`);
  if (direct) return direct;

  const selector =
    `.vz-comments-backdrop[data-kind="${escapeAttrSelector(cleanKind)}"]` +
    `[data-id="${escapeAttrSelector(cleanId)}"]`;

  return rootEl?.querySelector?.(selector) || document.querySelector(selector) || null;
}

function resolveItemId(panel, button) {
  const fromBtn = String(button?.getAttribute("data-id") || "").trim();
  if (fromBtn) return fromBtn;

  const fromPanel = String(panel?.getAttribute("data-id") || "").trim();
  if (fromPanel) return fromPanel;

  const domId = String(panel?.id || "").trim();
  const match = domId.match(/^home-comments-(?:post|video)-(.+)$/);
  if (match?.[1]) return match[1].trim();

  const docked = document.querySelector(".vz-active-reel-docked");
  return String(docked?.getAttribute("data-id") || "").trim();
}

function setPendingAttachment(key, nextAttachment) {
  const prev = pendingAttachments.get(key);
  if (prev?.previewUrl?.startsWith("blob:") && prev.previewUrl !== nextAttachment?.previewUrl) {
    try {
      URL.revokeObjectURL(prev.previewUrl);
    } catch (_) {}
  }
  if (nextAttachment) {
    pendingAttachments.set(key, nextAttachment);
  } else {
    pendingAttachments.delete(key);
  }
}

function syncAttachmentPreview(panel) {
  if (!panel) return;
  const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
  const id = resolveItemId(panel, null);
  const key = `${kind}:${id}`;
  const attachment = pendingAttachments.get(key);
  const composer = panel.querySelector(".vz-comments-composer");
  if (!composer) return;

  let strip = composer.querySelector(".vz-attachment-preview");
  if (!attachment) {
    strip?.remove();
    return;
  }

  if (!strip) {
    strip = document.createElement("div");
    strip.className = "vz-attachment-preview";
    strip.style.cssText =
      "display:flex;align-items:center;gap:10px;padding:6px 10px;margin-bottom:6px;border-radius:12px;background:#f4f5f7;";
    composer.prepend(strip);
  }

  const previewSrc = resolveMediaUrl(attachment.previewUrl || "", { allowBlob: true });
  const stickerSrc = resolveMediaUrl(attachment.stickerUrl || "", { allowBlob: true });

  const thumbHtml =
    attachment.type === "sticker"
      ? stickerSrc
        ? `<img src="${escapeHtml(stickerSrc)}" alt="${escapeHtml(attachment.name || "Sticker")}" style="width:44px;height:44px;object-fit:contain;border-radius:8px;" />`
        : `<span style="width:44px;height:44px;display:flex;align-items:center;justify-content:center;font-size:30px;background:#ffffff;border-radius:8px;">${escapeHtml(attachment.emoji || "✨")}</span>`
      : `<img src="${escapeHtml(previewSrc)}" alt="${escapeHtml(attachment.name || "Image")}" style="width:52px;height:52px;object-fit:cover;border-radius:8px;" />`;

  strip.innerHTML = `
    ${thumbHtml}
    <div style="flex:1;min-width:0;">
      <div style="font-size:12px;font-weight:700;color:#161823;">${attachment.type === "sticker" ? "Sticker attached" : "Image attached"}</div>
      <div style="font-size:11px;color:#73767d;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(attachment.name || "")}</div>
    </div>
    <button type="button" class="vz-attachment-clear" aria-label="Remove attachment" style="border:0;background:#e5e7eb;color:#161823;width:26px;height:26px;border-radius:999px;font-weight:700;cursor:pointer;">✕</button>
  `;
}

function focusComposerAndOpenKeyboard(panel) {
  if (!panel) return;
  toggleStickerDrawer(panel, false);
  syncAttachmentPreview(panel);
  syncSendButtonState(panel);
  applyDockMetricsImmediately(panel);

  const input = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));
  if (!input) return;

  const focusNow = () => {
    try {
      input.focus({ preventScroll: true });
    } catch (_) {
      input.focus();
    }
    try {
      input.scrollIntoView({ block: "nearest" });
    } catch (_) {}
  };

  requestAnimationFrame(focusNow);
  setTimeout(focusNow, 60);
  setTimeout(focusNow, 180);
}

async function prepareImageForUpload(file) {
  if (!file || file.type === "image/gif") return file;
  if (file.size <= COMPRESS_IMAGE_THRESHOLD_BYTES) return file;
  if (typeof document === "undefined" || typeof createImageBitmap !== "function") {
    return file;
  }

  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = bitmap;
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(width, height));
    const targetW = Math.max(1, Math.round(width * scale));
    const targetH = Math.max(1, Math.round(height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close?.();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close?.();

    const compressedBlob = await new Promise((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.84)
    );
    if (!compressedBlob || compressedBlob.size >= file.size) return file;

    const nextName = (file.name || "comment-image").replace(/\.[^.]+$/, "") + ".jpg";
    return new File([compressedBlob], nextName, { type: "image/jpeg" });
  } catch (_) {
    return file;
  }
}

async function uploadMediaToR2(base, file, { kind, itemId, scope = "comment", authorUid = "" }) {
  const endpoints = [
    `${base}/comments/upload`,
    `${base}/upload/comment`,
    `${base}/upload`
  ];

  for (const endpoint of endpoints) {
    try {
      const fd = new FormData();
      fd.append("kind", kind);
      fd.append("itemId", itemId);
      fd.append("item_id", itemId);
      fd.append("scope", scope);
      if (authorUid) {
        fd.append("authorUid", authorUid);
        fd.append("uid", authorUid);
      }
      fd.append("file", file, file.name || `${scope}.jpg`);
      fd.append("image", file, file.name || `${scope}.jpg`);

      const res = await fetch(endpoint, {
        method: "POST",
        headers: authHeaders({ json: false }),
        body: fd
      });
      if (!res.ok) continue;

      const data = await res.json().catch(() => null);
      const url = resolveMediaUrl(
        data?.url ||
          data?.mediaUrl ||
          data?.media_url ||
          data?.imageUrl ||
          data?.image_url ||
          data?.publicUrl ||
          data?.keyUrl ||
          ""
      );
      if (url) return url;
    } catch (_) {}
  }

  return "";
}

function toggleStickerDrawer(panel, forceOpen = null) {
  if (!panel) return;
  const drawer = /** @type {HTMLElement | null} */ (panel.querySelector(".vz-sticker-drawer"));
  if (!drawer) return;
  const nextOpen =
    typeof forceOpen === "boolean"
      ? forceOpen
      : drawer.style.display !== "block";
  if (nextOpen) {
    const activeTab = drawer.getAttribute("data-active-tab") || "all";
    setStickerDrawerTab(panel, activeTab);
  }
  drawer.style.display = nextOpen ? "block" : "none";
  panel.querySelector(".vz-sticker-toggle-btn")?.classList.toggle("is-active", nextOpen);
}

function openCommentImageLightbox(url, alt = "Comment image") {
  const safeUrl = resolveMediaUrl(url);
  if (!safeUrl) return;
  document.getElementById("vz-comment-lightbox")?.remove();

  const overlay = document.createElement("div");
  overlay.id = "vz-comment-lightbox";
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:100001;background:rgba(0,0,0,0.92);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;";
  overlay.innerHTML = `
    <button type="button" id="vz-comment-lightbox-close" style="align-self:flex-end;margin-bottom:10px;border:0;background:#ffffff;color:#161823;border-radius:999px;padding:8px 14px;font-weight:700;cursor:pointer;">Close</button>
    <img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(alt)}" style="max-width:100%;max-height:82dvh;object-fit:contain;border-radius:12px;" />
  `;

  const close = () => overlay.remove();
  overlay.addEventListener("click", (e) => {
    if (e.target === overlay || (e.target instanceof Element && e.target.closest("#vz-comment-lightbox-close"))) {
      close();
    }
  });
  document.body.appendChild(overlay);
}

function emitCommentsCountSync(kind, id, count, deletedCommentId = "") {
  const cleanKind = kind === "post" ? "post" : "video";
  const cleanId = String(id || "").trim();
  if (!cleanId) return;
  const nextCount = Math.max(0, Number(count || 0));

  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(
        new CustomEvent("vezlivo:engagement-updated", {
          detail: {
            kind: cleanKind,
            id: cleanId,
            commentsCount: nextCount,
            ...(deletedCommentId ? { deletedCommentId: String(deletedCommentId) } : {}),
            source: "comments"
          }
        })
      );
    } catch (_) {}
  }
}

async function notifyCommentLike({ kind, itemId, commentId, commentAuthorUid, liked }) {
  const base = apiBase();
  if (!base || !itemId || !commentId) return;

  try {
    await fetch(`${base}/comments/like`, {
      method: "POST",
      headers: authHeaders({ json: true }),
      body: JSON.stringify({
        kind,
        itemId,
        commentId,
        commentAuthorUid: commentAuthorUid || "",
        liked: Boolean(liked)
      })
    });
  } catch (error) {
    console.error("Vezlivo comment like notification error:", error);
  }
}

function removeCommentTree(comments = [], targetId) {
  const target = String(targetId || "").trim();
  if (!target) return { next: comments, removed: 0 };

  const toRemove = new Set([target]);
  let added = true;
  while (added) {
    added = false;
    for (const c of comments) {
      const id = String(c?.id || "");
      const parentId = String(c?.parentId ?? c?.parent_id ?? "");
      if (id && parentId && toRemove.has(parentId) && !toRemove.has(id)) {
        toRemove.add(id);
        added = true;
      }
    }
  }

  const next = comments.filter((c) => !toRemove.has(String(c?.id || "")));
  return { next, removed: comments.length - next.length };
}

async function deleteCommentById({ kind, itemId, commentId }) {
  const base = apiBase();
  if (!base || !itemId || !commentId) return;

  const deleteKey = `${kind}:${itemId}:${commentId}`;
  if (inflightDeletes.has(deleteKey)) return;
  inflightDeletes.add(deleteKey);

  try {
    const key = `${kind}:${itemId}`;
    const cached = commentCache.get(key);
    const prevComments = cached?.comments || [];
    const prevCount =
      typeof cached?.count === "number" ? cached.count : prevComments.length;

    const res = await fetch(`${base}/comments/${encodeURIComponent(commentId)}`, {
      method: "DELETE",
      headers: authHeaders({ json: true }),
      body: JSON.stringify({ kind, itemId })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || "Could not delete comment");
    }

    const { next, removed } = removeCommentTree(prevComments, commentId);
    const nextCount =
      typeof data.count === "number"
        ? Math.max(0, data.count)
        : Math.max(0, prevCount - Math.max(1, removed));

    syncPanelAndBadge(kind, itemId, next, nextCount);
    emitCommentsCountSync(kind, itemId, nextCount, commentId);

    latestCommentBinding.mutateItem?.(kind, itemId, (item) => ({
      ...item,
      commentsCount: nextCount,
      commentsList: next
    }));
  } finally {
    inflightDeletes.delete(deleteKey);
  }
}

async function reportCommentById({ kind, itemId, commentId, reportedUid, reason }) {
  const base = apiBase();
  if (!base || !commentId) return;

  const res = await fetch(`${base}/comments/${encodeURIComponent(commentId)}/report`, {
    method: "POST",
    headers: authHeaders({ json: true }),
    body: JSON.stringify({ kind, itemId, reportedUid, reason })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.ok === false) {
    throw new Error(data.error || "Could not report comment");
  }
  return data;
}

function showComposerNotice(panel, message, { tone = "error" } = {}) {
  if (!panel || !message) return;
  const composer = panel.querySelector(".vz-comments-composer");
  if (!composer) return;
  let notice = composer.querySelector(".vz-comment-notice");
  if (!notice) {
    notice = document.createElement("div");
    notice.className = "vz-comment-notice";
    composer.prepend(notice);
  }
  if (notice instanceof HTMLElement) {
    notice.style.cssText =
      tone === "success"
        ? "font-size:12px;color:#166534;background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:6px 10px;margin-bottom:6px;"
        : "font-size:12px;color:#991b1b;background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:6px 10px;margin-bottom:6px;";
  }
  notice.textContent = message;
}

function clearComposerNotice(panel) {
  panel?.querySelector(".vz-comment-notice")?.remove();
}

function openCommentActionSheet(panel, rowEl) {
  if (!panel || !rowEl) return;
  document.getElementById("vz-comment-action-sheet")?.remove();

  const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
  const itemId = resolveItemId(panel, null);
  const ownerUid = String(panel.getAttribute("data-owner-uid") || "").trim();
  const commentId = String(rowEl.getAttribute("data-comment-id") || "").trim();
  const authorUid = String(rowEl.getAttribute("data-author-uid") || "").trim();
  const authorName =
    rowEl.querySelector(".vz-comment-user")?.textContent?.trim() || "Member";
  const commentText =
    rowEl.querySelector(".vz-comment-text")?.textContent?.trim() || "";

  const viewerUid = getViewerUid();
  const canDelete =
    Boolean(viewerUid) && (viewerUid === authorUid || viewerUid === ownerUid);
  const canReport = !viewerUid || (viewerUid !== authorUid && viewerUid !== ownerUid);

  const backdrop = document.createElement("div");
  backdrop.id = "vz-comment-action-sheet";
  backdrop.style.cssText =
    "position:fixed;inset:0;z-index:100000;background:rgba(15,23,42,0.45);display:flex;align-items:flex-end;";

  const sheet = document.createElement("div");
  sheet.style.cssText =
    "width:100%;background:#ffffff;color:#161823;border-radius:18px 18px 0 0;padding:14px 14px 20px;display:flex;flex-direction:column;gap:8px;box-shadow:0 -10px 30px rgba(0,0,0,0.18);";

  sheet.innerHTML = `
    <div style="width:38px;height:4px;border-radius:999px;background:#d1d5db;margin:0 auto 4px;"></div>
    <div style="font-size:12px;font-weight:600;color:#73767d;">${escapeHtml(authorName)}</div>
    <div style="font-size:14px;color:#161823;margin-bottom:6px;word-break:break-word;">${escapeHtml(commentText)}</div>
    <button type="button" data-act="reply" style="padding:12px 14px;border-radius:12px;background:#f4f5f7;color:#161823;border:0;text-align:left;font-weight:500;">Reply</button>
    <button type="button" data-act="copy" style="padding:12px 14px;border-radius:12px;background:#f4f5f7;color:#161823;border:0;text-align:left;font-weight:500;">Copy comment</button>
    ${
      canDelete
        ? `<button type="button" data-act="delete" style="padding:12px 14px;border-radius:12px;background:#fef2f2;color:#dc2626;border:1px solid #fecaca;text-align:left;font-weight:700;">Delete comment</button>`
        : ""
    }
    ${
      canReport
        ? `<button type="button" data-act="report" style="padding:12px 14px;border-radius:12px;background:#fffbeb;color:#b45309;border:1px solid #fde68a;text-align:left;font-weight:700;">Report comment</button>`
        : ""
    }
    <div data-report-box style="display:none;flex-direction:column;gap:8px;padding:10px;border-radius:12px;background:#f9fafb;border:1px solid #e5e7eb;">
      <div style="font-size:12px;font-weight:600;color:#374151;">Select report reason</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        <button type="button" data-reason="harassment" style="padding:6px 10px;border-radius:999px;background:#ffffff;color:#161823;border:1px solid #d1d5db;font-size:12px;">Harassment</button>
        <button type="button" data-reason="spam" style="padding:6px 10px;border-radius:999px;background:#ffffff;color:#161823;border:1px solid #d1d5db;font-size:12px;">Spam</button>
        <button type="button" data-reason="hate" style="padding:6px 10px;border-radius:999px;background:#ffffff;color:#161823;border:1px solid #d1d5db;font-size:12px;">Hate</button>
        <button type="button" data-reason="other" style="padding:6px 10px;border-radius:999px;background:#ffffff;color:#161823;border:1px solid #d1d5db;font-size:12px;">Other</button>
      </div>
    </div>
    <button type="button" data-act="cancel" style="padding:12px 14px;border-radius:12px;background:#e5e7eb;color:#161823;border:0;margin-top:4px;font-weight:600;">Cancel</button>
  `;

  const closeSheet = () => backdrop.remove();
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeSheet();
  });

  sheet.addEventListener("click", async (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target) return;

    const reasonBtn = /** @type {HTMLElement | null} */ (target.closest("[data-reason]"));
    if (reasonBtn) {
      const reason = String(reasonBtn.getAttribute("data-reason") || "other");
      sheet.querySelectorAll("[data-reason]").forEach((el) => el.setAttribute("disabled", "true"));
      try {
        const res = await reportCommentById({
          kind,
          itemId,
          commentId,
          reportedUid: authorUid,
          reason
        });
        showComposerNotice(
          panel,
          res?.duplicate
            ? "You already reported this comment."
            : res?.message || "Comment reported for moderation review.",
          { tone: "success" }
        );
        closeSheet();
      } catch (err) {
        sheet.querySelectorAll("[data-reason]").forEach((el) => el.removeAttribute("disabled"));
        showComposerNotice(panel, err?.message || "Failed to report comment.");
        closeSheet();
      }
      return;
    }

    const btn = /** @type {HTMLElement | null} */ (target.closest("[data-act]"));
    if (!btn) return;
    const act = btn.getAttribute("data-act");

    if (act === "cancel") {
      closeSheet();
      return;
    }

    if (act === "reply") {
      activeReplyTarget.set(`${kind}:${itemId}`, {
        id: commentId,
        authorName,
        authorUid
      });
      syncReplyBanner(panel);
      /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"))?.focus();
      closeSheet();
      return;
    }

    if (act === "copy") {
      try {
        await navigator.clipboard?.writeText(commentText);
      } catch (_) {}
      closeSheet();
      return;
    }

    if (act === "delete") {
      btn.setAttribute("disabled", "true");
      try {
        await deleteCommentById({ kind, itemId, commentId });
        closeSheet();
      } catch (err) {
        btn.removeAttribute("disabled");
        showComposerNotice(panel, err?.message || "Failed to delete comment.");
        closeSheet();
      }
      return;
    }

    if (act === "report") {
      const box = /** @type {HTMLElement | null} */ (sheet.querySelector("[data-report-box]"));
      if (box) {
        box.style.display = box.style.display === "flex" ? "none" : "flex";
      }
    }
  });

  backdrop.appendChild(sheet);
  const host = panel.querySelector(".vz-comments-sheet") || panel;
  host.appendChild(backdrop);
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

function renderCommentMediaHtml(comment) {
  const media = resolveCommentMedia(comment);
  if (!media) return "";

  if (media.kind === "sticker") {
    const saveBtnHtml = media.url
      ? `<button
          type="button"
          class="vz-save-sticker-btn"
          data-save-sticker-id="${escapeHtml(media.stickerId)}"
          data-save-sticker-url="${escapeHtml(media.url)}"
          data-save-sticker-label="${escapeHtml(media.label)}"
          data-save-sticker-emoji="${escapeHtml(media.emoji)}"
          style="margin-top:4px;border:1px solid #e5e7eb;background:#ffffff;color:#161823;border-radius:999px;padding:2px 8px;font-size:11px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;gap:4px;"
        >Save to stickers</button>`
      : "";

    if (media.url) {
      return `
        <div class="vz-comment-media vz-comment-media--sticker" style="margin-top:4px;">
          <img
            src="${escapeHtml(media.url)}"
            alt="${escapeHtml(media.label)}"
            loading="lazy"
            onerror="console.warn('Comment sticker failed:', this.src); this.style.display='none'; if (this.nextElementSibling) this.nextElementSibling.style.display='block';"
            style="width:88px;height:88px;object-fit:contain;border-radius:12px;display:block;"
          />
          <div style="display:none;font-size:11px;color:#73767d;padding:4px 6px;background:#f4f5f7;border-radius:8px;">
            Sticker failed to load
          </div>
          ${saveBtnHtml}
        </div>
      `;
    }
    return `
      <div class="vz-comment-media vz-comment-media--sticker" style="font-size:52px;line-height:1.1;padding:4px 0;">
        ${escapeHtml(media.emoji)}
      </div>
    `;
  }

  if (!media.url) {
    return `
      <div class="vz-comment-media vz-comment-media--image" style="margin-top:4px;">
        <div style="font-size:11px;color:#73767d;padding:6px 10px;background:#f4f5f7;border-radius:10px;max-width:240px;">
          Image attached (missing URL from server)
        </div>
      </div>
    `;
  }

  return `
    <div class="vz-comment-media vz-comment-media--image" style="margin-top:4px;">
      <img
        class="vz-comment-image"
        data-lightbox-url="${escapeHtml(media.url)}"
        src="${escapeHtml(media.url)}"
        alt="${escapeHtml(media.label)}"
        loading="lazy"
        onerror="console.warn('Comment image failed:', this.src); this.style.display='none'; if (this.nextElementSibling) this.nextElementSibling.style.display='block';"
        style="width:100%;max-width:240px;max-height:240px;border-radius:12px;object-fit:cover;display:block;border:1px solid rgba(22,24,35,0.1);cursor:zoom-in;"
      />
      <div style="display:none;font-size:11px;color:#73767d;padding:6px 10px;background:#f4f5f7;border-radius:10px;max-width:240px;">
        Image failed to load
      </div>
    </div>
  `;
}

function renderSingleCommentCard(comment, { ownerUid = "", isReply = false } = {}) {
  const commentId = String(comment.id || "");
  const author = String(comment.authorName || comment.author || "").trim() || "Member";
  const authorUid = String(comment.authorUid || comment.uid || "").trim();
  const isAuthor = Boolean(ownerUid && authorUid && ownerUid === authorUid);
  const timeLabel = formatRelativeTime(comment.createdAt);
  const avatarUrl = resolveCommentAvatarUrl(comment);
  const initials = resolveInitials(author);
  const reaction = commentReactions.get(commentId) || "";
  const mediaHtml = renderCommentMediaHtml(comment);

  const avatarHtml = avatarUrl
    ? `<img class="vz-comment-avatar-img" src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(author)}" loading="lazy" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><span class="vz-comment-avatar-fallback" style="display:none;" aria-hidden="true">${escapeHtml(initials)}</span>`
    : `<span class="vz-comment-avatar-fallback" aria-hidden="true">${escapeHtml(initials)}</span>`;

  return `
    <div
      class="vz-comment-row comment-item${isReply ? " vz-comment-row--reply" : ""}"
      data-comment-id="${escapeHtml(commentId)}"
      data-author-uid="${escapeHtml(authorUid)}"
    >
      <div class="vz-comment-avatar">${avatarHtml}</div>
      <div class="vz-comment-body">
        <div class="vz-comment-meta">
          <span class="vz-comment-user">${escapeHtml(author)}</span>
          <span class="vz-comment-time">· ${escapeHtml(timeLabel)}</span>
          ${isAuthor ? `<span class="vz-comment-author-badge">Author</span>` : ""}
        </div>
        ${mediaHtml}
        ${comment.text ? `<div class="vz-comment-text" style="margin-top:6px;">${escapeHtml(comment.text)}</div>` : ""}
        <div class="vz-comment-actions">
          <button
            type="button"
            class="vz-comment-reply-btn"
            data-comment-id="${escapeHtml(commentId)}"
            data-author="${escapeHtml(author)}"
            data-author-uid="${escapeHtml(authorUid)}"
          >Reply</button>
          <div class="vz-comment-votes">
            <button
              type="button"
              class="vz-vote-btn${reaction === "up" ? " is-active" : ""}"
              data-vote="up"
              data-comment-id="${escapeHtml(commentId)}"
              data-author-uid="${escapeHtml(authorUid)}"
              aria-label="Like comment"
            >${THUMB_UP_SVG}</button>
            <button
              type="button"
              class="vz-vote-btn${reaction === "down" ? " is-active" : ""}"
              data-vote="down"
              data-comment-id="${escapeHtml(commentId)}"
              data-author-uid="${escapeHtml(authorUid)}"
              aria-label="Dislike comment"
            >${THUMB_DOWN_SVG}</button>
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderCommentRowsHtml(comments = [], { ownerUid = "" } = {}) {
  const deduped = dedupeCommentsById(comments);
  if (!deduped.length) {
    return `<div class="vz-comments-empty post-meta">No comments yet.</div>`;
  }

  const topLevel = [];
  const repliesByParent = new Map();

  for (const comment of deduped) {
    const parentId = String(comment.parentId ?? comment.parent_id ?? "").trim();
    if (parentId) {
      const bucket = repliesByParent.get(parentId) || [];
      bucket.push(comment);
      repliesByParent.set(parentId, bucket);
    } else {
      topLevel.push(comment);
    }
  }

  return topLevel
    .map((comment) => {
      const commentId = String(comment.id || "");
      const replies = repliesByParent.get(commentId) || [];
      const isExpanded = expandedReplies.has(commentId);

      const repliesHtml = replies.length
        ? `
          <div class="vz-replies-wrap">
            <button
              type="button"
              class="vz-replies-toggle"
              data-parent-id="${escapeHtml(commentId)}"
              aria-expanded="${isExpanded ? "true" : "false"}"
            >
              ${isExpanded ? "▴ Hide" : "▾ View"} ${replies.length} ${replies.length === 1 ? "reply" : "replies"}
            </button>
            ${
              isExpanded
                ? `<div class="vz-replies-list">${replies
                    .map((r) => renderSingleCommentCard(r, { ownerUid, isReply: true }))
                    .join("")}</div>`
                : ""
            }
          </div>
        `
        : "";

      return `
        <div class="vz-comment-thread">
          ${renderSingleCommentCard(comment, { ownerUid, isReply: false })}
          ${repliesHtml}
        </div>
      `;
    })
    .join("");
}

function syncReplyBanner(panel) {
  if (!panel) return;
  const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
  const id = resolveItemId(panel, null);
  const ownerUid = String(panel.getAttribute("data-owner-uid") || "").trim();
  const key = `${kind}:${id}`;
  const target = activeReplyTarget.get(key);
  const composer = panel.querySelector(".vz-comments-composer");
  const input = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));

  if (!composer) return;
  let banner = composer.querySelector(".vz-reply-banner");

  if (!target) {
    banner?.remove();
    if (input) {
      input.placeholder = resolveComposerPlaceholder(
        ownerUid,
        latestCommentBinding.options?.currentUser
      );
    }
    return;
  }

  if (!banner) {
    banner = document.createElement("div");
    banner.className = "vz-reply-banner";
    composer.prepend(banner);
  }

  banner.innerHTML = `
    <span>Replying to <strong>${escapeHtml(target.authorName)}</strong></span>
    <button type="button" class="vz-reply-cancel" aria-label="Cancel reply">✕</button>
  `;

  if (input) {
    input.placeholder = `Reply to ${target.authorName}...`;
  }
}

function buildPanelMarkup({
  id,
  kind,
  ownerUid = "",
  comments = [],
  count = 0,
  isReel = false
}) {
  const actor = resolveActorProfile(latestCommentBinding.options?.currentUser);
  const placeholder = resolveComposerPlaceholder(
    ownerUid,
    latestCommentBinding.options?.currentUser
  );
  const initials = resolveInitials(actor.name);
  const avatarHtml = actor.avatar
    ? `<img src="${escapeHtml(actor.avatar)}" alt="${escapeHtml(actor.name)}" style="width:100%;height:100%;object-fit:cover;border-radius:999px;" onerror="this.style.display='none';this.nextElementSibling.style.display='flex';" /><span style="display:none;width:100%;height:100%;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:#161823;">${escapeHtml(initials)}</span>`
    : `<span style="display:flex;width:100%;height:100%;align-items:center;justify-content:center;font-size:13px;font-weight:700;color:#161823;">${escapeHtml(initials)}</span>`;

  const sheetClasses = isReel
    ? "vz-comments-sheet vz-comments-sheet--reel"
    : "vz-comments-sheet";
  const resolvedId = `home-comments-${kind}-${id}`;

  return `
    <div
      class="vz-comments-backdrop"
      id="${escapeHtml(resolvedId)}"
      data-kind="${escapeHtml(kind)}"
      data-id="${escapeHtml(id)}"
      data-owner-uid="${escapeHtml(ownerUid)}"
      aria-hidden="true"
    >
      <div class="${sheetClasses}" role="dialog" aria-label="Comments" style="background:#ffffff;color:#161823;">
        <div class="vz-comments-handle" aria-hidden="true"></div>

        <div class="vz-comments-header" style="background:#ffffff;color:#161823;border-bottom:1px solid #f1f2f4;">
          <strong class="comments-sheet-title">
            Comments ${formatCommentCount(count)}
          </strong>

          <button
            type="button"
            class="comment-close-btn"
            data-id="${escapeHtml(id)}"
            data-kind="${escapeHtml(kind)}"
            aria-label="Close comments"
          >
            ✕
          </button>
        </div>

        <div class="vz-comments-list comments-list" style="background:#ffffff;">
          ${renderCommentRowsHtml(comments, { ownerUid })}
        </div>

        <div class="vz-comments-composer" style="background:#ffffff;border-top:1px solid #f1f2f4;padding:8px 12px 10px;">
          <div class="vz-emoji-strip" aria-label="Quick emojis" style="display:flex;justify-content:space-between;align-items:center;padding:4px 2px 8px;">
            ${QUICK_EMOJIS.map(
              (emoji) => `<button type="button" class="vz-emoji-btn" data-emoji="${emoji}" style="border:0;background:transparent;font-size:26px;line-height:1;padding:2px 4px;cursor:pointer;">${emoji}</button>`
            ).join("")}
          </div>

          <div class="vz-composer-main" style="display:flex;align-items:flex-start;gap:10px;">
            <div
              class="vz-composer-avatar"
              aria-hidden="true"
              style="width:38px;height:38px;border-radius:999px;overflow:hidden;background:#f1f2f4;flex-shrink:0;margin-top:2px;"
            >${avatarHtml}</div>

            <div class="vz-composer-stack" style="flex:1;min-width:0;display:flex;flex-direction:column;gap:8px;">
              <div class="vz-comments-bar comment-form-row" style="display:flex;align-items:center;gap:8px;background:#f1f2f4;border-radius:999px;padding:4px 6px 4px 14px;">
                <input
                  type="text"
                  class="comment-input"
                  placeholder="${escapeHtml(placeholder)}"
                  enterkeyhint="send"
                  autocomplete="off"
                  autocorrect="off"
                  autocapitalize="sentences"
                  spellcheck="false"
                  inputmode="text"
                  aria-label="Write a comment"
                  style="flex:1;min-width:0;border:0;background:transparent;color:#161823;font-size:14px;outline:none;padding:6px 0;"
                />

                <button
                  type="button"
                  class="vz-comments-send comment-send-btn"
                  data-id="${escapeHtml(id)}"
                  data-kind="${escapeHtml(kind)}"
                  aria-label="Send comment"
                  style="min-width:64px;height:34px;padding:0 14px;border-radius:999px;border:0;background:#fef08a;color:#161823;font-size:12px;font-weight:800;letter-spacing:0.06em;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;cursor:pointer;"
                >SEND</button>
              </div>

              <div class="vz-composer-toolbar" style="display:flex;align-items:center;gap:18px;padding:0 4px;">
                <button
                  type="button"
                  class="vz-comment-media-btn"
                  aria-label="Upload image"
                  title="Upload image"
                  style="border:0;background:transparent;color:#161823;padding:2px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;"
                >${MEDIA_ICON_SVG}</button>

                <button
                  type="button"
                  class="vz-sticker-toggle-btn"
                  aria-label="Stickers"
                  title="Stickers"
                  style="border:0;background:transparent;color:#161823;padding:2px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;"
                >${STICKER_ICON_SVG}</button>

                <button
                  type="button"
                  class="vz-mention-btn"
                  aria-label="Mention"
                  title="Mention"
                  style="border:0;background:transparent;color:#161823;padding:2px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;"
                >${MENTION_ICON_SVG}</button>
              </div>
            </div>
          </div>

          <div
            class="vz-sticker-drawer"
            data-active-tab="all"
            aria-label="Stickers"
            style="display:none;padding:8px 2px 4px;margin-top:8px;border-top:1px solid #f1f2f4;background:#ffffff;max-height:230px;overflow-y:auto;"
          >
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
              <button
                type="button"
                class="vz-sticker-tab-btn is-active"
                data-sticker-tab="all"
                style="padding:5px 10px;border-radius:8px;border:0;background:#f1f2f4;color:#161823;font-size:12px;font-weight:600;cursor:pointer;"
              >All</button>
              <button
                type="button"
                class="vz-sticker-tab-btn"
                data-sticker-tab="recents"
                style="padding:5px 10px;border-radius:8px;border:0;background:transparent;color:#73767d;font-size:12px;font-weight:600;cursor:pointer;"
              >Recents</button>
              <button
                type="button"
                class="vz-sticker-tab-btn"
                data-sticker-tab="saved"
                style="padding:5px 10px;border-radius:8px;border:0;background:transparent;color:#73767d;font-size:12px;font-weight:600;cursor:pointer;"
              >Saved</button>
            </div>
            <div class="vz-sticker-drawer-body">
              ${renderStickerDrawerBody("all")}
            </div>
          </div>

          <input
            type="file"
            class="vz-comment-image-input"
            accept="image/jpeg,image/png,image/webp,image/gif"
            style="display:none;"
          />

          <input
            type="file"
            class="vz-custom-sticker-input"
            accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime"
            style="display:none;"
          />
        </div>
      </div>
    </div>
  `;
}

export function renderCommentsPanel(item, kind = "post", { isReel = false } = {}) {
  const itemId = String(item?.id ?? "");
  const ownerUid = String(item?.uid || item?.authorUid || "").trim();
  const key = `${kind}:${itemId}`;
  const cached = commentCache.get(key);

  const comments =
    cached?.comments ??
    (Array.isArray(item?.commentsList) ? item.commentsList : []);

  const count = getCommentCountForItem(item, kind);

  return buildPanelMarkup({
    id: itemId,
    kind,
    ownerUid,
    comments,
    count,
    isReel
  });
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
    if (!data?.ok || !Array.isArray(data.comments)) return null;

    const deduped = dedupeCommentsById(data.comments);
    return {
      comments: deduped,
      count: Number(data.count ?? deduped.length)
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

  const containers = Array.from(document.querySelectorAll(selectors));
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
  const card = anchorCard || document.querySelector(".vz-active-reel-docked");

  for (const entry of lockedScrollContainers) {
    entry.el.style.overflow = entry.overflow;
    entry.el.style.scrollSnapType = entry.scrollSnapType;
  }
  lockedScrollContainers = [];

  if (card instanceof HTMLElement) {
    card.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  }
}

function findReelCardById(itemId) {
  if (!itemId) return null;
  const id = escapeAttrSelector(itemId);
  return (
    document.querySelector(`.reel-card[data-id="${id}"]`) ||
    document.querySelector(`.vz-reel-item[data-id="${id}"]`) ||
    document.querySelector(`[data-id="${id}"] video`)?.closest(".reel-item, .reel-card, article, .vz-reel") ||
    null
  );
}

function setDockedReelClass(panel, active) {
  document.querySelectorAll(".vz-active-reel-docked").forEach((el) => {
    el.classList.remove("vz-active-reel-docked");
  });
  if (!active || !panel) return;
  const itemId = resolveItemId(panel, null);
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

  const itemId = resolveItemId(panel, button);
  const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
  const submitKey = `${kind}:${itemId}`;
  const isSending = inflightCommentSubmits.has(submitKey);
  const hasAttachment = pendingAttachments.has(submitKey);
  const isReady = !isSending && (input.value.trim().length > 0 || hasAttachment);

  button.disabled = isSending;
  button.setAttribute("aria-busy", isSending ? "true" : "false");
  button.textContent = isSending ? "..." : "SEND";
  button.classList.toggle("is-ready", isReady);
  button.style.background = isReady ? "#facc15" : "#fef08a";
  button.style.color = "#161823";
}

function applyDockMetricsImmediately(panel, { scrollToTop = false } = {}) {
  if (!panel?.classList.contains("open")) return;

  const panelEl = /** @type {HTMLElement} */ (panel);
  const list = /** @type {HTMLElement | null} */ (panelEl.querySelector(".comments-list"));

  const viewport = window.visualViewport;
  const vvTop = viewport ? Math.max(0, Math.round(viewport.offsetTop)) : 0;
  const vvHeight = viewport ? Math.round(viewport.height) : window.innerHeight;
  const layoutHeight = window.innerHeight;
  const keyboardOpen = layoutHeight - vvHeight > 120;

  const dockHeight = Math.max(130, Math.round(vvHeight * 0.28));
  const sheetTop = vvTop + dockHeight;
  const sheetHeight = Math.max(180, vvHeight - dockHeight);

  const signature = `${vvTop}|${dockHeight}|${sheetTop}|${sheetHeight}`;
  if (signature !== lastVvSig) {
    lastVvSig = signature;
    document.documentElement.style.setProperty("--vz-vv-top", `${vvTop}px`);
    document.documentElement.style.setProperty("--vz-video-dock-h", `${dockHeight}px`);
    document.documentElement.style.setProperty("--vz-sheet-top", `${sheetTop}px`);
    document.documentElement.style.setProperty("--vz-sheet-h", `${sheetHeight}px`);
  }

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

  if (scrollToTop && list) list.scrollTop = 0;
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

    ["--vz-vv-top", "--vz-video-dock-h", "--vz-sheet-top", "--vz-sheet-h"].forEach((prop) => {
      document.documentElement.style.removeProperty(prop);
    });

    const panelEl = /** @type {HTMLElement} */ (panel);
    panelEl.classList.remove("vz-keyboard-open");
    panelEl.style.top = "";
    panelEl.style.height = "";
    panelEl.style.bottom = "";
  };
}

function syncBottomNavVisibility(anchorCard = null) {
  const anyOpen = Boolean(document.querySelector(".vz-comments-backdrop.open"));
  const wasOpen = document.body.classList.contains("vz-comments-open");

  document.documentElement.classList.toggle("vz-comments-open", anyOpen);
  document.body.classList.toggle("vz-comments-open", anyOpen);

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
        new CustomEvent("vezlivo:comments-open-change", { detail: { open: anyOpen } })
      );
    } catch (_) {}
  }
}

function getActiveRootEl() {
  const boundRoot = latestCommentBinding.rootEl;
  if (boundRoot && boundRoot.isConnected) return boundRoot;
  return document.getElementById("home-feed-list") || document.body;
}

function syncPanelAndBadge(kind, id, comments, count) {
  const deduped = dedupeCommentsById(comments);
  const key = `${kind}:${String(id)}`;
  commentCache.set(key, { comments: deduped, count });

  const rootEl = getActiveRootEl();
  const panel = findCommentPanel(rootEl, kind, id);

  if (panel) {
    const title = panel.querySelector(".comments-sheet-title");
    const list = panel.querySelector(".comments-list");
    const ownerUid = panel.getAttribute("data-owner-uid") || "";

    if (title) title.textContent = `Comments ${formatCommentCount(count)}`;
    if (list) list.innerHTML = renderCommentRowsHtml(deduped, { ownerUid });

    syncReplyBanner(panel);
    syncAttachmentPreview(panel);
    syncSendButtonState(panel);
  }

  document
    .querySelectorAll(
      `.comment-toggle-btn[data-kind="${escapeAttrSelector(kind)}"]` +
        `[data-id="${escapeAttrSelector(id)}"] .reel-rail-count`
    )
    .forEach((el) => {
      el.textContent = formatCommentCount(count);
    });
}

async function loadAndRenderComments(kind, id) {
  const remote = await fetchCommentsFromBackend(kind, id);
  if (!remote) return;

  syncPanelAndBadge(kind, id, remote.comments, remote.count);
  emitCommentsCountSync(kind, id, remote.count);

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
  const panel = findCommentPanel(getActiveRootEl(), cleanKind, id);
  if (!panel) return;

  document.querySelectorAll(".vz-comments-backdrop.open").forEach((other) => {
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

  const sheet = /** @type {HTMLElement | null} */ (panelEl.querySelector(".vz-comments-sheet"));
  if (sheet) {
    sheet.style.visibility = "visible";
    sheet.style.opacity = "1";
    sheet.style.pointerEvents = "auto";
  }

  syncReplyBanner(panelEl);
  syncAttachmentPreview(panelEl);
  syncSendButtonState(panelEl);
  setDockedReelClass(panelEl, true);
  attachViewportKeyboardSync(panelEl);
  syncBottomNavVisibility();

  requestAnimationFrame(() => applyDockMetricsImmediately(panelEl));
  void loadAndRenderComments(cleanKind, id);
  void hydrateSavedStickers(panelEl);

  if (focusInput) {
    const input = /** @type {HTMLInputElement | null} */ (panelEl.querySelector(".comment-input"));
    if (input) setTimeout(() => input.focus(), 100);
  }
}

function closePanel(kind, id) {
  const panel = id
    ? findCommentPanel(getActiveRootEl(), kind, id)
    : document.querySelector(".vz-comments-backdrop.open");
  if (!panel) return;

  const panelEl = /** @type {HTMLElement} */ (panel);
  const panelId = resolveItemId(panelEl, null);
  const panelKind = panelEl.getAttribute("data-kind");
  const anchorCard = panelKind === "video" ? findReelCardById(panelId) : null;

  const input = /** @type {HTMLInputElement | null} */ (panelEl.querySelector(".comment-input"));
  if (input && document.activeElement === input) input.blur();

  closeCreateStickerSheet();
  toggleStickerDrawer(panelEl, false);
  panelEl.classList.remove("open", "vz-keyboard-open");
  panelEl.setAttribute("aria-hidden", "true");
  panelEl.style.display = "none";
  panelEl.style.visibility = "";
  panelEl.style.opacity = "";
  panelEl.style.pointerEvents = "";

  syncBottomNavVisibility(anchorCard);

  if (anchorCard instanceof HTMLElement) {
    anchorCard.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
  }
}

async function submitComment(button) {
  const panel =
    /** @type {HTMLElement | null} */ (button.closest(".vz-comments-backdrop")) ||
    findCommentPanel(
      getActiveRootEl(),
      button.getAttribute("data-kind") === "video" ? "video" : "post",
      button.getAttribute("data-id") || ""
    );
  const kind = (button.getAttribute("data-kind") || panel?.getAttribute("data-kind")) === "video"
    ? "video"
    : "post";
  const id = resolveItemId(panel, button);
  const input = /** @type {HTMLInputElement | null} */ (panel?.querySelector(".comment-input"));
  const text = input?.value.trim() || "";

  const submitKey = `${kind}:${id}`;
  const attachment = pendingAttachments.get(submitKey) || null;

  if ((!text && !attachment) || !id) {
    if (!id) showComposerNotice(panel, "Could not resolve item ID for this comment.");
    return;
  }
  if (inflightCommentSubmits.has(submitKey)) return;

  const dedupeKey = `${submitKey}:${text}:${attachment?.type || ""}:${attachment?.stickerId || attachment?.name || ""}`;
  const now = Date.now();
  if (now - (recentCommentSubmits.get(dedupeKey) || 0) < 2000) return;

  const base = apiBase();
  if (!base) return;

  inflightCommentSubmits.add(submitKey);
  recentCommentSubmits.set(dedupeKey, now);
  clearComposerNotice(panel);
  toggleStickerDrawer(panel, false);
  if (input) input.value = "";
  syncSendButtonState(panel);

  const { mutateItem, onAfterComment, options } = latestCommentBinding;
  const actor = resolveActorProfile(options?.currentUser);
  const replyTarget = activeReplyTarget.get(submitKey) || null;

  const ownerUid =
    panel?.getAttribute("data-owner-uid") ||
    document.querySelector(`[data-id="${escapeAttrSelector(id)}"]`)?.getAttribute("data-owner-uid") ||
    "";

  try {
    let response;
    let uploadedR2Url = "";

    if (attachment?.type === "image" && attachment.file) {
      const uploadFile = await prepareImageForUpload(attachment.file);
      const fd = new FormData();
      fd.append("kind", kind);
      fd.append("itemId", id);
      fd.append("item_id", id);
      fd.append("parentId", replyTarget?.id || "");
      fd.append("parentAuthorUid", replyTarget?.authorUid || "");
      fd.append("text", text);
      fd.append("mediaType", "image");
      fd.append("authorName", actor.name);
      fd.append("authorAvatar", actor.avatar || "");
      fd.append("authorUid", actor.uid || "");
      fd.append("ownerUid", ownerUid);
      fd.append("platform", isNativeApp?.() ? "native" : "web");
      fd.append("image", uploadFile, uploadFile.name || "comment-image.jpg");

      response = await fetch(`${base}/comments`, {
        method: "POST",
        headers: authHeaders({ json: false }),
        body: fd
      });

      const probeData = await response.clone().json().catch(() => null);
      const probeUrl = resolveMediaUrl(
        probeData?.comment?.mediaUrl ||
          probeData?.comment?.media_url ||
          probeData?.comment?.imageUrl ||
          probeData?.comment?.image_url ||
          ""
      );

      if (
        response.status === 400 ||
        response.status === 415 ||
        response.status === 422 ||
        (response.ok && probeData?.ok && probeData?.comment && !probeUrl)
      ) {
        uploadedR2Url = await uploadMediaToR2(base, uploadFile, {
          kind,
          itemId: id,
          scope: "comment",
          authorUid: actor.uid
        });
        if (uploadedR2Url) {
          response = await fetch(`${base}/comments`, {
            method: "POST",
            headers: authHeaders({ json: true }),
            body: JSON.stringify({
              kind,
              itemId: id,
              item_id: id,
              parentId: replyTarget?.id || null,
              parentAuthorUid: replyTarget?.authorUid || "",
              text,
              mediaType: "image",
              mediaUrl: uploadedR2Url,
              authorName: actor.name,
              authorAvatar: actor.avatar || "",
              authorUid: actor.uid || "",
              ownerUid,
              platform: isNativeApp?.() ? "native" : "web"
            })
          });
        }
      }
    } else {
      let stickerFile = null;
      if (attachment?.type === "sticker" && attachment.stickerUrl?.startsWith("data:image/")) {
        try {
          const blob = await (await fetch(attachment.stickerUrl)).blob();
          stickerFile = new File([blob], `${attachment.name || "sticker"}.png`, {
            type: blob.type || "image/png"
          });
          uploadedR2Url = await uploadMediaToR2(base, stickerFile, {
            kind,
            itemId: id,
            scope: "sticker",
            authorUid: actor.uid
          });
        } catch (_) {}
      }

      response = await fetch(`${base}/comments`, {
        method: "POST",
        headers: authHeaders({ json: true }),
        body: JSON.stringify({
          kind,
          itemId: id,
          item_id: id,
          parentId: replyTarget?.id || null,
          parentAuthorUid: replyTarget?.authorUid || "",
          text,
          mediaType: attachment?.type === "sticker" ? "sticker" : null,
          stickerId: attachment?.type === "sticker" ? attachment.stickerId : null,
          stickerEmoji: attachment?.type === "sticker" ? attachment.emoji : null,
          stickerUrl:
            attachment?.type === "sticker"
              ? uploadedR2Url || (attachment.stickerUrl?.startsWith("http") ? attachment.stickerUrl : null)
              : null,
          authorName: actor.name,
          authorAvatar: actor.avatar || "",
          authorUid: actor.uid || "",
          ownerUid,
          platform: isNativeApp?.() ? "native" : "web"
        })
      });
    }

    const data = await response.json().catch(() => null);
    if (!response.ok || !data?.ok || !data.comment) {
      recentCommentSubmits.delete(dedupeKey);
      if (input && !input.value) input.value = text;
      const errMsg =
        data?.code === "COMMENT_MUTED"
          ? data.error || "Your account is temporarily muted from commenting."
          : data?.error || `Upload failed (${response.status}) — could not post comment.`;
      showComposerNotice(panel, errMsg);
      window.dispatchEvent(
        new CustomEvent("vezlivo:comments-error", {
          detail: { kind, itemId: id, status: response.status, error: data?.error || "post_failed" }
        })
      );
      return;
    }

    const persistedMediaUrl = resolveMediaUrl(
      data.comment.mediaUrl ||
        data.comment.media_url ||
        data.comment.imageUrl ||
        data.comment.image_url ||
        uploadedR2Url ||
        ""
    );

    const persistedStickerUrl = resolveMediaUrl(
      data.comment.stickerUrl ||
        data.comment.sticker_url ||
        uploadedR2Url ||
        (attachment?.stickerUrl?.startsWith("http") || attachment?.stickerUrl?.startsWith("data:")
          ? attachment.stickerUrl
          : "")
    );

    const fallbackMedia =
      attachment?.type === "image"
        ? {
            mediaType: "image",
            mediaUrl: persistedMediaUrl
          }
        : attachment?.type === "sticker"
          ? {
              mediaType: "sticker",
              stickerId: data.comment.stickerId || data.comment.sticker_id || attachment.stickerId,
              stickerEmoji: data.comment.stickerEmoji || attachment.emoji,
              stickerUrl: persistedStickerUrl
            }
          : {};

    const savedComment = {
      ...data.comment,
      ...fallbackMedia,
      parentId: data.comment.parentId ?? data.comment.parent_id ?? replyTarget?.id ?? null,
      authorName: data.comment.authorName || data.comment.author || actor.name,
      author: data.comment.author || data.comment.authorName || actor.name,
      authorAvatar:
        data.comment.authorAvatar || data.comment.author_avatar || data.comment.avatarUrl || actor.avatar || "",
      authorUid: data.comment.authorUid || data.comment.uid || actor.uid || ""
    };

    if (replyTarget?.id) {
      expandedReplies.add(String(replyTarget.id));
      activeReplyTarget.delete(submitKey);
    }

    setPendingAttachment(submitKey, null);
    const fileInput = /** @type {HTMLInputElement | null} */ (panel?.querySelector(".vz-comment-image-input"));
    if (fileInput) fileInput.value = "";
    syncAttachmentPreview(panel);

    const key = `${kind}:${id}`;
    const previous = commentCache.get(key)?.comments || [];
    const nextComments = dedupeCommentsById([
      savedComment,
      ...previous.filter((comment) => comment.id !== savedComment.id)
    ]);
    const nextCount = Number(data.count ?? nextComments.length);

    syncPanelAndBadge(kind, id, nextComments, nextCount);

    if (typeof mutateItem === "function") {
      mutateItem(kind, id, (item) => ({
        ...item,
        commentsCount: nextCount,
        commentsList: nextComments
      }));
    }

    emitCommentsCountSync(kind, id, nextCount);

    const list = panel?.querySelector(".comments-list");
    if (list) list.scrollTop = 0;

    if (typeof onAfterComment === "function") onAfterComment(kind, id);

    window.dispatchEvent(
      new CustomEvent("vezlivo:comments-changed", {
        detail: {
          kind,
          itemId: id,
          comment: savedComment,
          count: nextCount,
          actor: { ...(options?.currentUser || {}), uid: actor.uid, name: actor.name, avatar: actor.avatar }
        }
      })
    );
  } catch (error) {
    recentCommentSubmits.delete(dedupeKey);
    if (input && !input.value) input.value = text;
    const detail = error instanceof Error && error.message ? ` (${error.message})` : "";
    showComposerNotice(panel, `Network error — please try again.${detail}`);
    console.error("Vezlivo comment submission error:", error);
    window.dispatchEvent(
      new CustomEvent("vezlivo:comments-error", {
        detail: { kind, itemId: id, error: "network_error" }
      })
    );
  } finally {
    inflightCommentSubmits.delete(submitKey);
    syncSendButtonState(panel);
  }
}

async function handleSaveCommentStickerClick(btn, panel) {
  const stickerUrl = resolveMediaUrl(btn.getAttribute("data-save-sticker-url") || "");
  if (!stickerUrl || /^data:/i.test(stickerUrl)) return;

  const stickerId = String(btn.getAttribute("data-save-sticker-id") || `vz-saved-${Date.now()}`);
  const label = String(btn.getAttribute("data-save-sticker-label") || "Sticker");
  const emoji = String(btn.getAttribute("data-save-sticker-emoji") || "");

  btn.setAttribute("disabled", "true");
  const prevText = btn.textContent || "Save to stickers";
  btn.textContent = "Saving...";

  try {
    const saved = await saveStickerToBackend({
      source: "comment_sticker",
      stickerId,
      stickerUrl,
      url: stickerUrl,
      label,
      emoji
    });
    addSavedSticker(saved || { id: stickerId, url: stickerUrl, label, emoji });
    stickerHydrationState.set(getViewerUid() || "guest", { loaded: true, inflight: null });

    btn.textContent = "Saved";
    if (panel) {
      showComposerNotice(panel, "Sticker saved to your collection.", { tone: "success" });
      const drawer = /** @type {HTMLElement | null} */ (panel.querySelector(".vz-sticker-drawer"));
      if (drawer?.style.display === "block") {
        setStickerDrawerTab(panel, drawer.getAttribute("data-active-tab") || "all", {
          skipHydrate: true
        });
      }
    }
  } catch (err) {
    btn.removeAttribute("disabled");
    btn.textContent = prevText;
    if (panel) {
      showComposerNotice(panel, err?.message || "Could not save sticker.");
    }
  }
}

function handleGlobalCommentClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const deleteStickerBtn = /** @type {HTMLButtonElement | null} */ (target.closest(".vz-sticker-delete-btn"));
  if (deleteStickerBtn) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const stickerId = String(deleteStickerBtn.getAttribute("data-sticker-id") || "").trim();
    const panel = /** @type {HTMLElement | null} */ (deleteStickerBtn.closest(".vz-comments-backdrop"));
    if (!stickerId) return;

    deleteStickerBtn.setAttribute("disabled", "true");
    void (async () => {
      try {
        await deleteSavedSticker(stickerId);
        stickerHydrationState.set(getViewerUid() || "guest", { loaded: true, inflight: null });
        if (panel) {
          const drawer = /** @type {HTMLElement | null} */ (panel.querySelector(".vz-sticker-drawer"));
          if (drawer) {
            setStickerDrawerTab(panel, drawer.getAttribute("data-active-tab") || "saved", {
              skipHydrate: true
            });
          }
          showComposerNotice(panel, "Sticker deleted.", { tone: "success" });
        }
      } catch (err) {
        deleteStickerBtn.removeAttribute("disabled");
        if (panel) {
          showComposerNotice(panel, err?.message || "Could not delete sticker.");
        }
      }
    })();
    return;
  }

  const saveStickerBtn = /** @type {HTMLButtonElement | null} */ (target.closest(".vz-save-sticker-btn"));
  if (saveStickerBtn) {
    event.preventDefault();
    event.stopPropagation();
    const panel = /** @type {HTMLElement | null} */ (saveStickerBtn.closest(".vz-comments-backdrop"));
    void handleSaveCommentStickerClick(saveStickerBtn, panel);
    return;
  }

  const lightboxImg = target.closest(".vz-comment-image[data-lightbox-url]");
  if (lightboxImg) {
    event.preventDefault();
    event.stopPropagation();
    const url = lightboxImg.getAttribute("data-lightbox-url") || "";
    openCommentImageLightbox(url, lightboxImg.getAttribute("alt") || "Comment image");
    return;
  }

  const mentionBtn = target.closest(".vz-mention-btn");
  if (mentionBtn) {
    event.preventDefault();
    event.stopPropagation();
    const panel = /** @type {HTMLElement | null} */ (mentionBtn.closest(".vz-comments-backdrop"));
    const input = /** @type {HTMLInputElement | null} */ (panel?.querySelector(".comment-input"));
    if (input) {
      input.value = `${input.value}${input.value && !input.value.endsWith(" ") ? " " : ""}@`;
      input.focus();
      syncSendButtonState(panel);
    }
    return;
  }

  const mediaBtn = target.closest(".vz-comment-media-btn");
  if (mediaBtn) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const panel = /** @type {HTMLElement | null} */ (mediaBtn.closest(".vz-comments-backdrop"));
    const fileInput = /** @type {HTMLInputElement | null} */ (panel?.querySelector(".vz-comment-image-input"));
    fileInput?.click();
    return;
  }

  const stickerToggle = target.closest(".vz-sticker-toggle-btn");
  if (stickerToggle) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const panel = /** @type {HTMLElement | null} */ (stickerToggle.closest(".vz-comments-backdrop"));
    toggleStickerDrawer(panel);
    return;
  }

  const stickerTabBtn = target.closest(".vz-sticker-tab-btn");
  if (stickerTabBtn) {
    event.preventDefault();
    event.stopPropagation();
    const panel = /** @type {HTMLElement | null} */ (stickerTabBtn.closest(".vz-comments-backdrop"));
    const tab = stickerTabBtn.getAttribute("data-sticker-tab") || "all";
    setStickerDrawerTab(panel, tab);
    return;
  }

  const stickerAddBtn = target.closest(".vz-sticker-add-btn");
  if (stickerAddBtn) {
    event.preventDefault();
    event.stopPropagation();
    const panel = /** @type {HTMLElement | null} */ (stickerAddBtn.closest(".vz-comments-backdrop"));
    openCreateStickerSheet(panel);
    return;
  }

  const stickerBtn = target.closest(".vz-sticker-btn");
  if (stickerBtn) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    const panel = /** @type {HTMLElement | null} */ (stickerBtn.closest(".vz-comments-backdrop"));
    if (!panel) return;
    const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
    const id = resolveItemId(panel, null);
    const key = `${kind}:${id}`;

    const stickerPayload = {
      id: stickerBtn.getAttribute("data-sticker-id") || "vz-sticker",
      emoji: stickerBtn.getAttribute("data-sticker-emoji") || "",
      url: stickerBtn.getAttribute("data-sticker-url") || "",
      label: stickerBtn.getAttribute("data-sticker-label") || "Sticker"
    };

    recordRecentSticker(stickerPayload);
    clearComposerNotice(panel);
    setPendingAttachment(key, {
      type: "sticker",
      stickerId: stickerPayload.id,
      emoji: stickerPayload.emoji,
      stickerUrl: stickerPayload.url,
      previewUrl: stickerPayload.url,
      name: stickerPayload.label
    });
    focusComposerAndOpenKeyboard(panel);
    return;
  }

  const clearAttachmentBtn = target.closest(".vz-attachment-clear");
  if (clearAttachmentBtn) {
    event.preventDefault();
    event.stopPropagation();
    const panel = /** @type {HTMLElement | null} */ (clearAttachmentBtn.closest(".vz-comments-backdrop"));
    if (!panel) return;
    const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
    const id = resolveItemId(panel, null);
    setPendingAttachment(`${kind}:${id}`, null);
    const fileInput = /** @type {HTMLInputElement | null} */ (panel.querySelector(".vz-comment-image-input"));
    if (fileInput) fileInput.value = "";
    syncAttachmentPreview(panel);
    syncSendButtonState(panel);
    return;
  }

  const closeButton = target.closest(".comment-close-btn");
  if (closeButton) {
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    closePanel(closeButton.getAttribute("data-kind"), closeButton.getAttribute("data-id"));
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
    if (panel?.classList.contains("open")) closePanel(kind, id);
    else openPanel(kind, id);
    return;
  }

  const repliesToggle = target.closest(".vz-replies-toggle");
  if (repliesToggle) {
    event.preventDefault();
    event.stopPropagation();
    const parentId = String(repliesToggle.getAttribute("data-parent-id") || "");
    if (expandedReplies.has(parentId)) expandedReplies.delete(parentId);
    else expandedReplies.add(parentId);

    const panel = /** @type {HTMLElement | null} */ (repliesToggle.closest(".vz-comments-backdrop"));
    if (panel) {
      const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
      const id = resolveItemId(panel, null);
      const cached = commentCache.get(`${kind}:${id}`);
      if (cached) syncPanelAndBadge(kind, id, cached.comments, cached.count);
    }
    return;
  }

  const replyBtn = target.closest(".vz-comment-reply-btn");
  if (replyBtn) {
    event.preventDefault();
    event.stopPropagation();
    const panel = /** @type {HTMLElement | null} */ (replyBtn.closest(".vz-comments-backdrop"));
    if (!panel) return;
    const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
    const id = resolveItemId(panel, null);
    activeReplyTarget.set(`${kind}:${id}`, {
      id: String(replyBtn.getAttribute("data-comment-id") || ""),
      authorName: String(replyBtn.getAttribute("data-author") || "Member"),
      authorUid: String(replyBtn.getAttribute("data-author-uid") || "")
    });
    syncReplyBanner(panel);
    const input = /** @type {HTMLInputElement | null} */ (panel.querySelector(".comment-input"));
    input?.focus();
    return;
  }

  const replyCancel = target.closest(".vz-reply-cancel");
  if (replyCancel) {
    event.preventDefault();
    event.stopPropagation();
    const panel = /** @type {HTMLElement | null} */ (replyCancel.closest(".vz-comments-backdrop"));
    if (!panel) return;
    const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
    const id = resolveItemId(panel, null);
    activeReplyTarget.delete(`${kind}:${id}`);
    syncReplyBanner(panel);
    return;
  }

  const voteBtn = target.closest(".vz-vote-btn");
  if (voteBtn) {
    event.preventDefault();
    event.stopPropagation();
    const commentId = String(voteBtn.getAttribute("data-comment-id") || "");
    const vote = String(voteBtn.getAttribute("data-vote") || "");
    if (!commentId || !vote) return;
    const current = commentReactions.get(commentId);
    const nextReaction = current === vote ? "" : vote;
    if (nextReaction) commentReactions.set(commentId, nextReaction);
    else commentReactions.delete(commentId);

    const row = voteBtn.closest(".vz-comment-row");
    row?.querySelectorAll(".vz-vote-btn").forEach((btn) => {
      btn.classList.toggle(
        "is-active",
        commentReactions.get(commentId) === btn.getAttribute("data-vote")
      );
    });

    if (vote === "up") {
      const panel = /** @type {HTMLElement | null} */ (voteBtn.closest(".vz-comments-backdrop"));
      const kind = panel?.getAttribute("data-kind") === "post" ? "post" : "video";
      const itemId = resolveItemId(panel, null);
      const commentAuthorUid = String(
        voteBtn.getAttribute("data-author-uid") ||
          row?.getAttribute("data-author-uid") ||
          ""
      ).trim();

      void notifyCommentLike({
        kind,
        itemId,
        commentId,
        commentAuthorUid,
        liked: nextReaction === "up"
      });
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
    const input = /** @type {HTMLInputElement | null} */ (panel?.querySelector(".comment-input"));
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
    closePanel(backdrop.getAttribute("data-kind"), backdrop.getAttribute("data-id"));
  }
}

function bindCommentLongPress() {
  if (typeof window === "undefined" || window.__vzCommentLongPressBound) return;
  window.__vzCommentLongPressBound = true;

  let pressTimer = null;
  let startX = 0;
  let startY = 0;
  let activeRow = null;
  let activePanel = null;
  let suppressNextClick = false;

  const clearPress = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
    activeRow = null;
    activePanel = null;
  };

  document.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      if (
        target.closest(
          ".vz-comment-reply-btn, .vz-vote-btn, .vz-replies-toggle, .vz-comment-image, .vz-save-sticker-btn, .vz-sticker-delete-btn"
        )
      ) {
        return;
      }

      const row = /** @type {HTMLElement | null} */ (target.closest(".vz-comment-row"));
      const panel = /** @type {HTMLElement | null} */ (row?.closest(".vz-comments-backdrop"));
      if (!row || !panel) return;

      clearPress();
      startX = event.clientX;
      startY = event.clientY;
      activeRow = row;
      activePanel = panel;

      pressTimer = setTimeout(() => {
        const firedRow = activeRow;
        const firedPanel = activePanel;
        clearPress();
        if (firedRow && firedPanel) {
          suppressNextClick = true;
          openCommentActionSheet(firedPanel, firedRow);
        }
      }, 480);
    },
    true
  );

  document.addEventListener(
    "pointermove",
    (event) => {
      if (!pressTimer) return;
      if (Math.hypot(event.clientX - startX, event.clientY - startY) > 10) {
        clearPress();
      }
    },
    true
  );

  document.addEventListener("pointerup", clearPress, true);
  document.addEventListener("pointercancel", clearPress, true);

  document.addEventListener(
    "click",
    (event) => {
      if (!suppressNextClick) return;
      suppressNextClick = false;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
    },
    true
  );
}

function ensureHomeCommentsCleanupBound() {
  if (typeof window === "undefined" || window.__vzHomeCommentsCleanupBound) return;
  window.__vzHomeCommentsCleanupBound = true;

  window.addEventListener("vezlivo:account-logged-out", () => {
    stickerHydrationState.clear();
    activeReplyTarget.clear();
    closeCreateStickerSheet();
    for (const key of Array.from(pendingAttachments.keys())) {
      setPendingAttachment(key, null);
    }
    document.querySelectorAll(".vz-comments-backdrop.open").forEach((el) => {
      el.classList.remove("open", "vz-keyboard-open");
      el.setAttribute("aria-hidden", "true");
      if (el instanceof HTMLElement) el.style.display = "none";
    });
    syncBottomNavVisibility();
  });

  window.addEventListener("vezlivo:session-updated", () => {
    stickerHydrationState.clear();
    const openPanelEl = /** @type {HTMLElement | null} */ (
      document.querySelector(".vz-comments-backdrop.open")
    );
    if (openPanelEl) {
      void hydrateSavedStickers(openPanelEl, { force: true });
    }
  });
}

ensureHomeCommentsCleanupBound();

export function bindComments(rootEl, mutateItem, onAfterComment, options = {}) {
  if (!rootEl) return;
  latestCommentBinding = { rootEl, mutateItem, onAfterComment, options };
  ensureHomeCommentsCleanupBound();
  bindCommentLongPress();

  if (!window.__vzCommentsGlobalBound) {
    window.__vzCommentsGlobalBound = true;
    document.addEventListener("click", handleGlobalCommentClick, true);

    document.addEventListener(
      "change",
      (event) => {
        const input = event.target instanceof HTMLInputElement ? event.target : null;
        if (!input) return;

        if (input.matches(".vz-custom-sticker-input")) {
          const panel = /** @type {HTMLElement | null} */ (input.closest(".vz-comments-backdrop"));
          const file = input.files?.[0] || null;
          if (!panel || !file) return;

          const isVideo =
            (file.type && file.type.startsWith("video/")) ||
            ALLOWED_STICKER_VIDEO_TYPES.has(file.type);
          const isImage = ALLOWED_COMMENT_IMAGE_TYPES.has(file.type);

          if (!isImage && !isVideo) {
            input.value = "";
            showComposerNotice(panel, "Choose a JPG, PNG, WebP, GIF, MP4, WebM, or MOV file.");
            return;
          }
          if (isImage && file.size > MAX_COMMENT_IMAGE_BYTES) {
            input.value = "";
            showComposerNotice(panel, "Sticker image must be 8 MB or smaller.");
            return;
          }
          if (isVideo && file.size > MAX_COMMENT_VIDEO_BYTES) {
            input.value = "";
            showComposerNotice(panel, "Sticker video must be 40 MB or smaller.");
            return;
          }

          const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
          const id = resolveItemId(panel, null);
          const key = `${kind}:${id}`;

          let cropSheet = /** @type {any} */ (document.getElementById("vz-create-sticker-sheet"));
          if (!cropSheet || typeof cropSheet._loadCropFile !== "function") {
            openCreateStickerSheet(panel);
            cropSheet = /** @type {any} */ (document.getElementById("vz-create-sticker-sheet"));
          }
          if (cropSheet && typeof cropSheet._loadCropFile === "function") {
            cropSheet._loadCropFile(file);
            input.value = "";
            return;
          }

          if (isImage) {
            const previewUrl = URL.createObjectURL(file);
            const label = (file.name || "Custom").replace(/\.[^.]+$/, "").slice(0, 14);
            setPendingAttachment(key, {
              type: "sticker",
              stickerId: `vz-custom-${Date.now()}`,
              emoji: "",
              stickerUrl: previewUrl,
              previewUrl,
              name: label
            });
            clearComposerNotice(panel);
            focusComposerAndOpenKeyboard(panel);
          }
          input.value = "";
          return;
        }

        if (!input.matches(".vz-comment-image-input")) return;
        const panel = /** @type {HTMLElement | null} */ (input.closest(".vz-comments-backdrop"));
        if (!panel) return;

        const file = input.files?.[0] || null;
        if (!file) return;

        const kind = panel.getAttribute("data-kind") === "post" ? "post" : "video";
        const id = resolveItemId(panel, null);
        const key = `${kind}:${id}`;

        if (!ALLOWED_COMMENT_IMAGE_TYPES.has(file.type)) {
          input.value = "";
          showComposerNotice(panel, "Only JPG, PNG, WebP, or GIF images are allowed.");
          return;
        }
        if (file.size > MAX_COMMENT_IMAGE_BYTES) {
          input.value = "";
          showComposerNotice(panel, "Image must be 8 MB or smaller.");
          return;
        }

        clearComposerNotice(panel);
        const previewUrl = URL.createObjectURL(file);
        setPendingAttachment(key, {
          type: "image",
          file,
          previewUrl,
          name: file.name
        });
        focusComposerAndOpenKeyboard(panel);
      },
      true
    );

    document.addEventListener(
      "input",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.matches(".comment-input")) return;
        syncSendButtonState(target.closest(".vz-comments-backdrop"));
      },
      true
    );

    document.addEventListener("focusin", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.matches(".comment-input")) return;
      const panel = target.closest(".vz-comments-backdrop");
      if (!panel) return;
      toggleStickerDrawer(panel, false);
      applyDockMetricsImmediately(panel);
      setTimeout(() => {
        try {
          target.scrollIntoView({ block: "nearest" });
        } catch (_) {}
      }, 100);
    });

    document.addEventListener(
      "keydown",
      (event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (event.key !== "Enter" || !target?.matches(".comment-input")) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (event.repeat) return;

        const button = /** @type {HTMLButtonElement | null} */ (
          target.closest(".vz-comments-sheet")?.querySelector(".comment-send-btn")
        );
        if (button && !button.disabled) void submitComment(button);
      },
      true
    );
  }

  if (!window.__vzCommentsProfileSyncBound) {
    window.__vzCommentsProfileSyncBound = true;
    const handleProfileEvent = (event) => applyProfileUpdateToComments(event?.detail || {});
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
  if (/\s+/.test(term)) return normalizedText.includes(term);
  const pattern = new RegExp(`(^|[^a-z0-9_@])${escapeRegExp(term)}([^a-z0-9_@]|$)`, "i");
  return pattern.test(normalizedText);
}

export function normalizeCommentText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

export function isCommentAllowed(text, blockedWords = DEFAULT_BLOCKED_WORDS) {
  const clean = normalizeCommentText(text).toLowerCase();
  if (!clean) return false;
  if (!Array.isArray(blockedWords) || !blockedWords.length) return true;
  return !blockedWords.some((word) => matchesBlockedTerm(clean, word));
}

export function filterComments(comments, { query = "", author = "", blockedWords = DEFAULT_BLOCKED_WORDS } = {}) {
  if (!Array.isArray(comments)) return [];
  const q = String(query || "").trim().toLowerCase();
  const a = String(author || "").trim().toLowerCase();

  return comments.filter((comment) => {
    if (!comment || typeof comment !== "object") return false;
    const text = normalizeCommentText(comment.text);
    const commentAuthor = String(comment.author || comment.authorName || "").trim();
    const handle = String(comment.authorHandle || comment.handle || "").trim();
    const email = String(comment.authorEmail || comment.email || "").trim();
    const authorCombined = `${commentAuthor} ${handle} ${email}`.toLowerCase();

    if (!isCommentAllowed(text, blockedWords)) return false;
    if (a && !authorCombined.includes(a)) return false;
    if (q && !text.toLowerCase().includes(q) && !authorCombined.includes(q)) return false;
    return true;
  });
}

function toEpochMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const str = String(value ?? "").trim();
  if (!str) return 0;
  if (/^\d+$/.test(str)) return Number(str);
  const parsed = Date.parse(str);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function sortComments(comments, order = "oldest") {
  if (!Array.isArray(comments)) return [];
  const indexed = comments.map((item, index) => ({ item, index }));

  if (order === "newest") {
    return indexed
      .sort((a, b) => {
        const timeA = toEpochMs(a.item?.createdAt);
        const timeB = toEpochMs(b.item?.createdAt);
        if (timeA !== timeB) return timeB - timeA;
        return b.index - a.index;
      })
      .map((entry) => entry.item);
  }

  if (order === "author") {
    return indexed
      .sort(
        (a, b) =>
          String(a.item?.author || a.item?.authorName || "").localeCompare(
            String(b.item?.author || b.item?.authorName || "")
          ) || a.index - b.index
      )
      .map((entry) => entry.item);
  }

  return indexed.map((entry) => entry.item);
}
