import { runSplash } from "./splash.js";
import { mountHome, stopAllHomeVideos } from "./home.js";
import { mountDiscover } from "./discover.js";
import { mountProfile } from "./profile.js";
import { isLoggedIn, requireUserAccess } from "./auth.js";
import { openCreateModal } from "./create.js";
import { getGatewayUrl, safeReadJson, isNativeApp } from "./platform.js";

const GATEWAY_URL = getGatewayUrl(3000);
const POSTS_KEY = "vezlivo_home_posts";
const VIDEOS_KEY = "vezlivo_short_videos";

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderActivityBookmarkIcon() {
  return `<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style="vertical-align:-2px;margin-right:4px;"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>`;
}

function stopActiveVideos(rootEl) {
  stopAllHomeVideos();
  const scope = rootEl || document;
  scope.querySelectorAll("video").forEach((vid) => {
    try {
      vid.pause();
      vid.muted = true;
    } catch (_) {}
  });
}

function mountActivity(container) {
  if (!container) return;

  const posts = safeReadJson(POSTS_KEY, []);
  const clips = safeReadJson(VIDEOS_KEY, []);

  const items = [];

  for (const clip of Array.isArray(clips) ? clips : []) {
    const label = clip.caption || clip.text || "Reel";
    const comments = Array.isArray(clip.commentsList) ? clip.commentsList : [];
    for (const c of comments) {
      items.push({
        id: `vc-${clip.id}-${c.text}`,
        title: `${c.author || "Member"} commented on "${label}"`,
        detail: c.text || "",
        time: clip.time || "Recent"
      });
    }
    if (clip.liked) {
      items.push({
        id: `vl-${clip.id}`,
        title: `You liked "${label}"`,
        detail: clip.author ? `Creator: ${clip.author}` : "Clip",
        time: clip.time || "Recent"
      });
    }
    if (clip.favorited) {
      items.push({
        id: `vf-${clip.id}`,
        title: `Favorited "${label}"`,
        detail: clip.author ? `Creator: ${clip.author}` : "Clip",
        time: clip.time || "Recent",
        isFavorite: true
      });
    }
    if (Number(clip.shares || 0) > 0) {
      items.push({
        id: `vs-${clip.id}`,
        title: `Shared "${label}" (${Number(clip.shares)} times)`,
        detail: clip.author ? `Creator: ${clip.author}` : "Clip",
        time: clip.time || "Recent"
      });
    }
  }

  for (const post of Array.isArray(posts) ? posts : []) {
    const label = String(post.text || "Post").slice(0, 48);
    const comments = Array.isArray(post.commentsList) ? post.commentsList : [];
    for (const c of comments) {
      items.push({
        id: `pc-${post.id}-${c.text}`,
        title: `${c.author || "Member"} commented on "${label}"`,
        detail: c.text || "",
        time: post.time || "Recent"
      });
    }
    if (post.liked) {
      items.push({
        id: `pl-${post.id}`,
        title: `You liked "${label}"`,
        detail: post.author ? `Author: ${post.author}` : "Post",
        time: post.time || "Recent"
      });
    }
    if (post.favorited) {
      items.push({
        id: `pf-${post.id}`,
        title: `Favorited "${label}"`,
        detail: post.author ? `Author: ${post.author}` : "Post",
        time: post.time || "Recent",
        isFavorite: true
      });
    }
  }

  container.innerHTML = `
    <div class="section-label">Activity</div>
    <div class="feed-list">
      ${
        items.length
          ? items
              .map(
                (entry) => `
              <article class="post-card ${entry.isFavorite ? "favorite-btn favorited" : ""}" data-activity-id="${escapeHtml(entry.id)}">
                <div class="post-header">
                  <div class="post-author">${entry.isFavorite ? renderActivityBookmarkIcon() : ""}${escapeHtml(entry.title)}</div>
                  <div class="post-meta">${escapeHtml(entry.time)}</div>
                </div>
                ${entry.detail ? `<p class="post-body">${escapeHtml(entry.detail)}</p>` : ""}
              </article>
            `
              )
              .join("")
          : `<div class="empty-state">No recent activity yet. Likes, comments, favorites, and shares on Home will show up here.</div>`
      }
    </div>
  `;
}

const PAGES = {
  home: mountHome,
  discover: mountDiscover,
  activity: mountActivity,
  profile: mountProfile
};

async function checkGateway() {
  const statusEl = document.getElementById("gateway-status");
  if (!statusEl) return;

  try {
    const res = await fetch(`${GATEWAY_URL}/database`);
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
    b.classList.toggle("active", b.getAttribute("data-page") === pageName);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  document.body.classList.toggle("vezlivo-native", isNativeApp());
  runSplash(2000);

  const viewContainer = document.getElementById("app-view");
  const navButtons = document.querySelectorAll("#main-nav .nav-btn");
  const createNavBtn = document.getElementById("nav-create-btn");

  const navigateTo = async (page) => {
    if (!PAGES[page] || !viewContainer) return;

    if (page !== "home") {
      stopActiveVideos(viewContainer);
    }

    if (page === "profile" && !isLoggedIn()) {
      const user = await requireUserAccess();
      if (!user) {
        setActiveNav("home", navButtons);
        mountHome(viewContainer);
        return;
      }
    }

    setActiveNav(page, navButtons);
    PAGES[page](viewContainer, {
      onNavigate: (targetPage) => navigateTo(targetPage)
    });
  };

  navButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      const page = btn.getAttribute("data-page");
      if (page) navigateTo(page);
    });
  });

  if (createNavBtn) {
    createNavBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      stopActiveVideos(viewContainer);
      if (typeof window.openVezlivoCreateModal === "function") {
        window.openVezlivoCreateModal();
      } else {
        openCreateModal({
          onCreated: () => {
            const activePageBtn = document.querySelector("#main-nav .nav-btn.active");
            const activePage = activePageBtn?.getAttribute("data-page") || "home";
            if (PAGES[activePage] && viewContainer) {
              PAGES[activePage](viewContainer, {
                onNavigate: (targetPage) => navigateTo(targetPage)
              });
            }
          }
        });
      }
    });
  }

  setActiveNav("home", navButtons);
  mountHome(viewContainer);
  checkGateway();
});