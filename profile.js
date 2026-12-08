import {
  fetchRemoteProfile,
  getCurrentUser,
  getInitials,
  requireUserAccess,
  saveUserAccount
} from "./auth.js";
import { stopAllHomeVideos } from "./home.js";
import { stopAllReelPlayback } from "./playback.js";
import { mountSettings } from "./settings.js";
import { openCreateModal } from "./create.js";
import {
  formatFavoriteCount,
  renderBookmarkSvg,
  triggerFavoriteCycle
} from "./favorites.js";
import { fetchWithTimeout, getGatewayUrl, safeReadJson, safeWriteJson } from "./platform.js";

const PROFILE_KEY = "vezlivo_profile";
const FOLLOWS_KEY = "vezlivo_followed_creators";
const POSTS_KEY = "vezlivo_home_posts";
const VIDEOS_KEY = "vezlivo_short_videos";
const DRAFTS_KEY = "vezlivo_create_drafts";

let profileMountSeq = 0;

function stopBackgroundMediaForProfile() {
  try {
    stopAllHomeVideos();
  } catch (_) {}
  try {
    stopAllReelPlayback("video.reel-video-el", { unload: true });
  } catch (_) {}
  document.querySelectorAll("video, audio").forEach((el) => {
    try {
      el.muted = true;
      el.volume = 0;
      if (!el.paused) {
        el.pause();
      }
      if (el.hasAttribute("src")) {
        el.removeAttribute("src");
        if ("preload" in el) el.preload = "none";
        el.load();
      }
    } catch (_) {}
  });
}

function resolveGatewayUrl() {
  return getGatewayUrl(3000);
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveAvatarUrl(src) {
  const raw = String(src || "").trim();
  if (!raw) return "";
  if (raw.startsWith("/uploads/")) return `${resolveGatewayUrl()}${raw}`;
  return raw;
}

function isOwnedByUser(item, user, savedProfile) {
  const handles = [
    String(user?.handle || "").trim().toLowerCase(),
    String(savedProfile?.handle || "").trim().toLowerCase()
  ].filter(Boolean);

  const names = [
    String(user?.name || "").trim().toLowerCase(),
    String(savedProfile?.name || "").trim().toLowerCase()
  ].filter(Boolean);

  const itemHandle = String(item?.handle || "").trim().toLowerCase();
  const itemAuthor = String(item?.author || "").trim().toLowerCase();

  if (itemHandle && handles.includes(itemHandle)) return true;
  if (!itemHandle && itemAuthor && names.includes(itemAuthor)) return true;
  return false;
}

function isItemLikedByUser(item, user) {
  if (Boolean(item?.liked)) return true;
  const likedIds = Array.isArray(user?.likedIds) ? user.likedIds.map(String) : [];
  if (item?.id != null && likedIds.includes(String(item.id))) return true;
  const userKey = String(user?.email || user?.handle || user?.uid || "").trim().toLowerCase();
  if (userKey && Array.isArray(item?.likedBy)) {
    return item.likedBy.some((entry) => String(entry || "").trim().toLowerCase() === userKey);
  }
  return false;
}

function isItemFavoritedByUser(item, user) {
  if (Boolean(item?.favorited)) return true;
  const favoritedIds = Array.isArray(user?.favoritedIds) ? user.favoritedIds.map(String) : [];
  return item?.id != null && favoritedIds.includes(String(item.id));
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.readAsDataURL(file);
  });
}

