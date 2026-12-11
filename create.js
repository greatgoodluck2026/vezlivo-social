import { requireUserAccess } from "./auth.js";
import { getGatewayUrl, getMediaUrl, safeReadJson, safeWriteJson } from "./platform.js";

const POSTS_KEY = "vezlivo_home_posts";
const VIDEOS_KEY = "vezlivo_short_videos";
const DRAFTS_KEY = "vezlivo_create_drafts";
const MAX_INLINE_DATA_URL_BYTES = 8 * 1024 * 1024;
const MAX_VIDEO_SIZE_BYTES = 500 * 1024 * 1024;
const MAX_VIDEO_SIZE_MESSAGE = "This video is more than 500 MB. Please choose a video up to 500 MB.";
const MAX_VIDEO_DURATION_SECONDS = 30 * 60;
const MAX_VIDEO_DURATION_MESSAGE = "This video is longer than 30 minutes. Please choose a video up to 30 minutes long.";
const UPLOAD_TIMEOUT_MS = 60000;

function resolveGatewayUrl() {
  return getGatewayUrl(3000);
}

function resolveClipMediaSrc(rawSrc) {
  const clean = String(rawSrc || "").trim();
  if (!clean) return "";
  if (clean.startsWith("blob:") || clean.startsWith("data:")) return clean;
  return getMediaUrl ? getMediaUrl(clean) : clean;
}

function uploadVideoWithProgress(url, formData, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url, true);
    xhr.timeout = UPLOAD_TIMEOUT_MS;

    xhr.upload.onprogress = (event) => {
      if (typeof onProgress === "function") {
        const pct =
          event.lengthComputable && event.total > 0
            ? Math.min(100, Math.round((event.loaded / event.total) * 100))
            : null;
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch (_) {
        data = {};
      }
      resolve({
        ok: xhr.status >= 200 && xhr.status < 300,
        status: xhr.status,
        data
      });
    };

    xhr.onerror = () => {
      reject(new Error("Network error while uploading"));
    };

    xhr.ontimeout = () => {
      reject(new Error("Upload timed out"));
    };

    xhr.send(formData);
  });
}

const STUDIO_EFFECTS = [
  { id: "none", label: "Normal", css: "none" },
  { id: "vivid", label: "Vivid", css: "contrast(1.16) saturate(1.32)" },
  { id: "warm", label: "Warm", css: "sepia(0.24) saturate(1.22) brightness(1.03)" },
  { id: "cool", label: "Cool", css: "hue-rotate(185deg) saturate(0.9)" },
  { id: "mono", label: "Mono", css: "grayscale(1) contrast(1.14)" },
  { id: "glow", label: "Glow", css: "brightness(1.08) contrast(1.08) saturate(1.18)" }
];

const TEXT_BACKGROUNDS = [
  { id: "ocean", label: "Ocean", css: "linear-gradient(155deg, #2563eb 0%, #0284c7 55%, #0f172a 100%)" },
  { id: "sunset", label: "Sunset", css: "linear-gradient(155deg, #f97316 0%, #e11d48 60%, #4c0519 100%)" },
  { id: "emerald", label: "Emerald", css: "linear-gradient(155deg, #10b981 0%, #047857 58%, #022c22 100%)" },
  { id: "violet", label: "Violet", css: "linear-gradient(155deg, #8b5cf6 0%, #ec4899 60%, #1e1b4b 100%)" },
  { id: "gold", label: "Gold", css: "linear-gradient(155deg, #eab308 0%, #ca8a04 55%, #1c1917 100%)" },
  { id: "noir", label: "Noir", css: "linear-gradient(155deg, #27272a 0%, #18181b 55%, #000000 100%)" }
];

const QUICK_SOUNDS = [
  { soundId: "vz_sound_vibes", soundTitle: "Midnight Pulse - Vezlivo Audio", soundAuthor: "Vezlivo Studio" },
  { soundId: "vz_sound_worship", soundTitle: "Grace & Peace - Acoustic Pad", soundAuthor: "Vezlivo Worship" },
  { soundId: "vz_sound_energy", soundTitle: "Upbeat Drive - Clean Beat", soundAuthor: "Vezlivo Beats" },
  { soundId: "vz_sound_calm", soundTitle: "Soft Rain & Keys - Ambient", soundAuthor: "Vezlivo Ambient" }
];

function readArray(key) {
  const raw = safeReadJson(key, []);
  return Array.isArray(raw) ? raw : [];
}

function writePosts(posts) {
  safeWriteJson(POSTS_KEY, posts);
}

function writeClips(clips) {
  if (safeWriteJson(VIDEOS_KEY, clips)) return;
  const trimmed = clips.map((c, idx) =>
    idx > 1 && String(c.src || "").startsWith("data:") ? { ...c, src: "" } : c
  );
  safeWriteJson(VIDEOS_KEY, trimmed);
}

function saveDraft(draft) {
  const existing = readArray(DRAFTS_KEY);
  existing.unshift(draft);
  safeWriteJson(DRAFTS_KEY, existing.slice(0, 15));
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.readAsDataURL(file);
  });
}

function getVideoDurationSeconds(fileOrUrl) {
  return new Promise((resolve) => {
    const tempVideo = document.createElement("video");
    tempVideo.preload = "metadata";
    tempVideo.muted = true;
    tempVideo.playsInline = true;

    let objectUrl = "";
    const cleanup = (seconds) => {
      tempVideo.removeAttribute("src");
      tempVideo.load();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
      resolve(seconds);
    };

    const timeoutId = setTimeout(() => cleanup(null), 5000);

    tempVideo.onloadedmetadata = () => {
      clearTimeout(timeoutId);
      const dur = Number(tempVideo.duration);
      cleanup(Number.isFinite(dur) && dur > 0 ? dur : null);
    };

    tempVideo.onerror = () => {
      clearTimeout(timeoutId);
      cleanup(null);
    };

    if (fileOrUrl instanceof File || fileOrUrl instanceof Blob) {
      objectUrl = URL.createObjectURL(fileOrUrl);
      tempVideo.src = objectUrl;
    } else if (typeof fileOrUrl === "string" && fileOrUrl.trim()) {
      tempVideo.src = fileOrUrl.trim();
    } else {
      clearTimeout(timeoutId);
      resolve(null);
    }
  });
}

