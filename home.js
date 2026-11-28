import { fetchRemoteProfile, getCurrentUser, getInitials, requireUserAccess } from "./auth.js";
import { openCreateModal } from "./create.js";
import { openSoundDetailSheet } from "./soundDetail.js";
import {
  attachReelGestures,
  observeReelVideos,
  unlockVideosOnFirstTap
} from "./playback.js";
import {
  bindLikeButtons,
  formatLikeCount,
  renderPostLikeButton,
  renderReelLikeButton
} from "./likes.js";
import {
  bindFavoriteButtons,
  formatFavoriteCount,
  renderBookmarkSvg,
  renderPostFavoriteButton,
  renderReelFavoriteButton
} from "./favorites.js";
import {
  bindComments,
  formatCommentCount,
  renderCommentsPanel,
  renderPostCommentButton,
  renderReelCommentButton
} from "./comments.js";
import { filterComments } from "./commentfilters.js";
import { getGatewayUrl, safeReadJson, safeWriteJson } from "./platform.js";

const GATEWAY_URL = getGatewayUrl(3000);
const POSTS_KEY = "vezlivo_home_posts";
const VIDEOS_KEY = "vezlivo_short_videos";
const PROFILE_KEY = "vezlivo_profile";

function isDummyPost(p) {
  return (
    !p ||
    (p.handle === "@pius" &&
      String(p.text || "").includes("Sovereign social media built from scratch"))
  );
}

function isDummyClip(clip) {
  if (!clip) return true;
  const handle = String(clip.handle || "").toLowerCase();
  const caption = String(clip.caption || "").toLowerCase();
  const author = String(clip.author || "").toLowerCase();
  return (
    (handle === "@rocky" && caption.includes("new clip #vezlivo")) ||
    (handle === "@vezlivo" && caption.includes("short film & clip showcase #vezlivo")) ||
    (author === "rocky" &&
      !clip.src &&
      clip.mediaType !== "text-reel" &&
      Number(clip.likes || 0) === 0 &&
      Number(clip.comments || 0) === 0)
  );
}

