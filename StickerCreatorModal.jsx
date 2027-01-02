// StickerCreatorModal.jsx
import { uploadStickerFileBackend } from "./platform.js";
import { deleteSavedSticker } from "./comments.js";

export const MAX_STICKER_DURATION_SEC = 5;

const FILMSTRIP_FRAMES = 8;
const QUICK_STAMPS = ["", "🔥", "😂", "😍", "💯", "👀"];

export function clampStickerTrimWindow(
  startSec,
  durationSec,
  maxSec = MAX_STICKER_DURATION_SEC
) {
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
  return `${mins}:${String(total % 60).padStart(2, "0")}`;
}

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
  let mode = "none";
  let stage = "picker";
  let videoDuration = 0;
  let trimStartSec = 0;
  let trimEndSec = MAX_STICKER_DURATION_SEC;
  let stampEmoji = "";
  let overlayText = "";
  let textColor = "#ffffff";
  let textSize = 42;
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

    try {
      trimVideoEl.pause();
      previewVideoEl.pause();
    } catch (_) {}

    revokeUrl(imageObjectUrl);
    revokeUrl(videoObjectUrl);

    imageObjectUrl = "";
    videoObjectUrl = "";

    document.getElementById("vz-create-sticker-sheet")?.remove();
  };

  const backdrop = document.createElement("div");
  backdrop.id = "vz-create-sticker-sheet";

  backdrop.style.cssText = `
    position:fixed;
    inset:0;
    z-index:100002;
    background:rgba(15,23,42,.76);
    display:flex;
    align-items:flex-end;
    font-family:Arial,sans-serif;
  `;

  backdrop.innerHTML = `
    <div id="vz-cs-card"
      style="
        width:100%;
        background:#fff;
        color:#161823;
        border-radius:20px 20px 0 0;
        padding:14px 16px 24px;
        display:flex;
        flex-direction:column;
        gap:12px;
        max-height:92dvh;
        overflow-y:auto;
        box-sizing:border-box;
      ">

      <div id="vz-cs-top-light"
        style="display:flex;align-items:center;justify-content:space-between;">
        <strong style="font-size:16px;">Create Sticker</strong>
        <button type="button" id="vz-cs-close"
          style="border:0;background:#f1f2f4;color:#161823;width:34px;height:34px;border-radius:50%;font-size:17px;">
          ✕
        </button>
      </div>

      <div id="vz-cs-top-trim"
        style="display:none;align-items:center;justify-content:space-between;color:white;z-index:3;">
        <button type="button" id="vz-cs-trim-cancel"
          style="border:0;background:#202020;color:white;padding:9px 13px;border-radius:20px;font-weight:700;">
          Cancel
        </button>

        <div style="text-align:center;">
          <strong style="font-size:17px;">Trim video</strong>
          <div id="vz-cs-trim-range"
            style="font-size:12px;color:#ddd;">0:00 - 0:05</div>
        </div>

        <button type="button" id="vz-cs-trim-done"
          style="border:0;background:#202020;color:#4ade80;padding:9px 14px;border-radius:20px;font-weight:700;">
          Done
        </button>
      </div>

      <div id="vz-cs-top-preview"
        style="display:none;align-items:center;justify-content:space-between;color:white;z-index:3;">

        <button type="button" id="vz-cs-preview-close"
          style="border:0;background:#222;color:white;width:36px;height:36px;border-radius:50%;">
          ✕
        </button>

        <div style="display:flex;gap:7px;">
          <button type="button" id="vz-cs-retrim"
            style="border:0;background:#222;color:white;padding:9px 12px;border-radius:20px;font-weight:700;">
            ✂ Trim
          </button>

          <button type="button" id="vz-cs-bookmark"
            style="border:0;background:#222;color:white;width:38px;border-radius:50%;font-size:19px;">
            ☆
          </button>

          <button type="button" id="vz-cs-stamp-cycle"
            style="border:0;background:#222;color:white;padding:9px 12px;border-radius:20px;">
            ☺ Stamp
          </button>
        </div>
      </div>

      <div id="vz-cs-source-row" style="display:flex;gap:7px;">
        <button type="button" id="vz-cs-photo"
          style="flex:1;padding:12px 5px;border-radius:12px;border:1px solid #ddd;background:#f8f8f8;font-weight:700;">
          ▧ Picture
        </button>

        <button type="button" id="vz-cs-video"
          style="flex:1;padding:12px 5px;border-radius:12px;border:1px solid #ddd;background:#f8f8f8;font-weight:700;">
          ▷ Video
        </button>

        <button type="button" id="vz-cs-text"
          style="flex:1;padding:12px 5px;border-radius:12px;border:1px solid #ddd;background:#f8f8f8;font-weight:700;">
          T Text
        </button>
      </div>

      <div id="vz-cs-trim-stage"
        style="
          display:none;
          position:fixed;
          inset:0;
          z-index:1;
          flex-direction:column;
          justify-content:flex-end;
          padding:16px 16px 26px;
          background:#000;
          box-sizing:border-box;
        ">

        <video id="vz-cs-trim-video"
          playsinline muted loop preload="metadata"
          style="
            position:fixed;
            inset:0;
            width:100vw;
            height:100dvh;
            background:#000;
            object-fit:contain;
            z-index:0;
          ">
        </video>

        <div id="vz-cs-filmstrip-wrap"
          style="
            position:relative;
            z-index:3;
            height:58px;
            border-radius:10px;
            overflow:hidden;
            background:#222;
            user-select:none;
            touch-action:none;
          ">

          <div id="vz-cs-filmstrip-track"
            style="display:flex;width:100%;height:100%;"></div>

          <div id="vz-cs-dim-left"
            style="position:absolute;top:0;bottom:0;left:0;width:0;background:rgba(0,0,0,.65);pointer-events:none;">
          </div>

          <div id="vz-cs-dim-right"
            style="position:absolute;top:0;bottom:0;right:0;width:0;background:rgba(0,0,0,.65);pointer-events:none;">
          </div>

          <div id="vz-cs-trim-box"
            style="
              position:absolute;
              top:0;
              bottom:0;
              left:0;
              width:100%;
              border:3px solid #facc15;
              border-radius:8px;
              box-sizing:border-box;
              cursor:grab;
              display:flex;
              align-items:center;
              justify-content:space-between;
            ">
            <span style="width:10px;height:27px;background:#facc15;border-radius:4px;"></span>
            <span style="width:10px;height:27px;background:#facc15;border-radius:4px;"></span>
          </div>
        </div>

        <div style="position:relative;z-index:3;color:white;text-align:center;font-size:12px;margin-top:10px;">
          Drag the yellow frame to choose your sticker clip
        </div>
      </div>

      <div id="vz-cs-preview-stage"
        style="display:none;position:fixed;inset:0;z-index:1;pointer-events:none;">

        <video id="vz-cs-preview-video"
          playsinline muted loop preload="metadata"
          style="
            position:fixed;
            inset:0;
            width:100vw;
            height:100dvh;
            background:#000;
            object-fit:contain;
          ">
        </video>

        <div id="vz-cs-stamp-badge"
          style="
            position:fixed;
            bottom:110px;
            right:22px;
            font-size:48px;
            line-height:1;
            filter:drop-shadow(0 4px 10px #000);
            pointer-events:none;
            z-index:2;
          ">
        </div>

        <div id="vz-cs-video-text"
          style="
            position:fixed;
            top:50%;
            left:50%;
            transform:translate(-50%,-50%);
            width:85%;
            text-align:center;
            font-size:30px;
            font-weight:900;
            color:white;
            text-shadow:2px 2px 5px #000;
            overflow-wrap:anywhere;
            z-index:2;
          ">
        </div>
      </div>

      <div id="vz-cs-image-stage"
        style="
          display:flex;
          flex-direction:column;
          align-items:center;
          gap:10px;
          padding:12px;
          border-radius:15px;
          background:#f3f4f6;
        ">

        <canvas id="vz-cs-canvas"
          width="512"
          height="512"
          style="
            width:min(100%,260px);
            aspect-ratio:1;
            border-radius:15px;
            background:#fff;
            border:1px solid #e5e7eb;
            object-fit:contain;
          ">
        </canvas>

        <img id="vz-cs-source" alt="" style="display:none;" />

        <div id="vz-cs-empty"
          style="font-size:12px;color:#73767d;text-align:center;">
          Choose a picture, video or create a text sticker.
        </div>
      </div>

      <div id="vz-cs-controls"
        style="display:none;flex-direction:column;gap:10px;">

        <label style="display:flex;align-items:center;gap:10px;font-size:12px;">
          <strong style="width:52px;">Zoom</strong>
          <input id="vz-cs-zoom" type="range" min="35" max="100" value="100" style="flex:1;">
        </label>

        <label style="display:flex;align-items:center;gap:10px;font-size:12px;">
          <strong style="width:52px;">Pan X</strong>
          <input id="vz-cs-px" type="range" min="-100" max="100" value="0" style="flex:1;">
        </label>

        <label style="display:flex;align-items:center;gap:10px;font-size:12px;">
          <strong style="width:52px;">Pan Y</strong>
          <input id="vz-cs-py" type="range" min="-100" max="100" value="0" style="flex:1;">
        </label>
      </div>

      <div id="vz-cs-text-controls"
        style="display:none;flex-direction:column;gap:10px;">

        <textarea id="vz-cs-text-input"
          maxlength="120"
          placeholder="Write your sticker text..."
          style="
            width:100%;
            min-height:75px;
            resize:vertical;
            border:1px solid #ddd;
            border-radius:12px;
            padding:12px;
            font-size:15px;
            box-sizing:border-box;
            outline:none;
          ">
        </textarea>

        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;">
          <label style="font-size:12px;font-weight:700;">
            Text colour
            <input id="vz-cs-text-color" type="color" value="#ffffff"
              style="display:block;width:45px;height:35px;margin-top:5px;">
          </label>

          <label style="font-size:12px;font-weight:700;flex:1;">
            Text size
            <input id="vz-cs-text-size" type="range" min="18" max="76" value="42"
              style="display:block;width:100%;margin-top:10px;">
          </label>
        </div>
      </div>

      <div id="vz-cs-status"
        style="position:relative;z-index:3;font-size:12px;color:#991b1b;min-height:16px;text-align:center;">
      </div>

      <div id="vz-cs-footer-image" style="display:flex;gap:8px;">
        <button type="button" id="vz-cs-use" disabled
          style="
            flex:1;
            padding:13px;
            border-radius:12px;
            border:0;
            background:#facc15;
            color:#161823;
            font-size:13px;
            font-weight:800;
          ">
          Use in Comment
        </button>

        <button type="button" id="vz-cs-save" disabled
          style="
            flex:1;
            padding:13px;
            border-radius:12px;
            border:0;
            background:#161823;
            color:white;
            font-size:13px;
            font-weight:800;
          ">
          Save & Use
        </button>
      </div>

      <div id="vz-cs-footer-preview"
        style="display:none;position:relative;z-index:3;align-items:center;gap:10px;">

        <button type="button" id="vz-cs-add-fav"
          style="
            flex:1;
            padding:14px;
            border-radius:999px;
            border:0;
            background:rgba(30,30,30,.9);
            color:white;
            font-size:13px;
            font-weight:800;
          ">
          ☆ Add to Favourites
        </button>

        <button type="button" id="vz-cs-send-sticker"
          aria-label="Send sticker"
          style="
            width:50px;
            height:50px;
            border-radius:50%;
            border:0;
            background:#22c55e;
            color:white;
            font-size:20px;
            font-weight:900;
          ">
          ➤
        </button>
      </div>
    </div>
  `;

  const get = (selector) => backdrop.querySelector(selector);

  const cardEl = get("#vz-cs-card");
  const topLight = get("#vz-cs-top-light");
  const topTrim = get("#vz-cs-top-trim");
  const topPreview = get("#vz-cs-top-preview");
  const sourceRow = get("#vz-cs-source-row");
  const trimStage = get("#vz-cs-trim-stage");
  const previewStage = get("#vz-cs-preview-stage");
  const imageStage = get("#vz-cs-image-stage");
  const footerImage = get("#vz-cs-footer-image");
  const footerPreview = get("#vz-cs-footer-preview");

  const trimVideoEl = get("#vz-cs-trim-video");
  const previewVideoEl = get("#vz-cs-preview-video");
  const filmstripWrap = get("#vz-cs-filmstrip-wrap");
  const filmstripTrack = get("#vz-cs-filmstrip-track");
  const dimLeft = get("#vz-cs-dim-left");
  const dimRight = get("#vz-cs-dim-right");
  const trimBox = get("#vz-cs-trim-box");
  const trimRangeLabel = get("#vz-cs-trim-range");

  const stampBadge = get("#vz-cs-stamp-badge");
  const videoText = get("#vz-cs-video-text");
  const bookmarkBtn = get("#vz-cs-bookmark");
  const addFavBtn = get("#vz-cs-add-fav");

  const canvas = get("#vz-cs-canvas");
  const sourceImg = get("#vz-cs-source");
  const emptyEl = get("#vz-cs-empty");
  const controlsEl = get("#vz-cs-controls");
  const textControlsEl = get("#vz-cs-text-controls");
  const textInput = get("#vz-cs-text-input");
  const textColorInput = get("#vz-cs-text-color");
  const textSizeInput = get("#vz-cs-text-size");

  const statusEl = get("#vz-cs-status");
  const useBtn = get("#vz-cs-use");
  const saveBtn = get("#vz-cs-save");

  const applyStageLayout = (nextStage) => {
    stage = nextStage;

    const isDark = nextStage === "trim" || nextStage === "preview";

    if (isDark) {
      backdrop.style.alignItems = "stretch";

      cardEl.style.cssText = `
        position:relative;
        z-index:2;
        width:100%;
        height:100dvh;
        max-height:100dvh;
        background:transparent;
        color:white;
        border-radius:0;
        padding:16px 16px 24px;
        display:flex;
        flex-direction:column;
        justify-content:space-between;
        gap:12px;
        overflow:hidden;
        box-sizing:border-box;
      `;

      statusEl.style.color = "#fca5a5";
    } else {
      backdrop.style.alignItems = "flex-end";

      cardEl.style.cssText = `
        width:100%;
        height:auto;
        max-height:92dvh;
        background:white;
        color:#161823;
        border-radius:20px 20px 0 0;
        padding:14px 16px 24px;
        display:flex;
        flex-direction:column;
        gap:12px;
        overflow-y:auto;
        box-sizing:border-box;
      `;

      statusEl.style.color = "#991b1b";
    }

    topLight.style.display = isDark ? "none" : "flex";
    topTrim.style.display = nextStage === "trim" ? "flex" : "none";
    topPreview.style.display = nextStage === "preview" ? "flex" : "none";

    sourceRow.style.display = isDark ? "none" : "flex";

    trimStage.style.display = nextStage === "trim" ? "flex" : "none";
    previewStage.style.display = nextStage === "preview" ? "block" : "none";

    imageStage.style.display = isDark ? "none" : "flex";

    controlsEl.style.display =
      nextStage === "image" && mode === "image" ? "flex" : "none";

    textControlsEl.style.display =
      nextStage === "image" && (mode === "image" || mode === "text") ? "flex" : "none";

    footerImage.style.display = isDark ? "none" : "flex";
    footerPreview.style.display = nextStage === "preview" ? "flex" : "none";
  };

  const syncTrimWindowUi = () => {
    const clamped = clampStickerTrimWindow(
      trimStartSec,
      videoDuration,
      MAX_STICKER_DURATION_SEC
    );

    trimStartSec = clamped.startSec;
    trimEndSec = clamped.endSec;

    trimRangeLabel.textContent =
      `${formatTrimTime(trimStartSec)} - ${formatTrimTime(trimEndSec)}`;

    const safeDur = videoDuration > 0
      ? videoDuration
      : MAX_STICKER_DURATION_SEC;

    const leftPct = Math.max(
      0,
      Math.min(100, (trimStartSec / safeDur) * 100)
    );

    const rawWidthPct = ((trimEndSec - trimStartSec) / safeDur) * 100;
    const widthPct = Math.max(
      10,
      Math.min(100 - leftPct, rawWidthPct)
    );

    const rightPct = Math.max(0, 100 - leftPct - widthPct);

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

    const probeDuration =
      Number.isFinite(probe.duration) && probe.duration > 0
        ? probe.duration
        : videoDuration;

    if (!probeDuration) return;

    if (!videoDuration) {
      videoDuration = probeDuration;
      syncTrimWindowUi();
    }

    const thumbCanvas = document.createElement("canvas");
    thumbCanvas.width = 72;
    thumbCanvas.height = 56;

    const ctx = thumbCanvas.getContext("2d");
    if (!ctx) return;

    for (let i = 0; i < FILMSTRIP_FRAMES; i++) {
      if (token !== filmstripToken) return;

      const t = (probeDuration * i) / Math.max(1, FILMSTRIP_FRAMES - 1);

      probe.currentTime = Math.min(
        Math.max(0, t),
        Math.max(0, probeDuration - 0.05)
      );

      await new Promise((resolve) => {
        probe.onseeked = resolve;
        setTimeout(resolve, 350);
      });

      if (token !== filmstripToken) return;

      try {
        ctx.drawImage(probe, 0, 0, 72, 56);
      } catch (_) {
        continue;
      }

      const tile = document.createElement("img");
      tile.src = thumbCanvas.toDataURL("image/jpeg", 0.65);
      tile.alt = "";
      tile.style.cssText =
        "flex:1;min-width:0;height:100%;object-fit:cover;display:block;";

      filmstripTrack.appendChild(tile);
    }

    probe.removeAttribute("src");
    probe.load();
  };

  const drawText = (ctx, width, height) => {
    const text = overlayText.trim();
    if (!text) return;

    const font = Math.max(18, textSize);
    ctx.save();

    ctx.font = `900 ${font}px Arial, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";

    const lines = text.split("\n").slice(0, 4);
    const lineHeight = font * 1.2;
    const startY = height / 2 - ((lines.length - 1) * lineHeight) / 2;

    lines.forEach((line, index) => {
      const y = startY + index * lineHeight;

      ctx.lineWidth = Math.max(3, font * 0.12);
      ctx.strokeStyle = "rgba(0,0,0,.85)";
      ctx.strokeText(line, width / 2, y, width * 0.9);

      ctx.fillStyle = textColor;
      ctx.fillText(line, width / 2, y, width * 0.9);
    });

    ctx.restore();
  };

  const drawPreview = () => {
    if (
      mode !== "image" ||
      !sourceImg.complete ||
      !sourceImg.naturalWidth
    ) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const iw = sourceImg.naturalWidth;
    const ih = sourceImg.naturalHeight;

    const cropSide = Math.max(
      40,
      Math.round(Math.min(iw, ih) * cropSize)
    );

    const sx = Math.round(
      Math.max(0, iw - cropSide) * ((offsetX + 100) / 200)
    );

    const sy = Math.round(
      Math.max(0, ih - cropSide) * ((offsetY + 100) / 200)
    );

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.drawImage(
      sourceImg,
      sx,
      sy,
      cropSide,
      cropSide,
      0,
      0,
      canvas.width,
      canvas.height
    );

    drawText(ctx, canvas.width, canvas.height);
  };

  const drawTextSticker = () => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    drawText(ctx, canvas.width, canvas.height);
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
      textControlsEl.style.display = "flex";

      useBtn.disabled = false;
      saveBtn.disabled = false;

      statusEl.textContent = "";
      drawPreview();
    };

    sourceImg.onerror = () => {
      statusEl.textContent = "Could not load that picture.";
    };

    sourceImg.src = src;
  };

  const loadTextSource = () => {
    mode = "text";
    label = "Text Sticker";

    persistedStickerMeta = null;
    isSavedInSession = false;

    trimVideoEl.pause();
    previewVideoEl.pause();

    sourceImg.removeAttribute("src");

    applyStageLayout("image");

    emptyEl.style.display = "none";
    controlsEl.style.display = "none";
    textControlsEl.style.display = "flex";

    useBtn.disabled = false;
    saveBtn.disabled = false;

    drawTextSticker();

    textInput.focus();
  };

  const loadVideoSource = (src, nextLabel = "Video Sticker") => {
    if (!src) {
      statusEl.textContent = "Could not find that video.";
      return;
    }

    mode = "video";
    stampEmoji = "";

    stampBadge.textContent = "";
    videoText.textContent = "";

    overlayText = "";

    textInput.value = "";

    isSavedInSession = false;
    persistedStickerMeta = null;

    bookmarkBtn.textContent = "☆";
    addFavBtn.textContent = "☆ Add to Favourites";

    previewVideoEl.pause();

    applyStageLayout("trim");

    if (src.startsWith("blob:") && src !== videoObjectUrl) {
      revokeUrl(videoObjectUrl);
    }

    // Keep remote feed URLs as well as blob URLs.
    videoObjectUrl = src;

    label = nextLabel || "Video Sticker";

    videoDuration = 0;
    trimStartSec = 0;
    trimEndSec = MAX_STICKER_DURATION_SEC;

    trimRangeLabel.textContent = "0:00 - 0:05";
    statusEl.textContent = "Loading video...";

    trimVideoEl.onloadedmetadata = () => {
      videoDuration = Number.isFinite(trimVideoEl.duration)
        ? trimVideoEl.duration
        : 0;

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

      if (
        trimVideoEl.currentTime >= trimEndSec ||
        trimVideoEl.currentTime < trimStartSec
      ) {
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

    const startPreview = () => {
      try {
        previewVideoEl.currentTime = trimStartSec;
      } catch (_) {}

      void previewVideoEl.play?.().catch(() => {});
    };

    if (previewVideoEl.readyState >= 1) {
      startPreview();
    } else {
      previewVideoEl.onloadedmetadata = startPreview;
    }

    previewVideoEl.ontimeupdate = () => {
      if (stage !== "preview") return;

      if (
        previewVideoEl.currentTime >= trimEndSec ||
        previewVideoEl.currentTime < trimStartSec
      ) {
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
    if (!ctx) return null;

    if (mode === "image") {
      if (!sourceImg.naturalWidth) return null;

      const iw = sourceImg.naturalWidth;
      const ih = sourceImg.naturalHeight;

      const cropSide = Math.max(
        40,
        Math.round(Math.min(iw, ih) * cropSize)
      );

      const sx = Math.round(
        Math.max(0, iw - cropSide) * ((offsetX + 100) / 200)
      );

      const sy = Math.round(
        Math.max(0, ih - cropSide) * ((offsetY + 100) / 200)
      );

      ctx.drawImage(
        sourceImg,
        sx,
        sy,
        cropSide,
        cropSide,
        0,
        0,
        512,
        512
      );
    }

    drawText(ctx, 512, 512);

    const blob = await new Promise((resolve) => {
      out.toBlob(resolve, "image/png");
    });

    if (!blob) return null;

    const safeName =
      (label || "sticker")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-") || "sticker";

    return new File([blob], `${safeName}.png`, {
      type: "image/png"
    });
  };

  const recordTrimmedVideoStickerFile = async () => {
    if (
      typeof MediaRecorder === "undefined" ||
      !previewVideoEl.videoWidth ||
      !previewVideoEl.videoHeight
    ) {
      return null;
    }

    const mimeCandidates = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm",
      "video/mp4"
    ];

    const mimeType = mimeCandidates.find((mime) =>
      MediaRecorder.isTypeSupported?.(mime)
    ) || "";

    if (!mimeType) return null;

    const outCanvas = document.createElement("canvas");
    outCanvas.width = 360;
    outCanvas.height = 360;

    const ctx = outCanvas.getContext("2d");
    if (!ctx) return null;

    const stream = outCanvas.captureStream(15);
    const recorder = new MediaRecorder(stream, { mimeType });

    const chunks = [];

    recorder.ondataavailable = (event) => {
      if (event.data?.size) chunks.push(event.data);
    };

    const clipMs = Math.max(
      500,
      Math.min(
        MAX_STICKER_DURATION_SEC * 1000,
        (trimEndSec - trimStartSec) * 1000
      )
    );

    previewVideoEl.pause();

    try {
      previewVideoEl.currentTime = trimStartSec;
    } catch (_) {}

    await new Promise((resolve) => {
      if (previewVideoEl.readyState >= 2) {
        resolve();
      } else {
        previewVideoEl.onseeked = resolve;
        setTimeout(resolve, 1000);
      }
    });

    let rafId = 0;

    const drawLoop = () => {
      ctx.clearRect(0, 0, 360, 360);

      try {
        ctx.drawImage(previewVideoEl, 0, 0, 360, 360);
      } catch (_) {}

      drawText(ctx, 360, 360);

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

    if (recorder.state !== "inactive") {
      recorder.stop();
    }

    await stopped;

    stream.getTracks().forEach((track) => track.stop());

    const blob = new Blob(chunks, { type: mimeType });

    if (!blob.size) return null;

    const ext = mimeType.includes("mp4") ? "mp4" : "webm";

    const safeName =
      (label || "video-sticker")
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-") || "video-sticker";

    return new File([blob], `${safeName}.${ext}`, {
      type: mimeType
    });
  };

  const captureFallbackFrameFile = async () => {
    const out = document.createElement("canvas");
    out.width = 512;
    out.height = 512;

    const ctx = out.getContext("2d");

    if (!ctx || !previewVideoEl.videoWidth) return null;

    ctx.drawImage(previewVideoEl, 0, 0, 512, 512);

    drawText(ctx, 512, 512);

    if (stampEmoji) {
      ctx.font = "84px sans-serif";
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillText(stampEmoji, 488, 488);
    }

    const blob = await new Promise((resolve) => {
      out.toBlob(resolve, "image/png");
    });

    if (!blob) return null;

    return new File([blob], `${label || "sticker"}.png`, {
      type: "image/png"
    });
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

    const mediaUrl =
      persisted?.url ||
      persisted?.stickerUrl ||
      persisted?.sticker_url ||
      "";

    if (!mediaUrl) {
      throw new Error("Save failed — sticker was not saved.");
    }

    const finalId =
      persisted?.id ||
      persisted?.stickerId ||
      `vz-custom-${Date.now()}`;

    const savedSticker = {
      id: finalId,
      label: persisted?.label || label,
      emoji: stampEmoji || "",
      text: overlayText || "",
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
    addFavBtn.textContent = "★ Saved in Favourites";

    return savedSticker;
  };

  const finalize = async ({ saveToPack }) => {
    if (mode === "none") return;

    useBtn.disabled = true;
    saveBtn.disabled = true;
    addFavBtn.disabled = true;

    statusEl.textContent = saveToPack
      ? "Saving sticker..."
      : "Attaching sticker...";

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

        if (!file) {
          throw new Error("Failed to export sticker.");
        }

        const localPreviewUrl = URL.createObjectURL(file);

        finalUrl = localPreviewUrl;

        if (saveToPack) {
          const persisted = await saveStickerToPack(
            file,
            isVideoSticker
          );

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
        text: overlayText || "",
        stickerUrl: finalUrl,
        previewUrl: finalUrl,
        trimStartSec: isVideoSticker ? trimStartSec : undefined,
        trimEndSec: isVideoSticker ? trimEndSec : undefined,
        name: label
      });

      syncAttachmentPreview?.(panel);
      syncSendButtonState?.(panel);

      toggleStickerDrawer?.(panel, false);

      setStickerDrawerTab?.(panel, "saved", {
        skipHydrate: true
      });

      cleanup();

      focusComposerAndOpenKeyboard?.(panel);
    } catch (err) {
      useBtn.disabled = false;
      saveBtn.disabled = false;
      addFavBtn.disabled = false;

      statusEl.textContent =
        err instanceof Error
          ? err.message
          : "Could not create sticker.";

      showComposerNotice?.(panel, statusEl.textContent);
    }
  };

  // Filmstrip dragging
  let dragging = false;
  let dragStartX = 0;
  let dragStartSec = 0;

  filmstripWrap.addEventListener("pointerdown", (event) => {
    const rect = filmstripWrap.getBoundingClientRect();

    if (!rect.width || !videoDuration) return;

    dragging = true;
    dragStartX = event.clientX;
    dragStartSec = trimStartSec;

    filmstripWrap.setPointerCapture?.(event.pointerId);

    const clickRatio = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / rect.width)
    );

    const clamped = clampStickerTrimWindow(
      clickRatio * videoDuration,
      videoDuration,
      MAX_STICKER_DURATION_SEC
    );

    trimStartSec = clamped.startSec;
    trimEndSec = clamped.endSec;

    syncTrimWindowUi();
  });

  filmstripWrap.addEventListener("pointermove", (event) => {
    if (!dragging) return;

    const rect = filmstripWrap.getBoundingClientRect();

    if (!rect.width || !videoDuration) return;

    const deltaSec =
      ((event.clientX - dragStartX) / rect.width) * videoDuration;

    const clamped = clampStickerTrimWindow(
      dragStartSec + deltaSec,
      videoDuration,
      MAX_STICKER_DURATION_SEC
    );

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

  // Close buttons
  get("#vz-cs-close").addEventListener("click", cleanup);
  get("#vz-cs-trim-cancel").addEventListener("click", cleanup);
  get("#vz-cs-preview-close").addEventListener("click", cleanup);

  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) cleanup();
  });

  // Picture selection
  get("#vz-cs-photo").addEventListener("click", () => {
    panel.querySelector(".vz-custom-sticker-input")?.click();
  });

  // Video selection
  get("#vz-cs-video").addEventListener("click", () => {
    const activeVideo =
      videoEl ||
      panel.closest("[data-id]")?.querySelector("video") ||
      document.querySelector("video");

    const activeSrc =
      activeVideo?.currentSrc ||
      activeVideo?.src ||
      "";

    if (activeSrc) {
      loadVideoSource(activeSrc, "Reel Clip");
      return;
    }

    panel.querySelector(".vz-custom-sticker-input")?.click();
  });

  // Text sticker selection
  get("#vz-cs-text").addEventListener("click", loadTextSource);

  // Video trimming
  get("#vz-cs-trim-done").addEventListener(
    "click",
    enterPreviewStage
  );

  get("#vz-cs-retrim").addEventListener("click", () => {
    previewVideoEl.pause();

    applyStageLayout("trim");

    syncTrimWindowUi();

    try {
      trimVideoEl.currentTime = trimStartSec;
    } catch (_) {}

    void trimVideoEl.play?.().catch(() => {});
  });

  // Emoji stamp
  const cycleStamp = () => {
    const idx = QUICK_STAMPS.indexOf(stampEmoji);

    stampEmoji = QUICK_STAMPS[
      (idx + 1) % QUICK_STAMPS.length
    ];

    stampBadge.textContent = stampEmoji;

    if (isSavedInSession) {
      isSavedInSession = false;
      persistedStickerMeta = null;

      bookmarkBtn.textContent = "☆";
      addFavBtn.textContent = "☆ Add to Favourites";
    }
  };

  get("#vz-cs-stamp-cycle").addEventListener("click", cycleStamp);

  // Text editing
  textInput.addEventListener("input", () => {
    overlayText = textInput.value.slice(0, 120);

    if (mode === "image") drawPreview();
    if (mode === "text") drawTextSticker();

    videoText.textContent = overlayText;

    isSavedInSession = false;
    persistedStickerMeta = null;
    bookmarkBtn.textContent = "☆";
    addFavBtn.textContent = "☆ Add to Favourites";
  });

  textColorInput.addEventListener("input", () => {
    textColor = textColorInput.value;

    if (mode === "image") drawPreview();
    if (mode === "text") drawTextSticker();

    videoText.style.color = textColor;
  });

  textSizeInput.addEventListener("input", () => {
    textSize = Number(textSizeInput.value) || 42;

    if (mode === "image") drawPreview();
    if (mode === "text") drawTextSticker();

    videoText.style.fontSize = `${textSize}px`;
  });

  // Save to favourites
  const handleSaveOnly = async () => {
    if (mode === "none" || isSavedInSession) return;

    addFavBtn.disabled = true;

    statusEl.textContent = "Saving to favourites...";

    try {
      let file;
      let isVideoSticker = mode === "video";

      if (mode === "video") {
        file = await recordTrimmedVideoStickerFile();

        if (!file) {
          file = await captureFallbackFrameFile();
          isVideoSticker = false;
        }
      } else {
        file = await exportImageStickerFile();
        isVideoSticker = false;
      }

      if (!file) {
        throw new Error("Could not export sticker.");
      }

      await saveStickerToPack(file, isVideoSticker);

      statusEl.textContent = "Saved to favourites.";
    } catch (err) {
      statusEl.textContent =
        err instanceof Error
          ? err.message
          : "Could not save sticker.";
    } finally {
      addFavBtn.disabled = false;
    }
  };

  bookmarkBtn.addEventListener("click", () => {
    void handleSaveOnly();
  });

  addFavBtn.addEventListener("click", () => {
    void handleSaveOnly();
  });

  get("#vz-cs-send-sticker").addEventListener("click", () => {
    void finalize({
      saveToPack: isSavedInSession
    });
  });

  // Image crop controls
  const onControlsChange = () => {
    cropSize = Math.max(
      0.35,
      Math.min(
        1,
        Number(get("#vz-cs-zoom").value || 100) / 100
      )
    );

    offsetX = Math.max(
      -100,
      Math.min(100, Number(get("#vz-cs-px").value || 0))
    );

    offsetY = Math.max(
      -100,
      Math.min(100, Number(get("#vz-cs-py").value || 0))
    );

    drawPreview();
  };

  get("#vz-cs-zoom").addEventListener("input", onControlsChange);
  get("#vz-cs-px").addEventListener("input", onControlsChange);
  get("#vz-cs-py").addEventListener("input", onControlsChange);

  useBtn.addEventListener("click", () => {
    void finalize({ saveToPack: false });
  });

  saveBtn.addEventListener("click", () => {
    void finalize({ saveToPack: true });
  });

  // File picker integration
  backdrop._loadCropFile = (file) => {
    if (!file) return;

    const url = URL.createObjectURL(file);

    const name =
      (file.name || "Sticker")
        .replace(/\.[^.]+$/, "")
        .slice(0, 14) || "Sticker";

    if (file.type?.startsWith("video/")) {
      loadVideoSource(url, name);
    } else if (file.type?.startsWith("image/")) {
      loadImageSource(url, name);
    } else {
      revokeUrl(url);
      statusEl.textContent = "Choose a picture or video file.";
    }
  };

  document.body.appendChild(backdrop);

  return backdrop;
}

export { deleteSavedSticker };