function describeCameraError(err) {
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera permission blocked. Allow Camera in browser site settings or pick from Gallery.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No camera found on this device. Tap Gallery to choose a video or photo.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Camera is in use by another app or tab. Close other camera apps or pick from Gallery.";
  }
  return "Camera not active in browser. Tap Gallery or Retry Camera.";
}

function ensureCreateModal() {
  let backdrop = document.getElementById("create-sheet-backdrop");
  if (backdrop) return backdrop;

  backdrop = document.createElement("div");
  backdrop.id = "create-sheet-backdrop";
  backdrop.className = "auth-modal-backdrop hidden";
  backdrop.style.padding = "0";
  backdrop.innerHTML = `
    <div id="vz-studio-shell" role="dialog" aria-modal="true" aria-label="Create" style="width:100%;max-width:560px;height:100dvh;background:#000000;color:#ffffff;display:flex;flex-direction:column;overflow:hidden;position:relative;">
      <!-- STUDIO VIEW -->
      <div id="create-stage-studio" style="display:flex;flex-direction:column;height:100%;position:relative;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;z-index:10;background:linear-gradient(180deg,rgba(0,0,0,0.75),rgba(0,0,0,0));">
          <button type="button" id="close-create-sheet" aria-label="Close" style="width:36px;height:36px;border-radius:999px;border:none;background:rgba(255,255,255,0.12);color:#ffffff;font-size:18px;cursor:pointer;">✕</button>
          <button type="button" id="create-sound-pill" style="padding:7px 14px;border-radius:999px;border:none;background:rgba(30,30,30,0.88);color:#ffffff;font-size:13px;font-weight:700;cursor:pointer;">♪ Add sound</button>
          <button type="button" id="create-flip-cam-btn" style="padding:7px 12px;border-radius:999px;border:none;background:rgba(255,255,255,0.12);color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;">⟳ Flip</button>
        </div>

        <div id="create-sound-banner" class="hidden" style="margin:0 14px 8px;padding:6px 12px;border-radius:999px;background:#141414;border:1px solid #262626;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;z-index:10;">
          <span id="create-sound-banner-text" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">♪ Original sound</span>
          <button type="button" id="clear-create-sound-btn" class="auth-close-btn" style="font-size:12px;">✕</button>
        </div>

        <div style="flex:1;position:relative;overflow:hidden;display:flex;align-items:center;justify-content:center;background:#050505;">
          <video id="create-live-camera" autoplay playsinline muted style="width:100%;height:100%;object-fit:cover;"></video>
          <video id="create-preview-video" class="hidden" controls playsinline preload="metadata" style="width:100%;height:100%;object-fit:cover;"></video>
          <img id="create-preview-photo" class="hidden" alt="Preview" style="width:100%;height:100%;object-fit:cover;" />

          <div id="create-cam-fallback" class="hidden" style="padding:24px;text-align:center;max-width:340px;">
            <div id="create-cam-fallback-title" style="font-size:15px;font-weight:700;color:#ffffff;margin-bottom:6px;">Camera not active in browser</div>
            <p id="create-cam-fallback-msg" style="font-size:13px;color:#a3a3a3;line-height:1.45;margin-bottom:14px;">Tap <strong>Gallery</strong> below to choose a video or photo from your device and preview it here.</p>
            <button type="button" id="create-retry-cam-btn" style="padding:8px 16px;border-radius:999px;border:1px solid #3f3f46;background:#18181b;color:#ffffff;font-size:12px;font-weight:700;cursor:pointer;">Retry Camera</button>
          </div>

          <span id="create-rec-timer" style="position:absolute;top:10px;left:14px;padding:4px 10px;border-radius:999px;background:rgba(0,0,0,0.65);color:#ffffff;font-size:11px;font-weight:700;">Ready</span>
          <button type="button" id="create-snap-photo-btn" style="position:absolute;top:10px;right:14px;padding:5px 12px;border-radius:999px;border:1px solid rgba(255,255,255,0.22);background:rgba(0,0,0,0.65);color:#ffffff;font-size:11px;font-weight:700;cursor:pointer;">Snap Photo</button>
        </div>

        <!-- Mode Switcher (Camera / Photo / Church / Text) -->
        <div class="create-type-pills" role="tablist" aria-label="Create type" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;padding:8px 14px 4px;margin-bottom:0;background:#0a0a0a;">
          <button type="button" class="create-type-pill active" data-type="Reel">Camera</button>
          <button type="button" class="create-type-pill" data-type="Photo">Photo</button>
          <button type="button" class="create-type-pill" data-type="Church Video">Church</button>
          <button type="button" class="create-type-pill" data-type="Post">Text</button>
        </div>

        <!-- Clean Filter Strip -->
        <div style="display:flex;gap:8px;overflow-x:auto;padding:8px 14px;background:#0a0a0a;border-top:1px solid #1c1c1c;">
          ${STUDIO_EFFECTS.map(
            (fx, i) =>
              `<button type="button" class="create-fx-pill" data-fx-css="${fx.css}" style="padding:6px 12px;border-radius:999px;border:1px solid ${i === 0 ? "#2563eb" : "#262626"};background:${i === 0 ? "#172554" : "#141414"};color:#ffffff;font-size:12px;font-weight:600;white-space:nowrap;cursor:pointer;">${fx.label}</button>`
          ).join("")}
        </div>

        <div id="create-video-name" class="post-meta" style="padding:4px 14px;background:#000000;">Ready — record or pick from gallery (max 500 MB, 30 min)</div>

        <!-- Bottom Studio Bar: Gallery | Record | Next -->
        <div style="display:flex;align-items:center;justify-content:space-between;padding:10px 16px max(14px,env(safe-area-inset-bottom));background:#000000;border-top:1px solid #1c1c1c;gap:12px;">
          <label for="create-gallery-file" style="display:inline-flex;align-items:center;gap:8px;padding:9px 14px;border-radius:10px;background:#141414;border:1px solid #262626;color:#ffffff;font-size:13px;font-weight:700;cursor:pointer;">
            <span>Gallery</span>
          </label>
          <input id="create-gallery-file" type="file" accept="video/*,image/*" class="hidden" />

          <button type="button" id="create-shutter-btn" style="padding:11px 24px;border-radius:999px;border:none;background:#e11d48;color:#ffffff;font-size:14px;font-weight:800;cursor:pointer;">● Record</button>

          <button type="button" id="create-next-btn" style="padding:10px 18px;border-radius:999px;border:none;background:#2563eb;color:#ffffff;font-size:13px;font-weight:800;cursor:pointer;">Next</button>
        </div>
      </div>

      <!-- POST / TEXT-REEL SCREEN -->
      <div id="create-stage-publish" class="hidden" style="display:flex;flex-direction:column;height:100%;background:#000000;">
        <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid #1f1f1f;">
          <button type="button" id="back-create-studio-btn" style="background:none;border:none;color:#ffffff;font-size:20px;cursor:pointer;">←</button>
          <span style="font-size:15px;font-weight:800;">New Video Post</span>
          <button type="button" id="close-create-publish-btn" aria-label="Close" style="background:none;border:none;color:#a3a3a3;font-size:18px;cursor:pointer;">✕</button>
        </div>

        <div style="flex:1;overflow-y:auto;padding:14px;display:flex;flex-direction:column;gap:14px;">
          <div style="display:flex;gap:12px;align-items:flex-start;">
            <textarea id="create-caption-input" rows="4" placeholder="Write your text or caption, #hashtags, or @mentions..." style="flex:1;background:#0a0a0a;border:1px solid #262626;border-radius:12px;padding:10px 12px;color:#ffffff;font-size:14px;resize:none;"></textarea>

            <div id="create-cover-box" style="width:96px;height:132px;border-radius:12px;overflow:hidden;background:${TEXT_BACKGROUNDS[0].css};border:1px solid #262626;flex-shrink:0;position:relative;display:flex;align-items:center;justify-content:center;color:#ffffff;font-size:11px;font-weight:700;text-align:center;padding:8px;">
              <video id="create-cover-video" class="hidden" muted playsinline preload="metadata" style="width:100%;height:100%;object-fit:cover;"></video>
              <img id="create-cover-img" class="hidden" alt="Cover" style="width:100%;height:100%;object-fit:cover;" />
              <span id="create-cover-placeholder" style="line-height:1.3;word-break:break-word;">Text Reel</span>
            </div>
          </div>

          <!-- Background Color Picker for Text Video Layout -->
          <div id="text-bg-picker-wrap" style="display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;background:#0a0a0a;border:1px solid #262626;">
            <div style="font-size:12px;font-weight:700;color:#d4d4d4;">Background Color</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${TEXT_BACKGROUNDS.map(
                (bg, idx) => `
                <button
                  type="button"
                  class="create-bg-swatch"
                  data-bg-id="${bg.id}"
                  data-bg-css="${bg.css}"
                  title="${bg.label}"
                  style="width:34px;height:34px;border-radius:999px;background:${bg.css};border:2px solid ${idx === 0 ? "#ffffff" : "rgba(255,255,255,0.22)"};cursor:pointer;"
                ></button>
              `
              ).join("")}
            </div>
          </div>

          <!-- Sound Selector for Text & Video Posts -->
          <div style="display:flex;flex-direction:column;gap:8px;padding:12px;border-radius:12px;background:#0a0a0a;border:1px solid #262626;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
              <label for="create-sound-select" style="font-size:12px;font-weight:700;color:#d4d4d4;">♪ Sound</label>
              <button type="button" id="publish-pick-audio-btn" class="chip" style="font-size:11px;">Audio File</button>
            </div>
            <select id="create-sound-select" style="background:#141414;border:1px solid #262626;border-radius:10px;padding:8px 10px;color:#ffffff;font-size:13px;">
              <option value="">Original sound (no track)</option>
              ${QUICK_SOUNDS.map(
                (s) => `<option value="${s.soundId}">${s.soundTitle}</option>`
              ).join("")}
            </select>
            <input id="create-audio-file" type="file" accept="audio/*" class="hidden" />
            <div id="create-sound-tag" class="hidden" style="font-size:12px;color:#93c5fd;padding:6px 10px;border-radius:8px;background:#0f172a;border:1px solid #1e3a8a;"></div>
          </div>

          <div id="trim-controls" class="hidden" style="display:flex;flex-direction:column;gap:6px;padding:10px;border-radius:12px;background:#0a0a0a;border:1px solid #262626;">
            <label for="trim-start-input" style="font-size:12px;font-weight:700;color:#d4d4d4;">
              Start at (sec): <span id="trim-start-val">0</span>s
            </label>
            <input id="trim-start-input" type="number" min="0" max="600" step="1" value="0" style="background:#141414;border:1px solid #262626;border-radius:8px;padding:8px;color:#ffffff;" />
          </div>

          <div style="display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:12px;background:#0a0a0a;border:1px solid #262626;">
            <label style="display:flex;align-items:center;justify-content:space-between;font-size:13px;cursor:pointer;">
              <span>Allow comments</span>
              <input type="checkbox" id="create-allow-comments" checked />
            </label>
            <label style="display:flex;align-items:center;justify-content:space-between;font-size:13px;cursor:pointer;">
              <span>Allow sound / clip reuse</span>
              <input type="checkbox" id="create-allow-reuse" checked />
            </label>
          </div>

          <div id="create-publish-status" style="min-height:18px;font-size:12px;color:#93c5fd;text-align:center;"></div>
        </div>

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:12px 14px max(14px,env(safe-area-inset-bottom));border-top:1px solid #1f1f1f;background:#000000;">
          <button type="button" id="save-create-draft-btn" style="padding:12px;border-radius:10px;border:1px solid #262626;background:#141414;color:#ffffff;font-size:14px;font-weight:700;cursor:pointer;">Drafts</button>
          <button type="button" id="submit-create-btn" style="padding:12px;border-radius:10px;border:none;background:#2563eb;color:#ffffff;font-size:14px;font-weight:800;cursor:pointer;">Post</button>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);
  return backdrop;
}

