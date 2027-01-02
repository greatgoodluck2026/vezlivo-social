// StickerCreatorModal.jsx
import { uploadStickerFileBackend } from "./platform.js";
import { deleteSavedSticker } from "./comments.js";

export const MAX_STICKER_DURATION_SEC = 5;
const FILMSTRIP_FRAMES = 8;
const QUICK_STAMPS = ["", "🔥", "😂", "😍", "💯", "👀"];

export function clampStickerTrimWindow(startSec, durationSec, maxSec = MAX_STICKER_DURATION_SEC) {
  const safeDuration = Math.max(0, Number(durationSec) || 0);
  const windowSec = Math.min(maxSec, safeDuration || maxSec);
  const maxStart = Math.max(0, safeDuration - windowSec);
  const safeStart = Math.max(0, Math.min(Number(startSec) || 0, maxStart));
  const safeEnd = Math.min(safeDuration || windowSec, safeStart + windowSec);

  return {
    startSec: Number(safeStart.toFixed(2)),
    endSec: Number(safeEnd.toFixed(2)),
    durationSec: Number(Math.max(0.5, safeEnd - safeStart).toFixed(2))
  };
}

function formatTrimTime(sec) {
  const total = Math.max(0, Math.floor(Number(sec) || 0));
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

/**
 * Opens the Create Sticker modal matching the two-stage flow:
 *  - Stage 1 (Video): Full-screen filmstrip Trim (max 5s window) -> Done
 *  - Stage 2 (Preview): Muted looping sticker preview + stamp + Save & Send
 *  - Image mode: Square crop -> Use in Comment / Save & Use
 */
export function createStickerModal({
  panel,
  kind = "video",
  itemId = "",
  videoEl = null,
  prepareImageForUpload,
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

  let imageObjectUrl = "";
  let videoObjectUrl = "";
  let label = "Sticker";
  let cropSize = 1;
  let offsetX = 0;
  let offsetY = 0;
  let mode = "none"; // "none" | "image" | "video"
  let stage = "picker"; // "picker" | "trim" | "preview" | "image"
  let videoDuration = 0;
  let trimStartSec = 0;
  let trimEndSec = MAX_STICKER_DURATION_SEC;
  let stampEmoji = "";
  let isSavedInSession = false;
  let persistedStickerMeta = null;
  let filmstripToken = 0;

  const revokeUrl = (url) => {
    if (typeof url === "string" && url.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    }
  };

  const cleanup = () => {
    filmstripToken += 1;
    revokeUrl(imageObjectUrl);
    revokeUrl(videoObjectUrl);
    imageObjectUrl = "";
    videoObjectUrl = "";
    document.getElementById("vz-create-sticker-sheet")?.remove();
  };

  const backdrop = document.createElement("div");
  backdrop.id = "vz-create-sticker-sheet";
  backdrop.style.cssText =
    "position:fixed;inset:0;z-index:100002;background:rgba(15,23,42,0.72);display:flex;align-items:flex-end;";

  backdrop.innerHTML = `
    <div id="vz-cs-card" style="width:100%;background:#ffffff;color:#161823;border-radius:18px 18px 0 0;padding:14px 16px 22px;display:flex;flex-direction:column;gap:12px;max-height:90dvh;overflow-y:auto;">
      <!-- Picker / Image Header -->
      <div id="vz-cs-top-light" style="display:flex;align-items:center;justify-content:space-between;">
        <strong style="font-size:15px;">Create Sticker</strong>
        <button type="button" id="vz-cs-close" style="border:0;background:#f1f2f4;color:#161823;width:30px;height:30px;border-radius:999px;font-weight:700;cursor:pointer;">✕</button>
      </div>

      <!-- Trim Header (WhatsApp Stage 1) -->
      <div id="vz-cs-top-trim" style="display:none;align-items:center;justify-content:space-between;color:#ffffff;">
        <button type="button" id="vz-cs-trim-cancel" style="border:0;background:transparent;color:#ffffff;font-size:14px;font-weight:600;cursor:pointer;padding:6px 4px;">Cancel</button>
        <div style="display:flex;flex-direction:column;align-items:center;">
          <strong style="font-size:15px;">Trim</strong>
          <span id="vz-cs-trim-range" style="font-size:11px;color:#cbd5e1;font-variant-numeric:tabular-nums;">0:00 - 0:05</span>
        </div>
        <button type="button" id="vz-cs-trim-done" style="border:0;background:transparent;color:#4ade80;font-size:14px;font-weight:700;cursor:pointer;padding:6px 4px;">Done</button>
      </div>

      <!-- Preview Header (WhatsApp Stage 2) -->
      <div id="vz-cs-top-preview" style="display:none;align-items:center;justify-content:space-between;color:#ffffff;">
        <button type="button" id="vz-cs-preview-close" style="border:0;background:rgba(255,255,255,0.14);color:#ffffff;width:34px;height:34px;border-radius:999px;font-size:15px;font-weight:700;cursor:pointer;">✕</button>
        <div style="display:flex;align-items:center;gap:8px;">
          <button type="button" id="vz-cs-retrim" style="border:0;background:rgba(255,255,255,0.14);color:#ffffff;height:34px;padding:0 12px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;">✂ 5s</button>
          <button type="button" id="vz-cs-bookmark" style="border:0;background:rgba(255,255,255,0.14);color:#ffffff;width:34px;height:34px;border-radius:999px;font-size:15px;cursor:pointer;" title="Save to favourites">☆</button>
          <button type="button" id="vz-cs-stamp-cycle" style="border:0;background:rgba(255,255,255,0.14);color:#ffffff;height:34px;padding:0 12px;border-radius:999px;font-size:12px;font-weight:700;cursor:pointer;">☺ Stamp</button>
        </div>
      </div>

      <!-- Source Buttons -->
      <div id="vz-cs-source-row" style="display:flex;gap:8px;">
        <button type="button" id="vz-cs-photo" style="flex:1;padding:10px 12px;border-radius:12px;border:1px solid #d1d5db;background:#f9fafb;color:#161823;font-size:13px;font-weight:600;cursor:pointer;">From Image</button>
        <button type="button" id="vz-cs-video" style="flex:1;padding:10px 12px;border-radius:12px;border:1px solid #d1d5db;background:#f9fafb;color:#161823;font-size:13px;font-weight:600;cursor:pointer;">From Video</button>
      </div>

      <!-- Stage 1: Full-screen Filmstrip Trimmer -->
      <div id="vz-cs-trim-stage" style="display:none;flex:1;flex-direction:column;justify-content:space-between;gap:16px;">
        <div style="flex:1;display:flex;align-items:center;justify-content:center;min-height:0;">
          <video id="vz-cs-trim-video" playsinline muted loop preload="metadata" style="width:100%;max-height:58dvh;border-radius:14px;background:#000;object-fit:contain;"></video>
        </div>

        <div id="vz-cs-filmstrip-wrap" style="position:relative;height:56px;border-radius:10px;overflow:hidden;background:#1e293b;user-select:none;touch-action:none;">
          <div id="vz-cs-filmstrip-track" style="display:flex;width:100%;height:100%;"></div>
          <div id="vz-cs-dim-left" style="position:absolute;top:0;bottom:0;left:0;width:0%;background:rgba(0,0,0,0.62);pointer-events:none;"></div>
          <div id="vz-cs-dim-right" style="position:absolute;top:0;bottom:0;right:0;width:0%;background:rgba(0,0,0,0.62);pointer-events:none;"></div>
          <div id="vz-cs-trim-box" style="position:absolute;top:0;bottom:0;left:0%;width:100%;border:3px solid #facc15;border-radius:8px;box-sizing:border-box;cursor:grab;display:flex;align-items:center;justify-content:space-between;">
            <span style="width:10px;height:26px;border-radius:4px;background:#facc15;margin-left:2px;"></span>
            <span style="width:10px;height:26px;border-radius:4px;background:#facc15;margin-right:2px;"></span>
          </div>
        </div>
      </div>

      <!-- Stage 2: Sticker Preview (Muted Looping Square) -->
      <div id="vz-cs-preview-stage" style="display:none;flex:1;flex-direction:column;align-items:center;justify-content:center;gap:14px;">
        <div style="position:relative;width:min(76vw,340px);aspect-ratio:1/1;border-radius:20px;overflow:hidden;background:#0b1120;box-shadow:0 16px 40px rgba(0,0,0,0.45);">
          <video id="vz-cs-preview-video" playsinline muted loop preload="metadata" style="width:100%;height:100%;object-fit:cover;display:block;"></video>
          <div id="vz-cs-stamp-badge" style="position:absolute;bottom:12px;right:12px;font-size:42px;line-height:1;filter:drop-shadow(0 4px 10px rgba(0,0,0,0.5));pointer-events:none;"></div>
        </div>
      </div>

      <!-- Image Crop Stage -->
      <div id="vz-cs-image-stage" style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:10px;border-radius:14px;background:#f4f5f7;">
        <canvas id="vz-cs-canvas" width="240" height="240" style="width:220px;height:220px;border-radius:14px;background:#ffffff;border:1px solid #e5e7eb;"></canvas>
        <img id="vz-cs-source" alt="" style="display:none;" />
        <div id="vz-cs-empty" style="font-size:12px;color:#73767d;">Choose a photo or video to create a sticker.</div>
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
      </div>

      <div id="vz-cs-status" style="font-size:12px;color:#f87171;min-height:16px;text-align:center;"></div>

      <!-- Footer: Image mode -->
      <div id="vz-cs-footer-image" style="display:flex;gap:8px;">
        <button type="button" id="vz-cs-use" disabled style="flex:1;padding:11px 12px;border-radius:12px;border:0;background:#fef08a;color:#161823;font-size:13px;font-weight:700;cursor:pointer;">Use in Comment</button>
        <button type="button" id="vz-cs-save" disabled style="flex:1;padding:11px 12px;border-radius:12px;border:0;background:#161823;color:#ffffff;font-size:13px;font-weight:700;cursor:pointer;">Save &amp; Use</button>
      </div>

      <!-- Footer: Video Preview mode (WhatsApp Stage 2) -->
      <div id="vz-cs-footer-preview" style="display:none;align-items:center;gap:10px;">
        <button type="button" id="vz-cs-add-fav" style="flex:1;padding:12px 14px;border-radius:999px;border:0;background:rgba(255,255,255,0.16);color:#ffffff;font-size:13px;font-weight:700;cursor:pointer;">Add to Favourites</button>
        <button type="button" id="vz-cs-send-sticker" style="width:48px;height:48px;border-radius:999px;border:0;background:#22c55e;color:#ffffff;font-size:18px;font-weight:700;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;" aria-label="Send sticker">➤</button>
      </div>
    </div>
  `;

  const cardEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-card"));
  const topLight = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-top-light"));
  const topTrim = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-top-trim"));
  const topPreview = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-top-preview"));
  const sourceRow = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-source-row"));
  const trimStage = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-trim-stage"));
  const previewStage = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-preview-stage"));
  const imageStage = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-image-stage"));
  const footerImage = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-footer-image"));
  const footerPreview = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-footer-preview"));

  const trimVideoEl = /** @type {HTMLVideoElement} */ (backdrop.querySelector("#vz-cs-trim-video"));
  const previewVideoEl = /** @type {HTMLVideoElement} */ (backdrop.querySelector("#vz-cs-preview-video"));
  const filmstripWrap = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-filmstrip-wrap"));
  const filmstripTrack = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-filmstrip-track"));
  const dimLeft = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-dim-left"));
  const dimRight = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-dim-right"));
  const trimBox = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-trim-box"));
  const trimRangeLabel = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-trim-range"));
  const stampBadge = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-stamp-badge"));
  const bookmarkBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-cs-bookmark"));
  const addFavBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-cs-add-fav"));

  const canvas = /** @type {HTMLCanvasElement} */ (backdrop.querySelector("#vz-cs-canvas"));
  const sourceImg = /** @type {HTMLImageElement} */ (backdrop.querySelector("#vz-cs-source"));
  const emptyEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-empty"));
  const controlsEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-controls"));
  const statusEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-status"));
  const useBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-cs-use"));
  const saveBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-cs-save"));

  const applyStageLayout = (nextStage) => {
    stage = nextStage;
    const isDark = nextStage === "trim" || nextStage === "preview";

    if (isDark) {
      backdrop.style.alignItems = "stretch";
      cardEl.style.cssText =
        "width:100%;height:100dvh;max-height:100dvh;background:#090d16;color:#ffffff;border-radius:0;padding:16px 16px 24px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;";
      statusEl.style.color = "#fca5a5";
    } else {
      backdrop.style.alignItems = "flex-end";
      cardEl.style.cssText =
        "width:100%;height:auto;max-height:90dvh;background:#ffffff;color:#161823;border-radius:18px 18px 0 0;padding:14px 16px 22px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;";
      statusEl.style.color = "#991b1b";
    }

    topLight.style.display = isDark ? "none" : "flex";
    topTrim.style.display = nextStage === "trim" ? "flex" : "none";
    topPreview.style.display = nextStage === "preview" ? "flex" : "none";
    sourceRow.style.display = isDark ? "none" : "flex";

    trimStage.style.display = nextStage === "trim" ? "flex" : "none";
    previewStage.style.display = nextStage === "preview" ? "flex" : "none";
    imageStage.style.display = isDark ? "none" : "flex";
    controlsEl.style.display = nextStage === "image" ? "flex" : "none";

    footerImage.style.display = isDark ? "none" : "flex";
    footerPreview.style.display = nextStage === "preview" ? "flex" : "none";
  };

  const syncTrimWindowUi = () => {
    const clamped = clampStickerTrimWindow(trimStartSec, videoDuration, MAX_STICKER_DURATION_SEC);
    trimStartSec = clamped.startSec;
    trimEndSec = clamped.endSec;
    trimRangeLabel.textContent = `${formatTrimTime(trimStartSec)} - ${formatTrimTime(trimEndSec)}`;

    const safeDur = videoDuration > 0 ? videoDuration : MAX_STICKER_DURATION_SEC;
    const leftPct = Math.max(0, Math.min(100, (trimStartSec / safeDur) * 100));
    const rawWidthPct = ((trimEndSec - trimStartSec) / safeDur) * 100;
    const widthPct = Math.max(10, Math.min(100 - leftPct, rawWidthPct));
    const rightPct = Math.max(0, 100 - (leftPct + widthPct));

    trimBox.style.left = `${leftPct}%`;
    trimBox.style.width = `${widthPct}%`;
    dimLeft.style.width = `${leftPct}%`;
    dimRight.style.width = `${rightPct}%`;
  };

  const buildFilmstrip = async (src) => {
    const token = ++filmstripToken;
    filmstripTrack.innerHTML = "";
    if (!src) return;

    const probe = document.createElement("video");
    probe.muted = true;
    probe.playsInline = true;
    probe.preload = "auto";
    probe.src = src;

    await new Promise((resolve) => {
      probe.onloadedmetadata = resolve;
      probe.onerror = resolve;
      setTimeout(resolve, 2500);
    });
    if (token !== filmstripToken || !probe.videoWidth) return;

    const probeDuration = Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : videoDuration;
    if (!probeDuration) return;
    if (!videoDuration) {
      videoDuration = probeDuration;
      syncTrimWindowUi();
    }

    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = 72;
    thumbCanvas.height = 56;
    const tctx = thumbCanvas.getContext("2d");
    if (!tctx) return;

    for (let i = 0; i < FILMSTRIP_FRAMES; i++) {
      if (token !== filmstripToken) return;
      const t = (probeDuration * i) / Math.max(1, FILMSTRIP_FRAMES - 1);
      probe.currentTime = Math.min(Math.max(0, t), Math.max(0, probeDuration - 0.05));
      await new Promise((resolve) => {
        probe.onseeked = resolve;
        setTimeout(resolve, 350);
      });
      if (token !== filmstripToken) return;

      tctx.drawImage(probe, 0, 0, thumbCanvas.width, thumbCanvas.height);
      const tile = document.createElement("img");
      tile.src = thumbCanvas.toDataURL("image/jpeg", 0.65);
      tile.alt = "";
      tile.style.cssText = "flex:1;min-width:0;height:100%;object-fit:cover;display:block;";
      filmstripTrack.appendChild(tile);
    }
  };

  const drawPreview = () => {
    if (mode !== "image" || !sourceImg.complete || !sourceImg.naturalWidth) return;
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

  const loadImageSource = (src, nextLabel = "Sticker") => {
    mode = "image";
    persistedStickerMeta = null;
    isSavedInSession = false;
    trimVideoEl.pause();
    previewVideoEl.pause();
    applyStageLayout("image");

    if (src.startsWith("blob:") && src !== imageObjectUrl) {
      revokeUrl(imageObjectUrl);
      imageObjectUrl = src;
    }

    cropSize = 1;
    offsetX = 0;
    offsetY = 0;
    label = nextLabel || "Sticker";

    sourceImg.onload = () => {
      emptyEl.style.display = "none";
      controlsEl.style.display = "flex";
      useBtn.disabled = false;
      saveBtn.disabled = false;
      statusEl.textContent = "";
      drawPreview();
    };
    sourceImg.onerror = () => {
      statusEl.textContent = "Could not load that image.";
    };
    sourceImg.src = src;
  };

  const loadVideoSource = (src, nextLabel = "Video Sticker") => {
    mode = "video";
    stampEmoji = "";
    stampBadge.textContent = "";
    isSavedInSession = false;
    persistedStickerMeta = null;
    bookmarkBtn.textContent = "☆";
    addFavBtn.textContent = "Add to Favourites";
    previewVideoEl.pause();
    applyStageLayout("trim");

    if (src.startsWith("blob:") && src !== videoObjectUrl) {
      revokeUrl(videoObjectUrl);
      videoObjectUrl = src;
    }

    label = nextLabel || "Video Sticker";
    videoDuration = 0;
    trimStartSec = 0;
    trimEndSec = MAX_STICKER_DURATION_SEC;
    trimRangeLabel.textContent = "0:00 - 0:05";
    statusEl.textContent = "Loading video...";

    trimVideoEl.onloadedmetadata = () => {
      videoDuration = Number.isFinite(trimVideoEl.duration) ? trimVideoEl.duration : 0;
      syncTrimWindowUi();
      try {
        trimVideoEl.currentTime = trimStartSec;
      } catch (_) {}
      void trimVideoEl.play?.().catch(() => {});
      statusEl.textContent = "";
      void buildFilmstrip(src);
    };

    trimVideoEl.ontimeupdate = () => {
      if (stage !== "trim") return;
      if (trimVideoEl.currentTime >= trimEndSec || trimVideoEl.currentTime < trimStartSec) {
        try {
          trimVideoEl.currentTime = trimStartSec;
        } catch (_) {}
      }
    };

    trimVideoEl.onerror = () => {
      statusEl.textContent = "Could not load that video.";
    };

    trimVideoEl.src = src;
    trimVideoEl.load();
  };

  const enterPreviewStage = () => {
    syncTrimWindowUi();
    trimVideoEl.pause();
    applyStageLayout("preview");

    if (previewVideoEl.src !== videoObjectUrl) {
      previewVideoEl.src = videoObjectUrl;
      previewVideoEl.load();
    }
    try {
      previewVideoEl.currentTime = trimStartSec;
    } catch (_) {}
    void previewVideoEl.play?.().catch(() => {});

    previewVideoEl.ontimeupdate = () => {
      if (stage !== "preview") return;
      if (previewVideoEl.currentTime >= trimEndSec || previewVideoEl.currentTime < trimStartSec) {
        try {
          previewVideoEl.currentTime = trimStartSec;
        } catch (_) {}
      }
    };
  };

  const exportImageStickerFile = async () => {
    const out = document.createElement("canvas");
    out.width = 512;
    out.height = 512;
    const ctx = out.getContext("2d");
    if (!ctx || !sourceImg.naturalWidth) return null;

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

  const recordTrimmedVideoStickerFile = async () => {
    if (
      typeof MediaRecorder === "undefined" ||
      !previewVideoEl.videoWidth ||
      !previewVideoEl.videoHeight ||
      typeof previewVideoEl.captureStream !== "function"
    ) {
      return null;
    }

    const mimeCandidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
    if (!mimeType) return null;

    const outCanvas = document.createElement("canvas");
    outCanvas.width = 360;
    outCanvas.height = 360;
    const ctx = outCanvas.getContext("2d");
    if (!ctx) return null;

    const stream = outCanvas.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks = [];
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const clipMs = Math.max(500, Math.min(MAX_STICKER_DURATION_SEC * 1000, (trimEndSec - trimStartSec) * 1000));
    previewVideoEl.pause();
    previewVideoEl.currentTime = trimStartSec;

    let rafId = 0;
    const drawLoop = () => {
      ctx.clearRect(0, 0, 360, 360);
      ctx.drawImage(previewVideoEl, 0, 0, 360, 360);
      if (stampEmoji) {
        ctx.font = "64px sans-serif";
        ctx.textAlign = "right";
        ctx.textBaseline = "bottom";
        ctx.fillText(stampEmoji, 340, 340);
      }
      rafId = requestAnimationFrame(drawLoop);
    };

    const stopped = new Promise((resolve) => {
      recorder.onstop = resolve;
    });

    recorder.start();
    await previewVideoEl.play?.().catch(() => {});
    drawLoop();

    await new Promise((resolve) => setTimeout(resolve, clipMs));
    cancelAnimationFrame(rafId);
    previewVideoEl.pause();
    recorder.stop();
    await stopped;

    const blob = new Blob(chunks, { type: mimeType });
    if (!blob.size) return null;
    const ext = mimeType.includes("mp4") ? "mp4" : "webm";
    const safeName = (label || "video-sticker").toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "video-sticker";
    return new File([blob], `${safeName}.${ext}`, { type: mimeType });
  };

  const captureFallbackFrameFile = async () => {
    const out = document.createElement("canvas");
    out.width = 512;
    out.height = 512;
    const ctx = out.getContext("2d");
    if (!ctx || !previewVideoEl.videoWidth) return null;
    ctx.drawImage(previewVideoEl, 0, 0, 512, 512);
    if (stampEmoji) {
      ctx.font = "84px sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillText(stampEmoji, 488, 488);
    }
    const blob = await new Promise((resolve) => out.toBlob(resolve, "image/png", 0.92));
    if (!blob) return null;
    return new File([blob], `${label || "sticker"}.png`, { type: "image/png" });
  };

  const saveStickerToPack = async (file, isVideoSticker) => {
    const prepared = isVideoSticker
      ? file
      : prepareImageForUpload
        ? await prepareImageForUpload(file)
        : file;

    const persisted = await uploadStickerFileBackend(prepared, {
      label,
      source: isVideoSticker ? "video_trim_5s" : "sticker_modal"
    });

    const mediaUrl = persisted?.url || persisted?.stickerUrl || persisted?.sticker_url || "";
    if (!mediaUrl) throw new Error("Save failed — sticker was not saved.");

    const finalId = persisted?.id || persisted?.stickerId || `vz-custom-${Date.now()}`;
    const savedSticker = {
      id: finalId,
      label: persisted?.label || label,
      emoji: stampEmoji || "",
      url: mediaUrl,
      mediaType: isVideoSticker ? "video" : "image",
      trimStartSec: isVideoSticker ? trimStartSec : undefined,
      trimEndSec: isVideoSticker ? trimEndSec : undefined
    };
    addSavedSticker?.(savedSticker);
    recordRecentSticker?.(savedSticker);
    isSavedInSession = true;
    persistedStickerMeta = savedSticker;
    bookmarkBtn.textContent = "★";
    addFavBtn.textContent = "Saved in Favourites";
    return savedSticker;
  };

  const finalize = async ({ saveToPack }) => {
    if (mode === "none") return;
    useBtn.disabled = true;
    saveBtn.disabled = true;
    addFavBtn.disabled = true;
    statusEl.textContent = saveToPack ? "Saving sticker..." : "Attaching sticker...";

    try {
      const key = `${kind}:${itemId}`;
      let finalUrl = "";
      let finalId = `vz-custom-${Date.now()}`;
      let isVideoSticker = mode === "video";

      if (isSavedInSession && persistedStickerMeta) {
        finalUrl = persistedStickerMeta.url;
        finalId = persistedStickerMeta.id;
        isVideoSticker = persistedStickerMeta.mediaType === "video";
      } else {
        let file = null;
        if (mode === "video") {
          file = await recordTrimmedVideoStickerFile();
          if (file) {
            isVideoSticker = true;
          } else {
            file = await captureFallbackFrameFile();
            isVideoSticker = false;
          }
        } else {
          file = await exportImageStickerFile();
          isVideoSticker = false;
        }

        if (!file) throw new Error("Failed to export sticker.");

        const localPreviewUrl = URL.createObjectURL(file);
        finalUrl = localPreviewUrl;

        if (saveToPack) {
          const persisted = await saveStickerToPack(file, isVideoSticker);
          finalUrl = persisted.url;
          finalId = persisted.id;
          revokeUrl(localPreviewUrl);
        }
      }

      setPendingAttachment?.(key, {
        type: "sticker",
        mediaType: isVideoSticker ? "video" : "image",
        stickerId: finalId,
        emoji: stampEmoji || "",
        stickerUrl: finalUrl,
        previewUrl: finalUrl,
        trimStartSec: isVideoSticker ? trimStartSec : undefined,
        trimEndSec: isVideoSticker ? trimEndSec : undefined,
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
      addFavBtn.disabled = false;
      statusEl.textContent = err instanceof Error ? err.message : "Could not create sticker.";
      showComposerNotice?.(panel, statusEl.textContent);
    }
  };

  // Drag 5s window across filmstrip
  let dragging = false;
  let dragStartX = 0;
  let dragStartSec = 0;

  filmstripWrap.addEventListener("pointerdown", (e) => {
    const rect = filmstripWrap.getBoundingClientRect();
    if (!rect.width || !videoDuration) return;
    dragging = true;
    dragStartX = e.clientX;
    dragStartSec = trimStartSec;
    filmstripWrap.setPointerCapture?.(e.pointerId);

    const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const clamped = clampStickerTrimWindow(clickRatio * videoDuration, videoDuration, MAX_STICKER_DURATION_SEC);
    trimStartSec = clamped.startSec;
    trimEndSec = clamped.endSec;
    syncTrimWindowUi();
  });

  filmstripWrap.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const rect = filmstripWrap.getBoundingClientRect();
    if (!rect.width || !videoDuration) return;
    const deltaSec = ((e.clientX - dragStartX) / rect.width) * videoDuration;
    const clamped = clampStickerTrimWindow(dragStartSec + deltaSec, videoDuration, MAX_STICKER_DURATION_SEC);
    trimStartSec = clamped.startSec;
    trimEndSec = clamped.endSec;
    syncTrimWindowUi();
  });

  const endDrag = () => {
    if (!dragging) return;
    dragging = false;
    try {
      trimVideoEl.currentTime = trimStartSec;
    } catch (_) {}
  };
  filmstripWrap.addEventListener("pointerup", endDrag);
  filmstripWrap.addEventListener("pointercancel", endDrag);

  backdrop.querySelector("#vz-cs-close")?.addEventListener("click", cleanup);
  backdrop.querySelector("#vz-cs-trim-cancel")?.addEventListener("click", cleanup);
  backdrop.querySelector("#vz-cs-preview-close")?.addEventListener("click", cleanup);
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
    const activeSrc = activeVideo?.currentSrc || activeVideo?.src || "";
    if (activeSrc) {
      loadVideoSource(activeSrc, "Reel Clip");
      return;
    }
    /** @type {HTMLInputElement | null} */ (panel.querySelector(".vz-custom-sticker-input"))?.click();
  });

  backdrop.querySelector("#vz-cs-trim-done")?.addEventListener("click", enterPreviewStage);
  backdrop.querySelector("#vz-cs-retrim")?.addEventListener("click", () => {
    previewVideoEl.pause();
    applyStageLayout("trim");
    syncTrimWindowUi();
    try {
      trimVideoEl.currentTime = trimStartSec;
    } catch (_) {}
    void trimVideoEl.play?.().catch(() => {});
  });

  const cycleStamp = () => {
    const idx = QUICK_STAMPS.indexOf(stampEmoji);
    stampEmoji = QUICK_STAMPS[(idx + 1) % QUICK_STAMPS.length];
    stampBadge.textContent = stampEmoji;
    // Stamp is baked into the recorded/captured file on save/send; reset session cache if already saved
    if (isSavedInSession) {
      isSavedInSession = false;
      persistedStickerMeta = null;
      bookmarkBtn.textContent = "☆";
      addFavBtn.textContent = "Add to Favourites";
    }
  };
  backdrop.querySelector("#vz-cs-stamp-cycle")?.addEventListener("click", cycleStamp);

  const handleSaveOnly = async () => {
    if (mode !== "video" || isSavedInSession) return;
    addFavBtn.disabled = true;
    statusEl.textContent = "Saving to favourites...";
    try {
      const file = (await recordTrimmedVideoStickerFile()) || (await captureFallbackFrameFile());
      if (!file) throw new Error("Could not export sticker.");
      await saveStickerToPack(file, file.type.startsWith("video/"));
      statusEl.textContent = "Saved to favourites.";
    } catch (err) {
      statusEl.textContent = err instanceof Error ? err.message : "Could not save sticker.";
    } finally {
      addFavBtn.disabled = false;
    }
  };

  bookmarkBtn.addEventListener("click", () => void handleSaveOnly());
  addFavBtn.addEventListener("click", () => void handleSaveOnly());
  backdrop.querySelector("#vz-cs-send-sticker")?.addEventListener("click", () => void finalize({ saveToPack: isSavedInSession }));

  const onControlsChange = () => {
    cropSize = Math.max(
      0.35,
      Math.min(1, Number(/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-zoom")).value || 100) / 100)
    );
    offsetX = Math.max(
      -100,
      Math.min(100, Number(/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-px")).value || 0))
    );
    offsetY = Math.max(
      -100,
      Math.min(100, Number(/** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-py")).value || 0))
    );
    label = "Sticker";
    drawPreview();
  };

  backdrop.querySelector("#vz-cs-zoom")?.addEventListener("input", onControlsChange);
  backdrop.querySelector("#vz-cs-px")?.addEventListener("input", onControlsChange);
  backdrop.querySelector("#vz-cs-py")?.addEventListener("input", onControlsChange);

  useBtn.addEventListener("click", () => void finalize({ saveToPack: false }));
  saveBtn.addEventListener("click", () => void finalize({ saveToPack: true }));

  /** @type {any} */ (backdrop)._loadCropFile = (file) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const name = (file.name || "Sticker").replace(/\.[^.]+$/, "").slice(0, 14) || "Sticker";
    if (file.type?.startsWith("video/")) {
      loadVideoSource(url, name);
    } else {
      loadImageSource(url, name);
    }
  };

  document.body.appendChild(backdrop);
  return backdrop;
}

export { deleteSavedSticker };