async function uploadAvatarToGateway(user, { file = null, dataUrl = "" } = {}) {
  const gatewayUrl = resolveGatewayUrl();
  const email = String(user?.email || "").trim().toLowerCase();
  const phone = String(user?.phone || "").trim();
  const handle = String(user?.handle || "").trim();

  if (file instanceof File && file.size > 0) {
    const formData = new FormData();
    if (email) formData.append("email", email);
    if (phone) formData.append("phone", phone);
    if (handle) formData.append("handle", handle);
    formData.append("avatar", file, file.name || "avatar.jpg");

    const res = await fetchWithTimeout(`${gatewayUrl}/identity/avatar`, {
      method: "POST",
      body: formData
    }, 5000);
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok && data.avatar) {
      return resolveAvatarUrl(data.avatar);
    }
  }

  if (dataUrl && dataUrl.startsWith("data:image/")) {
    const res = await fetchWithTimeout(`${gatewayUrl}/identity/avatar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, phone, handle, dataUrl })
    }, 5000);
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok && data.avatar) {
      return resolveAvatarUrl(data.avatar);
    }
  }

  return resolveAvatarUrl(dataUrl || "");
}

function renderGridTile(item) {
  const isVideo = item.kind === "video";
  const isTextReel = item.mediaType === "text-reel";
  const label = item.body || item.title || "Clip";
  const viewsOrLikes = isVideo
    ? Number(item.views ?? item.likes ?? 0)
    : Number(item.likes ?? 0);

  if (item.src && item.mediaType !== "image") {
    return `
      <article class="vz-profile-tile" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}">
        <video
          class="vz-profile-tile-media"
          src="${escapeHtml(item.src)}#t=0.3"
          preload="none"
          muted
          playsinline
        ></video>
        <span class="vz-profile-tile-badge">▷ ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  if (item.src && item.mediaType === "image") {
    return `
      <article class="vz-profile-tile" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}">
        <img class="vz-profile-tile-media" src="${escapeHtml(item.src)}" alt="${escapeHtml(label)}" loading="lazy" />
        <span class="vz-profile-tile-badge">♥ ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  if (isTextReel) {
    const bgStyle =
      item.bgStyle || "linear-gradient(155deg, #2563eb 0%, #0284c7 55%, #0f172a 100%)";
    return `
      <article class="vz-profile-tile vz-profile-tile-text" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}" style="background:${escapeHtml(bgStyle)};">
        <div class="vz-profile-tile-excerpt" style="font-weight:700;color:#ffffff;">${escapeHtml(label)}</div>
        <span class="vz-profile-tile-badge">♪ ${formatFavoriteCount(viewsOrLikes)}</span>
      </article>
    `;
  }

  return `
    <article class="vz-profile-tile vz-profile-tile-text" data-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}">
      <div class="vz-profile-tile-excerpt">${escapeHtml(label)}</div>
      <span class="vz-profile-tile-badge">♥ ${formatFavoriteCount(viewsOrLikes)}</span>
    </article>
  `;
}

export function mountProfile(container, options = {}) {
  if (!container) return;

  stopBackgroundMediaForProfile();

  const mySeq = ++profileMountSeq;
  const isProfileStillActive = () =>
    mySeq === profileMountSeq &&
    container.isConnected &&
    Boolean(container.querySelector("[data-vz-profile-root='1']"));

  const activeTab = options.activeTab || "videos";
  const onNavigate = typeof options.onNavigate === "function" ? options.onNavigate : null;
  const user = getCurrentUser();
  const savedProfile = safeReadJson(PROFILE_KEY, null);
  const followedCreators = safeReadJson(FOLLOWS_KEY, []);

  let savedPosts = safeReadJson(POSTS_KEY, []);
  savedPosts = Array.isArray(savedPosts) ? savedPosts : [];

  let savedClips = safeReadJson(VIDEOS_KEY, []);
  savedClips = Array.isArray(savedClips) ? savedClips : [];

  let savedDrafts = safeReadJson(DRAFTS_KEY, []);
  savedDrafts = Array.isArray(savedDrafts) ? savedDrafts : [];

  const displayName = user?.name || savedProfile?.name || "Member";
  const displayHandle = user?.handle || savedProfile?.handle || "@member";
  const displayBio =
    user?.bio ?? savedProfile?.bio ?? "Welcome to my Vezlivo profile.";
  const initials = getInitials(displayName);
  const rawAvatar = user ? user.avatar || "" : savedProfile?.avatar || "";
  const avatarSrc = resolveAvatarUrl(rawAvatar);

  const myPosts = savedPosts.filter((p) => isOwnedByUser(p, user, savedProfile));
  const myClips = savedClips.filter((c) => isOwnedByUser(c, user, savedProfile));

  const allMyItems = [
    ...myClips.map((c) => ({
      kind: "video",
      id: c.id,
      title: c.author || displayName,
      meta: `${c.handle || displayHandle} • ${c.time || "Reel"}`,
      body: c.caption || c.text || "Reel",
      src: c.src || "",
      mediaType: c.mediaType || "video",
      bgStyle: c.bgStyle || "",
      soundTitle: c.soundTitle || "",
      likes: Number(c.likes || 0),
      views: Number(c.views || c.likes || 0),
      time: c.time || ""
    })),
    ...myPosts.map((p) => ({
      kind: "post",
      id: p.id,
      title: p.author || displayName,
      meta: `${p.handle || displayHandle} • ${p.time || "Post"}`,
      body: p.text || "",
      src: p.src || "",
      mediaType: p.mediaType || "text",
      bgStyle: p.bgStyle || "",
      soundTitle: p.soundTitle || "",
      likes: Number(p.likes || 0),
      time: p.time || ""
    }))
  ].sort((a, b) => Number(b.id || 0) - Number(a.id || 0));

  const totalLikesCount = allMyItems.reduce((sum, item) => sum + Number(item.likes || 0), 0);
  const ageLabel = user?.age ? `Age ${user.age}` : "";

  const favPosts = savedPosts
    .filter((p) => isItemFavoritedByUser(p, user))
    .map((p) => ({
      kind: "post",
      id: p.id,
      title: p.author || "Member",
      meta: `${p.handle || "@member"} • Post`,
      body: p.text || "",
      src: p.src || "",
      mediaType: p.mediaType || "text",
      bgStyle: p.bgStyle || "",
      likes: Number(p.likes || 0)
    }));

  const favClips = savedClips
    .filter((c) => isItemFavoritedByUser(c, user))
    .map((c) => ({
      kind: "video",
      id: c.id,
      title: c.author || "Creator",
      meta: `${c.handle || "@member"} • Reel`,
      body: c.caption || c.text || "Video Reel",
      src: c.src || "",
      mediaType: c.mediaType || "video",
      bgStyle: c.bgStyle || "",
      likes: Number(c.likes || 0),
      views: Number(c.views || c.likes || 0)
    }));

  const favoriteItems = [...favClips, ...favPosts];

  const likedItems = [
    ...savedClips
      .filter((c) => isItemLikedByUser(c, user))
      .map((c) => ({
        kind: "video",
        id: c.id,
        title: c.author || "Creator",
        meta: `${c.handle || "@member"} • Reel`,
        body: c.caption || c.text || "Video Reel",
        src: c.src || "",
        mediaType: c.mediaType || "video",
        bgStyle: c.bgStyle || "",
        likes: Number(c.likes || 0)
      })),
    ...savedPosts
      .filter((p) => isItemLikedByUser(p, user))
      .map((p) => ({
        kind: "post",
        id: p.id,
        title: p.author || "Member",
        meta: `${p.handle || "@member"} • Post`,
        body: p.text || "",
        src: p.src || "",
        mediaType: p.mediaType || "text",
        bgStyle: p.bgStyle || "",
        likes: Number(p.likes || 0)
      }))
  ];

  const isGridItem = (item) => Boolean(item.src) || item.mediaType === "text-reel";

  const renderTabContent = () => {
    if (activeTab === "drafts") {
      if (!savedDrafts.length) {
        return `<div class="empty-state" style="color:#4b5563;">No drafts saved yet.</div>`;
      }
      return `
        <div class="feed-list">
          ${savedDrafts
            .map(
              (d) => `
            <article class="post-card" style="background:#ffffff;color:#111827;border-color:#e5e7eb;">
              <div class="post-header">
                <div>
                  <div class="post-author" style="color:#111827;">${escapeHtml(d.author || displayName)}</div>
                  <div class="post-meta" style="color:#6b7280;">${escapeHtml(d.mediaKind || "draft")}${d.soundTitle ? ` • ♪ ${escapeHtml(d.soundTitle)}` : ""}</div>
                </div>
              </div>
              <p class="post-body" style="color:#1f2937;">${escapeHtml(d.caption || "Untitled draft")}</p>
            </article>
          `
            )
            .join("")}
        </div>
      `;
    }

    if (activeTab === "favorites") {
      if (!favoriteItems.length) {
        return `<div class="empty-state" style="color:#4b5563;">No favorites yet. Tap Favorite on any reel or post to save it here.</div>`;
      }

      const mediaFavs = favoriteItems.filter(isGridItem);
      const textFavs = favoriteItems.filter((item) => !isGridItem(item));

      return `
        ${mediaFavs.length ? `<div class="vz-profile-grid">${mediaFavs.map(renderGridTile).join("")}</div>` : ""}
        ${
          textFavs.length
            ? `<div class="feed-list" style="margin-top:10px;">
                ${textFavs
                  .map(
                    (fav) => `
                  <article class="post-card" style="background:#ffffff;color:#111827;border-color:#e5e7eb;">
                    <div class="post-header">
                      <div>
                        <div class="post-author" style="color:#111827;">${escapeHtml(fav.title)}</div>
                        <div class="post-meta" style="color:#6b7280;">${escapeHtml(fav.meta)}</div>
                      </div>
                      <button
                        type="button"
                        class="action-btn favorite-btn favorited"
                        data-kind="${escapeHtml(fav.kind)}"
                        data-id="${escapeHtml(fav.id)}"
                        aria-label="Remove from favorites"
                      >
                        ${renderBookmarkSvg(true, 16)}
                        <span>Saved</span>
                      </button>
                    </div>
                    <p class="post-body" style="color:#1f2937;">${escapeHtml(fav.body)}</p>
                  </article>
                `
                  )
                  .join("")}
              </div>`
            : ""
        }
      `;
    }

    if (activeTab === "likes") {
      if (!likedItems.length) {
        return `<div class="empty-state" style="color:#4b5563;">No liked posts or reels yet.</div>`;
      }
      return `
        <div class="feed-list">
          ${likedItems
            .map(
              (item) => `
            <article class="post-card" style="background:#ffffff;color:#111827;border-color:#e5e7eb;">
              <div class="post-header">
                <div>
                  <div class="post-author" style="color:#111827;">${escapeHtml(item.title)}</div>
                  <div class="post-meta" style="color:#6b7280;">${escapeHtml(item.meta)}</div>
                </div>
                <span class="post-meta" style="color:#6b7280;">♥ ${formatFavoriteCount(item.likes)}</span>
              </div>
              <p class="post-body" style="color:#1f2937;">${escapeHtml(item.body)}</p>
            </article>
          `
            )
            .join("")}
        </div>
      `;
    }

    if (!allMyItems.length) {
      return `<div class="empty-state" style="color:#4b5563;">No videos or posts yet.</div>`;
    }

    const mediaPosts = allMyItems.filter(isGridItem);
    const textOnlyPosts = allMyItems.filter((item) => !isGridItem(item));

    return `
      ${mediaPosts.length ? `<div class="vz-profile-grid">${mediaPosts.map(renderGridTile).join("")}</div>` : ""}
      ${
        textOnlyPosts.length
          ? `<div class="feed-list" style="margin-top:10px;">
              ${textOnlyPosts
                .map(
                  (p) => `
                <article class="post-card" style="background:#ffffff;color:#111827;border-color:#e5e7eb;">
                  <div class="post-meta" style="color:#6b7280;">${escapeHtml(p.time || "")}</div>
                  <p class="post-body" style="color:#1f2937;">${escapeHtml(p.body || "")}</p>
                  <div class="post-stats" style="color:#6b7280;"><span>♥ ${formatFavoriteCount(p.likes)} Likes</span></div>
                </article>
              `
                )
                .join("")}
            </div>`
          : ""
      }
    `;
  };

  container.innerHTML = `
    <div data-vz-profile-root="1" style="background:#ffffff;color:#111827;min-height:100%;">
      <header style="display:flex;align-items:center;justify-content:space-between;padding:12px 16px;background:#ffffff;color:#111827;border-bottom:1px solid #e5e7eb;">
        <button
          id="profile-back-btn"
          type="button"
          aria-label="Back"
          title="Back"
          style="width:36px;height:36px;border-radius:999px;background:#f3f4f6;color:#111827;border:1px solid #e5e7eb;font-size:17px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;"
        >
          ←
        </button>

        <span style="font-size:16px;font-weight:800;color:#111827;letter-spacing:-0.01em;">Profile</span>

        <div style="display:flex;align-items:center;gap:8px;">
          <button
            id="open-settings-btn"
            type="button"
            aria-label="Settings"
            title="Settings"
            style="width:36px;height:36px;border-radius:999px;background:#f3f4f6;color:#111827;border:1px solid #e5e7eb;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;"
          >
            <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3"></circle>
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
            </svg>
          </button>

          <button
            id="toggle-edit-btn"
            type="button"
            style="padding:8px 15px;border-radius:999px;font-size:12px;font-weight:700;background:#111827;color:#ffffff;border:none;cursor:pointer;"
          >
            Edit Profile
          </button>
        </div>
      </header>

      <section style="padding:20px 16px 14px;background:#ffffff;color:#111827;text-align:center;">
        <div style="width:98px;height:98px;border-radius:999px;margin:0 auto 12px;background:#6d28d9;color:#ffffff;font-size:32px;font-weight:800;display:flex;align-items:center;justify-content:center;overflow:hidden;border:2px solid #e5e7eb;">
          ${
            avatarSrc
              ? `<img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(displayName)}" style="width:100%;height:100%;object-fit:cover;display:block;" onerror="this.remove();" />`
              : escapeHtml(initials)
          }
        </div>

        <h2 class="profile-name" style="color:#111827;margin:0;font-size:20px;font-weight:800;">
          ${escapeHtml(displayName)} ${user ? `<span class="verified-badge">✓</span>` : ""}
        </h2>
        <div class="profile-handle" style="color:#6b7280;margin-top:3px;font-size:13px;">
          ${escapeHtml(displayHandle)}${ageLabel ? ` • ${escapeHtml(ageLabel)}` : ""}
        </div>
        ${
          displayBio
            ? `<p class="profile-bio" style="color:#1f2937;margin:10px auto 0;max-width:360px;font-size:14px;line-height:1.45;">${escapeHtml(displayBio)}</p>`
            : ""
        }
        <div class="post-meta" style="margin-top:8px;color:#4b5563;font-size:12px;">🌐 Public account</div>

        <div class="profile-stats" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:16px;padding-top:14px;border-top:1px solid #e5e7eb;">
          <div class="stat-box">
            <strong style="color:#111827;font-size:16px;">${Array.isArray(followedCreators) ? followedCreators.length : 0}</strong>
            <span style="color:#6b7280;font-size:12px;">Following</span>
          </div>
          <div class="stat-box">
            <strong style="color:#111827;font-size:16px;">0</strong>
            <span style="color:#6b7280;font-size:12px;">Followers</span>
          </div>
          <div class="stat-box">
            <strong style="color:#111827;font-size:16px;">${formatFavoriteCount(totalLikesCount)}</strong>
            <span style="color:#6b7280;font-size:12px;">Likes</span>
          </div>
        </div>
      </section>

      <div class="vz-profile-tabs" role="tablist" aria-label="Profile sections" style="display:grid;grid-template-columns:repeat(3,1fr);border-bottom:1px solid #e5e7eb;margin:0 12px 10px;background:#ffffff;">
        <button
          type="button"
          class="vz-profile-tab ${activeTab === "videos" ? "active" : ""}"
          data-profile-tab="videos"
          aria-label="Videos"
          style="padding:11px;background:none;border:none;border-bottom:2px solid ${activeTab === "videos" ? "#111827" : "transparent"};color:${activeTab === "videos" ? "#111827" : "#6b7280"};display:inline-flex;align-items:center;justify-content:center;gap:6px;font-size:12px;font-weight:700;cursor:pointer;"
        >
          <span>▦ Videos (${allMyItems.length})</span>
        </button>

        <button
          type="button"
          class="vz-profile-tab ${activeTab === "drafts" ? "active" : ""}"
          data-profile-tab="drafts"
          aria-label="Drafts"
          style="padding:11px;background:none;border:none;border-bottom:2px solid ${activeTab === "drafts" ? "#111827" : "transparent"};color:${activeTab === "drafts" ? "#111827" : "#6b7280"};display:inline-flex;align-items:center;justify-content:center;gap:6px;font-size:12px;font-weight:700;cursor:pointer;"
        >
          <span>✎ Drafts (${savedDrafts.length})</span>
        </button>

        <button
          type="button"
          class="vz-profile-tab ${activeTab === "likes" ? "active" : ""}"
          data-profile-tab="likes"
          aria-label="Liked"
          style="padding:11px;background:none;border:none;border-bottom:2px solid ${activeTab === "likes" ? "#111827" : "transparent"};color:${activeTab === "likes" ? "#111827" : "#6b7280"};display:inline-flex;align-items:center;justify-content:center;gap:6px;font-size:12px;font-weight:700;cursor:pointer;"
        >
          <span>♡ Liked (${likedItems.length})</span>
        </button>
      </div>

      <div style="display:flex;justify-content:flex-end;margin:0 12px 8px;">
        <button
          type="button"
          class="vz-profile-tab chip"
          data-profile-tab="favorites"
          style="display:inline-flex;align-items:center;gap:5px;background:#f3f4f6;color:#111827;border-color:#e5e7eb;"
        >
          ${renderBookmarkSvg(activeTab === "favorites", 13)}
          <span>Favorites (${favoriteItems.length})</span>
        </button>
      </div>

      <section class="profile-tab-panel" style="padding-bottom:16px;background:#ffffff;color:#111827;">
        ${renderTabContent()}
      </section>

      <div
        id="vz-edit-profile-modal"
        class="hidden"
        role="dialog"
        aria-modal="true"
        aria-label="Edit Profile"
        style="position:fixed;inset:0;z-index:999;background:rgba(0,0,0,0.55);display:flex;align-items:flex-end;justify-content:center;"
      >
        <div style="width:100%;max-width:560px;max-height:88dvh;overflow-y:auto;background:#ffffff;color:#111827;border-radius:20px 20px 0 0;padding:16px 18px 24px;box-shadow:0 -10px 30px rgba(0,0,0,0.2);">
          <div style="display:flex;align-items:center;justify-content:space-between;padding-bottom:12px;border-bottom:1px solid #e5e7eb;">
            <button
              id="cancel-edit-profile-btn"
              type="button"
              style="background:none;border:none;color:#6b7280;font-size:14px;font-weight:600;cursor:pointer;"
            >
              Cancel
            </button>
            <span style="font-size:15px;font-weight:800;color:#111827;">Edit Profile</span>
            <button
              id="save-profile-btn"
              type="button"
              style="background:none;border:none;color:#2563eb;font-size:14px;font-weight:800;cursor:pointer;"
            >
              Save
            </button>
          </div>

          <div style="display:flex;flex-direction:column;align-items:center;margin:16px 0 18px;gap:10px;">
            <div
              id="edit-avatar-preview"
              style="width:96px;height:96px;border-radius:999px;background:#6d28d9;color:#ffffff;font-size:30px;font-weight:800;display:flex;align-items:center;justify-content:center;overflow:hidden;border:2px solid #e5e7eb;"
            >
              ${
                avatarSrc
                  ? `<img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(displayName)}" style="width:100%;height:100%;object-fit:cover;display:block;" onerror="this.remove();" />`
                  : escapeHtml(initials)
              }
            </div>
            <label
              for="profile-avatar-file"
              style="padding:7px 14px;border-radius:999px;background:#f3f4f6;color:#111827;border:1px solid #d1d5db;font-size:12px;font-weight:700;cursor:pointer;"
            >
              Change Profile Photo
            </label>
            <input id="profile-avatar-file" type="file" accept="image/*" class="hidden" />
          </div>

          <div style="display:flex;flex-direction:column;gap:12px;">
            <div>
              <label for="profile-name-input" style="display:block;font-size:12px;font-weight:700;color:#4b5563;margin-bottom:5px;">
                Name
              </label>
              <input
                id="profile-name-input"
                type="text"
                value="${escapeHtml(user ? displayName : "")}"
                placeholder="Your name"
                style="width:100%;box-sizing:border-box;background:#ffffff;color:#111827;border:1px solid #d1d5db;border-radius:10px;padding:10px 12px;font-size:14px;"
              />
            </div>

            <div>
              <label for="profile-bio-input" style="display:block;font-size:12px;font-weight:700;color:#4b5563;margin-bottom:5px;">
                Bio
              </label>
              <textarea
                id="profile-bio-input"
                rows="3"
                placeholder="Write a short bio..."
                style="width:100%;box-sizing:border-box;background:#ffffff;color:#111827;border:1px solid #d1d5db;border-radius:10px;padding:10px 12px;font-size:14px;resize:vertical;"
              >${escapeHtml(user ? displayBio : "")}</textarea>
            </div>

            <div style="display:flex;gap:10px;padding-top:4px;">
              <button
                id="edit-open-camera-btn"
                type="button"
                style="flex:1;padding:10px 12px;border-radius:10px;background:#f9fafb;color:#111827;border:1px solid #d1d5db;font-size:13px;font-weight:700;cursor:pointer;"
              >
                📷 Camera
              </button>
              <button
                id="edit-open-sound-btn"
                type="button"
                style="flex:1;padding:10px 12px;border-radius:10px;background:#f9fafb;color:#111827;border:1px solid #d1d5db;font-size:13px;font-weight:700;cursor:pointer;"
              >
                ♪ Sound
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const onHydrated = () => {
    if (!isProfileStillActive()) {
      window.removeEventListener("vezlivo:account-hydrated", onHydrated);
      return;
    }
    const nextUser = getCurrentUser();
    const nextAvatar = resolveAvatarUrl(nextUser?.avatar || "");
    const changed =
      nextAvatar !== avatarSrc ||
      (nextUser?.name && nextUser.name !== displayName) ||
      (nextUser?.bio != null && nextUser.bio !== displayBio);
    if (!changed) return;
    window.removeEventListener("vezlivo:account-hydrated", onHydrated);
    stopBackgroundMediaForProfile();
    mountProfile(container, { ...options, activeTab });
  };
  window.addEventListener("vezlivo:account-hydrated", onHydrated, { once: true });

  const cleanupProfileListeners = () => {
    window.removeEventListener("vezlivo:account-hydrated", onHydrated);
  };

  if (user && (user.email || user.phone || user.handle)) {
    fetchRemoteProfile({ email: user.email, phone: user.phone, handle: user.handle }).then((remote) => {
      if (!remote || !isProfileStillActive()) return;
      const resolvedRemoteAvatar = resolveAvatarUrl(remote.avatar || "");
      const changed =
        resolvedRemoteAvatar !== avatarSrc ||
        remote.name !== displayName ||
        remote.bio !== displayBio;
      if (changed) {
        cleanupProfileListeners();
        mountProfile(container, { ...options, activeTab });
      }
    });
  }

  const backBtn = container.querySelector("#profile-back-btn");
  if (backBtn && onNavigate) {
    backBtn.addEventListener("click", () => {
      cleanupProfileListeners();
      stopBackgroundMediaForProfile();
      onNavigate("home");
    });
  }

  container.querySelectorAll(".vz-profile-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      const nextTab = tabBtn.getAttribute("data-profile-tab") || "videos";
      cleanupProfileListeners();
      mountProfile(container, { ...options, activeTab: nextTab });
    });
  });

  container.querySelectorAll(".favorite-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const activeUser = await requireUserAccess();
      if (!activeUser || !isProfileStillActive()) return;

      triggerFavoriteCycle(btn);

      const kind = btn.getAttribute("data-kind");
      const id = String(btn.getAttribute("data-id") || "");

      if (kind === "video") {
        savedClips = savedClips.map((c) => {
          if (String(c.id) !== id) return c;
          const nextFav = !Boolean(c.favorited);
          const count = Number(c.favorites ?? (c.favorited ? 1 : 0));
          return { ...c, favorited: nextFav, favorites: Math.max(0, count + (nextFav ? 1 : -1)) };
        });
        safeWriteJson(VIDEOS_KEY, savedClips);
      } else {
        savedPosts = savedPosts.map((p) => {
          if (String(p.id) !== id) return p;
          const nextFav = !Boolean(p.favorited);
          const count = Number(p.favorites ?? (p.favorited ? 1 : 0));
          return { ...p, favorited: nextFav, favorites: Math.max(0, count + (nextFav ? 1 : -1)) };
        });
        safeWriteJson(POSTS_KEY, savedPosts);
      }

      setTimeout(() => {
        if (!isProfileStillActive()) return;
        cleanupProfileListeners();
        mountProfile(container, { ...options, activeTab });
      }, 650);
    });
  });

  const openSettingsBtn = container.querySelector("#open-settings-btn");
  if (openSettingsBtn) {
    openSettingsBtn.addEventListener("click", () => {
      cleanupProfileListeners();
      stopBackgroundMediaForProfile();
      mountSettings(container, {
        onBack: () => mountProfile(container, { ...options, activeTab }),
        onAuthChange: () => mountProfile(container, { ...options, activeTab })
      });
    });
  }

  const editModal = container.querySelector("#vz-edit-profile-modal");
  const toggleBtn = container.querySelector("#toggle-edit-btn");
  const cancelEditBtn = container.querySelector("#cancel-edit-profile-btn");
  const avatarFileInput = container.querySelector("#profile-avatar-file");
  const avatarPreviewEl = container.querySelector("#edit-avatar-preview");
  let pendingAvatarFile = null;
  let pendingAvatarSrc = avatarSrc;

  const openEditModal = async () => {
    const activeUser = await requireUserAccess();
    if (!activeUser || !isProfileStillActive()) return;
    pendingAvatarFile = null;
    pendingAvatarSrc = resolveAvatarUrl(activeUser.avatar || "");
    editModal?.classList.remove("hidden");
  };

  const closeEditModal = () => {
    editModal?.classList.add("hidden");
  };

  toggleBtn?.addEventListener("click", openEditModal);
  cancelEditBtn?.addEventListener("click", closeEditModal);
  editModal?.addEventListener("click", (e) => {
    if (e.target === editModal) closeEditModal();
  });

  avatarFileInput?.addEventListener("change", async () => {
    const file = avatarFileInput.files?.[0];
    if (!file) return;
    pendingAvatarFile = file;
    try {
      const dataUrl = await fileToDataUrl(file);
      pendingAvatarSrc = dataUrl;
      if (avatarPreviewEl && isProfileStillActive()) {
        avatarPreviewEl.innerHTML = `<img src="${escapeHtml(dataUrl)}" alt="Preview" style="width:100%;height:100%;object-fit:cover;display:block;" />`;
      }
    } catch (_) {}
  });

  const openStudioFromProfile = async () => {
    const activeUser = await requireUserAccess();
    if (!activeUser || !isProfileStillActive()) return;
    closeEditModal();
    stopBackgroundMediaForProfile();
    openCreateModal({
      onCreated: () => {
        if (!isProfileStillActive()) return;
        cleanupProfileListeners();
        mountProfile(container, { ...options, activeTab });
      }
    });
  };

  container.querySelector("#edit-open-camera-btn")?.addEventListener("click", openStudioFromProfile);
  container.querySelector("#edit-open-sound-btn")?.addEventListener("click", openStudioFromProfile);

  container.querySelector("#save-profile-btn")?.addEventListener("click", async () => {
    const activeUser = await requireUserAccess();
    if (!activeUser || !isProfileStillActive()) return;

    const newName = container.querySelector("#profile-name-input").value.trim();
    const newBio = container.querySelector("#profile-bio-input").value.trim();
    const finalName = newName || activeUser.name;

    const uploadedOrResolvedAvatar =
      pendingAvatarFile || (pendingAvatarSrc && pendingAvatarSrc.startsWith("data:image/"))
        ? await uploadAvatarToGateway(activeUser, {
            file: pendingAvatarFile,
            dataUrl: pendingAvatarSrc
          })
        : pendingAvatarSrc || resolveAvatarUrl(activeUser.avatar || "");

    const finalAvatar = uploadedOrResolvedAvatar || resolveAvatarUrl(activeUser.avatar || "");

    const updated = saveUserAccount({
      name: finalName,
      email: activeUser.email,
      phone: activeUser.phone,
      age: activeUser.age,
      month: activeUser.month,
      day: activeUser.day,
      year: activeUser.year,
      bio: newBio,
      avatar: finalAvatar,
      clearAvatar: !finalAvatar
    });

    safeWriteJson(PROFILE_KEY, {
      ...(savedProfile || {}),
      name: finalName,
      handle: activeUser.handle || displayHandle,
      bio: newBio,
      avatar: finalAvatar
    });

    closeEditModal();
    if (!isProfileStillActive()) return;
    cleanupProfileListeners();
    mountProfile(container, { ...options, activeTab });

    try {
      await fetchWithTimeout(`${resolveGatewayUrl()}/identity/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updated)
      }, 4500);
    } catch (_) {}
  });
}

export default mountProfile;