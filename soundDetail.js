import { getInitials, requireUserAccess } from "./auth.js";
import { openCreateModal } from "./create.js";
import { safeReadJson, safeWriteJson } from "./platform.js";

const SAVED_SOUNDS_KEY = "vezlivo_saved_sounds";
const PROFILE_KEY = "vezlivo_profile";
const VIDEOS_KEY = "vezlivo_short_videos";
const POSTS_KEY = "vezlivo_home_posts";

let previewPlayer = null;
let isPreviewPlaying = false;

function readSavedSounds() {
  const raw = safeReadJson(SAVED_SOUNDS_KEY, []);
  return Array.isArray(raw) ? raw : [];
}

function writeSavedSounds(list) {
  safeWriteJson(SAVED_SOUNDS_KEY, list);
}

function normalizeHandle(h) {
  const clean = String(h || "").trim().toLowerCase();
  if (!clean) return "";
  return clean.startsWith("@") ? clean : `@${clean}`;
}

function resolveSoundOwnerAvatarSrc(clip, originalSourceClip, allClips = []) {
  const directCandidates = [
    clip?.soundOwnerAvatar,
    clip?.soundAvatar,
    originalSourceClip?.soundOwnerAvatar,
    originalSourceClip?.soundAvatar,
    originalSourceClip?.avatar,
    clip?.avatar
  ];

  for (const candidate of directCandidates) {
    const clean = String(candidate || "").trim();
    if (clean) return clean;
  }

  const targetHandle = normalizeHandle(
    clip?.soundHandle || originalSourceClip?.handle || clip?.handle
  );
  const targetAuthor = String(
    clip?.soundAuthor || originalSourceClip?.author || clip?.author || ""
  )
    .trim()
    .toLowerCase();

  const savedProfile = safeReadJson(PROFILE_KEY, null);
  if (savedProfile && typeof savedProfile === "object" && savedProfile.avatar) {
    const profHandle = normalizeHandle(savedProfile.handle);
    const profName = String(savedProfile.name || "").trim().toLowerCase();
    if (
      (targetHandle && profHandle && targetHandle === profHandle) ||
      (targetAuthor && profName && targetAuthor === profName)
    ) {
      return String(savedProfile.avatar).trim();
    }
  }

  const pool = [
    ...(Array.isArray(allClips) ? allClips : []),
    ...(Array.isArray(safeReadJson(VIDEOS_KEY, [])) ? safeReadJson(VIDEOS_KEY, []) : []),
    ...(Array.isArray(safeReadJson(POSTS_KEY, [])) ? safeReadJson(POSTS_KEY, []) : [])
  ];

  for (const item of pool) {
    if (!item || typeof item !== "object") continue;
    const itemHandle = normalizeHandle(item.handle);
    const itemAuthor = String(item.author || item.name || "").trim().toLowerCase();
    const matchesOwner =
      (targetHandle && itemHandle && itemHandle === targetHandle) ||
      (targetAuthor && itemAuthor && itemAuthor === targetAuthor) ||
      (originalSourceClip?.id != null && String(item.id) === String(originalSourceClip.id));

    if (matchesOwner) {
      const foundAvatar = String(item.avatar || item.soundOwnerAvatar || "").trim();
      if (foundAvatar) return foundAvatar;
    }
  }

  return "";
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderBookmarkIcon(active, size = 16) {
  return active
    ? `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>`
    : `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>`;
}

function triggerFavoriteCycle(btn) {
  if (!btn) return;
  btn.classList.remove("fav-cycling");
  void btn.offsetWidth;
  btn.classList.add("fav-cycling");
}

function getClipSoundKey(item) {
  if (!item) return "";
  const explicitKey = String(item.soundId || item.soundKey || "").trim();
  if (explicitKey) return explicitKey.toLowerCase();
  if (item.id !== undefined && item.id !== null) {
    return `original_clip_${String(item.id).trim().toLowerCase()}`;
  }
  return "";
}

function stopSoundPreview(backdrop) {
  isPreviewPlaying = false;
  if (previewPlayer) {
    try {
      previewPlayer.pause();
      previewPlayer.currentTime = 0;
    } catch (_) {}
  }
  if (backdrop) {
    const coverEl = backdrop.querySelector("#vz-sound-cover");
    const previewBtn = backdrop.querySelector("#vz-sound-preview-btn");
    if (coverEl) coverEl.classList.remove("playing");
    if (previewBtn) {
      previewBtn.setAttribute("aria-pressed", "false");
      previewBtn.innerHTML = `<span>▶</span><span>Preview sound</span>`;
    }
  }
}

function ensureSoundDetailSheet() {
  let backdrop = document.getElementById("vz-sound-detail-backdrop");
  if (backdrop) return backdrop;

  backdrop = document.createElement("div");
  backdrop.id = "vz-sound-detail-backdrop";
  backdrop.className = "vz-sound-backdrop hidden";
  backdrop.innerHTML = `
    <div class="vz-sound-sheet" role="dialog" aria-modal="true" aria-label="Sound details">
      <div class="vz-sound-topbar">
        <button type="button" id="vz-sound-back-btn" class="vz-sound-icon-btn" aria-label="Back">←</button>
        <span class="vz-sound-topbar-title">Sound</span>
        <button type="button" id="vz-sound-share-btn" class="vz-sound-icon-btn" aria-label="Share sound">↗</button>
      </div>

      <div class="vz-sound-body">
        <div class="vz-sound-hero">
          <button
            type="button"
            class="vz-sound-cover"
            id="vz-sound-cover"
            aria-label="Play or pause sound preview"
            style="border: none; cursor: pointer; overflow: hidden; padding: 0;"
          >♪</button>
          <div class="vz-sound-meta">
            <h3 id="vz-sound-detail-title" class="vz-sound-detail-title">Original Sound</h3>
            <button type="button" id="vz-sound-owner-link" class="vz-sound-owner-btn">Creator ›</button>
            <div id="vz-sound-usage-count" class="vz-sound-usage-count">0 uses</div>
            <button
              type="button"
              id="vz-sound-preview-btn"
              class="secondary-btn"
              aria-pressed="false"
              style="margin-top: 8px; padding: 6px 12px; display: inline-flex; align-items: center; gap: 6px;"
            >
              <span>▶</span>
              <span>Preview sound</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          id="vz-sound-save-btn"
          class="vz-sound-save-btn favorite-btn"
          style="display: inline-flex; align-items: center; justify-content: center; gap: 8px;"
        >
          <span id="vz-sound-save-icon"></span>
          <span id="vz-sound-save-label">Save</span>
        </button>

        <div class="vz-sound-grid" id="vz-sound-grid"></div>
      </div>

      <div class="vz-sound-footer">
        <button type="button" id="vz-sound-story-btn" class="vz-sound-story-btn">
          <span class="vz-sound-story-dot">●</span>
          <span>Post to Story</span>
        </button>
        <button type="button" id="vz-sound-use-btn" class="vz-sound-use-btn">
          <span>▶</span>
          <span>Use sound</span>
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);
  return backdrop;
}

export function openSoundDetailSheet({ clip, allClips = [], onCreated, onSelectClip } = {}) {
  if (!clip) return;

  const backdrop = ensureSoundDetailSheet();
  const backBtn = backdrop.querySelector("#vz-sound-back-btn");
  const shareBtn = backdrop.querySelector("#vz-sound-share-btn");
  const coverEl = backdrop.querySelector("#vz-sound-cover");
  const titleEl = backdrop.querySelector("#vz-sound-detail-title");
  const ownerBtn = backdrop.querySelector("#vz-sound-owner-link");
  const usageEl = backdrop.querySelector("#vz-sound-usage-count");
  const previewBtn = backdrop.querySelector("#vz-sound-preview-btn");
  const saveBtn = backdrop.querySelector("#vz-sound-save-btn");
  const saveIconEl = backdrop.querySelector("#vz-sound-save-icon");
  const saveLabelEl = backdrop.querySelector("#vz-sound-save-label");
  const gridEl = backdrop.querySelector("#vz-sound-grid");
  const storyBtn = backdrop.querySelector("#vz-sound-story-btn");
  const useBtn = backdrop.querySelector("#vz-sound-use-btn");

  stopSoundPreview(backdrop);

  const soundKey = getClipSoundKey(clip);
  const safeList = Array.isArray(allClips) ? allClips.filter(Boolean) : [];

  const originalSourceClip =
    safeList.find(
      (item) =>
        getClipSoundKey(item) === soundKey &&
        (item.isOriginalSound || String(item.id) === String(clip.sourceClipId || clip.id))
    ) ||
    safeList.find((item) => getClipSoundKey(item) === soundKey) ||
    clip;

  const sameSoundClips = safeList.filter((item) => getClipSoundKey(item) === soundKey);

  const reusedClips = sameSoundClips.filter(
    (item) => String(item.id) !== String(originalSourceClip.id)
  );
  const reuseCount = reusedClips.length;

  const soundTitle = String(
    clip.soundTitle ||
      clip.sound ||
      `Original sound - ${originalSourceClip.author || clip.author || "Creator"}`
  ).trim();
  const soundAuthor = String(
    clip.soundAuthor || originalSourceClip.author || clip.author || "Creator"
  ).trim();
  const soundHandle = String(
    clip.soundHandle || originalSourceClip.handle || clip.handle || "@member"
  ).trim();
  const soundOwnerAvatar = resolveSoundOwnerAvatarSrc(clip, originalSourceClip, safeList);
  const audioSrc = String(
    clip.soundUrl || clip.audioSrc || originalSourceClip.src || clip.src || ""
  ).trim();

  const clipsForGrid = [
    originalSourceClip,
    ...reusedClips
  ].filter(
    (item, index, arr) =>
      arr.findIndex((other) => String(other.id) === String(item.id)) === index
  );

  if (soundOwnerAvatar) {
    coverEl.innerHTML = `<img src="${escapeHtml(soundOwnerAvatar)}" alt="${escapeHtml(soundAuthor)}" style="width:100%;height:100%;object-fit:cover;display:block;" />`;
  } else {
    coverEl.textContent = getInitials(soundAuthor) || "♪";
  }

  titleEl.textContent = soundTitle;
  ownerBtn.textContent = `Original: ${soundAuthor} ${soundHandle} ›`;
  usageEl.textContent = `${reuseCount} ${reuseCount === 1 ? "use" : "uses"}`;

  ownerBtn.onclick = () => {
    const firstTile = gridEl.querySelector(".vz-sound-tile");
    if (firstTile) firstTile.click();
  };

  if (previewPlayer) {
    try {
      previewPlayer.pause();
    } catch (_) {}
  }
  previewPlayer = audioSrc ? new Audio(audioSrc) : null;
  if (previewPlayer) {
    previewPlayer.preload = "metadata";
    previewPlayer.onended = () => {
      stopSoundPreview(backdrop);
    };
  }

  const toggleSoundPreview = async () => {
    if (!previewPlayer || !audioSrc) return;
    try {
      if (isPreviewPlaying && !previewPlayer.paused) {
        stopSoundPreview(backdrop);
        return;
      }
      previewPlayer.muted = false;
      await previewPlayer.play();
      isPreviewPlaying = true;
      coverEl.classList.add("playing");
      previewBtn.setAttribute("aria-pressed", "true");
      previewBtn.innerHTML = `<span>❚❚</span><span>Pause preview</span>`;
    } catch (_) {
      stopSoundPreview(backdrop);
    }
  };

  coverEl.onclick = toggleSoundPreview;
  previewBtn.onclick = toggleSoundPreview;
  previewBtn.disabled = !audioSrc;
  previewBtn.style.opacity = audioSrc ? "1" : "0.55";

  let savedSounds = readSavedSounds();
  const updateSaveUi = () => {
    const isSaved = savedSounds.some(
      (s) =>
        String(s.soundKey || s.soundTitle || "").toLowerCase() ===
        (soundKey || soundTitle.toLowerCase())
    );
    saveBtn.classList.toggle("saved", isSaved);
    saveBtn.classList.toggle("favorited", isSaved);
    saveBtn.setAttribute("aria-pressed", String(isSaved));
    saveIconEl.innerHTML = renderBookmarkIcon(isSaved, 16);
    saveLabelEl.textContent = isSaved ? "Saved" : "Save";
  };
  updateSaveUi();

  saveBtn.onclick = () => {
    triggerFavoriteCycle(saveBtn);
    const matchKey = soundKey || soundTitle.toLowerCase();
    const exists = savedSounds.some(
      (s) => String(s.soundKey || s.soundTitle || "").toLowerCase() === matchKey
    );
    if (exists) {
      savedSounds = savedSounds.filter(
        (s) => String(s.soundKey || s.soundTitle || "").toLowerCase() !== matchKey
      );
    } else {
      savedSounds.unshift({
        soundKey,
        soundTitle,
        soundAuthor,
        soundHandle,
        soundOwnerAvatar,
        clipId: originalSourceClip.id,
        clipSrc: originalSourceClip.src || clip.src || ""
      });
    }
    writeSavedSounds(savedSounds);
    updateSaveUi();
  };

  gridEl.innerHTML = clipsForGrid
    .map((c, idx) => {
      const label = c.caption || c.text || `Clip ${idx + 1}`;
      const isOriginal = String(c.id) === String(originalSourceClip.id);
      return `
        <button type="button" class="vz-sound-tile" data-clip-id="${escapeHtml(c.id)}">
          ${
            c.src
              ? `<video class="vz-sound-tile-media" src="${escapeHtml(c.src)}#t=0.3" preload="metadata" muted playsinline></video>`
              : `<div class="vz-sound-tile-fallback">${escapeHtml(label)}</div>`
          }
          <span class="vz-sound-tile-badge">${isOriginal ? "Original" : `Use #${idx}`}</span>
        </button>
      `;
    })
    .join("");

  gridEl.querySelectorAll(".vz-sound-tile").forEach((tile) => {
    tile.addEventListener("click", () => {
      const targetId = tile.getAttribute("data-clip-id");
      const found = clipsForGrid.find((item) => String(item.id) === String(targetId));
      closeSheet();
      if (found && typeof onSelectClip === "function") {
        onSelectClip(found);
      }
    });
  });

  const soundPayload = {
    soundId: soundKey,
    soundKey,
    soundTitle,
    soundAuthor,
    soundHandle,
    soundOwnerAvatar,
    sourceClipId: originalSourceClip.id,
    clipId: originalSourceClip.id,
    clipSrc: originalSourceClip.src || clip.src || ""
  };

  const launchCreateWithSound = async (mode = "Reel") => {
    stopSoundPreview(backdrop);
    window.dispatchEvent(
      new CustomEvent("vezlivo:usesound", { detail: { ...soundPayload, mode } })
    );
    const user = await requireUserAccess();
    if (!user) return;
    closeSheet();
    openCreateModal({
      initialSound: { ...soundPayload, mode },
      onCreated
    });
  };

  useBtn.onclick = () => launchCreateWithSound("Reel");
  storyBtn.onclick = () => launchCreateWithSound("Story");

  shareBtn.onclick = async () => {
    const shareText = `${soundTitle} (Original by ${soundAuthor}) — ${reuseCount} ${reuseCount === 1 ? "use" : "uses"}`;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareText);
      }
    } catch (_) {}
  };

  const closeSheet = () => {
    stopSoundPreview(backdrop);
    backdrop.classList.add("hidden");
  };

  backBtn.onclick = closeSheet;
  backdrop.onclick = (e) => {
    if (e.target === backdrop) closeSheet();
  };

  backdrop.classList.remove("hidden");
}