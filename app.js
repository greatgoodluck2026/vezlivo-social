import { runSplash } from "./splash.js";
import { mountHome, stopAllHomeVideos } from "./home.js";
import { killAllAudioAndVideo, stopAllReelPlayback } from "./playback.js";
import { mountDiscover } from "./discover.js";
import "./profileComments.js";
import { mountProfile } from "./profile.js";
import { mountPublicProfile } from "./public-profile.js";
import { mountAdmin, isAdminAccount } from "./admin.js";
import {
  mountActivity,
  getInboxMessages,
  saveInboxMessages,
  mergeInboxMessages
} from "./activity.js";
import { openCreateModal } from "./create.js";
import { isNativeApp, readStoredSession, clearStoredSession, getBackendUrl } from "./platform.js";

window.__vzBootReport?.("APP_LOADED", "module evaluated");

const GATED_PAGES = new Set(["activity", "profile", "admin"]);

let activePage = "home";
let navigationSeq = 0;
let homeSessionActive = true;
let hydratingAccount = false;
let lastHydratedUid = "";
let pendingOpenItem = null;
let stealthReturnPage = null;
let stealthOverlayEl = null;
let publicProfileTarget = null;
let lastOpenedItemKey = "";
let lastOpenedAt = 0;

function isDocumentVisible() {
  return document.visibilityState === "visible" && !document.hidden;
}

function isCommentsSheetOpen() {
  return Boolean(
    document.documentElement?.classList.contains("vz-comments-open") ||
      document.body?.classList.contains("vz-comments-open") ||
      document.body?.classList.contains("comments-open")
  );
}

function clearCommentOverlayClasses() {
  document.documentElement?.classList.remove("vz-comments-open", "comments-open");
  document.body?.classList.remove("vz-comments-open", "comments-open");
}

