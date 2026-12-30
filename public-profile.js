import { getBackendUrl, getStoredAuthToken, readStoredSession } from "./platform.js";

let activeCleanup = null;
const posterFrameCache = new Map();
const posterPending = new Set();

const REPORT_REASONS = [
  { value: "spam", label: "Spam or misleading" },
  { value: "harassment", label: "Harassment or hate speech" },
  { value: "nudity", label: "Nudity or sexual content" },
  { value: "violence", label: "Violence or dangerous acts" },
  { value: "misinformation", label: "False information" },
  { value: "other", label: "Other" }
];

const VERIFIED_BADGE_SVG = `
  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <path d="M12 2.2l2.3 1.8 2.9-.3.9 2.8 2.6 1.4-.7 2.8 1.6 2.4-2.2 1.9.1 2.9-2.9.2-1.7 2.4-2.7-1.1-2.7 1.1-1.7-2.4-2.9-.2.1-2.9-2.2-1.9 1.6-2.4-.7-2.8 2.6-1.4.9-2.8 2.9.3L12 2.2zm-1.1 12.6l5.1-5.1-1.4-1.4-3.7 3.7-1.8-1.8-1.4 1.4 3.2 3.2z"></path>
  </svg>
`;

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function normalizeHandle(raw) {
  const clean = String(raw || "").trim().replace(/^@+/, "");
  return clean ? `@${clean}` : "@member";
}

function normalizeUid(raw) {
  return String(raw || "").trim();
}

function formatCompact(num) {
  const n = Number(num || 0);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(Math.max(0, n));
}

function getInitials(name) {
  const parts = String(name || "M").trim().split(/\s+/).filter(Boolean);
  return parts.map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "M";
}

function pauseBackgroundMedia(exceptVideo = null) {
  if (typeof document === "undefined") return;
  document.querySelectorAll("video, audio").forEach((el) => {
    if (exceptVideo && el === exceptVideo) return;
    if (el.closest("#vz-public-player-backdrop")) return;
    try {
      el.muted = true;
      if (!el.paused) el.pause();
    } catch (_) {}
  });
}

function resolveVideoUrl(vid) {
  const raw = String(vid?.videoUrl || vid?.src || vid?.url || vid?.streamUrl || "").trim();
  if (!raw || raw.startsWith("blob:")) return "";
  return raw;
}

function resolvePosterUrl(vid) {
  const raw = String(
    vid?.posterUrl ||
      vid?.poster ||
      vid?.thumbUrl ||
      vid?.thumbnailUrl ||
      vid?.thumbnail ||
      vid?.coverUrl ||
      ""
  ).trim();
  if (!raw || raw.startsWith("blob:")) return "";
  return raw;
}

function resolveViewsCount(vid) {
  return Number(vid?.views ?? vid?.plays ?? vid?.viewCount ?? vid?.playCount ?? 0) || 0;
}

