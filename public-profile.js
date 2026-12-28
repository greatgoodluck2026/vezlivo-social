import { getBackendUrl, getStoredAuthToken, readStoredSession } from "./platform.js";

let activeCleanup = null;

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

function pickPublicProfile(raw = {}, fallbackUid = "") {
  const src = raw?.user && typeof raw.user === "object" ? raw.user : raw;
  const uid = String(src?.uid || src?.id || fallbackUid || "").trim();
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
      const caption = String(vid?.caption || vid?.title || vid?.text || "Video").trim();
      const videoUrl = String(vid?.videoUrl || vid?.src || vid?.url || "").trim();
      const thumbUrl = String(
        vid?.thumbUrl || vid?.posterUrl || vid?.thumbnailUrl || vid?.thumbnail || ""
      ).trim();

      return `
        <button
          type="button"
          class="vz-pp-tile"
          data-public-video-id="${escapeHtml(id)}"
          data-public-video-url="${escapeHtml(videoUrl)}"
          aria-label="${escapeHtml(caption || profile.name)}"
        >
          ${
            thumbUrl
              ? `<img src="${escapeHtml(thumbUrl)}" alt="${escapeHtml(caption || profile.name)}" loading="lazy" onerror="this.remove();" />`
              : `<span class="vz-pp-tile-fallback">${escapeHtml(
                  vid?.mediaType === "text-reel" ? "REEL" : caption || "VIDEO"
                )}</span>`
          }
        </button>
      `;
    })
    .join("");
}

function renderLoadingHtml(handle = "@profile") {
  return `
    <div class="vz-pp-shell">
      <header class="vz-pp-topbar">
        <button type="button" class="vz-pp-icon-btn" data-public-back aria-label="Back">←</button>
        <div class="vz-pp-topbar-handle">${escapeHtml(handle)}</div>
        <button type="button" class="vz-pp-icon-btn" data-public-more aria-label="More options">•••</button>
      </header>
      <div class="vz-pp-empty">Loading profile…</div>
    </div>
  `;
}

function renderPublicProfileHtml(profile, videos, taggedVideos, { isFollowing = false, activeTab = "grid" } = {}) {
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

  const targetUid = String(uid || fallbackUser?.uid || "").trim();
  if (!targetUid) {
    container.innerHTML = `<div class="vz-pp-shell"><div class="vz-pp-empty">Creator profile not found.</div></div>`;
    return;
  }

  const session = readStoredSession?.() || null;
  const myUid = String(session?.uid || "").trim();
  if (myUid && myUid === targetUid) {
    window.dispatchEvent(new CustomEvent("vezlivo:open-own-profile", { detail: { uid: myUid } }));
    return;
  }

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let isFollowing = false;
  let activeTab = "grid";
  let currentProfile = pickPublicProfile(fallbackUser || {}, targetUid);
  let currentVideos = [];
  let taggedVideos = [];

  const renderAndBind = () => {
    container.innerHTML = renderPublicProfileHtml(currentProfile, currentVideos, taggedVideos, {
      isFollowing,
      activeTab
    });

    container.querySelector("[data-public-back]")?.addEventListener("click", () => {
      if (typeof onBack === "function") {
        onBack();
      } else {
        window.dispatchEvent(new CustomEvent("vezlivo:close-public-profile"));
      }
    });

    container.querySelectorAll("[data-public-more]").forEach((btn) => {
      btn.addEventListener("click", () => {
        window.dispatchEvent(
          new CustomEvent("vezlivo:public-profile-more", {
            detail: { profile: currentProfile }
          })
        );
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

    container.querySelectorAll("[data-public-video-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const videoId = btn.getAttribute("data-public-video-id") || "";
        const videoUrl = btn.getAttribute("data-public-video-url") || "";
        window.dispatchEvent(
          new CustomEvent("vezlivo:open-item", {
            detail: {
              id: videoId,
              kind: "video",
              videoUrl,
              sourcePage: "public-profile"
            }
          })
        );
      });
    });
  };

  activeCleanup = () => {
    controller?.abort();
  };

  container.innerHTML = renderLoadingHtml(currentProfile.handle);
  container.querySelector("[data-public-back]")?.addEventListener("click", () => {
    if (typeof onBack === "function") {
      onBack();
    } else {
      window.dispatchEvent(new CustomEvent("vezlivo:close-public-profile"));
    }
  });

  const apiBase = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  const token = String(getStoredAuthToken?.() || session?.token || "").trim();
  if (!apiBase) {
    renderAndBind();
    return;
  }

  try {
    const loaded = await fetchPublicProfileData(apiBase, targetUid, token, controller?.signal);
    if (!container.isConnected) return;
    currentProfile = loaded.profile;
    currentVideos = loaded.videos;
    renderAndBind();
  } catch (err) {
    if (err?.name === "AbortError" || !container.isConnected) return;
    renderAndBind();
  }
}