export function isHomePageActive() {
  return activePage === "home" && homeSessionActive && isDocumentVisible();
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

async function isAuthorizedAdmin() {
  const session = readStoredSession() || window.vezlivoSession;
  if (!isSignedIn() || !session) return false;

  if (session.isAdmin === true || session.role === "admin" || session.role === "owner") {
    return true;
  }

  const email = String(session.email || "").trim();
  const token = String(session.token || "").trim();
  if (email && typeof isAdminAccount === "function") {
    const allowedByAdminMod = await isAdminAccount(email, token);
    if (allowedByAdminMod) return true;
  }

  const base = String(getBackendUrl?.() || "").replace(/\/+$/, "");
  if (!base) return false;

  try {
    const encodedEmail = encodeURIComponent(email);
    const res = await fetch(`${base}/api/admin/me${encodedEmail ? `?email=${encodedEmail}` : ""}`, {
      headers: {
        Authorization: `Bearer ${token}`
      }
    });
    if (!res.ok) return false;
    const data = await res.json().catch(() => ({}));
    return Boolean(data?.ok && (data?.isAdmin || data?.isOwner || data?.admin));
  } catch (_) {
    return false;
  }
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
  if (unload) {
    try {
      killAllAudioAndVideo({ unload: true });
    } catch (_) {}
  } else {
    try {
      stopAllReelPlayback("video.reel-video-el", { unload: false });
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
  profile: mountProfile,
  admin: (container, ctx) => {
    const session = readStoredSession() || window.vezlivoSession || {};
    return mountAdmin(container, {
      currentUser: ctx?.currentUser || session,
      email: ctx?.currentUser?.email || session.email || "",
      sessionToken: ctx?.currentUser?.token || session.token || "",
      onOpenCreateVideo: () =>
        openCreateModal({
          onCreated: () => ctx?.onNavigate?.("admin")
        }),
      onToast: (msg) => {
        window.dispatchEvent(new CustomEvent("vezlivo:toast", { detail: { message: msg } }));
      },
      ...ctx,
      onBack: () => ctx?.onNavigate?.("profile")
    });
  },
  "public-profile": (container, ctx) =>
    mountPublicProfile(container, {
      uid: ctx?.uid || publicProfileTarget?.uid || "",
      fallbackUser: ctx?.fallbackUser || publicProfileTarget?.fallbackUser || null,
      onBack: ctx?.onBack
    })
};

function ensureMainNavVisible() {
  const nav = document.getElementById("main-nav");
  if (!(nav instanceof HTMLElement)) return;
  nav.classList.remove("hidden");
  nav.removeAttribute("hidden");
  nav.removeAttribute("aria-hidden");
  nav.style.display = "";
  nav.style.visibility = "";
  nav.style.opacity = "";
  nav.style.pointerEvents = "";
}

function setActiveNav(pageName, navButtons, visualPageName = pageName) {
  ensureMainNavVisible();
  const navTarget =
    visualPageName === "public-profile" || visualPageName === "admin"
      ? "profile"
      : visualPageName;
  navButtons.forEach((b) => {
    const isMatch = b.getAttribute("data-page") === navTarget;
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
  splash.style.pointerEvents = "none";
}

function removeMediaModalById(id) {
  const el = document.getElementById(id);
  if (!el) return;
  try {
    el.querySelectorAll("video, audio").forEach((m) => {
      try {
        m.pause();
        m.removeAttribute("src");
        m.load();
      } catch (_) {}
    });
    el.remove();
  } catch (_) {}
}

function closeStealthOverlay() {
  if (stealthOverlayEl) {
    try {
      stealthOverlayEl.querySelectorAll("video, audio").forEach((el) => {
        try {
          el.pause();
          el.removeAttribute("src");
          el.load();
        } catch (_) {}
      });
      stealthOverlayEl.remove();
    } catch (_) {}
    stealthOverlayEl = null;
  }
  removeMediaModalById("vz-stealth-media-modal");
  stealthReturnPage = null;
  ensureMainNavVisible();
}

function getNotificationIcon(kind) {
  switch (String(kind || "").toLowerCase()) {
    case "comment_like":
    case "like":
      return "❤️";
    case "reply":
      return "↩️";
    case "comment":
      return "💬";
    case "follow":
      return "➕";
    case "mention":
      return "@";
    default:
      return "🔔";
  }
}

function buildContextSummary(openItem) {
  const raw = openItem?.item || {};
  const actor = String(openItem?.actor || raw.actor || "Member").trim();
  const kind = String(raw.kind || raw.type || openItem?.kind || "").toLowerCase();
  const snippet = String(raw.detail || raw.thumbText || raw.text || "").trim();

  if (raw.summary) {
    return String(raw.summary).trim();
  }
  if (kind === "comment_like") {
    return snippet ? `${actor} liked your comment: "${snippet}"` : `${actor} liked your comment`;
  }
  if (kind === "reply") {
    return snippet
      ? `${actor} replied to your comment: "${snippet}"`
      : `${actor} replied to your comment`;
  }
  if (kind === "comment") {
    return snippet ? `${actor} commented: "${snippet}"` : `${actor} commented on your video`;
  }
  if (kind === "like") {
    return `${actor} liked your ${openItem?.kind === "post" ? "post" : "video"}`;
  }
  return `${actor} interacted with your ${openItem?.kind === "post" ? "post" : "video"}`;
}

function openStealthMediaModal(openItem, onClose) {
  closeStealthOverlay();
  removeMediaModalById("vz-profile-video-modal");
  document
    .querySelectorAll(".vz-comments-backdrop.open")
    .forEach((el) => el.classList.remove("open"));
  clearCommentOverlayClasses();
  stopActiveVideos(document, { unload: true });

  const rawItem = openItem?.item || {};
  const notifKind = rawItem.kind || rawItem.type || openItem.kind || "video";
  const contextText = buildContextSummary(openItem);
  const iconGlyph = getNotificationIcon(notifKind);

  const overlay = document.createElement("div");
  overlay.id = "vz-stealth-media-modal";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.style.cssText =
    "position:fixed;inset:0;z-index:9999;background:#000;display:flex;flex-direction:column;justify-content:center;align-items:center;padding:0;gap:0;width:100vw;height:100dvh;overflow:hidden;";

  const header = document.createElement("div");
  header.style.cssText =
    "position:absolute;top:0;left:0;right:0;z-index:4;display:flex;align-items:center;justify-content:space-between;gap:12px;color:#fff;padding:14px 16px;background:linear-gradient(180deg,rgba(0,0,0,0.82) 0%,rgba(0,0,0,0.35) 70%,transparent 100%);";

  const titleWrap = document.createElement("div");
  titleWrap.style.cssText = "display:flex;align-items:center;gap:10px;min-width:0;";

  const iconBadge = document.createElement("div");
  iconBadge.textContent = iconGlyph;
  iconBadge.style.cssText =
    "width:38px;height:38px;border-radius:999px;background:rgba(255,255,255,0.14);border:1px solid rgba(255,255,255,0.22);display:flex;align-items:center;justify-content:center;font-size:17px;flex-shrink:0;";

  const textCol = document.createElement("div");
  textCol.style.cssText = "min-width:0;";

  const titleEl = document.createElement("div");
  titleEl.textContent = openItem.actor || "Video";
  titleEl.style.cssText =
    "font-size:15px;font-weight:800;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";

  const subEl = document.createElement("div");
  subEl.textContent = contextText;
  subEl.style.cssText =
    "font-size:12px;color:#e4e4e7;line-height:1.3;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;";

  textCol.append(titleEl, subEl);
  titleWrap.append(iconBadge, textCol);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.textContent = "✕";
  closeBtn.style.cssText =
    "width:40px;height:40px;border-radius:999px;border:1px solid rgba(255,255,255,0.25);background:rgba(24,24,28,0.85);color:#fff;font-size:18px;cursor:pointer;flex-shrink:0;";

  header.append(titleWrap, closeBtn);
  overlay.append(header);

  const loadingLayer = document.createElement("div");
  loadingLayer.style.cssText =
    "position:absolute;inset:0;z-index:2;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:#09090b;color:#e4e4e7;pointer-events:none;transition:opacity 180ms ease;";

  if (openItem.posterUrl) {
    const posterImg = document.createElement("img");
    posterImg.src = openItem.posterUrl;
    posterImg.alt = openItem.actor || "Video preview";
    posterImg.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0.45;";
    loadingLayer.append(posterImg);
  }

  const spinnerRow = document.createElement("div");
  spinnerRow.style.cssText =
    "position:relative;z-index:1;display:flex;align-items:center;gap:8px;padding:10px 14px;border-radius:999px;background:rgba(0,0,0,0.72);border:1px solid rgba(255,255,255,0.16);font-size:13px;font-weight:600;";
  spinnerRow.textContent = `${iconGlyph} Loading ${openItem.kind === "post" ? "post" : "video"}…`;
  loadingLayer.append(spinnerRow);
  overlay.append(loadingLayer);

  const hideLoadingLayer = () => {
    loadingLayer.style.opacity = "0";
    setTimeout(() => {
      if (loadingLayer.parentNode) loadingLayer.remove();
    }, 200);
  };

  if (openItem.videoUrl) {
    const video = document.createElement("video");
    video.preload = "auto";
    video.src = openItem.videoUrl;
    if (openItem.posterUrl) video.poster = openItem.posterUrl;
    video.controls = true;
    video.playsInline = true;
    video.autoplay = true;
    video.style.cssText =
      "position:relative;z-index:3;width:100vw;height:100dvh;max-height:none;border-radius:0;background:transparent;object-fit:cover;display:block;";

    video.addEventListener("loadeddata", hideLoadingLayer, { once: true });
    video.addEventListener("playing", hideLoadingLayer, { once: true });
    video.addEventListener("error", () => {
      hideLoadingLayer();
      if (openItem.posterUrl) {
        const img = document.createElement("img");
        img.src = openItem.posterUrl;
        img.alt = openItem.actor || "Media";
        img.style.cssText =
          "position:relative;z-index:3;width:100vw;height:100dvh;max-height:none;object-fit:cover;border-radius:0;background:#000;display:block;";
        video.replaceWith(img);
      } else {
        const msg = document.createElement("div");
        msg.textContent = "Video unavailable";
        msg.style.cssText =
          "position:relative;z-index:3;padding:24px;text-align:center;color:#a1a1aa;background:#000;border-radius:0;";
        video.replaceWith(msg);
      }
    });
    overlay.append(video);
    void video.play().catch(() => {});
  } else if (openItem.posterUrl) {
    hideLoadingLayer();
    const img = document.createElement("img");
    img.src = openItem.posterUrl;
    img.alt = openItem.actor || "Media";
    img.style.cssText =
      "position:relative;z-index:3;width:100vw;height:100dvh;max-height:none;object-fit:cover;border-radius:0;background:#000;display:block;";
    overlay.append(img);
  } else {
    spinnerRow.textContent = `${iconGlyph} ${contextText}`;
  }

  const finishClose = () => {
    closeStealthOverlay();
    if (typeof onClose === "function") onClose();
  };

  closeBtn.addEventListener("click", finishClose);
  overlay.addEventListener("click", (ev) => {
    if (ev.target === overlay) finishClose();
  });

  stealthOverlayEl = overlay;
  document.body.appendChild(overlay);
}

document.addEventListener("DOMContentLoaded", () => {
  try {
    document.body.classList.toggle("vezlivo-native", isNativeApp());
    document.body.classList.add("vz-purple-theme");
    clearCommentOverlayClasses();
    ensureMainNavVisible();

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

      const stealth = Boolean(extraCtx.stealth);
      const visualNavPage = stealth && stealthReturnPage ? stealthReturnPage : pageName;
      const previousPage = activePage;

      activePage = pageName;
      document.body.dataset.vzPage = pageName;
      homeSessionActive = pageName === "home" && isDocumentVisible();
      clearCommentOverlayClasses();
      setActiveNav(pageName, navButtons, visualNavPage);

      if (pageName !== "home") {
        if (previousPage === "home") {
          stopActiveVideos(viewContainer, { unload: true });
        }
        viewContainer.innerHTML = "";
      }

      const openItem = pageName === "profile" || pageName === "home" ? pendingOpenItem : null;
      if (openItem && pageName === "profile") {
        pendingOpenItem = null;
      }

      PAGES[pageName](viewContainer, {
        currentUser: readStoredSession() || window.vezlivoSession,
        openItem,
        ...extraCtx,
        onNavigate: (targetPage) => navigateTo(targetPage)
      });

      ensureMainNavVisible();

      if (pageName === "home" && isDocumentVisible()) {
        requestAnimationFrame(() => {
          if (seqAtStart === navigationSeq && activePage === "home" && isDocumentVisible()) {
            homeSessionActive = true;
            ensureMainNavVisible();
            window.dispatchEvent(new CustomEvent("vezlivo:page-shown", { detail: { page: "home" } }));
          }
        });
      }
    };

    const remountNonHomeOrInitialPage = () => {
      if (!viewContainer || activePage === "home") return;
      const seq = ++navigationSeq;
      renderPageNow(activePage, seq);
    };

    const navigateTo = async (page, { pushHistory = false, stealth = false, extraCtx = {} } = {}) => {
      if (!PAGES[page] || !viewContainer) return;

      if (GATED_PAGES.has(page) && !requireAuth("login")) {
        setActiveNav(activePage, navButtons, stealthReturnPage || activePage);
        return;
      }

      if (page === "admin") {
        const allowed = await isAuthorizedAdmin();
        if (!allowed) {
          setActiveNav(activePage, navButtons, stealthReturnPage || activePage);
          if (activePage !== "profile") {
            const seq = ++navigationSeq;
            renderPageNow("profile", seq);
          }
          return;
        }
      }

      if (!stealth) {
        closeStealthOverlay();
        removeMediaModalById("vz-profile-video-modal");
        clearCommentOverlayClasses();
        pendingOpenItem = null;
        stealthReturnPage = null;
      }
      if (page !== "public-profile") {
        publicProfileTarget = null;
      }

      if (pushHistory) {
        try {
          window.history.pushState(
            { vzPage: page, vzReturnTo: stealth ? stealthReturnPage : null },
            ""
          );
        } catch (_) {}
      }

      const seq = ++navigationSeq;
      renderPageNow(page, seq, { stealth, ...extraCtx });
    };

    const openPublicProfileFor = ({ uid = "", fallbackUser = null } = {}) => {
      const targetUid = String(uid || fallbackUser?.uid || "").trim();
      if (!targetUid) return;

      const session = readStoredSession() || window.vezlivoSession;
      const myUid = String(session?.uid || "").trim();
      if (myUid && myUid === targetUid) {
        void navigateTo("profile", { pushHistory: true });
        return;
      }

      const returnPage =
        activePage === "public-profile" ? publicProfileTarget?.returnPage || "home" : activePage;
      publicProfileTarget = { uid: targetUid, fallbackUser, returnPage };

      void navigateTo("public-profile", {
        pushHistory: true,
        extraCtx: {
          uid: targetUid,
          fallbackUser,
          onBack: () => {
            const backTo = publicProfileTarget?.returnPage || "home";
            publicProfileTarget = null;
            void navigateTo(backTo, { pushHistory: false });
          }
        }
      });
    };

    window.addEventListener("popstate", (event) => {
      if (stealthOverlayEl) {
        const returnTo = stealthReturnPage;
        closeStealthOverlay();
        if (returnTo && PAGES[returnTo]) {
          const seq = ++navigationSeq;
          renderPageNow(returnTo, seq, { stealth: false });
        }
        return;
      }
      const statePage = event?.state?.vzPage;
      if (statePage && PAGES[statePage]) {
        stealthReturnPage = null;
        if (statePage !== "public-profile") publicProfileTarget = null;
        void navigateTo(statePage, { pushHistory: false, stealth: false });
        return;
      }
      if (stealthReturnPage && PAGES[stealthReturnPage]) {
        const returnTo = stealthReturnPage;
        stealthReturnPage = null;
        const seq = ++navigationSeq;
        renderPageNow(returnTo, seq, { stealth: false });
      }
    });

    window.addEventListener("pageshow", () => {
      if (activePage === "home" && isDocumentVisible()) {
        homeSessionActive = true;
        ensureMainNavVisible();
        requestAnimationFrame(() => {
          if (activePage === "home" && isDocumentVisible()) {
            window.dispatchEvent(new CustomEvent("vezlivo:page-shown", { detail: { page: "home" } }));
          }
        });
      }
    });

    window.vezlivoNavigate = (page) => {
      void navigateTo(page);
    };

    window.vezlivoOpenPublicProfile = (uid, fallbackUser = null) => {
      openPublicProfileFor({ uid, fallbackUser });
    };

    window.addEventListener("vezlivo:navigate", (e) => {
      const targetPage = e?.detail?.page;
      if (targetPage) {
        void navigateTo(targetPage);
      }
    });

    window.addEventListener("vezlivo:open-public-profile", (e) => {
      const detail = e?.detail || {};
      openPublicProfileFor({
        uid: detail.uid || detail.actorUid || detail.user?.uid || "",
        fallbackUser: detail.fallbackUser || detail.user || null
      });
    });

    window.addEventListener("vezlivo:open-own-profile", () => {
      publicProfileTarget = null;
      void navigateTo("profile", { pushHistory: false });
    });

    window.addEventListener("vezlivo:close-public-profile", () => {
      const backTo = publicProfileTarget?.returnPage || "home";
      publicProfileTarget = null;
      void navigateTo(backTo, { pushHistory: false });
    });

    window.addEventListener("vezlivo:open-item", (e) => {
      const detail = e?.detail || {};
      const item = detail.item || {};
      const itemId = String(detail.id || item.itemId || "").trim();
      const videoUrl = String(detail.videoUrl || item.videoUrl || "").trim();
      const posterUrl = String(item.posterUrl || "").trim();
      const actor = String(item.actor || "").trim();
      const kind = String(detail.kind || item.itemKind || "video").toLowerCase();
      const sourcePage = String(detail.sourcePage || "").trim();

      if (sourcePage === "activity" && activePage !== "activity") {
        return;
      }

      const openKey = `${itemId}|${videoUrl}`;
      const now = Date.now();
      if (openKey && openKey === lastOpenedItemKey && now - lastOpenedAt < 600) {
        return;
      }
      lastOpenedItemKey = openKey;
      lastOpenedAt = now;

      const fromActivity = activePage === "activity";

      pendingOpenItem = {
        id: itemId,
        kind,
        videoUrl,
        posterUrl,
        actor,
        item,
        fromActivity
      };

      if (fromActivity) {
        stealthReturnPage = "activity";
        setActiveNav("activity", navButtons, "activity");
        openStealthMediaModal(pendingOpenItem, () => {
          pendingOpenItem = null;
          if (activePage !== "activity") {
            const seq = ++navigationSeq;
            renderPageNow("activity", seq, { stealth: false });
          } else {
            setActiveNav("activity", navButtons, "activity");
          }
        });
        return;
      }

      if (typeof window.vezlivoOpenItem === "function") {
        closeStealthOverlay();
        stopActiveVideos(document, { unload: true });
        window.vezlivoOpenItem(pendingOpenItem);
        return;
      }

      stealthReturnPage = null;
      void navigateTo("profile", { pushHistory: false, stealth: false });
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
      const nextUid = String(
        detail.user?.uid || detail.session?.uid || detail.profile?.uid || ""
      ).trim();
      const previousUid = lastHydratedUid;
      const accountSwitched = Boolean(previousUid && nextUid && nextUid !== previousUid);
      if (nextUid) lastHydratedUid = nextUid;

      if (activePage === "public-profile") {
        return;
      }

      if (activePage === "home" && (hydratingAccount || isCommentsSheetOpen())) {
        return;
      }
      const hasRenderedFeedItems = Boolean(
        viewContainer.querySelector("#home-feed-list .reel-card, #home-feed-list .post-card")
      );
      if (activePage === "home" && !accountSwitched && hasRenderedFeedItems) {
        return;
      }

      const seq = ++navigationSeq;
      if (activePage !== "home") {
        viewContainer.innerHTML = "";
      } else if (accountSwitched) {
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
      lastHydratedUid = "";
      publicProfileTarget = null;
      window.vezlivoAuth?.close?.();
      closeStealthOverlay();
      removeMediaModalById("vz-profile-video-modal");
      clearCommentOverlayClasses();
      stealthReturnPage = null;
      if (!viewContainer) return;
      const seq = ++navigationSeq;
      stopActiveVideos(viewContainer, { unload: true });
      viewContainer.innerHTML = "";
      renderPageNow("home", seq);
    });

    window.addEventListener("vezlivo:create-closed", () => {
      clearCommentOverlayClasses();
      ensureMainNavVisible();
      if (activePage === "create") {
        activePage = "home";
        document.body.dataset.vzPage = "home";
        setActiveNav("home", navButtons);
      }
      if (activePage === "home" && isDocumentVisible()) {
        homeSessionActive = true;
        window.dispatchEvent(new CustomEvent("vezlivo:page-shown", { detail: { page: "home" } }));
      }
    });

    document.addEventListener(
      "click",
      (e) => {
        const target = e.target instanceof Element ? e.target : null;
        if (!target) return;
        if (
          target.closest(
            "#vz-profile-onboarding, #vz-login-screen, [role='dialog'], .vz-comments-backdrop, .vz-comments-sheet"
          )
        ) {
          return;
        }
        const reactionEl = target.closest(
          "[data-action='like'], [data-action='favorite'], [data-action='comment'], [data-action='react'], .like-btn, .favorite-btn, .comment-btn, .react-btn"
        );
        if (reactionEl && !isSignedIn()) {
          e.preventDefault();
          e.stopImmediatePropagation();
          requireAuth("register");
          return;
        }
        const publicProfileEl = target.closest(
          "[data-open-public-profile], [data-author-uid]"
        );
        if (publicProfileEl && !publicProfileEl.closest("[data-open-notif-media]")) {
          const uid = String(
            publicProfileEl.getAttribute("data-open-public-profile") ||
              publicProfileEl.getAttribute("data-author-uid") ||
              ""
          ).trim();
          if (uid) {
            e.preventDefault();
            e.stopPropagation();
            openPublicProfileFor({
              uid,
              fallbackUser: {
                uid,
                name: publicProfileEl.getAttribute("data-author-name") || "",
                handle: publicProfileEl.getAttribute("data-author-handle") || "",
                avatarUrl: publicProfileEl.getAttribute("data-author-avatar") || ""
              }
            });
          }
        }
      },
      true
    );

    document.addEventListener("visibilitychange", () => {
      if (!isDocumentVisible()) {
        homeSessionActive = false;
        silenceAllDocumentMedia({ unload: false });
      } else if (activePage === "home") {
        homeSessionActive = true;
        ensureMainNavVisible();
        window.dispatchEvent(new CustomEvent("vezlivo:page-shown", { detail: { page: "home" } }));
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
        closeStealthOverlay();
        removeMediaModalById("vz-profile-video-modal");
        clearCommentOverlayClasses();
        publicProfileTarget = null;
        stealthReturnPage = null;
        activePage = "create";
        document.body.dataset.vzPage = "create";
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