async function submitUserReport({ apiBase, token, profile, reason, details }) {
  if (!apiBase) {
    throw new Error("Backend URL is not configured.");
  }
  if (!token) {
    throw new Error("Please sign in to submit a report.");
  }

  const targetId = normalizeUid(profile?.uid);
  if (!targetId) {
    throw new Error("Profile ID is missing.");
  }

  const res = await fetch(`${apiBase}/reports`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`
    },
    body: JSON.stringify({
      targetType: "user",
      targetId,
      targetOwnerUid: targetId,
      reason,
      details: details || null
    })
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.ok === false) {
    throw new Error(data?.error || `Report failed (${res.status})`);
  }
  return data;
}

function openProfileMoreSheet({ profile, apiBase, token }) {
  document.getElementById("vz-public-more-backdrop")?.remove();

  const profileUrl = `${window.location.origin}${window.location.pathname}`;
  const backdrop = document.createElement("div");
  backdrop.id = "vz-public-more-backdrop";
  backdrop.style.cssText =
    "position:fixed;inset:0;background:rgba(0,0,0,0.65);display:flex;align-items:flex-end;justify-content:center;z-index:10001;padding:12px;";

  backdrop.innerHTML = `
    <div style="width:100%;max-width:440px;background:#141821;color:#f9fafb;border:1px solid rgba(255,255,255,0.12);border-radius:18px;padding:16px;box-shadow:0 16px 40px rgba(0,0,0,0.45);">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;">
        <div style="min-width:0;">
          <div style="font-weight:700;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(profile.name)}</div>
          <div style="font-size:12px;color:#9ca3af;">${escapeHtml(profile.handle)}</div>
        </div>
        <button type="button" id="vz-pm-close" style="background:rgba(255,255,255,0.1);color:#fff;border:none;border-radius:999px;width:30px;height:30px;font-size:16px;cursor:pointer;">✕</button>
      </div>

      <button type="button" id="vz-pm-copy" style="width:100%;background:rgba(255,255,255,0.08);color:#f9fafb;border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:11px 12px;font-weight:600;font-size:14px;cursor:pointer;margin-bottom:10px;">
        Copy Profile Link
      </button>

      <button type="button" id="vz-pm-report-btn" style="width:100%;background:rgba(245,158,11,0.14);color:#fde68a;border:1px solid rgba(245,158,11,0.4);border-radius:12px;padding:11px 12px;font-weight:700;font-size:14px;cursor:pointer;margin-bottom:10px;">
        Report Profile
      </button>

      <div id="vz-pm-report-box" style="display:none;background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.14);border-radius:12px;padding:12px;margin-bottom:10px;">
        <div style="font-size:13px;font-weight:700;margin-bottom:8px;">Why are you reporting this profile?</div>
        <select id="vz-pm-report-reason" style="width:100%;background:#0f131a;color:#f9fafb;border:1px solid rgba(255,255,255,0.18);border-radius:10px;padding:9px 10px;font-size:13px;margin-bottom:8px;">
          ${REPORT_REASONS.map((r) => `<option value="${r.value}">${r.label}</option>`).join("")}
        </select>
        <textarea id="vz-pm-report-details" rows="2" maxlength="500" placeholder="Optional details..." style="width:100%;box-sizing:border-box;background:#0f131a;color:#f9fafb;border:1px solid rgba(255,255,255,0.18);border-radius:10px;padding:9px 10px;font-size:13px;margin-bottom:8px;resize:vertical;"></textarea>
        <div style="display:flex;gap:8px;">
          <button type="button" id="vz-pm-report-cancel" style="flex:1;background:#374151;color:#fff;border:none;border-radius:10px;padding:9px 10px;font-weight:600;font-size:13px;cursor:pointer;">Cancel</button>
          <button type="button" id="vz-pm-report-submit" style="flex:1;background:#d97706;color:#fff;border:none;border-radius:10px;padding:9px 10px;font-weight:700;font-size:13px;cursor:pointer;">Submit Report</button>
        </div>
      </div>

      <div id="vz-pm-status" style="min-height:18px;font-size:13px;color:#93c5fd;text-align:center;"></div>
    </div>
  `;

  document.body.appendChild(backdrop);

  const statusEl = backdrop.querySelector("#vz-pm-status");
  let closeTimer = null;
  const closeSheet = () => {
    if (closeTimer) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
    backdrop.remove();
  };

  backdrop.querySelector("#vz-pm-close")?.addEventListener("click", closeSheet);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeSheet();
  });

  backdrop.querySelector("#vz-pm-copy")?.addEventListener("click", async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(profileUrl);
      }
      if (statusEl) {
        statusEl.style.color = "#93c5fd";
        statusEl.textContent = "Profile link copied!";
      }
    } catch (_) {
      if (statusEl) {
        statusEl.style.color = "#93c5fd";
        statusEl.textContent = profileUrl;
      }
    }
  });

  const reportBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-pm-report-btn"));
  const reportBox = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-pm-report-box"));
  const cancelBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-pm-report-cancel"));
  const submitBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-pm-report-submit"));
  const reasonEl = /** @type {HTMLSelectElement | null} */ (backdrop.querySelector("#vz-pm-report-reason"));
  const detailsEl = /** @type {HTMLTextAreaElement | null} */ (backdrop.querySelector("#vz-pm-report-details"));

  reportBtn?.addEventListener("click", () => {
    reportBtn.style.display = "none";
    if (reportBox) reportBox.style.display = "block";
  });

  cancelBtn?.addEventListener("click", () => {
    if (reportBox) reportBox.style.display = "none";
    if (reportBtn) reportBtn.style.display = "block";
  });

  submitBtn?.addEventListener("click", async () => {
    submitBtn.disabled = true;
    if (cancelBtn) cancelBtn.disabled = true;
    submitBtn.textContent = "Submitting...";
    try {
      const result = await submitUserReport({
        apiBase,
        token,
        profile,
        reason: reasonEl?.value || "other",
        details: detailsEl?.value?.trim() || ""
      });
      if (statusEl) {
        statusEl.style.color = "#86efac";
        statusEl.textContent = result?.message || "Profile report submitted for review.";
      }
      reportBox?.remove();
      if (reportBtn) {
        reportBtn.disabled = true;
        reportBtn.textContent = "Reported";
        reportBtn.style.display = "block";
      }
      closeTimer = setTimeout(closeSheet, 1100);
    } catch (err) {
      submitBtn.disabled = false;
      if (cancelBtn) cancelBtn.disabled = false;
      submitBtn.textContent = "Submit Report";
      if (statusEl) {
        statusEl.style.color = "#fca5a5";
        statusEl.textContent =
          err instanceof Error ? err.message : "Could not submit profile report.";
      }
    }
  });
}

function captureVideoPoster(videoUrl, onFrame, isCancelled) {
  if (!videoUrl || typeof document === "undefined") return;
  if (posterFrameCache.has(videoUrl)) {
    onFrame?.(posterFrameCache.get(videoUrl));
    return;
  }
  if (posterPending.has(videoUrl)) return;
  posterPending.add(videoUrl);

  const vid = document.createElement("video");
  vid.muted = true;
  vid.playsInline = true;
  vid.preload = "metadata";
  vid.crossOrigin = "anonymous";

  let done = false;
  const finish = (dataUrl = "") => {
    if (done) return;
    done = true;
    clearTimeout(timer);
    posterPending.delete(videoUrl);
    try {
      vid.pause();
      vid.removeAttribute("src");
      vid.load();
    } catch (_) {}
    if (dataUrl) {
      posterFrameCache.set(videoUrl, dataUrl);
      if (!isCancelled?.()) onFrame?.(dataUrl);
    }
  };

  const timer = setTimeout(() => finish(""), 4500);

  const snap = () => {
    try {
      if (!vid.videoWidth || !vid.videoHeight) return finish("");
      const canvas = document.createElement("canvas");
      const maxW = 360;
      const scale = Math.min(1, maxW / vid.videoWidth);
      canvas.width = Math.max(1, Math.round(vid.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(vid.videoHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return finish("");
      ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
      finish(canvas.toDataURL("image/jpeg", 0.72));
    } catch (_) {
      finish("");
    }
  };

  vid.addEventListener(
    "loadeddata",
    () => {
      try {
        vid.currentTime = Math.min(0.25, (vid.duration || 1) * 0.1);
      } catch (_) {
        snap();
      }
    },
    { once: true }
  );
  vid.addEventListener("seeked", snap, { once: true });
  vid.addEventListener("error", () => finish(""), { once: true });

  vid.src = videoUrl;
}

function pickPublicProfile(raw = {}, fallbackUid = "") {
  const src = raw?.user && typeof raw.user === "object" ? raw.user : raw;
  const uid = normalizeUid(src?.uid || src?.id || fallbackUid);
  const name = String(src?.name || src?.displayName || "Member").trim() || "Member";
  const handle = normalizeHandle(src?.handle || src?.username || "");
  const bio = String(src?.bio || "").trim();
  const avatarUrl = String(src?.avatarUrl || src?.avatar || "").trim();
  const followersCount = Number(src?.followersCount ?? src?.followers ?? 0) || 0;
  const followingCount = Number(src?.followingCount ?? src?.following ?? 0) || 0;
  const likesCount = Number(src?.likesCount ?? src?.likes ?? 0) || 0;
  const videosCount = Number(src?.videosCount ?? 0) || 0;
  const verified = Boolean(src?.verified ?? src?.isVerified ?? false);

  return {
    uid,
    name,
    handle,
    bio,
    avatarUrl,
    followersCount,
    followingCount,
    likesCount,
    videosCount,
    verified
  };
}

function extractVideoList(payload) {
  if (Array.isArray(payload?.videos)) return payload.videos;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload)) return payload;
  return [];
}

async function fetchPublicProfileData(apiBase, targetUid, token, signal) {
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const endpoints = [
    `${apiBase}/public-profile?uid=${encodeURIComponent(targetUid)}`,
    `${apiBase}/users/${encodeURIComponent(targetUid)}`
  ];

  let profile = null;
  for (const endpoint of endpoints) {
    try {
      const res = await fetch(endpoint, { headers, signal });
      if (!res.ok) continue;
      const data = await res.json().catch(() => null);
      if (data && data.ok !== false) {
        profile = pickPublicProfile(data, targetUid);
        break;
      }
    } catch (err) {
      if (err?.name === "AbortError") throw err;
    }
  }

  let videos = [];
  try {
    const vidRes = await fetch(
      `${apiBase}/videos?uid=${encodeURIComponent(targetUid)}&limit=30`,
      { headers, signal }
    );
    if (vidRes.ok) {
      const vidData = await vidRes.json().catch(() => ({}));
      videos = extractVideoList(vidData);
    }
  } catch (err) {
    if (err?.name === "AbortError") throw err;
  }

  if (!profile) {
    const firstVideo = videos[0] || {};
    profile = pickPublicProfile(
      {
        uid: targetUid,
        name: firstVideo.author || "Member",
        handle: firstVideo.handle || "",
        avatarUrl: firstVideo.avatarUrl || firstVideo.avatar || "",
        videosCount: videos.length
      },
      targetUid
    );
  }

  const computedLikes = videos.reduce((sum, v) => sum + (Number(v?.likes || 0) || 0), 0);
  if (!profile.likesCount && computedLikes > 0) {
    profile.likesCount = computedLikes;
  }

  return { profile, videos };
}

function renderGridHtml(items, profile, emptyText) {
  if (!items.length) {
    return `<div class="vz-pp-empty">${escapeHtml(emptyText)}</div>`;
  }

  return items
    .map((vid, idx) => {
      const id = String(vid?.id || `vid-${idx}`);
      const caption = String(vid?.caption || vid?.title || vid?.text || "").trim();
      const label = caption || `${profile.name} video ${idx + 1}`;
      const videoUrl = resolveVideoUrl(vid);
      const posterUrl = resolvePosterUrl(vid) || (videoUrl ? posterFrameCache.get(videoUrl) || "" : "");
      const views = resolveViewsCount(vid);

      const mediaInner = posterUrl
        ? `<img src="${escapeHtml(posterUrl)}" alt="${escapeHtml(label)}" loading="lazy" onerror="this.remove();" />`
        : "";

      return `
        <button
          type="button"
          class="vz-pp-tile"
          data-public-video-index="${idx}"
          data-public-video-id="${escapeHtml(id)}"
          data-public-video-url="${escapeHtml(videoUrl)}"
          aria-label="${escapeHtml(label)}"
        >
          <span class="vz-pp-media-layer" data-poster-for="${escapeHtml(videoUrl)}">${mediaInner}</span>
          <span class="vz-pp-scrim"></span>
          <span class="vz-pp-tile-views">▶ ${escapeHtml(formatCompact(views))}</span>
        </button>
      `;
    })
    .join("");
}

function hydrateGridPosters(container, items, labelForItem, isCancelled) {
  items.forEach((vid, idx) => {
    const videoUrl = resolveVideoUrl(vid);
    if (!videoUrl || resolvePosterUrl(vid) || posterFrameCache.has(videoUrl)) return;
    const label = labelForItem(vid, idx);
    captureVideoPoster(
      videoUrl,
      (dataUrl) => {
        if (!container.isConnected || isCancelled()) return;
        container
          .querySelectorAll(`.vz-pp-media-layer[data-poster-for="${CSS.escape(videoUrl)}"]`)
          .forEach((layer) => {
            if (!layer.querySelector("img")) {
              const img = document.createElement("img");
              img.src = dataUrl;
              img.alt = label;
              img.loading = "lazy";
              layer.appendChild(img);
            }
          });
      },
      isCancelled
    );
  });
}

function openProfileVideoScroller(videos, startIndex, profile) {
  document.getElementById("vz-public-player-backdrop")?.remove();
  if (!Array.isArray(videos) || !videos.length) return;

  pauseBackgroundMedia();

  let currentIndex = Math.max(0, Math.min(startIndex, videos.length - 1));
  let touchStartY = 0;
  let touchDeltaY = 0;
  let wheelLock = false;

  const backdrop = document.createElement("div");
  backdrop.id = "vz-public-player-backdrop";
  backdrop.style.cssText =
    "position:fixed;inset:0;z-index:10000;background:#09090b;display:grid;grid-template-rows:auto minmax(0,1fr) auto;width:100vw;height:100dvh;overflow:hidden;user-select:none;";

  backdrop.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;color:#fff;background:rgba(9,9,11,0.9);z-index:2;">
      <div style="display:flex;flex-direction:column;min-width:0;">
        <strong style="font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(profile.name)}</strong>
        <span style="font-size:12px;color:#d1d5db;">${escapeHtml(profile.handle)}</span>
      </div>
      <div style="display:flex;align-items:center;gap:10px;">
        <span id="vz-player-counter" style="font-size:12px;font-weight:700;color:#e5e7eb;background:rgba(255,255,255,0.14);padding:4px 10px;border-radius:999px;"></span>
        <button type="button" id="vz-player-close-btn" aria-label="Close video" style="background:rgba(255,255,255,0.18);color:#fff;border:none;border-radius:999px;width:36px;height:36px;font-size:16px;cursor:pointer;">✕</button>
      </div>
    </div>

    <div id="vz-player-stage" style="position:relative;width:100%;height:100%;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:8px 12px;box-sizing:border-box;">
      <div id="vz-player-slide" style="width:100%;max-width:460px;height:100%;display:flex;align-items:center;justify-content:center;transition:transform 200ms ease,opacity 200ms ease;"></div>
      <button type="button" id="vz-player-prev" aria-label="Previous video" style="position:absolute;right:14px;top:44%;transform:translateY(-50%);background:rgba(0,0,0,0.55);color:#fff;border:1px solid rgba(255,255,255,0.2);border-radius:999px;width:36px;height:36px;font-size:15px;cursor:pointer;">↑</button>
      <button type="button" id="vz-player-next" aria-label="Next video" style="position:absolute;right:14px;top:56%;transform:translateY(-50%);background:rgba(0,0,0,0.55);color:#fff;border:1px solid rgba(255,255,255,0.2);border-radius:999px;width:36px;height:36px;font-size:15px;cursor:pointer;">↓</button>
    </div>

    <div id="vz-player-footer" style="padding:10px 16px 20px;color:#f3f4f6;background:rgba(9,9,11,0.92);font-size:13px;line-height:1.45;z-index:2;"></div>
  `;

  document.body.appendChild(backdrop);

  const stage = backdrop.querySelector("#vz-player-stage");
  const slide = /** @type {HTMLElement | null} */ (backdrop.querySelector("#vz-player-slide"));
  const counter = backdrop.querySelector("#vz-player-counter");
  const footer = backdrop.querySelector("#vz-player-footer");
  const prevBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-player-prev"));
  const nextBtn = /** @type {HTMLButtonElement | null} */ (backdrop.querySelector("#vz-player-next"));

  const renderSlide = (index, direction = 0) => {
    currentIndex = Math.max(0, Math.min(index, videos.length - 1));
    const vid = videos[currentIndex];
    const videoUrl = resolveVideoUrl(vid);
    const posterUrl = resolvePosterUrl(vid) || (videoUrl ? posterFrameCache.get(videoUrl) || "" : "");
    const caption = String(vid?.caption || vid?.title || vid?.text || "").trim();
    const views = resolveViewsCount(vid);

    if (counter) counter.textContent = `${currentIndex + 1} / ${videos.length}`;
    if (prevBtn) {
      prevBtn.disabled = currentIndex === 0;
      prevBtn.style.opacity = currentIndex === 0 ? "0.3" : "1";
    }
    if (nextBtn) {
      nextBtn.disabled = currentIndex === videos.length - 1;
      nextBtn.style.opacity = currentIndex === videos.length - 1 ? "0.3" : "1";
    }

    if (footer) {
      footer.innerHTML = `
        <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;color:#d1d5db;font-size:12px;font-weight:700;">
          <span>▶ ${escapeHtml(formatCompact(views))} views</span>
        </div>
        ${caption ? `<div>${escapeHtml(caption)}</div>` : ""}
      `;
    }

    if (!slide) return;
    slide.style.transition = "none";
    slide.style.opacity = "0";
    slide.style.transform = `translateY(${direction ? direction * 28 : 0}px)`;

    slide.innerHTML = videoUrl
      ? `<video
           id="vz-public-player-video"
           src="${escapeHtml(videoUrl)}"
           ${posterUrl ? `poster="${escapeHtml(posterUrl)}"` : ""}
           controls
           autoplay
           playsinline
           style="width:100%;height:100%;max-height:100%;object-fit:contain;border-radius:14px;background:#000;display:block;"
         ></video>`
      : `<div style="padding:36px 20px;text-align:center;color:#e5e7eb;font-size:14px;">Video stream is not available for this item.</div>`;

    const activeVid = /** @type {HTMLVideoElement | null} */ (slide.querySelector("#vz-public-player-video"));
    if (activeVid) {
      activeVid.play().catch(() => {});
    }

    requestAnimationFrame(() => {
      slide.style.transition = "transform 200ms ease,opacity 200ms ease";
      slide.style.opacity = "1";
      slide.style.transform = "translateY(0)";
    });
  };

  const step = (delta) => {
    const nextIdx = currentIndex + delta;
    if (nextIdx < 0 || nextIdx >= videos.length) return;
    renderSlide(nextIdx, delta);
  };

  const closePlayer = () => {
    window.removeEventListener("keydown", onKeyDown);
    const vidEl = /** @type {HTMLVideoElement | null} */ (backdrop.querySelector("#vz-public-player-video"));
    if (vidEl) {
      try {
        vidEl.pause();
        vidEl.removeAttribute("src");
        vidEl.load();
      } catch (_) {}
    }
    backdrop.remove();
  };

  const onKeyDown = (e) => {
    if (e.key === "Escape") closePlayer();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      step(1);
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      step(-1);
    }
  };

  window.addEventListener("keydown", onKeyDown);
  backdrop.querySelector("#vz-player-close-btn")?.addEventListener("click", closePlayer);
  prevBtn?.addEventListener("click", () => step(-1));
  nextBtn?.addEventListener("click", () => step(1));

  stage?.addEventListener(
    "touchstart",
    (e) => {
      touchStartY = e.touches[0]?.clientY || 0;
      touchDeltaY = 0;
    },
    { passive: true }
  );
  stage?.addEventListener(
    "touchmove",
    (e) => {
      const y = e.touches[0]?.clientY || 0;
      touchDeltaY = y - touchStartY;
      if (slide && Math.abs(touchDeltaY) > 8) {
        slide.style.transition = "none";
        slide.style.transform = `translateY(${touchDeltaY * 0.35}px)`;
      }
    },
    { passive: true }
  );
  stage?.addEventListener("touchend", () => {
    if (touchDeltaY < -65 && currentIndex < videos.length - 1) {
      step(1);
    } else if (touchDeltaY > 65 && currentIndex > 0) {
      step(-1);
    } else if (slide) {
      slide.style.transition = "transform 180ms ease";
      slide.style.transform = "translateY(0)";
    }
    touchDeltaY = 0;
  });

  stage?.addEventListener(
    "wheel",
    (e) => {
      if (wheelLock || Math.abs(e.deltaY) < 28) return;
      wheelLock = true;
      step(e.deltaY > 0 ? 1 : -1);
      setTimeout(() => {
        wheelLock = false;
      }, 320);
    },
    { passive: true }
  );

  renderSlide(currentIndex, 0);
}

