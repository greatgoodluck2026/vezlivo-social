import { openCreateModal } from "./create.js";
import { readStoredSession, extractAvatarUrl, appendCacheBuster } from "./platform.js";

let previewPlayer = null;
let isPreviewPlaying = false;

let sessionState = {
  user: null,
  profile: null,
  savedSounds: [],
  videos: [],
  posts: []
};

export function setSoundDetailSessionState(next = {}) {
  const incomingUser = next.user !== undefined ? next.user : next.session;
  const incomingProfile = next.profile !== undefined ? next.profile : next.session;
  sessionState = {
    user: incomingUser !== undefined ? incomingUser : sessionState.user,
    profile: incomingProfile !== undefined ? incomingProfile : sessionState.profile,
    savedSounds: Array.isArray(next.savedSounds)
      ? [...next.savedSounds]
      : sessionState.savedSounds,
    videos: Array.isArray(next.videos) ? [...next.videos] : sessionState.videos,
    posts: Array.isArray(next.posts) ? [...next.posts] : sessionState.posts
  };
}

function getInitials(name) {
  const parts = String(name || "Creator").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "C";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function readSavedSounds() {
  return Array.isArray(sessionState.savedSounds) ? [...sessionState.savedSounds] : [];
}

function writeSavedSounds(list) {
  sessionState.savedSounds = Array.isArray(list) ? [...list] : [];
  window.dispatchEvent(
    new CustomEvent("vezlivo:saved-sounds-changed", {
      detail: { savedSounds: sessionState.savedSounds }
    })
  );
}

function normalizeHandle(h) {
  const clean = String(h || "").trim().toLowerCase();
  if (!clean) return "";
  return clean.startsWith("@") ? clean : `@${clean}`;
}

function normalizeEmail(e) {
  return String(e || "").trim().toLowerCase();
}

function resolveMediaUrl(src) {
  const raw = String(src || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  return raw;
}

function getLiveAvatar(obj) {
  if (!obj || typeof obj !== "object") return "";
  const raw = resolveMediaUrl(
    extractAvatarUrl(obj) ||
      obj.avatarUrl ||
      obj.avatar_url ||
      obj.photoURL ||
      obj.photoUrl ||
      obj.avatar ||
      ""
  );
  if (!raw) return "";
  const version = obj.avatarUpdatedAt || obj.updatedAt || "";
  return version ? appendCacheBuster(raw, version) : raw;
}

function getLiveSources() {
  const stored = readStoredSession?.() || null;
  return [sessionState.profile, sessionState.user, stored].filter(
    (item) => item && typeof item === "object"
  );
}

function resolveSoundCreatorInfo(clip, originalSourceClip) {
  const targetEmail = normalizeEmail(
    clip?.soundEmail || originalSourceClip?.email || clip?.email
  );
  const targetHandle = normalizeHandle(
    clip?.soundHandle || originalSourceClip?.handle || clip?.handle
  );
  const targetAuthor = String(
    clip?.soundAuthor || originalSourceClip?.author || clip?.author || ""
  )
    .trim()
    .toLowerCase();

  let resolvedAuthor =
    String(
      clip?.soundAuthor || originalSourceClip?.author || clip?.author || "Creator"
    ).trim() || "Creator";
  let resolvedHandle =
    normalizeHandle(clip?.soundHandle || originalSourceClip?.handle || clip?.handle) ||
    "@member";
  let resolvedEmail = targetEmail;

  for (const srcObj of getLiveSources()) {
    const profEmail = normalizeEmail(srcObj.email);
    const profHandle = normalizeHandle(srcObj.handle);
    const profName = String(srcObj.name || "").trim();
    const profNameLower = profName.toLowerCase();

    const matchesUser =
      (targetEmail && profEmail && targetEmail === profEmail) ||
      (targetHandle && profHandle && targetHandle === profHandle) ||
      (targetAuthor && profNameLower && targetAuthor === profNameLower);

    if (matchesUser) {
      if (profName) resolvedAuthor = profName;
      if (profHandle) resolvedHandle = profHandle;
      if (profEmail) resolvedEmail = profEmail;
      break;
    }
  }

  const rawSoundTitle = String(clip?.soundTitle || clip?.sound || "").trim();
  const isDefaultOriginalSound =
    !rawSoundTitle || /^original sound\s*-/i.test(rawSoundTitle);
  const resolvedSoundTitle = isDefaultOriginalSound
    ? `Original sound - ${resolvedAuthor}`
    : rawSoundTitle;

  return {
    soundTitle: resolvedSoundTitle,
    soundAuthor: resolvedAuthor,
    soundHandle: resolvedHandle,
    soundEmail: resolvedEmail
  };
}

function resolveSoundOwnerAvatarSrc(clip, originalSourceClip, allClips = []) {
  const targetEmail = normalizeEmail(
    clip?.soundEmail || originalSourceClip?.email || clip?.email
  );
  const targetHandle = normalizeHandle(
    clip?.soundHandle || originalSourceClip?.handle || clip?.handle
  );
  const targetAuthor = String(
    clip?.soundAuthor || originalSourceClip?.author || clip?.author || ""
  )
    .trim()
    .toLowerCase();

  for (const srcObj of getLiveSources()) {
    const profEmail = normalizeEmail(srcObj.email);
    const profHandle = normalizeHandle(srcObj.handle);
    const profName = String(srcObj.name || "").trim().toLowerCase();
    const matchesOwner =
      (targetEmail && profEmail && targetEmail === profEmail) ||
      (targetHandle && profHandle && targetHandle === profHandle) ||
      (targetAuthor && profName && targetAuthor === profName);

    if (matchesOwner) {
      const liveAvatar = getLiveAvatar(srcObj);
      if (liveAvatar) return liveAvatar;
    }
  }

  const pool = [
    ...(Array.isArray(allClips) ? allClips : []),
    ...sessionState.videos,
    ...sessionState.posts
  ];

  for (const item of pool) {
    if (!item || typeof item !== "object") continue;
    const itemEmail = normalizeEmail(item.email);
    const itemHandle = normalizeHandle(item.handle);
    const itemAuthor = String(item.author || item.name || "").trim().toLowerCase();
    const matchesOwner =
      (targetEmail && itemEmail && targetEmail === itemEmail) ||
      (targetHandle && itemHandle && itemHandle === itemHandle) ||
      (targetAuthor && itemAuthor && itemAuthor === targetAuthor) ||
      (originalSourceClip?.id != null && String(item.id) === String(originalSourceClip.id));

    if (matchesOwner) {
      const foundAvatar = resolveMediaUrl(item.avatar || item.soundOwnerAvatar || "");
      if (foundAvatar) return foundAvatar;
    }
  }

  const directCandidates = [
    clip?.soundOwnerAvatar,
    clip?.soundAvatar,
    originalSourceClip?.soundOwnerAvatar,
    originalSourceClip?.soundAvatar,
    originalSourceClip?.avatar,
    clip?.avatar
  ];

  for (const candidate of directCandidates) {
    const clean = resolveMediaUrl(candidate);
    if (clean) return clean;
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
  void /** @type {HTMLElement} */ (btn).offsetWidth;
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
  const backBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-sound-back-btn"));
  const shareBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-sound-share-btn"));
  const coverEl = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-sound-cover"));
  const titleEl = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-sound-detail-title"));
  const ownerBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-sound-owner-link"));
  const usageEl = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-sound-usage-count"));
  const previewBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-sound-preview-btn"));
  const saveBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-sound-save-btn"));
  const saveIconEl = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-sound-save-icon"));
  const saveLabelEl = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-sound-save-label"));
  const gridEl = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-sound-grid"));
  const storyBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-sound-story-btn"));
  const useBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-sound-use-btn"));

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

  let { soundTitle, soundAuthor, soundHandle, soundEmail } = resolveSoundCreatorInfo(
    clip,
    originalSourceClip
  );
  let soundOwnerAvatar = resolveSoundOwnerAvatarSrc(clip, originalSourceClip, safeList);
  const audioSrc = resolveMediaUrl(
    clip.soundUrl || clip.audioSrc || originalSourceClip.src || clip.src || ""
  );

  const clipsForGrid = [originalSourceClip, ...reusedClips].filter(
    (item, index, arr) =>
      arr.findIndex((other) => String(other.id) === String(item.id)) === index
  );

  let savedSounds = readSavedSounds();
  const updateSaveUi = () => {
    if (!saveBtn || !saveIconEl || !saveLabelEl) return;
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

  const renderCreatorAndCover = () => {
    ({ soundTitle, soundAuthor, soundHandle, soundEmail } = resolveSoundCreatorInfo(
      clip,
      originalSourceClip
    ));
    soundOwnerAvatar = resolveSoundOwnerAvatarSrc(clip, originalSourceClip, safeList);
    const fallbackText = getInitials(soundAuthor) || "♪";
    if (titleEl) titleEl.textContent = soundTitle;
    if (ownerBtn) ownerBtn.textContent = `Original: ${soundAuthor} ${soundHandle} ›`;
    if (usageEl) usageEl.textContent = `${reuseCount} ${reuseCount === 1 ? "use" : "uses"}`;

    if (coverEl) {
      if (soundOwnerAvatar) {
        coverEl.innerHTML = `<img src="${escapeHtml(soundOwnerAvatar)}" alt="${escapeHtml(soundAuthor)}" style="width:100%;height:100%;object-fit:cover;display:block;" onerror="this.remove();if(!this.parentElement.textContent.trim())this.parentElement.textContent='${escapeHtml(fallbackText)}';" />`;
      } else {
        coverEl.textContent = fallbackText;
      }
    }
    updateSaveUi();
  };
  renderCreatorAndCover();

  if (backdrop._onProfileUpdated) {
    window.removeEventListener("vezlivo:profile-updated", backdrop._onProfileUpdated);
  }
  backdrop._onProfileUpdated = (event) => {
    if (!backdrop.isConnected) {
      window.removeEventListener("vezlivo:profile-updated", backdrop._onProfileUpdated);
      return;
    }
    const detail = event?.detail || {};
    setSoundDetailSessionState({
      user: detail.user,
      profile: detail.profile,
      session: detail.session
    });
    renderCreatorAndCover();
  };
  window.addEventListener("vezlivo:profile-updated", backdrop._onProfileUpdated);

  if (backdrop._onAccountHydrated) {
    window.removeEventListener("vezlivo:account-hydrated", backdrop._onAccountHydrated);
  }
  backdrop._onAccountHydrated = (event) => {
    if (!backdrop.isConnected) {
      window.removeEventListener("vezlivo:account-hydrated", backdrop._onAccountHydrated);
      return;
    }
    const detail = event?.detail || {};
    setSoundDetailSessionState(detail);
    savedSounds = readSavedSounds();
    renderCreatorAndCover();
  };
  window.addEventListener("vezlivo:account-hydrated", backdrop._onAccountHydrated);

  if (ownerBtn && gridEl) {
    ownerBtn.onclick = () => {
      const firstTile = /** @type {HTMLElement | null} */ (gridEl.querySelector(".vz-sound-tile"));
      if (firstTile) firstTile.click();
    };
  }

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
      if (coverEl) coverEl.classList.add("playing");
      if (previewBtn) {
        previewBtn.setAttribute("aria-pressed", "true");
        previewBtn.innerHTML = `<span>❚❚</span><span>Pause preview</span>`;
      }
    } catch (_) {
      stopSoundPreview(backdrop);
    }
  };

  if (coverEl) coverEl.onclick = toggleSoundPreview;
  if (previewBtn) {
    previewBtn.onclick = toggleSoundPreview;
    previewBtn.disabled = !audioSrc;
    previewBtn.style.opacity = audioSrc ? "1" : "0.55";
  }

  if (saveBtn) {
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
          soundEmail,
          soundOwnerAvatar,
          clipId: originalSourceClip.id,
          clipSrc: originalSourceClip.src || clip.src || ""
        });
      }
      writeSavedSounds(savedSounds);
      updateSaveUi();
    };
  }

  if (gridEl) {
    gridEl.innerHTML = clipsForGrid
      .map((c, idx) => {
        const label = c.caption || c.text || `Clip ${idx + 1}`;
        const isOriginal = String(c.id) === String(originalSourceClip.id);
        const tileSrc = resolveMediaUrl(c.src);
        return `
          <button type="button" class="vz-sound-tile" data-clip-id="${escapeHtml(c.id)}">
            ${
              tileSrc
                ? `<video class="vz-sound-tile-media" src="${escapeHtml(tileSrc)}#t=0.3" preload="metadata" muted playsinline></video>`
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
  }

  const buildSoundPayload = () => {
    const liveInfo = resolveSoundCreatorInfo(clip, originalSourceClip);
    return {
      soundId: soundKey,
      soundKey,
      soundTitle: liveInfo.soundTitle,
      soundAuthor: liveInfo.soundAuthor,
      soundHandle: liveInfo.soundHandle,
      soundEmail: liveInfo.soundEmail,
      soundOwnerAvatar: resolveSoundOwnerAvatarSrc(clip, originalSourceClip, safeList),
      sourceClipId: originalSourceClip.id,
      clipId: originalSourceClip.id,
      clipSrc: originalSourceClip.src || clip.src || ""
    };
  };

  const launchCreateWithSound = (mode = "Reel") => {
    stopSoundPreview(backdrop);
    const payload = buildSoundPayload();
    window.dispatchEvent(
      new CustomEvent("vezlivo:usesound", { detail: { ...payload, mode } })
    );
    if (!sessionState.user) {
      window.dispatchEvent(
        new CustomEvent("vezlivo:request-auth", {
          detail: { reason: "use-sound", sound: { ...payload, mode } }
        })
      );
      return;
    }
    closeSheet();
    openCreateModal({
      currentUser: sessionState.user,
      initialSound: { ...payload, mode },
      onCreated
    });
  };

  if (useBtn) useBtn.onclick = () => launchCreateWithSound("Reel");
  if (storyBtn) storyBtn.onclick = () => launchCreateWithSound("Story");

  if (shareBtn) {
    shareBtn.onclick = async () => {
      const liveInfo = resolveSoundCreatorInfo(clip, originalSourceClip);
      const shareText = `${liveInfo.soundTitle} (Original by ${liveInfo.soundAuthor}) — ${reuseCount} ${reuseCount === 1 ? "use" : "uses"}`;
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(shareText);
        }
      } catch (_) {}
    };
  }

  const closeSheet = () => {
    stopSoundPreview(backdrop);
    if (backdrop._onProfileUpdated) {
      window.removeEventListener("vezlivo:profile-updated", backdrop._onProfileUpdated);
      backdrop._onProfileUpdated = null;
    }
    if (backdrop._onAccountHydrated) {
      window.removeEventListener("vezlivo:account-hydrated", backdrop._onAccountHydrated);
      backdrop._onAccountHydrated = null;
    }
    backdrop.classList.add("hidden");
  };

  if (backBtn) backBtn.onclick = closeSheet;
  backdrop.onclick = (e) => {
    if (e.target === backdrop) closeSheet();
  };

  backdrop.classList.remove("hidden");
}
