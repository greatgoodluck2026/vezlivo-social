import { runSplash } from "./splash.js";
import { mountHome, stopAllHomeVideos } from "./home.js";
import { killAllAudioAndVideo, stopAllReelPlayback } from "./playback.js";
import { mountDiscover } from "./discover.js";
import { mountProfile } from "./profile.js";
import {
  mountActivity,
  getInboxMessages,
  saveInboxMessages,
  mergeInboxMessages
} from "./activity.js";
import { openCreateModal } from "./create.js";
import { isNativeApp, readStoredSession, clearStoredSession } from "./platform.js";

window.__vzBootReport?.("APP_LOADED", "module evaluated");

const GATED_PAGES = new Set(["activity", "profile"]);

let activePage = "home";
let navigationSeq = 0;
let homeSessionActive = true;
let hydratingAccount = false;

export function isHomePageActive() {
  return activePage === "home" && homeSessionActive && !document.hidden;
}

export function isSignedIn() {
  const session = readStoredSession() || window.vezlivoSession;
  if (!session || typeof session !== "object") return false;
  const token = String(session.token || "").trim();
  const uid = String(session.uid || "").trim();
  if (!token) return false;
  if (!uid || uid === "demo-user" || uid === "guest") return false;
  return true;
}

export function requireAuth(mode = "login", onAuthed = null) {
  if (isSignedIn()) {
    if (typeof onAuthed === "function") {
      onAuthed(readStoredSession() || window.vezlivoSession);
    }
    return true;
  }
  const authUI = window.vezlivoAuth;
  if (authUI && typeof authUI.open === "function") {
    authUI.open(mode);
  } else {
    window.dispatchEvent(new CustomEvent("vezlivo:open-auth", { detail: { mode } }));
  }
  return false;
}

