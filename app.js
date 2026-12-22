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
import { isNativeApp, readStoredSession, clearStoredSession, getBackendUrl } from "./platform.js";

window.__vzBootReport?.("APP_LOADED", "module evaluated");

const GATED_PAGES = new Set(["activity", "profile"]);
const GOOGLE_CLIENT_ID = window.__VEZLIVO_GOOGLE_CLIENT_ID__ || "";

let activePage = "home";
let navigationSeq = 0;
let homeSessionActive = true;
let googleGsiLoading = null;

export function isHomePageActive() {
  return activePage === "home" && homeSessionActive && !document.hidden;
}

export function isSignedIn() {
  const session = readStoredSession();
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
      onAuthed(readStoredSession());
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
      await authMod.hydrateSessionOnBoot();
    }
    window.__vzBootReport?.("AUTH_OK", "login.js ready");
  } catch (err) {
    window.__vzBootReport?.("AUTH_FAIL", err?.message || String(err));
  }
}

function loadGoogleIdentityScript() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (googleGsiLoading) return googleGsiLoading;

  googleGsiLoading = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-vz-gsi="1"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(window.google?.accounts?.id), { once: true });
      existing.addEventListener("error", () => reject(new Error("Google sign-in unavailable.")), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.dataset.vzGsi = "1";
    script.onload = () => resolve(window.google?.accounts?.id);
    script.onerror = () => reject(new Error("Google sign-in unavailable."));
    document.head.appendChild(script);
  });

  return googleGsiLoading;
}

async function handleGoogleSignIn() {
  if (!GOOGLE_CLIENT_ID) {
    window.dispatchEvent(
      new CustomEvent("vezlivo:google-auth-error", {
        detail: { message: "Google sign-in is not configured yet." }
      })
    );
    return;
  }

  const gsi = await loadGoogleIdentityScript();
  if (!gsi) {
    throw new Error("Google sign-in is unavailable right now.");
  }

  gsi.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: async (response) => {
      const credential = String(response?.credential || "").trim();
      if (!credential) return;

      try {
        const res = await fetch(`${getBackendUrl()}/auth/google`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ credential })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.ok === false) {
          throw new Error(data?.error || "Could not complete Google sign-in.");
        }

        const nextSession = {
          ...data,
          ...(data.user || {}),
          token: data.token || data.user?.token || ""
        };

        window.vezlivoSession = nextSession;
        window.vezlivoAuth?.close?.();
        window.dispatchEvent(
          new CustomEvent("vezlivo:account-hydrated", {
            detail: {
              session: nextSession,
              user: nextSession,
              profile: nextSession
            }
          })
        );
      } catch (err) {
        window.dispatchEvent(
          new CustomEvent("vezlivo:google-auth-error", {
            detail: {
              message:
                err instanceof Error
                  ? err.message
                  : "Could not complete Google sign-in. Please try again."
            }
          })
        );
      }
    }
  });

  gsi.prompt();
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
  activity: (container, ctx) => mountActivity(container, async () => false, ctx),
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
      window.vezlivoAuth?.close?.();
      window.dispatchEvent(new CustomEvent("vezlivo:account-logged-out", {}));
    };

    runSplash(2000);
    setTimeout(hideSplashFallback, 3500);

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

      if (GATED_PAGES.has(page) && !requireAuth("login")) {
        setActiveNav(activePage, navButtons);
        return;
      }

      const seq = ++navigationSeq;

      if (page !== "home") {
        activePage = page;
        homeSessionActive = false;
        setActiveNav(page, navButtons);
        stopActiveVideos(viewContainer, { unload: true });
      } else {
        stopActiveVideos(viewContainer, { unload: false });
      }

      if (seq !== navigationSeq) {
        renderPageNow(activePage, navigationSeq);
        return;
      }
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

    window.addEventListener("vezlivo:google-auth-requested", () => {
      void handleGoogleSignIn().catch((err) => {
        window.dispatchEvent(
          new CustomEvent("vezlivo:google-auth-error", {
            detail: {
              message:
                err instanceof Error
                  ? err.message
                  : "Could not complete Google sign-in. Please try again."
            }
          })
        );
      });
    });

    window.addEventListener("vezlivo:activity-counts", (e) => {
      const { unreadActivity = 0 } = e.detail || {};
      syncActivityNavBadge(unreadActivity);
    });

    window.addEventListener("vezlivo:account-hydrated", () => {
      remountNonHomeOrInitialPage();
    });

    window.addEventListener("vezlivo:account-logged-out", () => {
      window.vezlivoAuth?.close?.();
      const seq = ++navigationSeq;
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

    document.addEventListener(
      "click",
      (e) => {
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;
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
        const page = btn.getAttribute("data-page");
        if (!page) return;
        if (GATED_PAGES.has(page) && !requireAuth("login")) {
          e.preventDefault();
          e.stopImmediatePropagation();
          setActiveNav(activePage, navButtons);
          return;
        }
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
          const { openCreateModal } = await import("./create.js");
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