export async function openCreateModal(options = {}) {
  const activeUser = await requireUserAccess();
  if (!activeUser) return;

  const { onCreated, initialSound = null } = options;
  const backdrop = ensureCreateModal();
  const gatewayUrl = resolveGatewayUrl();

  const closeBtn = backdrop.querySelector("#close-create-sheet");
  const closePublishBtn = backdrop.querySelector("#close-create-publish-btn");
  const soundPill = backdrop.querySelector("#create-sound-pill");
  const soundBanner = backdrop.querySelector("#create-sound-banner");
  const soundBannerText = backdrop.querySelector("#create-sound-banner-text");
  const clearSoundBtn = backdrop.querySelector("#clear-create-sound-btn");
  const flipCamBtn = backdrop.querySelector("#create-flip-cam-btn");
  const snapPhotoBtn = backdrop.querySelector("#create-snap-photo-btn");
  const recTimerEl = backdrop.querySelector("#create-rec-timer");
  const liveCamEl = backdrop.querySelector("#create-live-camera");
  const previewVideo = backdrop.querySelector("#create-preview-video");
  const previewPhoto = backdrop.querySelector("#create-preview-photo");
  const camFallback = backdrop.querySelector("#create-cam-fallback");
  const camFallbackMsg = backdrop.querySelector("#create-cam-fallback-msg");
  const retryCamBtn = backdrop.querySelector("#create-retry-cam-btn");
  const typePills = Array.from(backdrop.querySelectorAll(".create-type-pill"));
  const fxPills = Array.from(backdrop.querySelectorAll(".create-fx-pill"));
  const galleryFileInput = backdrop.querySelector("#create-gallery-file");
  const shutterBtn = backdrop.querySelector("#create-shutter-btn");
  const videoNameEl = backdrop.querySelector("#create-video-name");
  const nextBtn = backdrop.querySelector("#create-next-btn");

  const studioStage = backdrop.querySelector("#create-stage-studio");
  const publishStage = backdrop.querySelector("#create-stage-publish");
  const backBtn = backdrop.querySelector("#back-create-studio-btn");
  const captionInput = backdrop.querySelector("#create-caption-input");
  const coverBox = backdrop.querySelector("#create-cover-box");
  const coverVideo = backdrop.querySelector("#create-cover-video");
  const coverImg = backdrop.querySelector("#create-cover-img");
  const coverPlaceholder = backdrop.querySelector("#create-cover-placeholder");
  const bgPickerWrap = backdrop.querySelector("#text-bg-picker-wrap");
  const bgSwatches = Array.from(backdrop.querySelectorAll(".create-bg-swatch"));
  const soundSelect = backdrop.querySelector("#create-sound-select");
  const pickAudioBtn = backdrop.querySelector("#publish-pick-audio-btn");
  const audioFileInput = backdrop.querySelector("#create-audio-file");
  const soundTagEl = backdrop.querySelector("#create-sound-tag");
  const trimControls = backdrop.querySelector("#trim-controls");
  const trimStartInput = backdrop.querySelector("#trim-start-input");
  const trimStartVal = backdrop.querySelector("#trim-start-val");
  const allowCommentsEl = backdrop.querySelector("#create-allow-comments");
  const allowReuseEl = backdrop.querySelector("#create-allow-reuse");
  const publishStatusEl = backdrop.querySelector("#create-publish-status");
  const draftBtn = backdrop.querySelector("#save-create-draft-btn");
  const submitBtn = backdrop.querySelector("#submit-create-btn");

  let currentType = "Reel";
  let facingMode = "user";
  let cameraStream = null;
  let mediaRecorder = null;
  let recordedChunks = [];
  let recordTimer = null;
  let recordSec = 0;
  let isSubmitting = false;
  let activeTempObjectUrl = "";

  let activeFilterCss = "none";
  let activeBgCss = TEXT_BACKGROUNDS[0].css;
  let selectedMediaKind = "none";
  let selectedMediaSrc = "";
  let selectedMediaFile = null;
  let selectedMediaDurationSec = null;
  let attachedSound = initialSound ? { ...initialSound } : null;

  const revokeTempObjectUrl = () => {
    if (activeTempObjectUrl) {
      try {
        URL.revokeObjectURL(activeTempObjectUrl);
      } catch (_) {}
      activeTempObjectUrl = "";
    }
  };

  const setSubmitLocked = (locked, label = "Post") => {
    isSubmitting = locked;
    submitBtn.disabled = locked;
    draftBtn.disabled = locked;
    submitBtn.style.opacity = locked ? "0.6" : "1";
    submitBtn.textContent = locked ? "Posting..." : label;
  };

  const setPublishError = (msg) => {
    if (!publishStatusEl) return;
    publishStatusEl.style.color = "#fca5a5";
    publishStatusEl.textContent = msg;
  };

  const stopCamera = () => {
    if (recordTimer) {
      clearInterval(recordTimer);
      recordTimer = null;
    }
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      try {
        mediaRecorder.stop();
      } catch (_) {}
    }
    mediaRecorder = null;
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      cameraStream = null;
    }
    liveCamEl.srcObject = null;
  };

  const applyFilter = (css) => {
    activeFilterCss = css || "none";
    liveCamEl.style.filter = activeFilterCss;
    previewVideo.style.filter = activeFilterCss;
    previewPhoto.style.filter = activeFilterCss;
    coverVideo.style.filter = activeFilterCss;
    coverImg.style.filter = activeFilterCss;

    fxPills.forEach((pill) => {
      const active = (pill.getAttribute("data-fx-css") || "none") === activeFilterCss;
      pill.style.borderColor = active ? "#2563eb" : "#262626";
      pill.style.background = active ? "#172554" : "#141414";
    });
  };

  const applyTextBg = (css) => {
    activeBgCss = css || TEXT_BACKGROUNDS[0].css;
    bgSwatches.forEach((sw) => {
      const isSelected = (sw.getAttribute("data-bg-css") || "") === activeBgCss;
      sw.style.borderColor = isSelected ? "#ffffff" : "rgba(255,255,255,0.22)";
      sw.style.transform = isSelected ? "scale(1.1)" : "scale(1)";
    });
    if (selectedMediaKind === "none") {
      coverBox.style.background = activeBgCss;
    }
  };

  const updateSoundUi = () => {
    if (attachedSound?.soundTitle) {
      soundPill.textContent = `♪ ${attachedSound.soundTitle}`;
      soundBanner.classList.remove("hidden");
      soundBannerText.textContent = `♪ ${attachedSound.soundTitle}`;
      soundTagEl.classList.remove("hidden");
      soundTagEl.textContent = `♪ ${attachedSound.soundTitle}`;
      const matchedQuick = QUICK_SOUNDS.find((s) => s.soundTitle === attachedSound.soundTitle);
      soundSelect.value = matchedQuick ? matchedQuick.soundId : "";
    } else {
      soundPill.textContent = "♪ Add sound";
      soundBanner.classList.add("hidden");
      soundTagEl.classList.add("hidden");
      soundSelect.value = "";
    }
  };

  const showCameraFallback = (message) => {
    liveCamEl.classList.add("hidden");
    camFallback.classList.remove("hidden");
    if (camFallbackMsg) {
      camFallbackMsg.textContent = message;
    }
    videoNameEl.textContent = message;
    recTimerEl.textContent = "Camera off";
  };

  const startCamera = async () => {
    stopCamera();
    previewVideo.classList.add("hidden");
    previewPhoto.classList.add("hidden");
    camFallback.classList.add("hidden");
    liveCamEl.classList.remove("hidden");
    liveCamEl.playsInline = true;
    liveCamEl.muted = true;
    recTimerEl.textContent = "Starting...";
    shutterBtn.textContent = "● Record";

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      showCameraFallback("Camera API unavailable here. Tap Gallery to choose a video or photo.");
      return;
    }

    const attempts = [
      { video: { facingMode, width: { ideal: 720 }, height: { ideal: 1280 } }, audio: false },
      { video: { facingMode }, audio: false },
      { video: true, audio: false }
    ];

    let stream = null;
    let lastError = null;

    for (const constraints of attempts) {
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
        if (stream) break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!stream) {
      showCameraFallback(describeCameraError(lastError));
      return;
    }

    cameraStream = stream;
    liveCamEl.srcObject = stream;
    liveCamEl.style.filter = activeFilterCss;
    try {
      await liveCamEl.play();
    } catch (_) {}

    recTimerEl.textContent = "Ready";
    videoNameEl.textContent = "Live camera ready — record or pick from gallery";
  };

  const handlePickedFile = async (file) => {
    if (!file) return;

    const isVideoFile = !file.type.startsWith("image/");
    if (isVideoFile && file.size > MAX_VIDEO_SIZE_BYTES) {
      galleryFileInput.value = "";
      videoNameEl.textContent = MAX_VIDEO_SIZE_MESSAGE;
      setPublishError(MAX_VIDEO_SIZE_MESSAGE);
      return;
    }

    let durationSec = null;
    if (isVideoFile) {
      videoNameEl.textContent = "Checking video length...";
      durationSec = await getVideoDurationSeconds(file);
      if (durationSec !== null && durationSec > MAX_VIDEO_DURATION_SECONDS) {
        galleryFileInput.value = "";
        selectedMediaFile = null;
        selectedMediaSrc = "";
        selectedMediaKind = "none";
        selectedMediaDurationSec = null;
        videoNameEl.textContent = MAX_VIDEO_DURATION_MESSAGE;
        setPublishError(MAX_VIDEO_DURATION_MESSAGE);
        return;
      }
    }

    if (publishStatusEl) publishStatusEl.textContent = "";
    stopCamera();
    revokeTempObjectUrl();
    selectedMediaFile = file;
    selectedMediaDurationSec = durationSec;
    const tempUrl = URL.createObjectURL(file);
    activeTempObjectUrl = tempUrl;

    liveCamEl.classList.add("hidden");
    camFallback.classList.add("hidden");

    if (file.type.startsWith("image/")) {
      selectedMediaKind = "image";
      previewVideo.classList.add("hidden");
      previewPhoto.src = tempUrl;
      previewPhoto.style.filter = activeFilterCss;
      previewPhoto.classList.remove("hidden");
      recTimerEl.textContent = "Photo";
    } else {
      selectedMediaKind = "video";
      previewPhoto.classList.add("hidden");
      previewVideo.src = tempUrl;
      previewVideo.style.filter = activeFilterCss;
      previewVideo.classList.remove("hidden");
      recTimerEl.textContent = "Video";
    }

    if (file.size <= MAX_INLINE_DATA_URL_BYTES) {
      try {
        selectedMediaSrc = await fileToDataUrl(file);
        videoNameEl.textContent = `${file.name} (ready)`;
      } catch {
        selectedMediaSrc = tempUrl;
        videoNameEl.textContent = file.name;
      }
    } else {
      selectedMediaSrc = tempUrl;
      videoNameEl.textContent = `${file.name} (will upload to server)`;
    }
  };

  const syncCoverPreview = () => {
    coverVideo.classList.add("hidden");
    coverImg.classList.add("hidden");
    coverPlaceholder.classList.add("hidden");

    const isTextLayout = selectedMediaKind === "none";
    bgPickerWrap.classList.toggle("hidden", !isTextLayout);

    if (selectedMediaKind === "video" && selectedMediaSrc) {
      coverBox.style.background = "#141414";
      coverVideo.src = selectedMediaSrc;
      coverVideo.style.filter = activeFilterCss;
      coverVideo.classList.remove("hidden");
    } else if (selectedMediaKind === "image" && selectedMediaSrc) {
      coverBox.style.background = "#141414";
      coverImg.src = selectedMediaSrc;
      coverImg.style.filter = activeFilterCss;
      coverImg.classList.remove("hidden");
    } else {
      coverBox.style.background = activeBgCss;
      coverPlaceholder.textContent = captionInput.value.trim().slice(0, 44) || "Text Reel";
      coverPlaceholder.classList.remove("hidden");
    }

    updateSoundUi();
    trimControls.classList.toggle("hidden", selectedMediaKind !== "video" || !selectedMediaSrc);
  };

  const setType = async (nextType) => {
    currentType = nextType;
    typePills.forEach((pill) => {
      pill.classList.toggle("active", pill.getAttribute("data-type") === nextType);
    });

    if (nextType === "Post") {
      stopCamera();
      selectedMediaKind = "none";
      selectedMediaSrc = "";
      selectedMediaFile = null;
      selectedMediaDurationSec = null;
      studioStage.style.display = "none";
      publishStage.classList.remove("hidden");
      syncCoverPreview();
      return;
    }

    publishStage.classList.add("hidden");
    studioStage.style.display = "flex";
    if (!selectedMediaSrc) {
      await startCamera();
    }
  };

  const resetAndClose = () => {
    setSubmitLocked(false, "Post");
    if (publishStatusEl) publishStatusEl.textContent = "";
    stopCamera();
    revokeTempObjectUrl();
    backdrop.classList.add("hidden");
    publishStage.classList.add("hidden");
    studioStage.style.display = "flex";
    captionInput.value = "";
    galleryFileInput.value = "";
    audioFileInput.value = "";
    videoNameEl.textContent = "Ready — record or pick from gallery (max 500 MB, 30 min)";
    trimStartInput.value = "0";
    trimStartVal.textContent = "0";
    previewVideo.removeAttribute("src");
    previewVideo.load();
    previewPhoto.removeAttribute("src");
    coverVideo.removeAttribute("src");
    coverVideo.load();
    coverImg.removeAttribute("src");
    selectedMediaKind = "none";
    selectedMediaSrc = "";
    selectedMediaFile = null;
    selectedMediaDurationSec = null;
    applyFilter("none");
    applyTextBg(TEXT_BACKGROUNDS[0].css);
    window.dispatchEvent(new Event("vezlivo:create-closed"));
  };

  retryCamBtn.onclick = async () => {
    await startCamera();
  };

  typePills.forEach((pill) => {
    pill.onclick = () => setType(pill.getAttribute("data-type") || "Reel");
  });

  bgSwatches.forEach((sw) => {
    sw.onclick = () => {
      applyTextBg(sw.getAttribute("data-bg-css") || TEXT_BACKGROUNDS[0].css);
      syncCoverPreview();
    };
  });

  captionInput.addEventListener("input", () => {
    if (selectedMediaKind === "none") {
      coverPlaceholder.textContent = captionInput.value.trim().slice(0, 44) || "Text Reel";
    }
  });

  soundSelect.onchange = () => {
    const chosen = QUICK_SOUNDS.find((s) => s.soundId === soundSelect.value);
    attachedSound = chosen ? { ...chosen } : null;
    updateSoundUi();
  };

  pickAudioBtn.onclick = () => audioFileInput.click();
  audioFileInput.onchange = () => {
    const audioFile = audioFileInput.files?.[0];
    if (!audioFile) return;
    const cleanName = audioFile.name.replace(/\.[^/.]+$/, "");
    attachedSound = {
      soundId: `audio_${Date.now()}`,
      soundTitle: `${cleanName} - ${activeUser.name}`,
      soundAuthor: activeUser.name,
      soundHandle: activeUser.handle,
      soundOwnerAvatar: activeUser.avatar || ""
    };
    updateSoundUi();
  };

  soundPill.onclick = () => {
    stopCamera();
    studioStage.style.display = "none";
    publishStage.classList.remove("hidden");
    syncCoverPreview();
    soundSelect.focus();
  };

  clearSoundBtn.onclick = () => {
    attachedSound = null;
    updateSoundUi();
  };

  fxPills.forEach((pill) => {
    pill.onclick = () => applyFilter(pill.getAttribute("data-fx-css") || "none");
  });

  flipCamBtn.onclick = async () => {
    facingMode = facingMode === "user" ? "environment" : "user";
    revokeTempObjectUrl();
    selectedMediaSrc = "";
    selectedMediaFile = null;
    selectedMediaKind = "none";
    selectedMediaDurationSec = null;
    await startCamera();
  };

  snapPhotoBtn.onclick = () => {
    if (!cameraStream || !liveCamEl.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = liveCamEl.videoWidth;
    canvas.height = liveCamEl.videoHeight;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      ctx.filter = activeFilterCss;
      ctx.drawImage(liveCamEl, 0, 0, canvas.width, canvas.height);
    }
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    stopCamera();
    revokeTempObjectUrl();
    selectedMediaKind = "image";
    selectedMediaSrc = dataUrl;
    selectedMediaFile = null;
    selectedMediaDurationSec = null;
    liveCamEl.classList.add("hidden");
    previewVideo.classList.add("hidden");
    previewPhoto.src = dataUrl;
    previewPhoto.classList.remove("hidden");
    recTimerEl.textContent = "Photo";
    videoNameEl.textContent = "Photo captured — tap Next";
  };

  shutterBtn.onclick = () => {
    if (!cameraStream) {
      galleryFileInput.click();
      return;
    }

    if (!mediaRecorder || mediaRecorder.state === "inactive") {
      recordedChunks = [];
      recordSec = 0;
      recTimerEl.textContent = "REC 0s";
      shutterBtn.textContent = "■ Stop";

      mediaRecorder = new MediaRecorder(cameraStream);
      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) recordedChunks.push(e.data);
      };
      mediaRecorder.onstop = async () => {
        if (recordTimer) {
          clearInterval(recordTimer);
          recordTimer = null;
        }
        const blob = new Blob(recordedChunks, { type: mediaRecorder?.mimeType || "video/webm" });
        const file = new File([blob], `vezlivo_${Date.now()}.webm`, { type: blob.type });
        await handlePickedFile(file);
        shutterBtn.textContent = "● Record";
      };

      mediaRecorder.start();
      recordTimer = setInterval(() => {
        recordSec += 1;
        recTimerEl.textContent = `REC ${recordSec}s`;
        if (recordSec >= MAX_VIDEO_DURATION_SECONDS && mediaRecorder && mediaRecorder.state !== "inactive") {
          mediaRecorder.stop();
        }
      }, 1000);
    } else {
      mediaRecorder.stop();
    }
  };

  galleryFileInput.onchange = () => {
    const file = galleryFileInput.files?.[0];
    if (file) handlePickedFile(file);
  };

  nextBtn.onclick = () => {
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
      mediaRecorder.stop();
      return;
    }
    stopCamera();
    studioStage.style.display = "none";
    publishStage.classList.remove("hidden");
    syncCoverPreview();
  };

  backBtn.onclick = async () => {
    publishStage.classList.add("hidden");
    studioStage.style.display = "flex";
    if (!selectedMediaSrc) {
      await startCamera();
    }
  };

  trimStartInput.oninput = () => {
    trimStartVal.textContent = String(Math.max(0, Number(trimStartInput.value || 0)));
  };

  draftBtn.onclick = () => {
    if (isSubmitting) return;
    saveDraft({
      id: Date.now(),
      author: activeUser.name,
      handle: activeUser.handle,
      caption: captionInput.value.trim(),
      mediaKind: selectedMediaKind,
      bgStyle: activeBgCss,
      filterCss: activeFilterCss,
      soundId: attachedSound?.soundId || attachedSound?.soundKey || null,
      soundTitle: attachedSound?.soundTitle || "",
      soundAuthor: attachedSound?.soundAuthor || "",
      soundHandle: attachedSound?.soundHandle || "",
      soundOwnerAvatar: attachedSound?.soundOwnerAvatar || "",
      savedAt: Date.now()
    });
    resetAndClose();
  };

  closeBtn.onclick = resetAndClose;
  closePublishBtn.onclick = resetAndClose;

  submitBtn.onclick = async () => {
    if (isSubmitting) return;

    const isVideoPost = currentType !== "Post" && selectedMediaKind === "video";
    if (isVideoPost && selectedMediaFile && selectedMediaFile.size > MAX_VIDEO_SIZE_BYTES) {
      setPublishError(MAX_VIDEO_SIZE_MESSAGE);
      return;
    }

    let resolvedDurationSec = selectedMediaDurationSec;
    if (isVideoPost && resolvedDurationSec === null) {
      resolvedDurationSec = await getVideoDurationSeconds(selectedMediaFile || selectedMediaSrc);
    }
    if (isVideoPost && resolvedDurationSec !== null && resolvedDurationSec > MAX_VIDEO_DURATION_SECONDS) {
      setPublishError(MAX_VIDEO_DURATION_MESSAGE);
      return;
    }

    const text = captionInput.value.trim();
    const allowComments = Boolean(allowCommentsEl.checked);
    const allowReuse = Boolean(allowReuseEl.checked);

    if (currentType !== "Post" && selectedMediaKind !== "none" && (selectedMediaFile || selectedMediaSrc)) {
      setSubmitLocked(true, "Posting...");
      let elapsedSec = 0;
      let latestPct = null;
      const renderUploadCounter = () => {
        if (!publishStatusEl) return;
        publishStatusEl.style.color = "#93c5fd";
        publishStatusEl.textContent =
          latestPct !== null
            ? `Uploading to Vezlivo... ${latestPct}% (${elapsedSec}s)`
            : `Uploading to Vezlivo... (${elapsedSec}s)`;
      };
      renderUploadCounter();
      const counterInterval = setInterval(() => {
        elapsedSec += 1;
        renderUploadCounter();
      }, 1000);
      const stopUploadCounter = () => clearInterval(counterInterval);

      const postId = Date.now();
      const startSec = selectedMediaKind === "video" ? Math.max(0, Number(trimStartInput.value || 0)) : 0;
      const resolvedSoundId = attachedSound?.soundId || attachedSound?.soundKey || `original_clip_${postId}`;
      const resolvedSoundTitle = attachedSound?.soundTitle || `Original sound - ${activeUser.name}`;
      const resolvedSoundAuthor = attachedSound?.soundAuthor || activeUser.name;
      const resolvedSoundHandle = attachedSound?.soundHandle || activeUser.handle;
      const resolvedSoundOwnerAvatar = attachedSound?.soundOwnerAvatar || activeUser.avatar || "";

      let newClip = {
        id: postId,
        kind: selectedMediaKind === "image" ? "photo" : "video",
        mediaType: selectedMediaKind,
        author: activeUser.name,
        handle: activeUser.handle,
        email: activeUser.email || "",
        avatar: activeUser.avatar || "",
        category: currentType === "Photo" ? "Reel" : currentType,
        caption: text,
        src: selectedMediaSrc,
        filterCss: activeFilterCss,
        startAt: startSec,
        durationSeconds: resolvedDurationSec ?? undefined,
        fileName: selectedMediaFile?.name || "",
        soundId: resolvedSoundId,
        soundTitle: resolvedSoundTitle,
        soundAuthor: resolvedSoundAuthor,
        soundHandle: resolvedSoundHandle,
        soundOwnerAvatar: resolvedSoundOwnerAvatar,
        sourceClipId: attachedSound?.sourceClipId || postId,
        isOriginalSound: !attachedSound,
        allowComments,
        allowReuse,
        likes: 0,
        commentsList: [],
        shares: 0,
        liked: false,
        favorited: false,
        favorites: 0,
        time: "Just now"
      };

      let uploadedToServer = false;
      let serverErrorMessage = "";

      try {
        if (selectedMediaFile) {
          const formData = new FormData();
          formData.append("clip", JSON.stringify({ ...newClip, src: "" }));
          if (resolvedDurationSec !== null) {
            formData.append("durationSeconds", String(resolvedDurationSec));
          }
          formData.append("ownerEmail", activeUser.email || "");
          formData.append("video", selectedMediaFile, selectedMediaFile.name);
          const res = await uploadVideoWithProgress(`${gatewayUrl}/video`, formData, (pct) => {
            latestPct = pct;
            renderUploadCounter();
          });
          const data = res.data || {};
          if (res.ok && data?.clip?.src) {
            newClip = {
              ...newClip,
              ...data.clip,
              src: resolveClipMediaSrc(data.clip.src)
            };
            uploadedToServer = true;
          } else {
            serverErrorMessage = data?.error || `Upload failed (HTTP ${res.status})`;
          }
        } else {
          const inlineSrc =
            String(selectedMediaSrc || "").startsWith("data:") ? selectedMediaSrc : "";
          const res = await fetch(`${gatewayUrl}/video`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              action: "create_clip",
              clip: { ...newClip, src: inlineSrc }
            })
          });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            if (data?.clip && typeof data.clip === "object") {
              newClip = {
                ...newClip,
                ...data.clip,
                src: resolveClipMediaSrc(data.clip.src || newClip.src)
              };
            }
            uploadedToServer = true;
          } else {
            serverErrorMessage = data?.error || `Save failed (HTTP ${res.status})`;
          }
        }
      } catch (err) {
        serverErrorMessage = err?.message || "Upload could not complete.";
      } finally {
        stopUploadCounter();
      }

      if (selectedMediaFile && !uploadedToServer) {
        setSubmitLocked(false, "Post");
        setPublishError(serverErrorMessage || "Server upload did not complete.");
        return;
      }

      if (String(newClip.src || "").startsWith("blob:")) {
        newClip = { ...newClip, src: "" };
      }

      const currentClips = readArray(VIDEOS_KEY);
      currentClips.unshift(newClip);
      writeClips(currentClips);
      resetAndClose();

      if (typeof onCreated === "function") onCreated(newClip.kind, newClip);
      return;
    }

    if (!text) return;

    setSubmitLocked(true, "Posting...");

    const postId = Date.now();
    const resolvedSoundId = attachedSound?.soundId || attachedSound?.soundKey || `original_text_${postId}`;
    const resolvedSoundTitle = attachedSound?.soundTitle || `Original sound - ${activeUser.name}`;
    const resolvedSoundAuthor = attachedSound?.soundAuthor || activeUser.name;
    const resolvedSoundHandle = attachedSound?.soundHandle || activeUser.handle;
    const resolvedSoundOwnerAvatar = attachedSound?.soundOwnerAvatar || activeUser.avatar || "";

    const textReelClip = {
      id: postId,
      kind: "video",
      mediaType: "text-reel",
      author: activeUser.name,
      handle: activeUser.handle,
      email: activeUser.email || "",
      avatar: activeUser.avatar || "",
      category: "Reel",
      caption: text,
      text,
      bgStyle: activeBgCss,
      filterCss: activeFilterCss,
      src: "",
      soundId: resolvedSoundId,
      soundTitle: resolvedSoundTitle,
      soundAuthor: resolvedSoundAuthor,
      soundHandle: resolvedSoundHandle,
      soundOwnerAvatar: resolvedSoundOwnerAvatar,
      sourceClipId: attachedSound?.sourceClipId || postId,
      isOriginalSound: !attachedSound,
      allowComments,
      allowReuse,
      likes: 0,
      views: 0,
      commentsList: [],
      shares: 0,
      liked: false,
      favorited: false,
      favorites: 0,
      time: "Just now"
    };

    const currentClips = readArray(VIDEOS_KEY);
    currentClips.unshift(textReelClip);
    writeClips(currentClips);

    const newPost = {
      id: postId,
      kind: "post",
      mediaType: "text-reel",
      author: activeUser.name,
      handle: activeUser.handle,
      email: activeUser.email || "",
      avatar: activeUser.avatar || "",
      time: "Just now",
      text,
      bgStyle: activeBgCss,
      soundId: resolvedSoundId,
      soundTitle: resolvedSoundTitle,
      soundAuthor: resolvedSoundAuthor,
      soundHandle: resolvedSoundHandle,
      soundOwnerAvatar: resolvedSoundOwnerAvatar,
      allowComments,
      allowReuse,
      likes: 0,
      commentsList: [],
      shares: 0,
      liked: false,
      favorited: false,
      favorites: 0
    };

    const currentPosts = readArray(POSTS_KEY);
    currentPosts.unshift(newPost);
    writePosts(currentPosts);
    resetAndClose();

    try {
      await Promise.all([
        fetch(`${gatewayUrl}/database`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "create_post", post: newPost })
        }).catch(() => null),
        fetch(`${gatewayUrl}/video`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "create_clip", clip: textReelClip })
        }).catch(() => null)
      ]);
    } catch (_) {}

    if (typeof onCreated === "function") onCreated("video", textReelClip);
  };

  updateSoundUi();
  applyTextBg(activeBgCss);
  backdrop.classList.remove("hidden");
  await setType(currentType);
}