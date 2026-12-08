import { runSplash } from "./splash.js";
import { mountHome, stopAllHomeVideos } from "./home.js";
import { killAllAudioAndVideo, stopAllReelPlayback } from "./playback.js";
import { mountDiscover } from "./discover.js";
import { mountProfile } from "./profile.js";
import {
  mountActivity,
  getInboxMessages,
  saveInboxMessages,
  mergeInboxMessages,
  syncInboxFromGateway
} from "./activity.js";
import {
  getCurrentUser,
  isLoggedIn,
  requireUserAccess,
  fetchRemoteAccountBundle
} from "./auth.js";
import { openCreateModal } from "./create.js";
import { getGatewayUrl, safeReadJson, safeWriteJson, isNativeApp } from "./platform.js";

const GATEWAY_URL = getGatewayUrl(3000);
const POSTS_KEY = "vezlivo_home_posts";
const VIDEOS_KEY = "vezlivo_short_videos";
const REQUEST_TIMEOUT_MS = 4500;

let activePage = "home";
let navigationSeq = 0;
let homeSessionActive = true;

export function isHomePageActive() {
  return activePage === "home" && homeSessionActive && !document.hidden;
}

function fetchWithTimeout(url, options = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  return fetch(url, {
    ...options,
    signal: controller ? controller.signal : options.signal
  }).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function silenceAllDocumentMedia({ unload = false } = {}) {
  document.querySelectorAll("video, audio").forEach((el) => {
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
        const srcAttr = String(el.getAttribute("src") || "").trim();
        if (srcAttr) {
          el.setAttribute("data-vz-src", srcAttr);
          el.removeAttribute("src");
        }
        try {
          el.src = "";
        } catch (_) {}
        if ("preload" in el) {
          el.preload = "none";
        }
        try {
          el.load();
        } catch (_) {}
      }
    } catch (_) {}
  });
}

function stopActiveVideos(rootEl, { unload = true } = {}) {
  if (unload) {
    homeSessionActive = false;
  }
  try {
    stopAllHomeVideos();
  } catch (_) {}
  try {
    stopAllReelPlayback("video.reel-video-el", { unload });
  } catch (_) {}
  if (unload) {
    try {
      killAllAudioAndVideo({ unload: true });
    } catch (_) {}
  }
  silenceAllDocumentMedia({ unload });
  if (rootEl && rootEl !== document) {
    rootEl.querySelectorAll("video, audio").forEach((el) => {
      try {
        el.muted = true;
        el.volume = 0;
        if (!el.paused) el.pause();
        if (unload && el.hasAttribute("src")) {
          el.removeAttribute("src");
        }
      } catch (_) {}
    });
  }
}

