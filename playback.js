import { isNativeApp } from "./platform.js";
import { isHomePageActive } from "./app.js";

let audioUnlocked = false;
let flashJumpBadgeTimer = null;
let globalStopEpoch = 0;
let currentExclusiveVideo = null;
let totalSessionWatchedSeconds = 0;

const mediaTokens = new WeakMap();
const trackedAudioContexts = new Set();
const activeCleanupCallbacks = new Set();
const videoWatchSeconds = new WeakMap();

function ensureReelBufferStyles() {
  if (typeof document === "undefined") return;
  if (document.getElementById("vz-reel-buffer-style")) return;
  const style = document.createElement("style");
  style.id = "vz-reel-buffer-style";
  style.textContent = `
    @keyframes vzReelSpin {
      to { transform: rotate(360deg); }
    }
    .vz-reel-buffer-overlay {
      position: absolute;
      inset: 0;
      z-index: 6;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      pointer-events: none;
      background: rgba(0, 0, 0, 0.16);
    }
    .vz-reel-buffer-overlay.hidden {
      display: none;
    }
    .vz-reel-buffer-ring {
      width: 40px;
      height: 40px;
      border-radius: 999px;
      border: 3.5px solid rgba(255, 255, 255, 0.22);
      border-top-color: #ffffff;
      animation: vzReelSpin 0.78s linear infinite;
    }
    .vz-reel-buffer-label {
      padding: 4px 11px;
      border-radius: 999px;
      background: rgba(0, 0, 0, 0.68);
      color: #ffffff;
      font-size: 12px;
      font-weight: 700;
      letter-spacing: 0.01em;
    }
  `;
  document.head.appendChild(style);
}

function getOrCreateBufferOverlay(cardEl) {
  if (!cardEl) return null;
  ensureReelBufferStyles();

  let overlay = /** @type {HTMLElement | null} */ (cardEl.querySelector(".vz-reel-buffer-overlay"));
  if (!overlay) {
    overlay = document.createElement("div");
    overlay.className = "vz-reel-buffer-overlay hidden";
    overlay.setAttribute("role", "status");
    overlay.setAttribute("aria-live", "polite");
    overlay.innerHTML = `
      <div class="vz-reel-buffer-ring" aria-hidden="true"></div>
      <span class="vz-reel-buffer-label">Buffering...</span>
    `;
    cardEl.appendChild(overlay);
  }
  return overlay;
}

export function isNativeMediaShell() {
  return isNativeApp();
}

export function isAudioUnlocked() {
  return audioUnlocked;
}

export function getSessionWatchStats() {
  return {
    totalSeconds: Number(totalSessionWatchedSeconds.toFixed(2)),
    totalMinutes: Number((totalSessionWatchedSeconds / 60).toFixed(2))
  };
}

export function getVideoWatchedSeconds(videoEl) {
  if (!videoEl) return 0;
  return Number((videoWatchSeconds.get(videoEl) || 0).toFixed(2));
}

export function registerAudioContext(ctx) {
  if (ctx) trackedAudioContexts.add(ctx);
}

export function registerPlaybackCleanup(fn) {
  if (typeof fn === "function") {
    activeCleanupCallbacks.add(fn);
  }
  return () => {
    activeCleanupCallbacks.delete(fn);
  };
}

