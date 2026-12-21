import { isItemFavoritedByUser, toggleItemFavorite } from "./favorites.js";
import { stopAllHomeVideos } from "./home.js";
import { stopAllReelPlayback } from "./playback.js";

const FEATURED_TOPICS = [
  { tag: "#Vezlivo", label: "Sovereign Tech" },
  { tag: "#Creators", label: "Independent Voices" },
  { tag: "#LocalFirst", label: "Self-Hosted Build" },
  { tag: "#Nigeria", label: "Community Pulse" }
];

let sessionDiscoverPosts = [];

export function setDiscoverPosts(posts) {
  sessionDiscoverPosts = Array.isArray(posts) ? [...posts] : [];
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getInitials(name) {
  const parts = String(name || "Member").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "M";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function renderBookmarkIcon(active) {
  return active
    ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>`
    : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>`;
}

function mergePostsById(localList, remoteList) {
  const map = new Map();
  for (const post of Array.isArray(remoteList) ? remoteList : []) {
    if (post && post.id != null) {
      map.set(String(post.id), post);
    }
  }
  for (const post of Array.isArray(localList) ? localList : []) {
    if (!post || post.id == null) continue;
    const existing = map.get(String(post.id));
    map.set(String(post.id), existing ? { ...post, ...existing } : post);
  }
  return Array.from(map.values()).sort((a, b) => Number(b.id || 0) - Number(a.id || 0));
}

export function mountDiscover(container, ctx = {}) {
  if (!container) return;

  try {
    stopAllHomeVideos();
  } catch (_) {}
  try {
    stopAllReelPlayback("video.reel-video-el", { unload: true });
  } catch (_) {}

  let savedPosts = Array.isArray(ctx?.posts) ? [...ctx.posts] : [...sessionDiscoverPosts];
  let activeUser = ctx?.currentUser || null;

  container.innerHTML = `
    <section class="composer-card">
      <div class="section-label">Discover & Search</div>
      <div class="search-row">
        <input
          id="discover-search-input"
          type="text"
          placeholder="Search posts, creators, or topics..."
        />
        <button id="discover-search-btn" class="primary-btn">Search</button>
      </div>

      <div class="topic-pills">
        ${FEATURED_TOPICS.map(
          (item) => `<button type="button" class="chip topic-chip" data-query="${escapeHtml(item.tag)}">${escapeHtml(item.tag)}</button>`
        ).join("")}
      </div>
    </section>

    <section id="discover-results" class="feed-list"></section>
  `;

  const input = /** @type {HTMLInputElement | null} */ (container.querySelector("#discover-search-input"));
  const searchBtn = /** @type {HTMLButtonElement | null} */ (container.querySelector("#discover-search-btn"));
  const resultsEl = /** @type {HTMLElement | null} */ (container.querySelector("#discover-results"));

  function filterLocalPosts(queryText = "") {
    const q = queryText.trim().toLowerCase();
    if (!q) return savedPosts;
    return savedPosts.filter(
      (p) =>
        String(p.text || "").toLowerCase().includes(q) ||
        String(p.caption || "").toLowerCase().includes(q) ||
        String(p.author || "").toLowerCase().includes(q) ||
        String(p.handle || "").toLowerCase().includes(q)
    );
  }

  function renderResults(items, query) {
    if (!resultsEl || !container.isConnected) return;

    if (!items.length) {
      resultsEl.innerHTML = `
        <div class="empty-state">
          No results found${query ? ` for "${escapeHtml(query)}"` : " yet"}. Try creating a post on Home or tapping a topic tag.
        </div>
      `;
      return;
    }

    resultsEl.innerHTML = items
      .map((post) => {
        const isFav = isItemFavoritedByUser(post, activeUser);
        const favCount = Number(post.favorites ?? (isFav ? 1 : 0));
        const bodyText = String(post.text || post.caption || "");
        return `
        <article class="post-card" data-post-id="${escapeHtml(post.id)}">
          <div class="post-header">
            <div class="post-user">
              <div class="avatar-circle">${escapeHtml(getInitials(post.author || "Pius Great Goodluck"))}</div>
              <div>
                <div class="post-author">${escapeHtml(post.author || "Pius Great Goodluck")} <span class="verified-badge">✓</span></div>
                <div class="post-meta">${escapeHtml(post.handle || "@pius")} • ${escapeHtml(post.time || "Just now")}</div>
              </div>
            </div>
            <button
              type="button"
              class="action-btn favorite-btn ${isFav ? "favorited" : ""}"
              data-id="${escapeHtml(post.id)}"
              aria-pressed="${String(isFav)}"
              aria-label="Favorite"
            >
              ${renderBookmarkIcon(isFav)}
              <span>${favCount}</span>
            </button>
          </div>
          <p class="post-body">${escapeHtml(bodyText)}</p>
          <div class="post-stats">
            <span>${Number(post.likes || 0)} Likes</span>
            <span>${Array.isArray(post.commentsList) ? post.commentsList.length : Number(post.comments || 0)} Comments</span>
            <span>${favCount} Favorites</span>
          </div>
        </article>
      `;
      })
      .join("");

    resultsEl.querySelectorAll(".favorite-btn").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        if (!container.isConnected) return;

        btn.classList.remove("fav-cycling");
        void /** @type {HTMLElement} */ (btn).offsetWidth;
        btn.classList.add("fav-cycling");

        const postId = String(btn.getAttribute("data-id") || "");
        const nextPosts = [];
        for (const item of savedPosts) {
          if (String(item.id) !== postId) {
            nextPosts.push(item);
            continue;
          }
          const res = await toggleItemFavorite(item, { user: activeUser, requireAuth: false });
          activeUser = res.user || activeUser;
          nextPosts.push(res.item);
        }
        savedPosts = nextPosts;
        sessionDiscoverPosts = [...savedPosts];

        setTimeout(() => {
          if (container.isConnected) {
            runSearch(input?.value || "");
          }
        }, 350);
      });
    });
  }

  function runSearch(queryText = "") {
    const q = queryText.trim().toLowerCase();
    renderResults(filterLocalPosts(q), q);
  }

  const onAccountHydrated = (event) => {
    if (!container.isConnected) {
      window.removeEventListener("vezlivo:account-hydrated", onAccountHydrated);
      return;
    }
    const detail = event?.detail || {};
    if (detail.user) activeUser = detail.user;
    if (Array.isArray(detail.posts) && detail.posts.length) {
      savedPosts = mergePostsById(savedPosts, detail.posts);
      sessionDiscoverPosts = [...savedPosts];
    }
    renderResults(filterLocalPosts(input?.value || ""), (input?.value || "").trim().toLowerCase());
  };
  window.addEventListener("vezlivo:account-hydrated", onAccountHydrated);

  searchBtn?.addEventListener("click", () => runSearch(input?.value || ""));

  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runSearch(input.value);
    }
  });

  container.querySelectorAll(".topic-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const tag = chip.getAttribute("data-query") || "";
      if (input) input.value = tag;
      runSearch(tag);
    });
  });

  runSearch("");
}