function renderLoadingHtml(profile) {
  const initials = escapeHtml(getInitials(profile.name));
  const safeAvatar = escapeHtml(profile.avatarUrl);

  return `
    <div class="vz-pp-shell">
      <header class="vz-pp-topbar">
        <button type="button" class="vz-pp-icon-btn" data-public-back aria-label="Back">←</button>
        <div class="vz-pp-topbar-handle">${escapeHtml(profile.handle)}</div>
        <button type="button" class="vz-pp-icon-btn" data-public-more aria-label="More options">•••</button>
      </header>

      <section class="vz-pp-hero">
        <div class="vz-pp-avatar-ring">
          <div class="vz-pp-avatar-inner">
            ${
              safeAvatar
                ? `<img src="${safeAvatar}" alt="${escapeHtml(profile.name)}" decoding="async" onerror="this.remove();this.parentElement.innerHTML='<span class=\\'vz-pp-avatar-initials\\'>${initials}</span>';" />`
                : `<span class="vz-pp-avatar-initials">${initials}</span>`
            }
          </div>
        </div>
        <h1 class="vz-pp-name-row"><span>${escapeHtml(profile.name)}</span></h1>
        <div class="vz-pp-handle">${escapeHtml(profile.handle)}</div>
        <div class="vz-pp-empty">Loading profile…</div>
      </section>

      <section class="vz-pp-grid">
        <div class="vz-pp-tile vz-pp-tile--skeleton"></div>
        <div class="vz-pp-tile vz-pp-tile--skeleton"></div>
        <div class="vz-pp-tile vz-pp-tile--skeleton"></div>
      </section>
    </div>
  `;
}

