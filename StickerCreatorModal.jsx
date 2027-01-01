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
