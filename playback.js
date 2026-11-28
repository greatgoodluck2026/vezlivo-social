import { isNativeApp } from "./platform.js";

let audioUnlocked = false;

export function isNativeMediaShell() {
  return isNativeApp();
}

export function formatTime(sec) {
  const s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

export function pauseOtherReelVideos(activeVideoEl, selector = "video.reel-video-el") {
  document.querySelectorAll(selector).forEach((v) => {
    if (v !== activeVideoEl && !v.paused) {
      v.pause();
    }
  });
}

export function playVideoImmediate(videoEl) {
  if (!videoEl) return;
  pauseOtherReelVideos(videoEl);
  videoEl.defaultPlaybackRate = 1.0;
  videoEl.playbackRate = 1.0;
  videoEl.muted = !audioUnlocked;

  const promise = videoEl.play();
  if (promise && typeof promise.catch === "function") {
    promise.catch(() => {
      videoEl.muted = true;
      videoEl.play().catch(() => {});
    });
  }
}

export function unlockVideosOnFirstTap(rootEl, selector = "video.reel-video-el") {
  const unlockAudio = () => {
    audioUnlocked = true;
    const scope = rootEl || document;
    const videos = Array.from(scope.querySelectorAll(selector));

    videos.forEach((v) => {
      v.muted = false;
      v.volume = 1;
    });

    const activeVideo =
      videos.find((v) => {
        const rect = v.getBoundingClientRect();
        return rect.height > 0 && rect.top >= -100 && rect.top < window.innerHeight * 0.6;
      }) || videos[0];

    if (activeVideo) {
      pauseOtherReelVideos(activeVideo, selector);
      activeVideo.muted = false;
      activeVideo.volume = 1;
      activeVideo.play().catch(() => {});
    }
  };

  document.addEventListener("pointerdown", unlockAudio, { capture: true, once: true });
  document.addEventListener("touchstart", unlockAudio, { capture: true, once: true, passive: true });
}

export function observeReelVideos(reelCards, videoSelector = "video.reel-video-el") {
  if (!Array.isArray(reelCards) || !reelCards.length) return;

  const firstVideo = reelCards[0]?.querySelector(videoSelector);
  if (firstVideo) {
    playVideoImmediate(firstVideo);
  }

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const v = entry.target.querySelector(videoSelector);
          if (!v) return;
          if (entry.isIntersecting && entry.intersectionRatio >= 0.75) {
            playVideoImmediate(v);
          } else {
            v.pause();
          }
        });
      },
      { threshold: [0, 0.75] }
    );
    reelCards.forEach((card) => observer.observe(card));
  }
}