function renderPublicProfileHtml(
  profile,
  videos,
  taggedVideos,
  { isFollowing = false, activeTab = "grid" } = {}
) {
  const initials = escapeHtml(getInitials(profile.name));
  const safeAvatar = escapeHtml(profile.avatarUrl);
  const gridContent =
    activeTab === "tagged"
      ? renderGridHtml(taggedVideos, profile, "No tagged videos yet.")
      : renderGridHtml(videos, profile, "No public videos yet.");

  return `
    <div class="vz-pp-shell" data-profile-uid="${escapeHtml(profile.uid)}">
      <header class="vz-pp-topbar">
        <button type="button" class="vz-pp-icon-btn" data-public-back aria-label="Back">←</button>
        <div class="vz-pp-topbar-handle">${escapeHtml(profile.handle)}</div>
        <button type="button" class="vz-pp-icon-btn" data-public-more aria-label="More options">•••</button>
      </header>

      <section class="vz-pp-hero">
        <div class="vz-pp-avatar-ring">
          <div class="vz-pp-avatar-inner">
            ${
              safeAvatar
                ? `<img src="${safeAvatar}" alt="${escapeHtml(profile.name)}" decoding="async" onerror="this.remove();this.parentElement.innerHTML='<span class=\\'vz-pp-avatar-initials\\'>${initials}</span>';" />`
                : `<span class="vz-pp-avatar-initials">${initials}</span>`
            }
          </div>
          ${
            profile.verified
              ? `<span class="vz-pp-avatar-badge" aria-label="Verified">${VERIFIED_BADGE_SVG}</span>`
              : ""
          }
        </div>

        <h1 class="vz-pp-name-row">
          <span>${escapeHtml(profile.name)}</span>
          ${
            profile.verified
              ? `<span class="vz-pp-inline-badge" aria-hidden="true">${VERIFIED_BADGE_SVG}</span>`
              : ""
          }
        </h1>
        <div class="vz-pp-handle">${escapeHtml(profile.handle)}</div>
        ${
          profile.bio
            ? `<p class="vz-pp-bio">${escapeHtml(profile.bio).replace(/\n/g, "<br>")}</p>`
            : ""
        }

        <div class="vz-pp-stats" role="group" aria-label="Profile statistics">
          <div class="vz-pp-stat">
            <strong>${escapeHtml(formatCompact(profile.followingCount))}</strong>
            <span>Following</span>
          </div>
          <div class="vz-pp-stat">
            <strong data-public-followers>${escapeHtml(formatCompact(profile.followersCount))}</strong>
            <span>Followers</span>
          </div>
          <div class="vz-pp-stat">
            <strong>${escapeHtml(formatCompact(profile.likesCount))}</strong>
            <span>Likes</span>
          </div>
        </div>

        <div class="vz-pp-actions">
          <button
            type="button"
            class="vz-pp-follow-btn ${isFollowing ? "is-following" : ""}"
            data-public-follow
          >
            <span aria-hidden="true">${isFollowing ? "✓" : "👤+"}</span>
            <span>${isFollowing ? "Following" : "Follow"}</span>
          </button>
          <button type="button" class="vz-pp-msg-btn" data-public-message>
            <span aria-hidden="true">➤</span>
            <span>Message</span>
          </button>
          <button type="button" class="vz-pp-caret-btn" data-public-more aria-label="More actions">⌄</button>
        </div>
      </section>

      <div class="vz-pp-tabs" role="tablist" aria-label="Profile content">
        <button
          type="button"
          class="vz-pp-tab ${activeTab === "grid" ? "is-active" : ""}"
          data-public-tab="grid"
          role="tab"
          aria-selected="${activeTab === "grid"}"
          aria-label="Videos"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <rect x="3" y="3" width="7" height="7" rx="1.5"></rect>
            <rect x="14" y="3" width="7" height="7" rx="1.5"></rect>
            <rect x="3" y="14" width="7" height="7" rx="1.5"></rect>
            <rect x="14" y="14" width="7" height="7" rx="1.5"></rect>
          </svg>
        </button>
        <button
          type="button"
          class="vz-pp-tab ${activeTab === "tagged" ? "is-active" : ""}"
          data-public-tab="tagged"
          role="tab"
          aria-selected="${activeTab === "tagged"}"
          aria-label="Tagged"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <circle cx="12" cy="8" r="4"></circle>
            <path d="M4 20c0-3.5 3.6-6 8-6s8 2.5 8 6"></path>
          </svg>
        </button>
      </div>

      <section class="vz-pp-grid">
        ${gridContent}
      </section>
    </div>
  `;
}