async function initAuthLayer() {
  try {
    const authMod = await import("./login.js");
    if (typeof authMod.mountAuthModal === "function") {
      const mounted = authMod.mountAuthModal(document.body);
      window.vezlivoAuth = mounted;
    }
    if (typeof authMod.hydrateSessionOnBoot === "function") {
      hydratingAccount = true;
      try {
        await authMod.hydrateSessionOnBoot();
      } finally {
        hydratingAccount = false;
      }
    }
    window.__vzBootReport?.("AUTH_OK", "login.js ready");
  } catch (err) {
    hydratingAccount = false;
    window.__vzBootReport?.("AUTH_FAIL", err?.message || String(err));
  }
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

const PAGES = {
  home: mountHome,
  discover: mountDiscover,
  activity: (container, ctx) =>
    mountActivity(container, async () => false, {
      currentUser: readStoredSession() || window.vezlivoSession,
      ...ctx
    }),
  profile: mountProfile
};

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

function syncActivityNavBadge(unreadActivity = 0) {
  const count = Math.max(0, Number(unreadActivity) || 0);
  const badge =
    document.querySelector('#main-nav [data-nav-badge="activity"]') ||
    document.querySelector('[data-nav-badge="activity"]');
  if (!badge) return;
  badge.textContent = String(count);
  badge.classList.toggle("hidden", count <= 0);
}

function hideSplashFallback() {
  const splash = document.getElementById("splash-screen");
  if (!splash) return;
  splash.classList.add("hidden", "is-hidden", "fade-out", "splash-hide");
  splash.style.display = "none";
}

document.addEventListener("DOMContentLoaded", () => {
  try {
    document.body.classList.toggle("vezlivo-native", isNativeApp());
    document.body.classList.add("vz-purple-theme");

    window.vezlivoRequireAuth = requireAuth;
    window.vezlivoForceLogout = () => {
      clearStoredSession();
      window.vezlivoSession = null;
      window.dispatchEvent(new CustomEvent("vezlivo:account-logged-out", {}));
    };

    runSplash(2000);
    setTimeout(hideSplashFallback, 3500);

    const viewContainer = /** @type {HTMLElement | null} */ (document.getElementById("app-view"));
    const navButtons = Array.from(document.querySelectorAll("#main-nav .nav-btn"));
    const createNavBtn = /** @type {HTMLElement | null} */ (document.getElementById("nav-create-btn"));

    const renderPageNow = (pageName, seqAtStart, extraCtx = {}) => {
      if (!viewContainer || !PAGES[pageName]) return;
      if (seqAtStart !== navigationSeq) return;

      const unloadingHome = activePage === "home" && pageName !== "home";
      if (unloadingHome) {
        stopActiveVideos(viewContainer, { unload: true });
      }

      activePage = pageName;
      homeSessionActive = pageName === "home" && !document.hidden;
      setActiveNav(pageName, navButtons);

      if (pageName !== "home") {
        viewContainer.innerHTML = "";
        stopActiveVideos(viewContainer, { unload: true });
      }

      PAGES[pageName](viewContainer, {
        currentUser: readStoredSession() || window.vezlivoSession,
        ...extraCtx,
        onNavigate: (targetPage) => navigateTo(targetPage)
      });
    };

    const remountNonHomeOrInitialPage = () => {
      if (!viewContainer || activePage === "home") return;
      const seq = ++navigationSeq;
      renderPageNow(activePage, seq);
    };

    const navigateTo = async (page) => {
      if (!PAGES[page] || !viewContainer) return;

      if (GATED_PAGES.has(page) && !requireAuth("login")) {
        setActiveNav(activePage, navButtons);
        return;
      }

      const seq = ++navigationSeq;
      renderPageNow(page, seq);
    };

    window.vezlivoNavigate = (page) => {
      void navigateTo(page);
    };

    window.addEventListener("vezlivo:navigate", (e) => {
      const targetPage = e?.detail?.page;
      if (targetPage) {
        void navigateTo(targetPage);
      }
    });

    window.addEventListener("vezlivo:open-auth", (e) => {
      window.vezlivoAuth?.open?.(e?.detail?.mode || "login");
    });

    window.addEventListener("vezlivo:activity-counts", (e) => {
      const { unreadActivity = 0 } = e.detail || {};
      syncActivityNavBadge(unreadActivity);
    });

    window.addEventListener("vezlivo:account-hydrated", (e) => {
      if (!viewContainer) return;
      const detail = e?.detail || {};
      if (detail.session) {
        window.vezlivoSession = detail.session;
      }
      // Avoid double-remounting Home on initial boot while mountHome is already loading;
      // only remount if we're on a non-home page or explicitly after sign-in/onboarding.
      if (activePage === "home" && hydratingAccount) {
        return;
      }
      const seq = ++navigationSeq;
      if (activePage === "home") {
        stopActiveVideos(viewContainer, { unload: false });
        viewContainer.innerHTML = "";
      }
      renderPageNow(activePage, seq, {
        user: detail.user,
        profile: detail.profile,
        session: detail.session,
        posts: detail.posts,
        clips: detail.clips,
        followed: detail.followed,
        notifications: detail.notifications
      });
    });

    window.addEventListener("vezlivo:account-logged-out", () => {
      window.vezlivoAuth?.close?.();
      if (!viewContainer) return;
      const seq = ++navigationSeq;
      stopActiveVideos(viewContainer, { unload: true });
      viewContainer.innerHTML = "";
      renderPageNow("home", seq);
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

    // Only intercept reactions when the user is genuinely signed out AND not inside a page's own handler
    // that already calls requireAuth.
    document.addEventListener(
      "click",
      (e) => {
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;
        // Ignore clicks inside modals/overlays (onboarding, login, sheets)
        if (target.closest("#vz-profile-onboarding, #vz-login-screen, [role='dialog']")) {
          return;
        }
        const reactionEl = target.closest(
          "[data-action='like'], [data-action='favorite'], [data-action='comment'], [data-action='react'], .like-btn, .favorite-btn, .comment-btn, .react-btn"
        );
        if (reactionEl && !isSignedIn()) {
          e.preventDefault();
          e.stopImmediatePropagation();
          requireAuth("register");
        }
      },
      true
    );

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        homeSessionActive = false;
        silenceAllDocumentMedia({ unload: false });
      } else if (activePage === "home") {
        homeSessionActive = true;
      }
    });

    navButtons.forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        const page = btn.getAttribute("data-page");
        if (!page) return;
        void navigateTo(page);
      });
    });

    if (createNavBtn) {
      createNavBtn.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();

        if (!requireAuth("register")) {
          setActiveNav(activePage, navButtons);
          return;
        }

        ++navigationSeq;
        activePage = "create";
        homeSessionActive = false;
        setActiveNav("create", navButtons);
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
    void initAuthLayer();
    window.__vzBootReport?.("BOOT_OK", `activePage=${activePage}`);
  } catch (err) {
    console.error("Vezlivo boot error:", err);
    window.__vzShowBootErr?.("BOOT_CATCH", err);
    hideSplashFallback();
  }
});

export { getInboxMessages, saveInboxMessages, mergeInboxMessages };