export function formatTime(sec) {
  const s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

function isCommentsSheetOpen() {
  return Boolean(typeof document !== "undefined" && document.body?.classList.contains("vz-comments-open"));
}

function canRunHomePlayback(isAllowed = () => true) {
  if (isCommentsSheetOpen()) {
    return false;
  }
  try {
    if (typeof isHomePageActive === "function" && !isHomePageActive()) {
      return false;
    }
  } catch (_) {}
  try {
    return Boolean(isAllowed());
  } catch (_) {
    return false;
  }
}

function isVideoNearViewportCenter(videoEl) {
  if (!videoEl || !videoEl.isConnected) return false;
  const rect = videoEl.getBoundingClientRect();
  if (rect.height <= 0 || rect.bottom <= 0 || rect.top >= window.innerHeight) return false;
  const center = rect.top + rect.height * 0.5;
  return Math.abs(center - window.innerHeight * 0.5) <= window.innerHeight * 0.55;
}

function nextMediaToken(el) {
  const next = (mediaTokens.get(el) || 0) + 1;
  mediaTokens.set(el, next);
  return next;
}

function isTokenCurrent(el, token, epoch) {
  return (
    epoch === globalStopEpoch &&
    mediaTokens.get(el) === token &&
    el.dataset.vzKilled !== "1" &&
    el.dataset.vzPausedByUser !== "1"
  );
}

function getStoredVideoSrc(videoEl) {
  if (!videoEl) return "";
  const attrSrc = String(videoEl.getAttribute("src") || "").trim();
  if (attrSrc) {
    videoEl.setAttribute("data-vz-src", attrSrc);
    return attrSrc;
  }
  return String(videoEl.getAttribute("data-vz-src") || "").trim();
}

function ensureVideoAttached(videoEl, { preload = "metadata" } = {}) {
  if (!videoEl) return "";
  const targetSrc = getStoredVideoSrc(videoEl);
  if (!targetSrc) return "";

  delete videoEl.dataset.vzDetached;
  const currentAttr = String(videoEl.getAttribute("src") || "").trim();
  const needsReload =
    currentAttr !== targetSrc ||
    videoEl.readyState === 0 ||
    videoEl.networkState === HTMLMediaElement.NETWORK_NO_SOURCE;

  if (preload && videoEl.preload !== preload) {
    videoEl.preload = preload;
  }
  if (currentAttr !== targetSrc) {
    videoEl.setAttribute("src", targetSrc);
  }
  if (needsReload) {
    try {
      videoEl.load();
    } catch (_) {}
  }
  return targetSrc;
}

function warmVideoHead(videoEl, { preload = "metadata" } = {}) {
  if (!videoEl || videoEl.dataset.vzKilled === "1") return;
  const targetSrc = getStoredVideoSrc(videoEl);
  if (!targetSrc) return;
  delete videoEl.dataset.vzDetached;
  if (videoEl.getAttribute("src") !== targetSrc) {
    videoEl.setAttribute("src", targetSrc);
  }
  if (videoEl.preload !== preload) {
    videoEl.preload = preload;
  }
  if (videoEl.readyState === 0) {
    try {
      videoEl.load();
    } catch (_) {}
  }
}

function detachVideoStream(videoEl) {
  if (!videoEl) return;
  getStoredVideoSrc(videoEl);
  videoEl.dataset.vzDetached = "1";
  try {
    videoEl.muted = true;
    videoEl.volume = 0;
    if (!videoEl.paused) {
      videoEl.pause();
    }
    if (videoEl.hasAttribute("src")) {
      videoEl.removeAttribute("src");
    }
    videoEl.preload = "none";
  } catch (_) {}
}

function silenceAndPauseElement(el, { unload = false } = {}) {
  if (!el) return;
  if (el === currentExclusiveVideo && unload) {
    currentExclusiveVideo = null;
  }
  try {
    if ("playbackRate" in el) {
      el.playbackRate = 1.0;
      el.defaultPlaybackRate = 1.0;
    }
    el.muted = true;
    el.volume = 0;
    if (!el.paused) {
      el.pause();
    }
    if (unload) {
      if ("srcObject" in el && el.srcObject) {
        try {
          el.srcObject.getTracks?.().forEach((t) => {
            try {
              t.stop();
            } catch (_) {}
          });
        } catch (_) {}
        try {
          el.srcObject = null;
        } catch (_) {}
      }
      if (el.hasAttribute("src")) {
        el.removeAttribute("src");
      }
      try {
        el.src = "";
      } catch (_) {}
      if ("preload" in el) {
        el.preload = "none";
      }
    }
  } catch (_) {}
}

export function pauseVideoCleanly(videoEl) {
  if (!videoEl) return;
  if (currentExclusiveVideo === videoEl) {
    currentExclusiveVideo = null;
  }
  nextMediaToken(videoEl);
  videoEl.dataset.vzPausedByUser = "1";
  getStoredVideoSrc(videoEl);
  silenceAndPauseElement(videoEl, { unload: false });
}

export function hardKillVideoElement(videoEl, { unload = true } = {}) {
  if (!videoEl) return;
  if (currentExclusiveVideo === videoEl) {
    currentExclusiveVideo = null;
  }
  nextMediaToken(videoEl);
  videoEl.dataset.vzKilled = "1";
  getStoredVideoSrc(videoEl);
  silenceAndPauseElement(videoEl, { unload });
}

function killAudioElement(audioEl) {
  if (!audioEl) return;
  nextMediaToken(audioEl);
  audioEl.dataset.vzKilled = "1";
  silenceAndPauseElement(audioEl, { unload: true });
}

export function killAllAudioAndVideo({ unload = true } = {}) {
  globalStopEpoch += 1;
  currentExclusiveVideo = null;

  Array.from(activeCleanupCallbacks).forEach((cb) => {
    try {
      cb();
    } catch (_) {}
  });

  document.querySelectorAll("audio").forEach((a) => killAudioElement(a));
  document.querySelectorAll("video").forEach((v) => hardKillVideoElement(v, { unload }));

  if (typeof window !== "undefined" && window.__vezlivoAudioCtx) {
    trackedAudioContexts.add(window.__vezlivoAudioCtx);
  }

  trackedAudioContexts.forEach((ctx) => {
    try {
      if (ctx && ctx.state && ctx.state !== "closed" && typeof ctx.suspend === "function") {
        ctx.suspend().catch(() => {});
      }
    } catch (_) {}
  });
}

function releaseVideoElement(videoEl, { detach = false } = {}) {
  if (!videoEl) return;
  if (currentExclusiveVideo === videoEl) {
    currentExclusiveVideo = null;
  }
  nextMediaToken(videoEl);
  getStoredVideoSrc(videoEl);
  if (detach) {
    detachVideoStream(videoEl);
  } else {
    silenceAndPauseElement(videoEl, { unload: false });
  }
}

export function pauseOtherReelVideos(activeVideoEl, selector = "video.reel-video-el") {
  const candidates = Array.from(document.querySelectorAll(selector));
  candidates.forEach((v) => {
    if (v === activeVideoEl) return;
    if (v.paused && v.muted && v.volume === 0) return;
    releaseVideoElement(v, { detach: false });
  });
  document.querySelectorAll("audio").forEach((a) => {
    if (!a.paused || !a.muted) {
      silenceAndPauseElement(a, { unload: false });
    }
  });
}

export function stopAllReelPlayback(selector = "video.reel-video-el", { unload = true } = {}) {
  if (flashJumpBadgeTimer) {
    clearTimeout(flashJumpBadgeTimer);
    flashJumpBadgeTimer = null;
  }
  globalStopEpoch += 1;
  currentExclusiveVideo = null;
  const allVideos = new Set([
    ...Array.from(document.querySelectorAll(selector)),
    ...Array.from(document.querySelectorAll("video"))
  ]);
  allVideos.forEach((v) => {
    hardKillVideoElement(v, { unload });
  });
  document.querySelectorAll("audio").forEach((a) => killAudioElement(a));
}

function attemptPlay(videoEl, { allowUnmuted = false, isAllowed = () => true, ignoreUserPause = false } = {}) {
  if (!videoEl || !canRunHomePlayback(isAllowed)) {
    silenceAndPauseElement(videoEl, { unload: false });
    return;
  }
  if (videoEl.dataset.vzKilled === "1") {
    delete videoEl.dataset.vzKilled;
  }
  if (!ignoreUserPause && videoEl.dataset.vzPausedByUser === "1") {
    return;
  }

  const src = ensureVideoAttached(videoEl, { preload: "metadata" });
  if (!src) return;

  currentExclusiveVideo = videoEl;
  pauseOtherReelVideos(videoEl);

  const token = nextMediaToken(videoEl);
  const epoch = globalStopEpoch;

  const canStillPlay = () =>
    canRunHomePlayback(isAllowed) &&
    currentExclusiveVideo === videoEl &&
    isTokenCurrent(videoEl, token, epoch) &&
    (ignoreUserPause || videoEl.dataset.vzPausedByUser !== "1");

  videoEl.playsInline = true;
  videoEl.setAttribute("playsinline", "");
  videoEl.setAttribute("webkit-playsinline", "");
  videoEl.autoplay = true;
  videoEl.defaultPlaybackRate = 1.0;
  videoEl.playbackRate = 1.0;
  videoEl.volume = 1;

  const wantUnmuted = Boolean(allowUnmuted || audioUnlocked);
  videoEl.muted = !wantUnmuted;

  const kickAfterFrameReady = () => {
    if (!canStillPlay() || !videoEl.paused) return;
    const okToUnmute = wantUnmuted && isVideoNearViewportCenter(videoEl);
    videoEl.muted = !okToUnmute;
    videoEl.play()?.catch(() => {
      if (!canStillPlay()) return;
      videoEl.muted = true;
      videoEl.play()?.catch(() => {});
    });
  };

  if (videoEl.readyState < 2) {
    videoEl.addEventListener("loadeddata", kickAfterFrameReady, { once: true });
  }

  let playPromise = null;
  try {
    playPromise = videoEl.play();
  } catch (_) {
    videoEl.muted = true;
    try {
      playPromise = videoEl.play();
    } catch (__) {
      silenceAndPauseElement(videoEl, { unload: false });
      return;
    }
  }

  if (playPromise && typeof playPromise.then === "function") {
    playPromise
      .then(() => {
        if (!canStillPlay()) {
          silenceAndPauseElement(videoEl, { unload: videoEl.dataset.vzKilled === "1" });
          return;
        }
        if (wantUnmuted && isVideoNearViewportCenter(videoEl)) {
          videoEl.muted = false;
          videoEl.volume = 1;
        } else {
          videoEl.muted = true;
          videoEl.volume = 0;
        }
      })
      .catch(() => {
        if (!canStillPlay()) {
          silenceAndPauseElement(videoEl, { unload: videoEl.dataset.vzKilled === "1" });
          return;
        }
        videoEl.muted = true;
        videoEl.volume = 1;
        try {
          const mutedRetry = videoEl.play();
          if (mutedRetry && typeof mutedRetry.then === "function") {
            mutedRetry
              .then(() => {
                if (!canStillPlay()) {
                  silenceAndPauseElement(videoEl, { unload: videoEl.dataset.vzKilled === "1" });
                }
              })
              .catch(() => {});
          }
        } catch (_) {}
      });
  }
}

export function playVideoImmediate(videoEl, isAllowed = () => true) {
  if (!videoEl || !canRunHomePlayback(isAllowed) || videoEl.dataset.vzPausedByUser === "1") {
    silenceAndPauseElement(videoEl, { unload: false });
    return;
  }
  delete videoEl.dataset.vzKilled;
  currentExclusiveVideo = videoEl;
  pauseOtherReelVideos(videoEl);
  attemptPlay(videoEl, { allowUnmuted: audioUnlocked, isAllowed });
}

export function unlockVideosOnFirstTap(rootEl, selector = "video.reel-video-el", isAllowed = () => true) {
  const unlockAudio = () => {
    if (isCommentsSheetOpen()) {
      return;
    }
    if (!canRunHomePlayback(isAllowed)) {
      killAllAudioAndVideo({ unload: true });
      return;
    }
    audioUnlocked = true;

    trackedAudioContexts.forEach((ctx) => {
      try {
        if (ctx && ctx.state === "suspended" && typeof ctx.resume === "function") {
          ctx.resume().catch(() => {});
        }
      } catch (_) {}
    });

    const scope = rootEl && rootEl.isConnected ? rootEl : document;
    const videos = Array.from(scope.querySelectorAll(selector));

    const viewportCenter = window.innerHeight * 0.5;
    let activeVideo = currentExclusiveVideo && currentExclusiveVideo.isConnected ? currentExclusiveVideo : null;
    let bestDistance = Infinity;

    videos.forEach((v) => {
      const rect = v.getBoundingClientRect();
      if (rect.height <= 0 || rect.bottom <= 0 || rect.top >= window.innerHeight) return;
      const cardCenter = rect.top + rect.height * 0.5;
      const dist = Math.abs(cardCenter - viewportCenter);
      if (dist < bestDistance) {
        bestDistance = dist;
        activeVideo = v;
      }
    });

    if (!activeVideo) activeVideo = videos[0] || null;

    if (activeVideo && activeVideo.dataset.vzPausedByUser !== "1" && isVideoNearViewportCenter(activeVideo)) {
      delete activeVideo.dataset.vzKilled;
      currentExclusiveVideo = activeVideo;
      pauseOtherReelVideos(activeVideo, selector);
      ensureVideoAttached(activeVideo, { preload: "metadata" });
      activeVideo.muted = false;
      activeVideo.volume = 1;
      if (!activeVideo.paused) {
        activeVideo.play()?.catch(() => {});
      } else {
        attemptPlay(activeVideo, {
          allowUnmuted: true,
          isAllowed,
          ignoreUserPause: false
        });
      }
    }
  };

  document.addEventListener("pointerdown", unlockAudio, { capture: true });
  document.addEventListener("touchstart", unlockAudio, { capture: true, passive: true });
  document.addEventListener("keydown", unlockAudio, { capture: true });

  return () => {
    document.removeEventListener("pointerdown", unlockAudio, { capture: true });
    document.removeEventListener("touchstart", unlockAudio, { capture: true });
    document.removeEventListener("keydown", unlockAudio, { capture: true });
  };
}

export function observeReelVideos(
  reelCards,
  videoSelector = "video.reel-video-el",
  isActiveAllowed = () => true
) {
  if (!Array.isArray(reelCards) || !reelCards.length) return () => {};

  let stopped = false;
  let currentActiveIdx = 0;
  let rafScheduled = false;
  let rafId = null;
  let settleTimer = null;
  let scrollIdleTimer = null;
  let isScrolling = false;

  reelCards.forEach((card, idx) => {
    const vid = card.querySelector(videoSelector);
    if (!vid) return;
    delete vid.dataset.vzKilled;
    delete vid.dataset.vzPausedByUser;
    getStoredVideoSrc(vid);
    if (idx === 0) {
      warmVideoHead(vid, { preload: "metadata" });
    } else if (idx === 1) {
      warmVideoHead(vid, { preload: "auto" });
      silenceAndPauseElement(vid, { unload: false });
    } else {
      detachVideoStream(vid);
    }
  });

  const firstVideo = reelCards[0]?.querySelector(videoSelector);
  if (firstVideo && !stopped && canRunHomePlayback(isActiveAllowed)) {
    ensureVideoAttached(firstVideo, { preload: "metadata" });
    playVideoImmediate(firstVideo, () => !stopped && canRunHomePlayback(isActiveAllowed));
  }

  const updateWindowAround = (centerIdx) => {
    reelCards.forEach((otherCard, otherIdx) => {
      const otherVid = otherCard.querySelector(videoSelector);
      if (!otherVid || otherIdx === centerIdx) return;

      if (otherIdx === centerIdx + 1 && !isScrolling) {
        warmVideoHead(otherVid, { preload: "auto" });
        if (!otherVid.paused || !otherVid.muted) {
          silenceAndPauseElement(otherVid, { unload: false });
        }
      } else if (otherIdx === centerIdx - 1 || otherIdx === centerIdx + 1) {
        warmVideoHead(otherVid, { preload: "metadata" });
        if (!otherVid.paused || !otherVid.muted) {
          silenceAndPauseElement(otherVid, { unload: false });
        }
      } else if (otherVid.dataset.vzDetached !== "1") {
        detachVideoStream(otherVid);
      }
    });
  };

  const syncCenterVideo = () => {
    rafScheduled = false;
    rafId = null;

    if (stopped) return;

    if (isCommentsSheetOpen()) {
      return;
    }

    if (!canRunHomePlayback(isActiveAllowed)) {
      stopAllReelPlayback(videoSelector, { unload: true });
      return;
    }

    const viewportCenter = window.innerHeight * 0.5;
    let bestIdx = -1;
    let bestScore = -Infinity;

    reelCards.forEach((card, idx) => {
      if (!card.isConnected) return;
      const rect = card.getBoundingClientRect();
      if (rect.height <= 0 || rect.bottom <= 0 || rect.top >= window.innerHeight) return;
      const visibleTop = Math.max(0, rect.top);
      const visibleBottom = Math.min(window.innerHeight, rect.bottom);
      const visibleHeight = Math.max(0, visibleBottom - visibleTop);
      const ratio = visibleHeight / rect.height;
      const centerDist = Math.abs(rect.top + rect.height * 0.5 - viewportCenter);
      const score = ratio * 1000 - centerDist;
      const minRatio = bestIdx === -1 ? 0.25 : 0.5;
      if (ratio >= minRatio && score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });

    if (bestIdx === -1) {
      updateWindowAround(currentActiveIdx);
      return;
    }

    if (bestIdx !== currentActiveIdx) {
      const prevVid = reelCards[currentActiveIdx]?.querySelector(videoSelector);
      if (prevVid) {
        delete prevVid.dataset.vzPausedByUser;
        silenceAndPauseElement(prevVid, { unload: false });
      }
      currentActiveIdx = bestIdx;
    }

    updateWindowAround(currentActiveIdx);

    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(() => {
      settleTimer = null;
      if (stopped || isScrolling || !canRunHomePlayback(isActiveAllowed)) return;
      const activeVid = reelCards[currentActiveIdx]?.querySelector(videoSelector);
      if (activeVid && isVideoNearViewportCenter(activeVid)) {
        delete activeVid.dataset.vzPausedByUser;
        if (activeVid.paused || currentExclusiveVideo !== activeVid) {
          playVideoImmediate(activeVid, () => !stopped && canRunHomePlayback(isActiveAllowed));
        }
      }
      updateWindowAround(currentActiveIdx);
    }, 120);
  };

  const scheduleSync = () => {
    if (stopped || isCommentsSheetOpen()) return;
    if (!canRunHomePlayback(isActiveAllowed)) {
      stopAllReelPlayback(videoSelector, { unload: true });
      return;
    }
    isScrolling = true;
    if (scrollIdleTimer) clearTimeout(scrollIdleTimer);
    scrollIdleTimer = setTimeout(() => {
      isScrolling = false;
      if (!stopped && !isCommentsSheetOpen() && !rafScheduled) {
        rafScheduled = true;
        rafId = requestAnimationFrame(syncCenterVideo);
      }
    }, 120);

    if (rafScheduled) return;
    rafScheduled = true;
    rafId = requestAnimationFrame(syncCenterVideo);
  };

  const onCommentsStateChange = (event) => {
    if (stopped) return;
    const isOpen = Boolean(event?.detail?.open) || isCommentsSheetOpen();
    if (isOpen) {
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (scrollIdleTimer) {
        clearTimeout(scrollIdleTimer);
        scrollIdleTimer = null;
      }
      return;
    }
    scheduleSync();
  };

  window.addEventListener("vezlivo:comments-open-change", onCommentsStateChange);

  const observer =
    "IntersectionObserver" in window
      ? new IntersectionObserver(
          () => {
            scheduleSync();
          },
          { threshold: [0, 0.25, 0.5, 0.75, 0.9] }
        )
      : null;

  if (observer) {
    reelCards.forEach((card) => observer.observe(card));
  }

  window.addEventListener("scroll", scheduleSync, { passive: true });
  const scrollTargets = [];
  reelCards.forEach((card) => {
    let parent = card.parentElement;
    while (parent && parent !== document.body) {
      const style = window.getComputedStyle(parent);
      if (style.overflowY === "auto" || style.overflowY === "scroll") {
        parent.addEventListener("scroll", scheduleSync, { passive: true });
        scrollTargets.push(parent);
      }
      parent = parent.parentElement;
    }
  });

  const cleanup = () => {
    if (stopped) return;
    stopped = true;
    isScrolling = false;
    rafScheduled = false;
    if (settleTimer) {
      clearTimeout(settleTimer);
      settleTimer = null;
    }
    if (scrollIdleTimer) {
      clearTimeout(scrollIdleTimer);
      scrollIdleTimer = null;
    }
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    observer?.disconnect();
    window.removeEventListener("vezlivo:comments-open-change", onCommentsStateChange);
    window.removeEventListener("scroll", scheduleSync);
    scrollTargets.forEach((el) => el.removeEventListener("scroll", scheduleSync));
  };

  const unregister = registerPlaybackCleanup(cleanup);
  return () => {
    unregister();
    cleanup();
  };
}

export function attachReelGestures(cardEl, videoEl, isActiveAllowed = () => true) {
  if (!cardEl || !videoEl) return () => {};

  getStoredVideoSrc(videoEl);

  const overlay = getOrCreateBufferOverlay(cardEl);
  const overlayLabel = overlay?.querySelector(".vz-reel-buffer-label") || null;

  const tapSurface = /** @type {HTMLElement | null} */ (cardEl.querySelector(".reel-gesture-layer"));
  const ffBadge = /** @type {HTMLElement | null} */ (cardEl.querySelector(".reel-ff-badge"));
  const centerTransport = /** @type {HTMLElement | null} */ (
    cardEl.querySelector(".reel-center-transport")
  );
  const bottomScrubber = /** @type {HTMLElement | null} */ (
    cardEl.querySelector(".reel-bottom-scrubber")
  );
  const rew10Btn = /** @type {HTMLButtonElement | null} */ (cardEl.querySelector(".reel-rew-10-btn"));
  const playToggleBtn = /** @type {HTMLButtonElement | null} */ (cardEl.querySelector(".reel-play-btn"));
  const ff10Btn = /** @type {HTMLButtonElement | null} */ (cardEl.querySelector(".reel-ff-10-btn"));
  const seekRange = /** @type {HTMLInputElement | null} */ (cardEl.querySelector(".reel-seek-input"));
  const timePill = /** @type {HTMLElement | null} */ (cardEl.querySelector(".reel-time-pill"));

  let holdTimer = null;
  let singleTapTimer = null;
  let stallTimer = null;
  let startupSpinnerTimer = null;
  let stallRecoveryTimer = null;
  let stallRecoveryAttempts = 0;
  let lastTapAt = 0;
  let lastTapSide = null;
  let isHoldingFastForward = false;
  let pointerDownAt = 0;
  let startX = 0;
  let startY = 0;
  let didDrag = false;
  let activePointerId = null;
  let isScrubbing = false;
  let lastStepAt = 0;

  let lastTickAt = null;
  let pendingFlushSeconds = 0;
  const videoId =
    String(
      cardEl.dataset.clipId ||
        cardEl.dataset.postId ||
        videoEl.dataset.clipId ||
        getStoredVideoSrc(videoEl) ||
        ""
    ).trim();

  const flushWatchTime = (reason = "interval") => {
    if (lastTickAt !== null && !videoEl.paused && !videoEl.seeking && document.visibilityState === "visible") {
      const elapsedSec = Math.min(5, Math.max(0, (Date.now() - lastTickAt) / 1000));
      lastTickAt = Date.now();
      pendingFlushSeconds += elapsedSec;
      totalSessionWatchedSeconds += elapsedSec;
      videoWatchSeconds.set(videoEl, (videoWatchSeconds.get(videoEl) || 0) + elapsedSec);
    }

    if (pendingFlushSeconds < 1 && reason === "interval") return;
    const deltaSeconds = Number(pendingFlushSeconds.toFixed(2));
    if (deltaSeconds <= 0) return;
    pendingFlushSeconds = 0;

    try {
      window.dispatchEvent(
        new CustomEvent("vezlivo:watch-time", {
          detail: {
            videoId,
            deltaSeconds,
            videoTotalSeconds: getVideoWatchedSeconds(videoEl),
            sessionTotalSeconds: getSessionWatchStats().totalSeconds,
            sessionTotalMinutes: getSessionWatchStats().totalMinutes,
            reason
          }
        })
      );
    } catch (_) {}
  };

  const startWatchTick = () => {
    if (lastTickAt === null && !videoEl.paused && !videoEl.seeking) {
      lastTickAt = Date.now();
    }
  };

  const stopWatchTick = (reason = "pause") => {
    flushWatchTime(reason);
    lastTickAt = null;
  };

  const watchIntervalId = setInterval(() => {
    if (!videoEl.paused && !videoEl.seeking && document.visibilityState === "visible") {
      flushWatchTime("interval");
    }
  }, 10000);

  const onVisibilityChange = () => {
    if (document.visibilityState === "hidden") {
      stopWatchTick("hidden");
    } else if (!videoEl.paused && !videoEl.seeking) {
      startWatchTick();
    }
  };

  const onPageHide = () => {
    stopWatchTick("pagehide");
  };

  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("pagehide", onPageHide);

  const showBufferState = () => {
    if (!overlay) return;
    overlay.dataset.state = "buffering";
    if (overlayLabel) overlayLabel.textContent = "Buffering...";
    overlay.classList.remove("hidden");
  };

  const hideBufferState = () => {
    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = null;
    }
    if (startupSpinnerTimer) {
      clearTimeout(startupSpinnerTimer);
      startupSpinnerTimer = null;
    }
    if (!overlay) return;
    overlay.dataset.state = "ready";
    overlay.classList.add("hidden");
  };

  const clearRecoveryTimer = () => {
    if (stallRecoveryTimer) {
      clearTimeout(stallRecoveryTimer);
      stallRecoveryTimer = null;
    }
  };

  const scheduleDelayedBufferState = (delayMs = 1500) => {
    if (videoEl.dataset.vzPausedByUser === "1" || videoEl.dataset.vzKilled === "1") return;
    if (stallTimer) clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
      if (
        videoEl.dataset.vzPausedByUser !== "1" &&
        videoEl.dataset.vzKilled !== "1" &&
        videoEl.readyState < 3
      ) {
        showBufferState();
      }
    }, delayMs);
  };

  const onWaiting = () => {
    flushWatchTime("waiting");
    lastTickAt = null;
    scheduleDelayedBufferState(900);
  };

  const onStalled = () => {
    flushWatchTime("stalled");
    lastTickAt = null;
    scheduleDelayedBufferState(1500);
  };

  const onSeeking = () => {
    flushWatchTime("seeking");
    lastTickAt = null;
  };

  const onSeeked = () => {
    if (!videoEl.paused) startWatchTick();
  };

  const onError = () => {
    stopWatchTick("error");
    if (videoEl.dataset.vzDetached === "1" || videoEl.dataset.vzKilled === "1") return;
    scheduleDelayedBufferState(1200);
  };

  const onOffline = () => {
    flushWatchTime("offline");
    lastTickAt = null;
    if (!videoEl.paused || videoEl.readyState < 3) {
      showBufferState();
    }
  };

  const onOnline = () => {
    if (videoEl.dataset.vzPausedByUser === "1" || videoEl.dataset.vzKilled === "1") return;
    if (!videoEl.paused && videoEl.readyState < 3) {
      stallRecoveryAttempts = 0;
      scheduleDelayedBufferState(600);
      ensureVideoAttached(videoEl, { preload: "metadata" });
      attemptPlay(videoEl, { allowUnmuted: audioUnlocked, isAllowed: isActiveAllowed });
    }
  };

  const onPlaying = () => {
    stallRecoveryAttempts = 0;
    clearRecoveryTimer();
    hideBufferState();
    startWatchTick();
  };

  videoEl.addEventListener("waiting", onWaiting);
  videoEl.addEventListener("stalled", onStalled);
  videoEl.addEventListener("seeking", onSeeking);
  videoEl.addEventListener("seeked", onSeeked);
  videoEl.addEventListener("loadeddata", hideBufferState);
  videoEl.addEventListener("canplay", hideBufferState);
  videoEl.addEventListener("playing", onPlaying);
  videoEl.addEventListener("error", onError);
  window.addEventListener("offline", onOffline);
  window.addEventListener("online", onOnline);

  const clearGestureTimers = () => {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (singleTapTimer) {
      clearTimeout(singleTapTimer);
      singleTapTimer = null;
    }
  };

  const syncPlayIcon = () => {
    if (playToggleBtn) {
      playToggleBtn.textContent = videoEl.paused ? "▶" : "❚❚";
    }
  };

  const showPauseTransport = () => {
    centerTransport?.classList.remove("hidden");
    bottomScrubber?.classList.remove("hidden");
    syncPlayIcon();
  };

  const hidePauseTransport = () => {
    centerTransport?.classList.add("hidden");
    bottomScrubber?.classList.add("hidden");
  };

  const flashJumpBadge = (label) => {
    if (!ffBadge) return;
    ffBadge.textContent = label;
    ffBadge.classList.remove("hidden");
    if (flashJumpBadgeTimer) {
      clearTimeout(flashJumpBadgeTimer);
    }
    flashJumpBadgeTimer = setTimeout(() => {
      if (!isHoldingFastForward) {
        ffBadge.classList.add("hidden");
        ffBadge.textContent = "⏩ 1.75x";
      }
    }, 650);
  };

  const seekBySeconds = (delta) => {
    if (!canRunHomePlayback(isActiveAllowed)) {
      if (!isCommentsSheetOpen()) {
        killAllAudioAndVideo({ unload: true });
      }
      return;
    }
    const now = Date.now();
    if (now - lastStepAt < 120) return;
    lastStepAt = now;

    flushWatchTime("jump");
    lastTickAt = null;
    delete videoEl.dataset.vzPausedByUser;
    delete videoEl.dataset.vzKilled;
    stallRecoveryAttempts = 0;
    clearRecoveryTimer();
    ensureVideoAttached(videoEl, { preload: "metadata" });

    const duration =
      Number.isFinite(videoEl.duration) && videoEl.duration > 0 ? videoEl.duration : null;
    const current = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;

    let target = current + delta;
    if (target < 0) target = 0;
    if (duration !== null) {
      const cap = Math.max(0, duration - 0.5);
      if (target > cap) target = cap;
    }

    try {
      videoEl.currentTime = target;
    } catch (_) {}
    if (seekRange) {
      if (duration !== null) seekRange.max = String(duration);
      seekRange.value = String(target);
    }
    if (timePill) {
      timePill.textContent = `${formatTime(target)} / ${formatTime(duration ?? videoEl.duration)}`;
    }

    flashJumpBadge(delta >= 0 ? `⏩ +${delta}s` : `⏪ ${delta}s`);
    pauseOtherReelVideos(videoEl);
    attemptPlay(videoEl, { allowUnmuted: true, isAllowed: isActiveAllowed, ignoreUserPause: true });
    hidePauseTransport();
  };

  const bindStepButton = (btn, delta) => {
    if (!btn) return;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      seekBySeconds(delta);
    });
  };

  const applyFastForwardRate = () => {
    isHoldingFastForward = true;
    videoEl.defaultPlaybackRate = 1.75;
    videoEl.playbackRate = 1.75;
    if (ffBadge) {
      ffBadge.textContent = "⏩ 1.75x";
      ffBadge.classList.remove("hidden");
    }
  };

  const startFastForward = () => {
    if (didDrag || !canRunHomePlayback(isActiveAllowed)) return;
    audioUnlocked = true;
    delete videoEl.dataset.vzPausedByUser;
    delete videoEl.dataset.vzKilled;
    pauseOtherReelVideos(videoEl);
    applyFastForwardRate();
    if (videoEl.paused) {
      attemptPlay(videoEl, { allowUnmuted: true, isAllowed: isActiveAllowed, ignoreUserPause: true });
    }
  };

  const stopFastForward = () => {
    if (holdTimer) {
      clearTimeout(holdTimer);
      holdTimer = null;
    }
    if (isHoldingFastForward) {
      isHoldingFastForward = false;
      videoEl.defaultPlaybackRate = 1.0;
      videoEl.playbackRate = 1.0;
      ffBadge?.classList.add("hidden");
      if (ffBadge) ffBadge.textContent = "⏩ 1.75x";
    }
  };

  const togglePlayPause = () => {
    if (!canRunHomePlayback(isActiveAllowed)) {
      if (!isCommentsSheetOpen()) {
        killAllAudioAndVideo({ unload: true });
      }
      return;
    }
    audioUnlocked = true;
    if (!videoEl.paused) {
      clearGestureTimers();
      clearRecoveryTimer();
      stopWatchTick("user_pause");
      pauseVideoCleanly(videoEl);
      showPauseTransport();
    } else {
      delete videoEl.dataset.vzPausedByUser;
      delete videoEl.dataset.vzKilled;
      stallRecoveryAttempts = 0;
      clearRecoveryTimer();
      pauseOtherReelVideos(videoEl);
      attemptPlay(videoEl, { allowUnmuted: true, isAllowed: isActiveAllowed, ignoreUserPause: true });
      hidePauseTransport();
    }
  };

  videoEl.addEventListener("loadedmetadata", () => {
    const startAttr = Number(videoEl.getAttribute("data-start-at") || 0);
    if (
      Number.isFinite(startAttr) &&
      startAttr > 0 &&
      Number.isFinite(videoEl.duration) &&
      startAttr < videoEl.duration &&
      videoEl.currentTime === 0
    ) {
      try {
        videoEl.currentTime = startAttr;
      } catch (_) {}
    }
    if (seekRange && Number.isFinite(videoEl.duration)) {
      seekRange.max = String(videoEl.duration);
    }
    if (timePill) {
      timePill.textContent = `${formatTime(videoEl.currentTime)} / ${formatTime(videoEl.duration)}`;
    }
  });

  videoEl.addEventListener("timeupdate", () => {
    if (isScrubbing || videoEl.seeking) return;
    if (seekRange && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      seekRange.value = String(videoEl.currentTime);
    }
    if (timePill) {
      timePill.textContent = `${formatTime(videoEl.currentTime)} / ${formatTime(videoEl.duration)}`;
    }
  });

  videoEl.addEventListener("play", () => {
    if (videoEl.dataset.vzKilled === "1" || !canRunHomePlayback(isActiveAllowed)) {
      if (isCommentsSheetOpen()) {
        silenceAndPauseElement(videoEl, { unload: false });
      } else {
        hardKillVideoElement(videoEl, { unload: true });
      }
      return;
    }
    if (videoEl.dataset.vzPausedByUser === "1") {
      silenceAndPauseElement(videoEl, { unload: false });
      return;
    }
    clearRecoveryTimer();
    currentExclusiveVideo = videoEl;
    pauseOtherReelVideos(videoEl);
    if (audioUnlocked && isVideoNearViewportCenter(videoEl)) {
      videoEl.muted = false;
      videoEl.volume = 1;
    } else {
      videoEl.muted = true;
      videoEl.volume = 0;
    }
    if (videoEl.readyState >= 3) {
      hideBufferState();
      startWatchTick();
    } else if (!startupSpinnerTimer) {
      startupSpinnerTimer = setTimeout(() => {
        startupSpinnerTimer = null;
        if (!videoEl.paused && videoEl.readyState < 3) {
          showBufferState();
        }
      }, 1600);
    }
    syncPlayIcon();
    if (isHoldingFastForward) {
      applyFastForwardRate();
    } else {
      hidePauseTransport();
    }
  });

  videoEl.addEventListener("pause", () => {
    stopWatchTick(videoEl.ended ? "ended" : "pause");
    stopFastForward();
    hideBufferState();
    if (singleTapTimer) {
      clearTimeout(singleTapTimer);
      singleTapTimer = null;
    }

    const isUserPause = videoEl.dataset.vzPausedByUser === "1";
    if (isUserPause) {
      videoEl.muted = true;
      videoEl.volume = 0;
      syncPlayIcon();
      showPauseTransport();
      return;
    }

    hidePauseTransport();
    if (
      !videoEl.ended &&
      videoEl.dataset.vzDetached !== "1" &&
      videoEl.dataset.vzKilled !== "1" &&
      currentExclusiveVideo === videoEl &&
      isVideoNearViewportCenter(videoEl) &&
      canRunHomePlayback(isActiveAllowed) &&
      stallRecoveryAttempts < 3
    ) {
      stallRecoveryAttempts += 1;
      scheduleDelayedBufferState(500);
      clearRecoveryTimer();
      stallRecoveryTimer = setTimeout(() => {
        stallRecoveryTimer = null;
        if (
          videoEl.paused &&
          !videoEl.ended &&
          videoEl.dataset.vzDetached !== "1" &&
          videoEl.dataset.vzPausedByUser !== "1" &&
          videoEl.dataset.vzKilled !== "1" &&
          currentExclusiveVideo === videoEl &&
          isVideoNearViewportCenter(videoEl) &&
          canRunHomePlayback(isActiveAllowed)
        ) {
          attemptPlay(videoEl, { allowUnmuted: audioUnlocked, isAllowed: isActiveAllowed });
        }
      }, 450);
    }
  });

  if (seekRange) {
    seekRange.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      isScrubbing = true;
      flushWatchTime("scrub_start");
      lastTickAt = null;
      timePill?.classList.remove("hidden");
    });

    seekRange.addEventListener("input", (e) => {
      e.stopPropagation();
      const targetTime = Number(seekRange.value || 0);
      ensureVideoAttached(videoEl, { preload: "metadata" });
      videoEl.currentTime = targetTime;
      if (timePill) {
        timePill.textContent = `${formatTime(targetTime)} / ${formatTime(videoEl.duration)}`;
      }
    });

    const endScrub = (e) => {
      e.stopPropagation();
      isScrubbing = false;
      if (!videoEl.paused) startWatchTick();
    };

    seekRange.addEventListener("pointerup", endScrub);
    seekRange.addEventListener("pointercancel", endScrub);
  }

  bindStepButton(rew10Btn, -10);
  bindStepButton(ff10Btn, 10);

  playToggleBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    togglePlayPause();
  });

  if (tapSurface) {
    tapSurface.addEventListener("pointerdown", (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (isCommentsSheetOpen()) return;
      if (!canRunHomePlayback(isActiveAllowed)) {
        killAllAudioAndVideo({ unload: true });
        return;
      }
      audioUnlocked = true;
      pointerDownAt = Date.now();
      startX = e.clientX;
      startY = e.clientY;
      didDrag = false;
      activePointerId = e.pointerId;
      stopFastForward();

      holdTimer = setTimeout(() => {
        if (!didDrag && canRunHomePlayback(isActiveAllowed)) {
          startFastForward();
        }
      }, 240);
    });

    tapSurface.addEventListener("pointermove", (e) => {
      if (activePointerId != null && e.pointerId != null && e.pointerId !== activePointerId) {
        return;
      }
      const dx = Math.abs(e.clientX - startX);
      const dy = Math.abs(e.clientY - startY);
      if (dx > 18 || dy > 18) {
        didDrag = true;
        stopFastForward();
      }
    });

    const finishPointer = (e) => {
      if (activePointerId != null && e.pointerId != null && e.pointerId !== activePointerId) {
        return;
      }
      const heldDuration = Date.now() - pointerDownAt;
      const wasFastForwarding = isHoldingFastForward;
      const moved = didDrag;
      stopFastForward();
      activePointerId = null;

      if (isCommentsSheetOpen()) {
        clearGestureTimers();
        return;
      }

      if (!canRunHomePlayback(isActiveAllowed)) {
        clearGestureTimers();
        killAllAudioAndVideo({ unload: true });
        return;
      }

      if (moved || wasFastForwarding || heldDuration >= 240) {
        return;
      }

      e.stopPropagation();

      const rect = tapSurface.getBoundingClientRect();
      const relX = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      const side = relX < 0.35 ? "left" : relX > 0.65 ? "right" : "center";
      const now = Date.now();

      if (
        (side === "left" || side === "right") &&
        lastTapSide === side &&
        now - lastTapAt <= 320
      ) {
        if (singleTapTimer) {
          clearTimeout(singleTapTimer);
          singleTapTimer = null;
        }
        lastTapAt = 0;
        lastTapSide = null;
        seekBySeconds(side === "left" ? -10 : 10);
        return;
      }

      lastTapAt = now;
      lastTapSide = side;

      if (singleTapTimer) {
        clearTimeout(singleTapTimer);
      }
      singleTapTimer = setTimeout(() => {
        singleTapTimer = null;
        lastTapAt = 0;
        lastTapSide = null;
        if (canRunHomePlayback(isActiveAllowed)) {
          togglePlayPause();
        }
      }, 150);
    };

    const cancelHoldOnly = () => {
      stopFastForward();
      activePointerId = null;
    };

    tapSurface.addEventListener("pointerup", finishPointer);
    tapSurface.addEventListener("pointercancel", cancelHoldOnly);
  }

  const cleanupGestures = () => {
    clearInterval(watchIntervalId);
    stopWatchTick("cleanup");
    clearGestureTimers();
    clearRecoveryTimer();
    hideBufferState();
    stopFastForward();
    activePointerId = null;
    isScrubbing = false;
    videoEl.removeEventListener("waiting", onWaiting);
    videoEl.removeEventListener("stalled", onStalled);
    videoEl.removeEventListener("seeking", onSeeking);
    videoEl.removeEventListener("seeked", onSeeked);
    videoEl.removeEventListener("loadeddata", hideBufferState);
    videoEl.removeEventListener("canplay", hideBufferState);
    videoEl.removeEventListener("playing", onPlaying);
    videoEl.removeEventListener("error", onError);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("offline", onOffline);
    window.removeEventListener("online", onOnline);
  };

  return registerPlaybackCleanup(cleanupGestures);
}