export async function mountPublicProfile(container, { uid, fallbackUser = null, onBack = null } = {}) {
  if (!container) return;
  activeCleanup?.();

  pauseBackgroundMedia();

  const targetUid = normalizeUid(uid || fallbackUser?.uid);
  if (!targetUid) {
    container.innerHTML = `<div class="vz-pp-shell"><div class="vz-pp-empty">Creator profile not found.</div></div>`;
    return;
  }

  const session = readStoredSession?.() || null;
  const myUid = normalizeUid(session?.uid);
  if (myUid && myUid === targetUid) {
    window.dispatchEvent(new CustomEvent("vezlivo:open-own-profile", { detail: { uid: myUid } }));
    return;
  }

  document.body.classList.add("vz-public-profile-active");

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const apiBase = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  const token = String(getStoredAuthToken?.() || session?.token || "").trim();

  let cancelled = false;
  let isFollowing = false;
  let activeTab = "grid";
  let currentProfile = pickPublicProfile(fallbackUser || {}, targetUid);
  let currentVideos = [];
  let taggedVideos = [];

  const bindBack = () => {
    container.querySelector("[data-public-back]")?.addEventListener("click", () => {
      if (typeof onBack === "function") {
        onBack();
      } else {
        window.dispatchEvent(new CustomEvent("vezlivo:close-public-profile"));
      }
    });
  };

  const renderAndBind = () => {
    container.innerHTML = renderPublicProfileHtml(currentProfile, currentVideos, taggedVideos, {
      isFollowing,
      activeTab
    });

    const activeItems = activeTab === "tagged" ? taggedVideos : currentVideos;
    hydrateGridPosters(
      container,
      activeItems,
      (vid, idx) =>
        String(vid?.caption || vid?.title || vid?.text || "").trim() ||
        `${currentProfile.name} video ${idx + 1}`,
      () => cancelled
    );

    bindBack();

    container.querySelectorAll("[data-public-more]").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.dispatchEvent(
          new CustomEvent("vezlivo:public-profile-more", {
            detail: { profile: currentProfile }
          })
        );
      });
    });

    container.querySelectorAll("[data-public-more]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openProfileMoreSheet({
          profile: currentProfile,
          apiBase,
          token
        });
      });
    });

    container.querySelector("[data-public-follow]")?.addEventListener("click", () => {
      isFollowing = !isFollowing;
      currentProfile = {
        ...currentProfile,
        followersCount: Math.max(0, currentProfile.followersCount + (isFollowing ? 1 : -1))
      };
      renderAndBind();
    });

    container.querySelector("[data-public-message]")?.addEventListener("click", () => {
      window.dispatchEvent(
        new CustomEvent("vezlivo:start-message", {
          detail: {
            uid: currentProfile.uid,
            name: currentProfile.name,
            handle: currentProfile.handle
          }
        })
      );
    });

    container.querySelectorAll("[data-public-tab]").forEach((tabBtn) => {
      tabBtn.addEventListener("click", () => {
        activeTab = tabBtn.getAttribute("data-public-tab") === "tagged" ? "tagged" : "grid";
        renderAndBind();
      });
    });

    container.querySelectorAll("[data-public-video-index]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.getAttribute("data-public-video-index") || 0);
        const list = activeTab === "tagged" ? taggedVideos : currentVideos;
        if (!list[idx]) return;
        openProfileVideoScroller(list, idx, currentProfile);
      });
    });
  };

  activeCleanup = () => {
    cancelled = true;
    controller?.abort();
    document.body.classList.remove("vz-public-profile-active");
    document.getElementById("vz-public-player-backdrop")?.remove();
    document.getElementById("vz-public-more-backdrop")?.remove();
  };

  container.innerHTML = renderLoadingHtml(currentProfile);
  bindBack();

  if (!apiBase) {
    renderAndBind();
    return;
  }

  try {
    const loaded = await fetchPublicProfileData(apiBase, targetUid, token, controller?.signal);
    if (cancelled || !container.isConnected) return;
    currentProfile = loaded.profile;
    currentVideos = loaded.videos;
    renderAndBind();
  } catch (err) {
    if (err?.name === "AbortError" || cancelled || !container.isConnected) return;
    renderAndBind();
  }
}
