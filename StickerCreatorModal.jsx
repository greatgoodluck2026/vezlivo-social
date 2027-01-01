// StickerCreatorModal.jsx
// Self-contained modal for creating square stickers from a video frame or an image file.

export function openStickerCreatorModal(options = {}) {
  const {
    videoEl = null,
    onSaveAndUse, // async/sync ({ blob, dataUrl, kind, mimeType }) => void
    onCancel,
  } = options;

  // Prevent duplicate modals
  document.getElementById("vezlivo-sticker-modal")?.remove();

  let mode = videoEl ? "video" : "image";
  let previewDataUrl = "";
  let kind = mode;
  let zoom = 1;
  let offsetX = 0;
  let offsetY = 0;

  const backdrop = document.createElement("div");
  backdrop.id = "vezlivo-sticker-modal";
  backdrop.style.cssText = `
    position: fixed; inset: 0; z-index: 99999;
    background: rgba(0, 0, 0, 0.72);
    display: flex; align-items: flex-end; justify-content: center;
    font-family: system-ui, -apple-system, sans-serif;
  `;

  backdrop.innerHTML = `
    <div style="
      width: 100%; max-width: 520px; background: #141416; color: #fff;
      border-radius: 18px 18px 0 0; padding: 16px; box-sizing: border-box;
    ">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
        <strong>Create Sticker</strong>
        <button type="button" data-close style="background:none;border:none;color:#fff;font-size:20px;cursor:pointer;">✕</button>
      </div>

      <div style="display:flex; gap:8px; margin-bottom:12px;">
        <button type="button" data-tab="video" style="flex:1;padding:8px;border-radius:10px;border:1px solid #333;background:#222;color:#fff;cursor:pointer;">
          From Video
        </button>
        <button type="button" data-tab="image" style="flex:1;padding:8px;border-radius:10px;border:1px solid #333;background:#222;color:#fff;cursor:pointer;">
          From Image
        </button>
      </div>

      <div data-panel="video" style="margin-bottom:12px;">
        <button type="button" data-capture style="width:100%;padding:10px;border-radius:10px;border:none;background:#facc15;color:#111;font-weight:600;cursor:pointer;">
          Capture Current Video Frame
        </button>
      </div>

      <div data-panel="image" style="margin-bottom:12px;display:none;">
        <input type="file" data-file accept="image/png,image/jpeg,image/webp" style="width:100%;color:#ddd;" />
      </div>

      <div style="
        width: 220px; height: 220px; margin: 0 auto 12px; border-radius: 16px;
        background: #0b0b0d; border: 1px solid #2e2e34; overflow: hidden;
        display: grid; place-items: center; position: relative;
      ">
        <img data-preview alt="Sticker preview" style="max-width:100%;max-height:100%;display:none;transform-origin:center;" />
        <span data-placeholder style="color:#888;font-size:13px;text-align:center;padding:12px;">
          Pick a photo or capture a frame from the video
        </span>
      </div>

      <label style="display:block;font-size:12px;color:#bbb;margin-bottom:12px;">
        Zoom
        <input type="range" data-zoom min="1" max="2.5" step="0.05" value="1" style="width:100%;" />
      </label>

      <p data-error style="color:#f87171;font-size:12px;min-height:16px;margin:0 0 10px;"></p>

      <div style="display:flex; gap:10px;">
        <button type="button" data-cancel style="flex:1;padding:11px;border-radius:12px;border:1px solid #3a3a40;background:transparent;color:#fff;cursor:pointer;">
          Cancel
        </button>
        <button type="button" data-save disabled style="flex:1;padding:11px;border-radius:12px;border:none;background:#facc15;color:#111;font-weight:700;opacity:0.45;cursor:pointer;">
          Save & Use
        </button>
      </div>
    </div>
  `;

  const closeBtn = backdrop.querySelector("[data-close]");
  const cancelBtn = backdrop.querySelector("[data-cancel]");
  const saveBtn = backdrop.querySelector("[data-save]");
  const captureBtn = backdrop.querySelector("[data-capture]");
  const fileInput = backdrop.querySelector("[data-file]");
  const previewImg = backdrop.querySelector("[data-preview]");
  const placeholder = backdrop.querySelector("[data-placeholder]");
  const zoomInput = backdrop.querySelector("[data-zoom]");
  const errorEl = backdrop.querySelector("[data-error]");
  const videoPanel = backdrop.querySelector('[data-panel="video"]');
  const imagePanel = backdrop.querySelector('[data-panel="image"]');
  const tabVideo = backdrop.querySelector('[data-tab="video"]');
  const tabImage = backdrop.querySelector('[data-tab="image"]');

  function cleanup() {
    backdrop.remove();
  }

  function setError(msg) {
    errorEl.textContent = msg || "";
  }

  function applyTransform() {
    previewImg.style.transform = `translate(${offsetX}px, ${offsetY}px) scale(${zoom})`;
  }

  function setPreview(url, sourceKind) {
    previewDataUrl = url;
    kind = sourceKind;
    zoom = 1;
    offsetX = 0;
    offsetY = 0;
    zoomInput.value = "1";
    applyTransform();
    previewImg.src = url;
    previewImg.style.display = "block";
    placeholder.style.display = "none";
    saveBtn.disabled = false;
    saveBtn.style.opacity = "1";
    setError("");
  }

  function setMode(nextMode) {
    mode = nextMode;
    videoPanel.style.display = mode === "video" ? "block" : "none";
    imagePanel.style.display = mode === "image" ? "block" : "none";
    tabVideo.style.borderColor = mode === "video" ? "#facc15" : "#333";
    tabImage.style.borderColor = mode === "image" ? "#facc15" : "#333";
  }

  // Drag to pan inside the square preview
  let dragging = false;
  let startX = 0;
  let startY = 0;
  previewImg.addEventListener("pointerdown", (e) => {
    dragging = true;
    startX = e.clientX - offsetX;
    startY = e.clientY - offsetY;
    previewImg.setPointerCapture(e.pointerId);
  });
  previewImg.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    offsetX = e.clientX - startX;
    offsetY = e.clientY - startY;
    applyTransform();
  });
  previewImg.addEventListener("pointerup", () => {
    dragging = false;
  });

  tabVideo.addEventListener("click", () => setMode("video"));
  tabImage.addEventListener("click", () => setMode("image"));

  captureBtn.addEventListener("click", () => {
    setError("");
    const activeVideo = videoEl || document.querySelector("video");
    if (!activeVideo || activeVideo.readyState < 2 || !activeVideo.videoWidth) {
      setError("Video isn't ready yet. Play or seek to a frame first.");
      return;
    }
    try {
      const snap = document.createElement("canvas");
      snap.width = activeVideo.videoWidth;
      snap.height = activeVideo.videoHeight;
      const ctx = snap.getContext("2d");
      ctx.drawImage(activeVideo, 0, 0);
      setPreview(snap.toDataURL("image/png"), "video");
    } catch {
      setError("Cannot capture cross-origin video frame. Try From Image.");
    }
  });

  fileInput.addEventListener("change", () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("Please select an image file.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setPreview(reader.result, "image");
      }
    };
    reader.readAsDataURL(file);
  });

  zoomInput.addEventListener("input", () => {
    zoom = Number(zoomInput.value) || 1;
    applyTransform();
  });

  saveBtn.addEventListener("click", () => {
    if (!previewDataUrl) return;
    const img = new Image();
    img.onload = () => {
      const size = 512;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      ctx.clearRect(0, 0, size, size);

      const scaleFactor = (size / 220) * zoom;
      const baseScale = Math.min(size / img.width, size / img.height);
      const drawW = img.width * baseScale * scaleFactor;
      const drawH = img.height * baseScale * scaleFactor;
      const dx = (size - drawW) / 2 + offsetX * (size / 220);
      const dy = (size - drawH) / 2 + offsetY * (size / 220);

      ctx.drawImage(img, dx, dy, drawW, drawH);
      canvas.toBlob(
        async (blob) => {
          if (!blob) {
            setError("Could not export sticker.");
            return;
          }
          const dataUrl = canvas.toDataURL("image/webp", 0.92);
          if (typeof onSaveAndUse === "function") {
            await onSaveAndUse({ blob, dataUrl, kind, mimeType: "image/webp" });
          }
          cleanup();
        },
        "image/webp",
        0.92
      );
    };
    img.src = previewDataUrl;
  });

  closeBtn.addEventListener("click", () => {
    onCancel?.();
    cleanup();
  });
  cancelBtn.addEventListener("click", () => {
    onCancel?.();
    cleanup();
  });

  setMode(mode);
  document.body.appendChild(backdrop);
}