function mergeServerItems(localList, remoteList, { preferRemote = false } = {}) {
  const map = new Map();
  for (const item of Array.isArray(remoteList) ? remoteList : []) {
    if (item && item.id != null) map.set(String(item.id), item);
  }
  for (const item of Array.isArray(localList) ? localList : []) {
    if (!item || item.id == null) continue;
    const existing = map.get(String(item.id));
    if (!existing) {
      const cleanSrc = String(item.src || "").startsWith("blob:") ? "" : item.src || "";
      map.set(String(item.id), { ...item, src: cleanSrc });
    } else {
      const cleanExistingSrc =
        existing.src && !String(existing.src).startsWith("blob:") ? existing.src : "";
      const cleanItemSrc = item.src && !String(item.src).startsWith("blob:") ? item.src : "";
      const mergedLikedBy = Array.from(
        new Set([
          ...(Array.isArray(existing.likedBy) ? existing.likedBy : []),
          ...(Array.isArray(item.likedBy) ? item.likedBy : [])
        ])
      );
      const primary = preferRemote ? existing : item;
      const secondary = preferRemote ? item : existing;
      map.set(String(item.id), {
        ...secondary,
        ...primary,
        src: cleanExistingSrc || cleanItemSrc || "",
        likedBy: mergedLikedBy,
        likes:
          mergedLikedBy.length > 0
            ? mergedLikedBy.length
            : primary.likes ?? secondary.likes ?? 0,
        favorited: primary.favorited ?? secondary.favorited,
        favorites: primary.favorites ?? secondary.favorites,
        shares: primary.shares ?? secondary.shares,
        commentsList:
          Array.isArray(primary.commentsList) && primary.commentsList.length
            ? primary.commentsList
            : secondary.commentsList || []
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
}

async function syncFeedStorageFromGateway({ preferRemote = false } = {}) {
  try {
    const [postsRes, clipsRes, inboxSynced] = await Promise.all([
      fetchWithTimeout(`${GATEWAY_URL}/database`, { cache: "no-store" }).catch(() => null),
      fetchWithTimeout(`${GATEWAY_URL}/video`, { cache: "no-store" }).catch(() => null),
      syncInboxFromGateway()
    ]);

    let updated = Boolean(inboxSynced);

    if (postsRes?.ok) {
      const data = await postsRes.json().catch(() => ({}));
      if (Array.isArray(data?.posts)) {
        const currentPosts = safeReadJson(POSTS_KEY, []);
        const nextPosts = mergeServerItems(currentPosts, data.posts, { preferRemote });
        safeWriteJson(POSTS_KEY, nextPosts);
        updated = true;
      }
    }

    if (clipsRes?.ok) {
      const data = await clipsRes.json().catch(() => ({}));
      if (Array.isArray(data?.clips)) {
        const currentClips = safeReadJson(VIDEOS_KEY, []);
        const nextClips = mergeServerItems(currentClips, data.clips, { preferRemote });
        safeWriteJson(VIDEOS_KEY, nextClips);
        updated = true;
      }
    }

    return updated;
  } catch {
    return false;
  }
}

const PAGES = {
  home: mountHome,
  discover: mountDiscover,
  activity: (container, ctx) => mountActivity(container, syncFeedStorageFromGateway, ctx),
  profile: mountProfile
};

async function checkGateway() {
  const statusEl = document.getElementById("gateway-status");
  if (!statusEl) return;

  try {
    const res = await fetchWithTimeout(`${GATEWAY_URL}/database`, { cache: "no-store" }, 3000);
    const ok = res.ok;
    statusEl.textContent = ok ? "LIVE" : "OFFLINE";
    statusEl.classList.toggle("online", ok);
  } catch {
    statusEl.textContent = "OFFLINE";
    statusEl.classList.remove("online");
  }
}

function setActiveNav(pageName, navButtons) {
  navButtons.forEach((b) => {
    const isMatch = b.getAttribute("data-page") === pageName;
    b.classList.toggle("active", isMatch);
    if (isMatch) {
      b.setAttribute("aria-current", "page");
    } else {
      b.removeAttribute("aria-current");
    }
  });
}

document.addEventListener("DOMContentLoaded", () => {
  document.body.classList.toggle("vezlivo-native", isNativeApp());
  runSplash(2000);

  const viewContainer = /** @type {HTMLElement | null} */ (document.getElementById("app-view"));
  const navButtons = Array.from(document.querySelectorAll("#main-nav .nav-btn"));
  const createNavBtn = /** @type {HTMLElement | null} */ (document.getElementById("nav-create-btn"));

  const renderPageNow = (pageName, seqAtStart) => {
    if (!viewContainer || !PAGES[pageName]) return;
    if (seqAtStart !== navigationSeq) return;

    stopActiveVideos(viewContainer, { unload: pageName !== "home" });

    activePage = pageName;
    homeSessionActive = pageName === "home";
    setActiveNav(pageName, navButtons);

    if (pageName !== "home") {
      viewContainer.innerHTML = "";
    }

    PAGES[pageName](viewContainer, {
      onNavigate: (targetPage) => navigateTo(targetPage)
    });

    if (pageName !== "home") {
      stopActiveVideos(viewContainer, { unload: true });
    }
  };

  const remountNonHomeOrInitialPage = () => {
    if (!viewContainer) return;
    if (activePage === "home") {
      return;
    }
    const seq = ++navigationSeq;
    renderPageNow(activePage, seq);
  };

  const navigateTo = async (page) => {
    if (!PAGES[page] || !viewContainer) return;
    const seq = ++navigationSeq;

    if (page !== "home") {
      activePage = page;
      homeSessionActive = false;
      setActiveNav(page, navButtons);
      stopActiveVideos(viewContainer, { unload: true });
    } else {
      stopActiveVideos(viewContainer, { unload: false });
    }

    if (page === "profile" && !isLoggedIn()) {
      const user = await requireUserAccess();
      stopActiveVideos(viewContainer, { unload: true });
      if (seq !== navigationSeq) {
        renderPageNow(activePage, navigationSeq);
        return;
      }
      if (!user) {
        renderPageNow("home", seq);
        return;
      }
    }

    if (seq !== navigationSeq) {
      renderPageNow(activePage, navigationSeq);
      return;
    }
    renderPageNow(page, seq);
  };

  window.addEventListener("vezlivo:account-hydrated", (event) => {
    const detail = event?.detail || {};
    if (Array.isArray(detail.posts) && detail.posts.length) {
      const currentPosts = safeReadJson(POSTS_KEY, []);
      safeWriteJson(POSTS_KEY, mergeServerItems(currentPosts, detail.posts, { preferRemote: true }));
    }
    if (Array.isArray(detail.clips) && detail.clips.length) {
      const currentClips = safeReadJson(VIDEOS_KEY, []);
      safeWriteJson(VIDEOS_KEY, mergeServerItems(currentClips, detail.clips, { preferRemote: true }));
    }
    if (Array.isArray(detail.messages) && detail.messages.length) {
      const existingMsgs = getInboxMessages();
      saveInboxMessages(mergeInboxMessages(existingMsgs, detail.messages));
    }
    remountNonHomeOrInitialPage();
  });

  window.addEventListener("vezlivo:create-closed", () => {
    if (activePage === "create") {
      activePage = "home";
      setActiveNav("home", navButtons);
    }
    if (activePage === "home" && !document.hidden) {
      homeSessionActive = true;
    }
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      homeSessionActive = false;
      silenceAllDocumentMedia({ unload: false });
    } else if (activePage === "home") {
      homeSessionActive = true;
    }
  });

  navButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const page = btn.getAttribute("data-page");
      if (!page) return;
      if (page !== "home") {
        activePage = page;
        homeSessionActive = false;
        stopActiveVideos(viewContainer, { unload: true });
      }
      navigateTo(page);
    });
  });

  if (createNavBtn) {
    createNavBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      ++navigationSeq;
      activePage = "create";
      homeSessionActive = false;
      stopActiveVideos(viewContainer, { unload: true });
      if (typeof window.openVezlivoCreateModal === "function") {
        window.openVezlivoCreateModal();
      } else {
        openCreateModal({
          onCreated: () => {
            remountNonHomeOrInitialPage();
          }
        });
      }
    });
  }

  const initialSeq = ++navigationSeq;
  renderPageNow("home", initialSeq);

  syncFeedStorageFromGateway().then(() => {
    const currentUser = getCurrentUser();
    if (isLoggedIn(currentUser)) {
      fetchRemoteAccountBundle({
        uid: currentUser.uid,
        email: currentUser.email,
        phone: currentUser.phone,
        handle: currentUser.handle
      }).catch(() => {});
    }
  });
  checkGateway();
});

export { getInboxMessages, saveInboxMessages, mergeInboxMessages, syncInboxFromGateway };