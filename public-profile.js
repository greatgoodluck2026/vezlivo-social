import { getBackendUrl, getStoredAuthToken, readStoredSession } from "./platform.js";

let activeCleanup = null;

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
  const videosCount = Number(src?.videosCount ?? 0) || 0;

  return {
    uid,
    name,
    handle,
    bio,
    avatarUrl,
    followersCount,
    followingCount,
    videosCount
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
      if (data && (data.ok !== false)) {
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

  return { profile, videos };
}

function renderVideoGridHtml(videos, profile) {
  if (!videos.length) {
    return `
      <div style="margin:12px 16px;padding:28px 16px;text-align:center;border-radius:14px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);color:#a1a1aa;font-size:14px;">
        No public videos yet.
      </div>
    `;
  }

  return `
    <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px;padding:0 2px;">
      ${videos
        .map((vid, idx) => {
          const id = String(vid?.id || `vid-${idx}`);
          const caption = String(vid?.caption || vid?.title || vid?.text || "Video").trim();
          const videoUrl = String(vid?.videoUrl || vid?.src || vid?.url || "").trim();
          return `
            <button
              type="button"
              data-public-video-id="${escapeHtml(id)}"
              data-public-video-url="${escapeHtml(videoUrl)}"
              style="aspect-ratio:3/4;background:linear-gradient(165deg,#242429 0%,#111115 100%);border:none;padding:10px;color:#fff;cursor:pointer;display:flex;flex-direction:column;justify-content:space-between;text-align:left;overflow:hidden;"
            >
              <span style="align-self:flex-end;font-size:12px;opacity:0.85;">▶</span>
              <span style="font-size:12px;font-weight:600;line-height:1.25;color:#e4e4e7;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;">
                ${escapeHtml(caption || profile.name)}
              </span>
            </button>
          `;
        })
        .join("")}
    </div>
  `;
}

function renderLoadingHtml() {
  return `
    <section style="padding:16px 0 96px;color:#fff;">
      <div style="display:flex;align-items:center;gap:12px;padding:0 16px 16px;">
        <button type="button" data-public-back style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.14);color:#fff;border-radius:999px;padding:8px 14px;font-size:13px;font-weight:700;cursor:pointer;">← Back</button>
        <span style="font-size:16px;font-weight:800;">Profile</span>
      </div>
      <div style="padding:36px 16px;text-align:center;color:#a1a1aa;font-size:14px;">Loading profile…</div>
    </section>
  `;
}

function renderPublicProfileHtml(profile, videos, { isFollowing = false } = {}) {
  const initials = escapeHtml(getInitials(profile.name));
  const safeAvatar = escapeHtml(profile.avatarUrl);
  const videoCount = Math.max(Number(profile.videosCount || 0), videos.length);

  const avatarHtml = safeAvatar
    ? `<img src="${safeAvatar}" alt="${escapeHtml(profile.name)}" decoding="async" style="width:100%;height:100%;object-fit:cover;display:block;" onerror="this.remove();this.parentElement.textContent='${initials}';" />`
    : initials;

  return `
    <section style="padding:14px 0 96px;color:#fff;width:100%;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 16px 14px;border-bottom:1px solid rgba(255,255,255,0.08);">
        <button
          type="button"
          data-public-back
          style="background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.14);color:#fff;border-radius:999px;padding:8px 14px;font-size:13px;font-weight:700;cursor:pointer;"
        >
          ← Back
        </button>
        <div style="font-size:15px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">
          ${escapeHtml(profile.handle)}
        </div>
        <div style="width:68px;"></div>
      </div>

      <div style="display:flex;flex-direction:column;align-items:center;text-align:center;padding:22px 16px 16px;">
        <div style="width:88px;height:88px;border-radius:999px;background:#27272a;border:2px solid rgba(255,255,255,0.18);overflow:hidden;display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:800;margin-bottom:12px;">
          ${avatarHtml}
        </div>
        <h2 style="margin:0;font-size:21px;font-weight:800;letter-spacing:-0.01em;">${escapeHtml(profile.name)}</h2>
        <div style="margin-top:4px;font-size:13px;color:#a1a1aa;">${escapeHtml(profile.handle)}</div>
        ${
          profile.bio
            ? `<p style="margin:10px 0 0;max-width:420px;font-size:13px;line-height:1.45;color:#d4d4d8;">${escapeHtml(profile.bio)}</p>`
            : ""
        }

        <div style="display:flex;gap:24px;margin-top:16px;">
          <div>
            <div style="font-size:16px;font-weight:800;">${videoCount}</div>
            <div style="font-size:12px;color:#a1a1aa;">Videos</div>
          </div>
          <div>
            <div style="font-size:16px;font-weight:800;">${profile.followersCount}</div>
            <div style="font-size:12px;color:#a1a1aa;">Followers</div>
          </div>
          <div>
            <div style="font-size:16px;font-weight:800;">${profile.followingCount}</div>
            <div style="font-size:12px;color:#a1a1aa;">Following</div>
          </div>
        </div>

        <div style="display:flex;gap:10px;margin-top:18px;width:100%;max-width:320px;">
          <button
            type="button"
            data-public-follow
            style="flex:1;padding:10px 16px;border-radius:12px;font-size:14px;font-weight:800;cursor:pointer;border:1px solid ${isFollowing ? "rgba(255,255,255,0.24)" : "#ffffff"};background:${isFollowing ? "rgba(255,255,255,0.08)" : "#ffffff"};color:${isFollowing ? "#ffffff" : "#09090b"};"
          >
            ${isFollowing ? "Following" : "Follow"}
          </button>
          <button
            type="button"
            data-public-message
            style="padding:10px 16px;border-radius:12px;font-size:14px;font-weight:700;cursor:pointer;border:1px solid rgba(255,255,255,0.18);background:rgba(255,255,255,0.04);color:#fff;"
          >
            Message
          </button>
        </div>
      </div>

      <div style="border-top:1px solid rgba(255,255,255,0.08);padding-top:12px;">
        <div style="padding:0 16px 10px;font-size:13px;font-weight:800;color:#e4e4e7;">Public Videos</div>
        ${renderVideoGridHtml(videos, profile)}
      </div>
    </section>
  `;
}

export async function mountPublicProfile(container, { uid, fallbackUser = null, onBack = null } = {}) {
  if (!container) return;
  activeCleanup?.();

  const targetUid = String(uid || fallbackUser?.uid || "").trim();
  if (!targetUid) {
    container.innerHTML = `<div class="empty-state" style="margin:24px 16px;">Creator profile not found.</div>`;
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
  let currentProfile = pickPublicProfile(fallbackUser || {}, targetUid);
  let currentVideos = [];

  const bindEvents = () => {
    container.querySelector("[data-public-back]")?.addEventListener("click", () => {
      if (typeof onBack === "function") {
        onBack();
      } else {
        window.dispatchEvent(new CustomEvent("vezlivo:close-public-profile"));
      }
    });

    container.querySelector("[data-public-follow]")?.addEventListener("click", () => {
      isFollowing = !isFollowing;
      currentProfile = {
        ...currentProfile,
        followersCount: Math.max(0, currentProfile.followersCount + (isFollowing ? 1 : -1))
      };
      container.innerHTML = renderPublicProfileHtml(currentProfile, currentVideos, { isFollowing });
      bindEvents();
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

  container.innerHTML = renderLoadingHtml();
  bindEvents();

  const apiBase = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  const token = String(getStoredAuthToken?.() || session?.token || "").trim();
  if (!apiBase) {
    container.innerHTML = renderPublicProfileHtml(currentProfile, currentVideos, { isFollowing });
    bindEvents();
    return;
  }

  try {
    const loaded = await fetchPublicProfileData(apiBase, targetUid, token, controller?.signal);
    if (!container.isConnected) return;
    currentProfile = loaded.profile;
    currentVideos = loaded.videos;
    container.innerHTML = renderPublicProfileHtml(currentProfile, currentVideos, { isFollowing });
    bindEvents();
  } catch (err) {
    if (err?.name === "AbortError" || !container.isConnected) return;
    container.innerHTML = renderPublicProfileHtml(currentProfile, currentVideos, { isFollowing });
    bindEvents();
  }
}