export function attachReelGestures(cardEl, videoEl) {
  if (!cardEl || !videoEl) return;

  const tapSurface = cardEl.querySelector(".reel-gesture-layer");
  const ffBadge = cardEl.querySelector(".reel-ff-badge");
  const centerTransport = cardEl.querySelector(".reel-center-transport");
  const bottomScrubber = cardEl.querySelector(".reel-bottom-scrubber");
  const rew10Btn = cardEl.querySelector(".reel-rew-10-btn");
  const playToggleBtn = cardEl.querySelector(".reel-play-btn");
  const ff10Btn = cardEl.querySelector(".reel-ff-10-btn");
  const seekRange = cardEl.querySelector(".reel-seek-input");
  const timePill = cardEl.querySelector(".reel-time-pill");

  let holdTimer = null;
  let singleTapTimer = null;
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
    clearTimeout(flashJumpBadge._timer);
    flashJumpBadge._timer = setTimeout(() => {
      if (!isHoldingFastForward) {
        ffBadge.classList.add("hidden");
        ffBadge.textContent = "⏩ 2.5x";
      }
    }, 650);
  };

  const seekBySeconds = (delta) => {
    const now = Date.now();
    if (now - lastStepAt < 120) return;
    lastStepAt = now;

    const duration =
      Number.isFinite(videoEl.duration) && videoEl.duration > 0
        ? videoEl.duration
        : null;
    const current = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;

    let target = current + delta;
    if (target < 0) target = 0;
    if (duration !== null) {
      const cap = Math.max(0, duration - 0.5);
      if (target > cap) target = cap;
    }

    const applyPosition = () => {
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
    };

    applyPosition();
    flashJumpBadge(delta >= 0 ? `⏩ +${delta}s` : `⏪ ${delta}s`);

    pauseOtherReelVideos(videoEl);
    videoEl.defaultPlaybackRate = 1.0;
    videoEl.playbackRate = 1.0;
    videoEl.muted = false;
    videoEl.volume = 1;

    const p = videoEl.play();
    if (p && typeof p.then === "function") {
      p.then(applyPosition).catch(() => {
        videoEl.muted = true;
        videoEl.play().then(applyPosition).catch(applyPosition);
      });
    }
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
    videoEl.defaultPlaybackRate = 2.5;
    videoEl.playbackRate = 2.5;
    if (ffBadge) {
      ffBadge.textContent = "⏩ 2.5x";
      ffBadge.classList.remove("hidden");
    }
  };

  const startFastForward = () => {
    if (didDrag) return;
    audioUnlocked = true;
    pauseOtherReelVideos(videoEl);
    applyFastForwardRate();
    if (videoEl.paused) {
      videoEl.muted = false;
      videoEl.volume = 1;
      const p = videoEl.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          if (isHoldingFastForward) applyFastForwardRate();
        }).catch(() => {
          videoEl.muted = true;
          videoEl.play().then(() => {
            if (isHoldingFastForward) applyFastForwardRate();
          }).catch(() => {});
        });
      }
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
      if (ffBadge) ffBadge.textContent = "⏩ 2.5x";
    }
  };

  const togglePlayPause = () => {
    audioUnlocked = true;
    if (!videoEl.paused) {
      videoEl.pause();
      showPauseTransport();
    } else {
      pauseOtherReelVideos(videoEl);
      videoEl.defaultPlaybackRate = 1.0;
      videoEl.playbackRate = 1.0;
      videoEl.muted = false;
      videoEl.volume = 1;
      const p = videoEl.play();
      if (p && typeof p.catch === "function") {
        p.catch(() => {
          videoEl.muted = true;
          videoEl.play().catch(() => {});
        });
      }
      hidePauseTransport();
    }
  };

  videoEl.addEventListener("loadedmetadata", () => {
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
    pauseOtherReelVideos(videoEl);
    if (audioUnlocked) {
      videoEl.muted = false;
      videoEl.volume = 1;
    }
    syncPlayIcon();
    if (isHoldingFastForward) {
      applyFastForwardRate();
    } else {
      hidePauseTransport();
    }
  });

  videoEl.addEventListener("pause", () => {
    syncPlayIcon();
    showPauseTransport();
  });

  if (seekRange) {
    seekRange.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      isScrubbing = true;
      timePill?.classList.remove("hidden");
    });

    seekRange.addEventListener("input", (e) => {
      e.stopPropagation();
      const targetTime = Number(seekRange.value || 0);
      videoEl.currentTime = targetTime;
      if (timePill) {
        timePill.textContent = `${formatTime(targetTime)} / ${formatTime(videoEl.duration)}`;
      }
    });

    const endScrub = (e) => {
      e.stopPropagation();
      isScrubbing = false;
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
      audioUnlocked = true;
      videoEl.muted = false;
      videoEl.volume = 1;
      pointerDownAt = Date.now();
      startX = e.clientX;
      startY = e.clientY;
      didDrag = false;
      activePointerId = e.pointerId;
      stopFastForward();

      holdTimer = setTimeout(() => {
        if (!didDrag) {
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
      if (dx > 12 || dy > 12) {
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
        clearTimeout(singleTapTimer);
        lastTapAt = 0;
        lastTapSide = null;
        seekBySeconds(side === "left" ? -10 : 10);
        return;
      }

      lastTapAt = now;
      lastTapSide = side;

      clearTimeout(singleTapTimer);
      singleTapTimer = setTimeout(() => {
        lastTapAt = 0;
        lastTapSide = null;
        togglePlayPause();
      }, 200);
    };

    const cancelHoldOnly = () => {
      didDrag = true;
      stopFastForward();
      activePointerId = null;
    };

    tapSurface.addEventListener("pointerup", finishPointer);
    tapSurface.addEventListener("pointercancel", cancelHoldOnly);
  }
}