// StickerCreatorModal.jsx
import { uploadStickerFileBackend } from "./platform.js";
import { deleteSavedSticker } from "./comments.js";

export const MAX_STICKER_DURATION_SEC = 5;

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
 * Opens the Create Sticker sheet for a comment panel.
 * Supports:
 *  - From Image (file input -> square crop)
 *  - From Video (full-screen 5s trim & loop + frame capture)
 *  - Use in Comment (attaches pending sticker without polluting Saved)
 *  - Save & Use (saves via platform.js to backend, saves to Saved stickers, attaches to comment)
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
  let cropSize = 1; // 0.35 .. 1.0 of min(width, height)
  let offsetX = 0;  // -100 .. 100
  let offsetY = 0;  // -100 .. 100
  let mode = "none"; // "none" | "image" | "video"
  let videoDuration = 0;
  let trimStartSec = 0;
  let trimEndSec = MAX_STICKER_DURATION_SEC;

  const revokeUrl = (url) => {
    if (typeof url === "string" && url.startsWith("blob:")) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {}
    }
  };

  const cleanup = () => {
    revokeUrl(imageObjectUrl);
    revokeUrl(videoObjectUrl);
    imageObjectUrl = "";
    videoObjectUrl = "";
    document.getElementById("vz-create-sticker-sheet")?.remove();
  };

  const backdrop = document.createElement("div");
  backdrop.id = "vz-create-sticker-sheet";
  backdrop.style.cssText =
    "position:fixed;inset:0;z-index:100002;background:rgba(15,23,42,0.68);display:flex;align-items:flex-end;";

  backdrop.innerHTML = `
    <div id="vz-cs-card" style="width:100%;background:#ffffff;color:#161823;border-radius:18px 18px 0 0;padding:14px 16px 22px;display:flex;flex-direction:column;gap:12px;max-height:90dvh;overflow-y:auto;transition:all 140ms ease;">
      <div style="display:flex;align-items:center;justify-content:space-between;">
        <strong id="vz-cs-title" style="font-size:15px;">Create Sticker</strong>
        <button type="button" id="vz-cs-close" style="border:0;background:#f1f2f4;color:#161823;width:30px;height:30px;border-radius:999px;font-weight:700;cursor:pointer;">✕</button>
      </div>

      <div style="display:flex;gap:8px;">
        <button type="button" id="vz-cs-photo" style="flex:1;padding:10px 12px;border-radius:12px;border:1px solid #d1d5db;background:#f9fafb;color:#161823;font-size:13px;font-weight:600;cursor:pointer;">From Image</button>
        <button type="button" id="vz-cs-video" style="flex:1;padding:10px 12px;border-radius:12px;border:1px solid #d1d5db;background:#f9fafb;color:#161823;font-size:13px;font-weight:600;cursor:pointer;">Trim Video (5s)</button>
      </div>

      <div id="vz-cs-video-stage" style="display:none;flex-direction:column;gap:10px;padding:12px;border-radius:14px;background:#0f172a;color:#ffffff;">
        <div style="display:flex;align-items:center;justify-content:space-between;font-size:12px;">
          <span style="font-weight:700;">Sticker Trim Window (max ${MAX_STICKER_DURATION_SEC}s)</span>
          <span id="vz-cs-trim-range" style="font-variant-numeric:tabular-nums;color:#fde047;font-weight:700;">0:00 - 0:05</span>
        </div>
        <video id="vz-cs-video-el" playsinline muted loop preload="metadata" style="width:100%;max-height:46dvh;border-radius:12px;background:#000;object-fit:contain;"></video>
        <label style="display:flex;flex-direction:column;gap:6px;font-size:12px;color:#e2e8f0;">
          <span>Start time</span>
          <input id="vz-cs-trim-start" type="range" min="0" max="0" step="0.1" value="0" style="width:100%;" />
        </label>
        <div style="display:flex;gap:8px;">
          <button type="button" id="vz-cs-preview-loop" style="flex:1;padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.12);color:#ffffff;font-size:12px;font-weight:600;cursor:pointer;">Replay Clip</button>
          <button type="button" id="vz-cs-snap-frame" style="flex:1;padding:8px 10px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);background:rgba(255,255,255,0.12);color:#ffffff;font-size:12px;font-weight:600;cursor:pointer;">Crop Still Frame</button>
        </div>
      </div>

      <div id="vz-cs-image-stage" style="display:flex;flex-direction:column;align-items:center;gap:8px;padding:10px;border-radius:14px;background:#f4f5f7;">
        <canvas id="vz-cs-canvas" width="240" height="240" style="width:220px;height:220px;border-radius:14px;background:#ffffff;border:1px solid #e5e7eb;"></canvas>
        <img id="vz-cs-source" alt="" style="display:none;" />
        <div id="vz-cs-empty" style="font-size:12px;color:#73767d;">Choose a photo or pick a video to trim up to 5 seconds.</div>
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

      <input id="vz-cs-label" type="text" maxlength="20" placeholder="Sticker label (optional)" style="padding:9px 12px;border-radius:10px;border:1px solid #d1d5db;font-size:13px;" />

      <div id="vz-cs-status" style="font-size:12px;color:#991b1b;min-height:16px;"></div>

      <div style="display:flex;gap:8px;">
        <button type="button" id="vz-cs-use" disabled style="flex:1;padding:11px 12px;border-radius:12px;border:0;background:#fef08a;color:#161823;font-size:13px;font-weight:700;cursor:pointer;">Use in Comment</button>
        <button type="button" id="vz-cs-save" disabled style="flex:1;padding:11px 12px;border-radius:12px;border:0;background:#161823;color:#ffffff;font-size:13px;font-weight:700;cursor:pointer;">Save &amp; Use</button>
      </div>
    </div>
  `;

  const cardEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-card"));
  const titleEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-title"));
  const videoStage = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-video-stage"));
  const imageStage = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-image-stage"));
  const trimVideoEl = /** @type {HTMLVideoElement} */ (backdrop.querySelector("#vz-cs-video-el"));
  const trimStartInput = /** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-trim-start"));
  const trimRangeLabel = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-trim-range"));
  const canvas = /** @type {HTMLCanvasElement} */ (backdrop.querySelector("#vz-cs-canvas"));
  const sourceImg = /** @type {HTMLImageElement} */ (backdrop.querySelector("#vz-cs-source"));
  const emptyEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-empty"));
  const controlsEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-controls"));
  const statusEl = /** @type {HTMLElement} */ (backdrop.querySelector("#vz-cs-status"));
  const useBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-cs-use"));
  const saveBtn = /** @type {HTMLButtonElement} */ (backdrop.querySelector("#vz-cs-save"));
  const labelInput = /** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-label"));

  const applyFullScreenLayout = (fullScreen) => {
    if (fullScreen) {
      backdrop.style.alignItems = "stretch";
      cardEl.style.borderRadius = "0";
      cardEl.style.maxHeight = "100dvh";
      cardEl.style.height = "100dvh";
      titleEl.textContent = "Trim Video Sticker";
    } else {
      backdrop.style.alignItems = "flex-end";
      cardEl.style.borderRadius = "18px 18px 0 0";
      cardEl.style.maxHeight = "90dvh";
      cardEl.style.height = "auto";
      titleEl.textContent = "Create Sticker";
    }
  };

  const syncTrimWindowUi = () => {
    const clamped = clampStickerTrimWindow(trimStartInput.value, videoDuration, MAX_STICKER_DURATION_SEC);
    trimStartSec = clamped.startSec;
    trimEndSec = clamped.endSec;
    trimRangeLabel.textContent = `${formatTrimTime(trimStartSec)} - ${formatTrimTime(trimEndSec)}`;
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
    applyFullScreenLayout(false);
    videoStage.style.display = "none";
    imageStage.style.display = "flex";
    trimVideoEl.pause();

    if (src.startsWith("blob:") && src !== imageObjectUrl) {
      revokeUrl(imageObjectUrl);
      imageObjectUrl = src;
    }

    cropSize = 1;
    offsetX = 0;
    offsetY = 0;
    label = nextLabel || "Sticker";
    labelInput.value = label;
    /** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-zoom")).value = "100";
    /** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-px")).value = "0";
    /** @type {HTMLInputElement} */ (backdrop.querySelector("#vz-cs-py")).value = "0";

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
    applyFullScreenLayout(true);
    imageStage.style.display = "none";
    controlsEl.style.display = "none";
    videoStage.style.display = "flex";

    if (src.startsWith("blob:") && src !== videoObjectUrl) {
      revokeUrl(videoObjectUrl);
      videoObjectUrl = src;
    }

    label = nextLabel || "Video Sticker";
    labelInput.value = label;
    trimStartSec = 0;
    trimEndSec = MAX_STICKER_DURATION_SEC;
    trimStartInput.value = "0";
    trimRangeLabel.textContent = "0:00 - 0:05";
    statusEl.textContent = "Loading video...";
    useBtn.disabled = true;
    saveBtn.disabled = true;

    trimVideoEl.onloadedmetadata = () => {
      videoDuration = Number.isFinite(trimVideoEl.duration) ? trimVideoEl.duration : 0;
      const maxStart = Math.max(0, videoDuration - MAX_STICKER_DURATION_SEC);
      trimStartInput.max = String(maxStart.toFixed(2));
      syncTrimWindowUi();
      try {
        trimVideoEl.currentTime = trimStartSec;
      } catch (_) {}
      void trimVideoEl.play?.().catch(() => {});
      useBtn.disabled = false;
      saveBtn.disabled = false;
      statusEl.textContent = "";
    };

    trimVideoEl.ontimeupdate = () => {
      if (mode !== "video") return;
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

  const captureVideoFrameToImage = () => {
    if (!trimVideoEl.videoWidth || !trimVideoEl.videoHeight) {
      statusEl.textContent = "Video frame not ready yet.";
      return;
    }
    const snap = document.createElement("canvas");
    snap.width = trimVideoEl.videoWidth;
    snap.height = trimVideoEl.videoHeight;
    const ctx = snap.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(trimVideoEl, 0, 0, snap.width, snap.height);
    loadImageSource(snap.toDataURL("image/png"), label || "Frame");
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
      !trimVideoEl.videoWidth ||
      !trimVideoEl.videoHeight ||
      typeof trimVideoEl.captureStream !== "function"
    ) {
      return null;
    }

    const mimeCandidates = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
    const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || "";
    if (!mimeType) return null;

    const canvasStream = document.createElement("canvas");
    canvasStream.width = 360;
    canvasStream.height = 360;
    const ctx = canvasStream.getContext("2d");
    if (!ctx) return null;

    const stream = canvasStream.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks = [];

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    const clipDurationMs = Math.max(500, Math.min(MAX_STICKER_DURATION_SEC * 1000, (trimEndSec - trimStartSec) * 1000));
    trimVideoEl.pause();
    trimVideoEl.currentTime = trimStartSec;

    let rafId = 0;
    const drawLoop = () => {
      ctx.clearRect(0, 0, 360, 360);
      ctx.drawImage(trimVideoEl, 0, 0, 360, 360);
      rafId = requestAnimationFrame(drawLoop);
    };

    const stopped = new Promise((resolve) => {
      recorder.onstop = resolve;
    });

    recorder.start();
    await trimVideoEl.play?.().catch(() => {});
    drawLoop();

    await new Promise((resolve) => setTimeout(resolve, clipDurationMs));
    cancelAnimationFrame(rafId);
    trimVideoEl.pause();
    recorder.stop();
    await stopped;

    const blob = new Blob(chunks, { type: mimeType });
    if (!blob.size) return null;

    const ext = mimeType.includes("mp4") ? "mp4" : "webm";
    const safeName = (label || "video-sticker").toLowerCase().replace(/[^a-z0-9_-]+/g, "-") || "video-sticker";
    return new File([blob], `${safeName}.${ext}`, { type: mimeType });
  };

  const finalize = async ({ saveToPack }) => {
    if (mode === "none") return;
    useBtn.disabled = true;
    saveBtn.disabled = true;
    statusEl.textContent = saveToPack ? "Saving sticker..." : "Attaching sticker...";

    try {
      const key = `${kind}:${itemId}`;
      let file = null;
      let isVideoSticker = false;

      if (mode === "video") {
        syncTrimWindowUi();
        file = await recordTrimmedVideoStickerFile();
        if (file) {
          isVideoSticker = true;
        } else {
          // Fallback to cropped frame if browser/WebView lacks MediaRecorder
          captureVideoFrameToImage();
          file = await exportImageStickerFile();
        }
      } else {
        file = await exportImageStickerFile();
      }

      if (!file) throw new Error("Failed to export sticker.");

      const localPreviewUrl = URL.createObjectURL(file);
      let finalUrl = "";
      let finalId = `vz-custom-${Date.now()}`;

      if (saveToPack) {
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

        finalUrl = mediaUrl;
        finalId = persisted?.id || persisted?.stickerId || finalId;
        const savedSticker = {
          id: finalId,
          label: persisted?.label || label,
          emoji: "",
          url: mediaUrl,
          mediaType: isVideoSticker ? "video" : "image",
          trimStartSec: isVideoSticker ? trimStartSec : undefined,
          trimEndSec: isVideoSticker ? trimEndSec : undefined
        };
        addSavedSticker?.(savedSticker);
        recordRecentSticker?.(savedSticker);
        revokeUrl(localPreviewUrl);
      }

      setPendingAttachment?.(key, {
        type: "sticker",
        mediaType: isVideoSticker ? "video" : "image",
        stickerId: finalId,
        emoji: "",
        stickerUrl: finalUrl || localPreviewUrl,
        previewUrl: finalUrl || localPreviewUrl,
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
    const activeSrc = activeVideo?.currentSrc || activeVideo?.src || "";
    if (activeSrc) {
      loadVideoSource(activeSrc, "Reel Clip");
      return;
    }
    /** @type {HTMLInputElement | null} */ (panel.querySelector(".vz-custom-sticker-input"))?.click();
  });

  trimStartInput.addEventListener("input", () => {
    syncTrimWindowUi();
    try {
      trimVideoEl.currentTime = trimStartSec;
    } catch (_) {}
  });

  backdrop.querySelector("#vz-cs-preview-loop")?.addEventListener("click", () => {
    syncTrimWindowUi();
    try {
      trimVideoEl.currentTime = trimStartSec;
    } catch (_) {}
    void trimVideoEl.play?.().catch(() => {});
  });

  backdrop.querySelector("#vz-cs-snap-frame")?.addEventListener("click", captureVideoFrameToImage);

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
    label = (labelInput.value || "Sticker").trim() || "Sticker";
    drawPreview();
  };

  backdrop.querySelector("#vz-cs-zoom")?.addEventListener("input", onControlsChange);
  backdrop.querySelector("#vz-cs-px")?.addEventListener("input", onControlsChange);
  backdrop.querySelector("#vz-cs-py")?.addEventListener("input", onControlsChange);
  labelInput.addEventListener("input", () => {
    label = (labelInput.value || "Sticker").trim() || "Sticker";
  });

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
