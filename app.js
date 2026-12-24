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
let pendingOpenItem = null;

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
    alert("Auth modal not loaded (login.js). Cannot open " + mode);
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
    const msg = err?.message || String(err);
    console.error("AUTH_FAIL:", err);
    alert("AUTH_FAIL: " + msg);
    window.__vzBootReport?.("AUTH_FAIL", msg);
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
          const srcAttr = String(el.getAttribute("src") || "").trim();
          if (srcAttr) el.setAttribute("data-vz-src", srcAttr);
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

function escapeText(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function openVideoFallbackModal({ videoUrl, posterUrl = "", actor = "", title = "Video", itemId = "" }) {
  const backendOrigin = String(window.VEZLIVO_API_URL || "").replace(/\/+$/, "");
  const primarySrc = String(videoUrl || "").trim();
  const retrySrc =
    itemId && backendOrigin
      ? `${backendOrigin}/videos/${encodeURIComponent(itemId)}`
      : "";
  const initialSrc = primarySrc || retrySrc;
  if (!initialSrc) return;

  document.getElementById("vz-notif-video-modal")?.remove();

  const modal = document.createElement("div");
  modal.id = "vz-notif-video-modal";
  modal.style.cssText =
    "position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,0.95);display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;";

  const headerLabel = actor ? `${actor} · ${title}` : title;

  modal.innerHTML = `
    <div style="width:100%;max-width:440px;display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:10px;color:#fff;">
      <span style="font-size:14px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeText(headerLabel)}</span>
      <button id="vz-notif-video-close" type="button" style="width:36px;height:36px;border-radius:999px;border:1px solid rgba(255,255,255,0.25);background:rgba(24,24,28,0.9);color:#fff;font-size:18px;cursor:pointer;flex-shrink:0;">✕</button>
    </div>
    <video
      id="vz-notif-video-el"
      src="${escapeText(initialSrc)}"
      ${posterUrl ? `poster="${escapeText(posterUrl)}"` : ""}
      controls
      autoplay
      playsinline
      style="width:100%;max-width:440px;max-height:78vh;border-radius:16px;background:#111;"
    ></video>
    <div id="vz-notif-video-error" style="display:none;width:100%;max-width:440px;margin-top:10px;padding:12px;border-radius:12px;background:rgba(239,68,68,0.14);border:1px solid rgba(239,68,68,0.35);color:#fecaca;font-size:12px;">
      <div id="vz-notif-video-error-text">Could not play this video from the notification. Open Home or your Profile to find it.</div>
      <button id="vz-notif-go-home" type="button" style="margin-top:8px;padding:6px 12px;border-radius:999px;border:none;background:#fff;color:#09090b;font-weight:700;font-size:12px;cursor:pointer;">Go to Home</button>
    </div>
  `;

  const vid = /** @type {HTMLVideoElement | null} */ (modal.querySelector("#vz-notif-video-el"));
  const errBox = /** @type {HTMLElement | null} */ (modal.querySelector("#vz-notif-video-error"));
  const errText = /** @type {HTMLElement | null} */ (modal.querySelector("#vz-notif-video-error-text"));
  let retried = initialSrc === retrySrc;

  vid?.addEventListener("error", () => {
    if (!retried && retrySrc && vid.currentSrc !== retrySrc) {
      retried = true;
      vid.src = retrySrc;
      vid.load();
      void vid.play?.().catch(() => {});
      return;
    }
    const code = vid.error?.code;
    if (errText) {
      errText.textContent = code
        ? `Could not play this video (media error ${code}). Open Home or your Profile to find it.`
        : "Could not play this video from the notification. Open Home or your Profile to find it.";
    }
    if (errBox) errBox.style.display = "block";
  });

  const close = () => {
    if (vid) {
      vid.pause();
      vid.removeAttribute("src");
      vid.load();
    }
    modal.remove();
  };

  modal.addEventListener("click", (ev) => {
    if (ev.target === modal) close();
  });
  modal.querySelector("#vz-notif-video-close")?.addEventListener("click", close);
  modal.querySelector("#vz-notif-go-home")?.addEventListener("click", () => {
    close();
    window.dispatchEvent(new CustomEvent("vezlivo:navigate", { detail: { page: "home" } }));
  });
  document.body.appendChild(modal);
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

      const openItem = pageName === "home" ? pendingOpenItem : null;
      if (openItem) {
        pendingOpenItem = null;
      }

      PAGES[pageName](viewContainer, {
        currentUser: readStoredSession() || window.vezlivoSession,
        openItem,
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

    window.addEventListener("vezlivo:open-item", (e) => {
      const detail = e?.detail || {};
      const item = detail.item || {};
      const itemId = String(detail.id || item.itemId || "").trim();
      const videoUrl = String(detail.videoUrl || item.videoUrl || "").trim();
      const posterUrl = String(item.posterUrl || "").trim();
      const actor = String(item.actor || "").trim();
      const kind = String(detail.kind || item.itemKind || "video").toLowerCase();

      pendingOpenItem = {
        id: itemId,
        kind,
        videoUrl,
        posterUrl,
        actor,
        item
      };

      if (typeof window.vezlivoOpenItem === "function") {
        window.vezlivoOpenItem(pendingOpenItem);
        return;
      }

      void navigateTo("home");

      if (kind === "video" && (videoUrl || itemId)) {
        openVideoFallbackModal({
          videoUrl,
          posterUrl,
          actor,
          title: item.thumbText || item.summary || "Video",
          itemId
        });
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

    document.addEventListener(
      "click",
      (e) => {
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;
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