function loadPosts() {
  const raw = safeReadJson(POSTS_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((p) => !isDummyPost(p));
}

function loadClips() {
  const raw = safeReadJson(VIDEOS_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((clip) => !isDummyClip(clip));
}

let posts = loadPosts();
let clips = loadClips();
let activeTab = "For You";
let hasSyncedOnce = false;
let avatarMap = new Map();

function normalizeHandle(h) {
  const clean = String(h || "").trim().toLowerCase();
  if (!clean) return "";
  return clean.startsWith("@") ? clean : `@${clean}`;
}

function rebuildAvatarMap() {
  const nextMap = new Map(avatarMap);
  const currentUser = getCurrentUser();
  const savedProfile = safeReadJson(PROFILE_KEY, null);

  const registerRecord = (rec) => {
    if (!rec || typeof rec !== "object") return;
    const src = String(rec.avatar || "").trim();
    if (!src) return;
    const handleKey = normalizeHandle(rec.handle);
    const authorKey = String(rec.name || rec.author || "").trim().toLowerCase();
    const emailKey = String(rec.email || "").trim().toLowerCase();
    if (handleKey) nextMap.set(`handle:${handleKey}`, src);
    if (authorKey) nextMap.set(`author:${authorKey}`, src);
    if (emailKey) nextMap.set(`email:${emailKey}`, src);
  };

  registerRecord(savedProfile);
  registerRecord(currentUser);
  avatarMap = nextMap;
}

function resolveAvatarSrc(item) {
  const direct = String(item?.avatar || "").trim();
  if (direct) return direct;

  const handleKey = normalizeHandle(item?.handle);
  if (handleKey && avatarMap.has(`handle:${handleKey}`)) {
    return avatarMap.get(`handle:${handleKey}`);
  }

  const authorKey = String(item?.author || item?.name || "").trim().toLowerCase();
  if (authorKey && avatarMap.has(`author:${authorKey}`)) {
    return avatarMap.get(`author:${authorKey}`);
  }

  const emailKey = String(item?.email || "").trim().toLowerCase();
  if (emailKey && avatarMap.has(`email:${emailKey}`)) {
    return avatarMap.get(`email:${emailKey}`);
  }

  const currentUser = getCurrentUser();
  const savedProfile = safeReadJson(PROFILE_KEY, null);
  const currentHandle = normalizeHandle(currentUser?.handle || savedProfile?.handle);
  const currentName = String(currentUser?.name || savedProfile?.name || "").trim().toLowerCase();

  if (
    (handleKey && currentHandle && handleKey === currentHandle) ||
    (authorKey && currentName && authorKey === currentName)
  ) {
    return String(currentUser?.avatar || savedProfile?.avatar || "").trim();
  }

  return "";
}

function renderAvatarContent(item, fallbackName) {
  const avatarSrc = resolveAvatarSrc(item);
  const initials = getInitials(fallbackName);
  if (avatarSrc) {
    return `<img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(fallbackName || "Avatar")}" style="width:100%;height:100%;object-fit:cover;border-radius:999px;display:block;" />`;
  }
  return escapeHtml(initials);
}

function resolveSoundOwnerAvatar(clip, allClips = clips) {
  const directSoundAvatar = String(
    clip?.soundOwnerAvatar || clip?.soundAvatar || ""
  ).trim();
  if (directSoundAvatar) return directSoundAvatar;

  const soundHandleKey = normalizeHandle(clip?.soundHandle);
  if (soundHandleKey && avatarMap.has(`handle:${soundHandleKey}`)) {
    return avatarMap.get(`handle:${soundHandleKey}`);
  }

  const soundAuthorRaw = String(clip?.soundAuthor || "").trim();
  const soundAuthorKey = soundAuthorRaw.toLowerCase();
  if (soundAuthorKey && avatarMap.has(`author:${soundAuthorKey}`)) {
    return avatarMap.get(`author:${soundAuthorKey}`);
  }

  if (clip?.soundId && Array.isArray(allClips)) {
    const sourceClip = allClips.find(
      (c) => String(c.id) === String(clip.soundId)
    );
    if (sourceClip) {
      const sourceAvatar = resolveAvatarSrc(sourceClip);
      if (sourceAvatar) return sourceAvatar;
    }
  }

  return resolveAvatarSrc(clip);
}

function renderSoundDiscContent(clip, allClips = clips) {
  const soundOwnerSrc = resolveSoundOwnerAvatar(clip, allClips);
  if (soundOwnerSrc) {
    const label = clip?.soundAuthor || clip?.author || "Sound owner";
    return `<img src="${escapeHtml(soundOwnerSrc)}" alt="${escapeHtml(label)}" style="width:100%;height:100%;object-fit:cover;border-radius:999px;display:block;" />`;
  }
  return "◉";
}

export function stopAllHomeVideos() {
  const homeRoot =
    document.getElementById("home-view") ||
    document.getElementById("home-feed-list") ||
    document;
  homeRoot.querySelectorAll("video").forEach((vid) => {
    try {
      vid.pause();
      vid.muted = true;
    } catch (_) {}
  });
}

function savePosts() {
  safeWriteJson(POSTS_KEY, posts);
}

function saveClips() {
  safeWriteJson(VIDEOS_KEY, clips);
}

function formatCompactCount(num) {
  const n = Number(num || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(n);
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderSolidShareIcon() {
  return `
    <svg class="reel-rail-icon" width="32" height="32" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M13 5l7 7-7 7v-4.2C7.6 14.8 4.4 16.5 2 20c.6-5.4 3.8-9.2 11-9.7V5z"></path>
    </svg>
  `;
}

function mergeById(localList, remoteList) {
  const map = new Map();
  for (const item of remoteList) {
    if (item && item.id != null) map.set(String(item.id), item);
  }
  for (const item of localList) {
    if (!item || item.id == null) continue;
    const existing = map.get(String(item.id));
    if (!existing) {
      map.set(String(item.id), item);
    } else {
      map.set(String(item.id), {
        ...existing,
        mediaType: item.mediaType || existing.mediaType || "",
        bgStyle: item.bgStyle || existing.bgStyle || "",
        soundId: item.soundId || existing.soundId || null,
        soundTitle: item.soundTitle || existing.soundTitle || "",
        soundAuthor: item.soundAuthor || existing.soundAuthor || "",
        soundHandle: item.soundHandle || existing.soundHandle || "",
        soundOwnerAvatar: item.soundOwnerAvatar || existing.soundOwnerAvatar || "",
        src: item.src || existing.src || "",
        liked: item.liked ?? existing.liked,
        likes: item.likes ?? existing.likes,
        favorited: item.favorited ?? existing.favorited,
        favorites: item.favorites ?? existing.favorites,
        shares: item.shares ?? existing.shares,
        commentsList:
          Array.isArray(item.commentsList) && item.commentsList.length
            ? item.commentsList
            : existing.commentsList || []
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
}

async function syncFromGateway(feedEl, currentQuery = "") {
  if (hasSyncedOnce) return;
  hasSyncedOnce = true;

  try {
    let changed = false;
    const prevAvatarSnapshot = JSON.stringify(Array.from(avatarMap.entries()));
    const currentUser = getCurrentUser();

    const profilePromise =
      currentUser && (currentUser.email || currentUser.handle)
        ? fetchRemoteProfile({ email: currentUser.email, handle: currentUser.handle }).catch(() => null)
        : Promise.resolve(null);

    const [postsRes, clipsRes, remoteUser] = await Promise.all([
      fetch(`${GATEWAY_URL}/database`).catch(() => null),
      fetch(`${GATEWAY_URL}/video`).catch(() => null),
      profilePromise
    ]);

    if (remoteUser) {
      const handleKey = normalizeHandle(remoteUser.handle);
      const authorKey = String(remoteUser.name || "").trim().toLowerCase();
      const emailKey = String(remoteUser.email || "").trim().toLowerCase();
      if (remoteUser.avatar) {
        if (handleKey) avatarMap.set(`handle:${handleKey}`, remoteUser.avatar);
        if (authorKey) avatarMap.set(`author:${authorKey}`, remoteUser.avatar);
        if (emailKey) avatarMap.set(`email:${emailKey}`, remoteUser.avatar);
      }
    }

    rebuildAvatarMap();
    if (JSON.stringify(Array.from(avatarMap.entries())) !== prevAvatarSnapshot) {
      changed = true;
    }

    if (postsRes?.ok) {
      const data = await postsRes.json();
      if (Array.isArray(data?.posts)) {
        const cleanRemotePosts = data.posts.filter((p) => !isDummyPost(p));
        const nextPosts = mergeById(posts, cleanRemotePosts);
        if (JSON.stringify(nextPosts) !== JSON.stringify(posts)) {
          posts = nextPosts;
          savePosts();
          changed = true;
        }
      }
    }

    if (clipsRes?.ok) {
      const data = await clipsRes.json();
      if (Array.isArray(data?.clips)) {
        const cleanRemoteClips = data.clips.filter((c) => !isDummyClip(c));
        const nextClips = mergeById(clips, cleanRemoteClips);
        if (JSON.stringify(nextClips) !== JSON.stringify(clips)) {
          clips = nextClips;
          saveClips();
          changed = true;
        }
      }
    }

    if (changed) {
      renderHomeExperience(feedEl, currentQuery);
    }
  } catch (_) {}
}

function updateCardDomInPlace(listEl, kind, id, item) {
  if (!listEl || !item) return;
  const card = listEl.querySelector(`article[data-kind="${kind}"][data-id="${id}"]`);
  if (!card) return;

  const cleanComments = filterComments(item.commentsList);
  const isFav = Boolean(item.favorited);
  const favCount = Number(item.favorites ?? (isFav ? 1 : 0));

  const likeBtn = card.querySelector(".like-btn");
  if (likeBtn) {
    likeBtn.classList.toggle("liked", Boolean(item.liked));
    likeBtn.setAttribute("aria-pressed", String(Boolean(item.liked)));
    const likeCountEl = likeBtn.querySelector(".reel-rail-count");
    if (likeCountEl) {
      likeCountEl.textContent = formatLikeCount(item.likes);
    } else if (kind === "post") {
      likeBtn.textContent = `♥ ${item.liked ? "Liked" : "Like"}`;
    }
  }

  const favBtn = card.querySelector(".favorite-btn");
  if (favBtn) {
    favBtn.classList.toggle("favorited", isFav);
    favBtn.setAttribute("aria-pressed", String(isFav));
    const favCountEl = favBtn.querySelector(".reel-rail-count");
    if (favCountEl) {
      favCountEl.textContent = formatFavoriteCount(favCount);
      const existingIcon = favBtn.querySelector("svg.reel-rail-icon");
      if (existingIcon) {
        existingIcon.outerHTML = renderBookmarkSvg(isFav, 32, "reel-rail-icon");
      }
    } else if (kind === "post") {
      favBtn.innerHTML = `${renderBookmarkSvg(isFav, 16)} <span>${isFav ? "Favorited" : "Favorite"}</span>`;
    }
  }

  const commentCountEl = card.querySelector(".comment-toggle-btn .reel-rail-count");
  if (commentCountEl) {
    commentCountEl.textContent = formatCommentCount(cleanComments.length);
  }

  const panel = card.querySelector(`#home-comments-${kind}-${id}`);
  if (panel) {
    const titleEl = panel.querySelector(".comments-sheet-title");
    if (titleEl) {
      titleEl.textContent = `Comments ${formatCommentCount(cleanComments.length)}`;
    }
    const listContainer = panel.querySelector(".comments-list");
    if (listContainer) {
      listContainer.innerHTML = cleanComments.length
        ? cleanComments
            .map(
              (c) => `
            <div class="vz-comment-row comment-item">
              <div class="vz-comment-avatar">${escapeHtml(String(c.author || "V").trim().charAt(0).toUpperCase() || "V")}</div>
              <div class="vz-comment-body">
                <div class="vz-comment-user">${escapeHtml(c.author || "Member")}</div>
                <div class="vz-comment-text">${escapeHtml(c.text || "")}</div>
              </div>
            </div>
          `
            )
            .join("")
        : `<div class="vz-comments-empty post-meta">No comments yet.</div>`;
    }
  }

  const shareCountEl = card.querySelector(".share-btn .reel-rail-count");
  if (shareCountEl) {
    shareCountEl.textContent = formatCompactCount(item.shares || 0);
  }

  if (kind === "post") {
    const statsSpans = card.querySelectorAll(".post-stats span");
    if (statsSpans[0]) statsSpans[0].textContent = `${formatLikeCount(item.likes)} Likes`;
    if (statsSpans[1]) statsSpans[1].textContent = `${formatCommentCount(cleanComments.length)} Comments`;
    if (statsSpans[2]) statsSpans[2].textContent = `${Number(item.shares || 0)} Shares`;
  }
}

export function mountHome(container) {
  if (!container) return;

  rebuildAvatarMap();
  posts = loadPosts();
  clips = loadClips();

  const tabs = ["Following", "Community", "For You"];

  container.innerHTML = `
    <div class="home-top-bar">
      <div class="home-feed-tabs" role="tablist" aria-label="Feed channels">
        ${tabs
          .map(
            (tab) => `
          <button
            type="button"
            class="home-feed-tab ${activeTab === tab ? "active" : ""}"
            data-tab="${tab}"
          >
            ${tab}
          </button>
        `
          )
          .join("")}
      </div>
      <button type="button" id="home-search-icon-btn" class="home-search-btn" aria-label="Search">
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7"></circle>
          <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
        </svg>
      </button>
    </div>

    <div id="home-search-box" class="search-row home-search-drawer hidden">
      <input type="text" id="home-search-input" placeholder="Search videos, creators, topics..." />
      <button type="button" id="home-search-clear-btn" class="secondary-btn">Clear</button>
      <button type="button" id="home-search-cancel-btn" class="secondary-btn">Cancel</button>
    </div>

    <section id="home-feed-list" class="home-unified-feed"></section>
  `;

  const searchIconBtn = container.querySelector("#home-search-icon-btn");
  const searchBox = container.querySelector("#home-search-box");
  const searchInput = container.querySelector("#home-search-input");
  const searchClearBtn = container.querySelector("#home-search-clear-btn");
  const searchCancelBtn = container.querySelector("#home-search-cancel-btn");
  const feedEl = container.querySelector("#home-feed-list");

  unlockVideosOnFirstTap(feedEl);

  const visibilityObserver = new MutationObserver(() => {
    const isHidden =
      container.classList.contains("hidden") ||
      getComputedStyle(container).display === "none";
    if (isHidden) {
      stopAllHomeVideos();
    }
  });
  visibilityObserver.observe(container, {
    attributes: true,
    attributeFilter: ["class", "style"]
  });

  document.querySelectorAll(".bottom-nav .nav-btn").forEach((navBtn) => {
    const navId = String(navBtn.id || "");
    const navLabel = String(navBtn.textContent || "").trim().toLowerCase();
    const isHomeTab = navId.includes("home") || navLabel === "home";
    if (!isHomeTab) {
      navBtn.addEventListener("click", () => {
        stopAllHomeVideos();
      });
    }
  });

  container.querySelectorAll(".home-feed-tab").forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => {
      stopAllHomeVideos();
      activeTab = tabBtn.getAttribute("data-tab") || "For You";
      container.querySelectorAll(".home-feed-tab").forEach((b) => {
        b.classList.toggle("active", b === tabBtn);
      });
      renderHomeExperience(feedEl, searchInput.value);
    });
  });

  const triggerCreate = async (initialSound = null) => {
    stopAllHomeVideos();
    const user = await requireUserAccess();
    if (!user) return;
    openCreateModal({
      initialSound,
      onCreated: () => {
        rebuildAvatarMap();
        posts = loadPosts();
        clips = loadClips();
        renderHomeExperience(feedEl, searchInput.value);
      }
    });
  };

  window.openVezlivoCreateModal = triggerCreate;

  const bottomCreateBtn = document.querySelector("#nav-create-btn");
  if (bottomCreateBtn) {
    bottomCreateBtn.onclick = (e) => {
      e.preventDefault();
      e.stopPropagation();
      stopAllHomeVideos();
      triggerCreate();
    };
  }

  searchIconBtn.addEventListener("click", () => {
    searchBox.classList.toggle("hidden");
    if (!searchBox.classList.contains("hidden")) {
      searchInput.focus();
    }
  });

  searchClearBtn.addEventListener("click", () => {
    searchInput.value = "";
    renderHomeExperience(feedEl, "");
  });

  searchCancelBtn.addEventListener("click", () => {
    searchInput.value = "";
    searchBox.classList.add("hidden");
    renderHomeExperience(feedEl, "");
  });

  searchInput.addEventListener("input", () => {
    renderHomeExperience(feedEl, searchInput.value);
  });

  renderHomeExperience(feedEl, "");
  syncFromGateway(feedEl, "");
}

function renderHomeExperience(listEl, query = "") {
  if (!listEl) return;
  stopAllHomeVideos();
  rebuildAvatarMap();

  const q = String(query || "").trim().toLowerCase();
  const matchesSearch = (item, isVideo) => {
    if (!q) return true;
    const body = String(isVideo ? item.caption : item.text || "").toLowerCase();
    const author = String(item.author || "").toLowerCase();
    const handle = String(item.handle || "").toLowerCase();
    const cat = String(item.category || "").toLowerCase();
    const sound = String(item.soundTitle || "").toLowerCase();
    return (
      body.includes(q) ||
      author.includes(q) ||
      handle.includes(q) ||
      cat.includes(q) ||
      sound.includes(q)
    );
  };

  const filteredClips = clips
    .filter((c) => matchesSearch(c, true))
    .sort((a, b) => Number(b.id || 0) - Number(a.id || 0));

  const standalonePosts = posts
    .filter((p) => p.mediaType !== "text-reel" && matchesSearch(p, false))
    .sort((a, b) => Number(b.id || 0) - Number(a.id || 0));

  if (!filteredClips.length && !standalonePosts.length) {
    listEl.innerHTML = `<div class="empty-state">No videos or posts yet. Tap + to create one.</div>`;
    return;
  }

  const videoCardsHtml = filteredClips
    .map((clip, idx) => {
      const comments = filterComments(clip.commentsList);
      const shareCount = Number(clip.shares || 0);
      const captionText = clip.caption || clip.text || "";
      const isTextReel = clip.mediaType === "text-reel";
      const bgStyle =
        clip.bgStyle || "linear-gradient(155deg, #2563eb 0%, #0284c7 55%, #0f172a 100%)";
      const soundLabel = clip.soundTitle || `Original sound - ${clip.author || "Creator"}`;
      const clipWithCleanComments = { ...clip, commentsList: comments };

      const stageMediaHtml = clip.src
        ? `<video
             class="reel-video-el"
             src="${escapeHtml(clip.src)}"
             playsinline
             loop
             preload="auto"
           ></video>`
        : isTextReel
          ? `<div class="reel-fallback" style="background:${escapeHtml(bgStyle)};">
               <span class="clip-badge">TEXT REEL</span>
               <p style="font-size:24px;font-weight:800;line-height:1.35;max-width:90%;text-shadow:0 2px 12px rgba(0,0,0,0.45);">${escapeHtml(captionText)}</p>
             </div>`
          : `<div class="reel-fallback">
               <span class="clip-badge">${escapeHtml(String(clip.category || "REEL").toUpperCase())}</span>
               <p>${escapeHtml(captionText)}</p>
             </div>`;

      return `
        <article class="reel-card" data-id="${clip.id}" data-kind="video" data-reel-index="${idx}">
          ${stageMediaHtml}

          <div class="reel-gesture-layer" title="Tap to pause/controls • Hold to fast forward"></div>

          <div class="reel-top-status">
            <span class="reel-ff-badge hidden">⏩ 2.5x</span>
          </div>

          <div class="reel-center-transport hidden">
            <button type="button" class="reel-circle-step reel-rew-10-btn" aria-label="Rewind 10 seconds">↺ 10s</button>
            <button type="button" class="reel-circle-play reel-play-btn" aria-label="Play or pause">▶</button>
            <button type="button" class="reel-circle-step reel-ff-10-btn" aria-label="Fast forward 10 seconds">10s ↻</button>
          </div>

          <div class="reel-right-rail">
            <div class="reel-avatar-wrap">
              <div class="reel-avatar" style="overflow:hidden;">${renderAvatarContent(clip, clip.author)}</div>
              <span class="reel-follow-plus">+</span>
            </div>

            ${renderReelLikeButton(clipWithCleanComments)}
            ${renderReelCommentButton(clipWithCleanComments)}
            ${renderReelFavoriteButton(clipWithCleanComments)}

            <button type="button" class="reel-rail-btn share-btn" data-id="${clip.id}" data-kind="video" aria-label="Share">
              ${renderSolidShareIcon()}
              <span class="reel-rail-count">${formatCompactCount(shareCount)}</span>
            </button>

            <div class="vz-disc-stage">
              <div class="reel-disc" style="overflow:hidden;" aria-hidden="true">${renderSoundDiscContent(clip, filteredClips)}</div>
            </div>
          </div>

          <div class="reel-bottom-overlay">
            <div class="reel-author-row">
              <span class="reel-author">${escapeHtml(clip.author || "Creator")}</span>
              <span class="verified-badge">✓</span>
              <span class="reel-handle">${escapeHtml(clip.handle || "@member")}</span>
            </div>
            <p class="reel-caption">${escapeHtml(captionText)}</p>

            <div class="vz-sound-strip">
              <button type="button" class="vz-sound-pick-btn" data-clip-id="${clip.id}" aria-label="Sound details">
                <span class="vz-sound-note">♪</span>
                <span class="vz-sound-marquee">${escapeHtml(soundLabel)}</span>
                <span class="vz-sound-cta">Sound</span>
              </button>
            </div>

            <div class="reel-bottom-scrubber hidden">
              <span class="reel-time-pill">0:00 / 0:00</span>
              <input type="range" class="reel-seek-input" min="0" max="100" step="0.1" value="0" aria-label="Seek video" />
            </div>

            ${renderCommentsPanel(clipWithCleanComments, "video", { isReel: true })}
          </div>
        </article>
      `;
    })
    .join("");

  const postCardsHtml = standalonePosts
    .map((item) => {
      const comments = filterComments(item.commentsList);
      const shareCount = Number(item.shares || 0);
      const postWithCleanComments = { ...item, commentsList: comments };

      return `
        <article class="post-card" data-id="${item.id}" data-kind="post">
          <div class="post-header">
            <div class="post-user">
              <div class="avatar-circle" style="overflow:hidden;">${renderAvatarContent(item, item.author)}</div>
              <div>
                <div class="post-author">${escapeHtml(item.author)} <span class="verified-badge">✓</span></div>
                <div class="post-meta">${escapeHtml(item.handle || "@member")} • ${escapeHtml(item.time || "")}</div>
              </div>
            </div>
            <span class="post-more">•••</span>
          </div>

          <p class="post-body">${escapeHtml(item.text || "")}</p>

          <div class="post-stats">
            <span>${formatLikeCount(item.likes)} Likes</span>
            <span>${formatCommentCount(comments.length)} Comments</span>
            <span>${shareCount} Shares</span>
          </div>

          <div class="post-actions">
            ${renderPostLikeButton(postWithCleanComments)}
            ${renderPostCommentButton(postWithCleanComments)}
            ${renderPostFavoriteButton(postWithCleanComments)}
            <button type="button" class="action-btn share-btn" data-id="${item.id}" data-kind="post">Share</button>
          </div>

          ${renderCommentsPanel(postWithCleanComments, "post")}
        </article>
      `;
    })
    .join("");

  listEl.innerHTML = `${videoCardsHtml}${postCardsHtml}`;

  const reelCards = Array.from(listEl.querySelectorAll(".reel-card"));
  reelCards.forEach((cardEl) => {
    const videoEl = cardEl.querySelector("video.reel-video-el");
    if (videoEl) {
      attachReelGestures(cardEl, videoEl);
    }
  });

  observeReelVideos(reelCards);

  const findItem = (kind, id) =>
    kind === "video"
      ? clips.find((c) => Number(c.id) === Number(id))
      : posts.find((p) => Number(p.id) === Number(id));

  const mutateItem = (kind, id, updater) => {
    if (kind === "video") {
      clips = clips.map((c) => (Number(c.id) === Number(id) ? updater(c) : c));
      saveClips();
    } else {
      posts = posts.map((p) => (Number(p.id) === Number(id) ? updater(p) : p));
      savePosts();
    }
  };

  bindLikeButtons(listEl, mutateItem, (kind, id) => {
    updateCardDomInPlace(listEl, kind, id, findItem(kind, id));
  });

  bindFavoriteButtons(listEl, mutateItem, (kind, id) => {
    updateCardDomInPlace(listEl, kind, id, findItem(kind, id));
  });

  bindComments(listEl, mutateItem, (kind, id) => {
    updateCardDomInPlace(listEl, kind, id, findItem(kind, id));
  });

  const openSoundSheetForClipId = (rawId) => {
    stopAllHomeVideos();
    const clipId = Number(rawId);
    const matchedClip = clips.find((c) => Number(c.id) === clipId);
    if (!matchedClip) return;

    openSoundDetailSheet({
      clip: matchedClip,
      allClips: clips,
      onCreated: () => {
        rebuildAvatarMap();
        posts = loadPosts();
        clips = loadClips();
        renderHomeExperience(listEl, query);
      },
      onSelectClip: (pickedClip) => {
        const targetCard = listEl.querySelector(`.reel-card[data-id="${pickedClip.id}"]`);
        if (targetCard) {
          targetCard.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
    });
  };

  listEl.querySelectorAll(".reel-disc, .vz-sound-pick-btn").forEach((el) => {
    el.style.cursor = "pointer";
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      const id =
        el.getAttribute("data-clip-id") ||
        el.closest(".reel-card")?.getAttribute("data-id");
      openSoundSheetForClipId(id);
    });
  });

  listEl.querySelectorAll(".share-btn").forEach((btn) => {
    btn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const activeUser = await requireUserAccess();
      if (!activeUser) return;
      const id = Number(btn.getAttribute("data-id"));
      const kind = btn.getAttribute("data-kind");
      mutateItem(kind, id, (item) => ({ ...item, shares: Number(item.shares || 0) + 1 }));
      updateCardDomInPlace(listEl, kind, id, findItem(kind, id));
    });
  });
}