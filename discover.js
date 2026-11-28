import { getInitials, requireUserAccess } from "./auth.js";
import { getGatewayUrl, safeReadJson, safeWriteJson } from "./platform.js";

const GATEWAY_URL = getGatewayUrl(3000);
const POSTS_KEY = "vezlivo_home_posts";

const FEATURED_TOPICS = [
  { tag: "#Vezlivo", label: "Sovereign Tech" },
  { tag: "#Creators", label: "Independent Voices" },
  { tag: "#LocalFirst", label: "Self-Hosted Build" },
  { tag: "#Nigeria", label: "Community Pulse" }
];

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderBookmarkIcon(active) {
  return active
    ? `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>`
    : `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path></svg>`;
}

export function mountDiscover(container) {
  if (!container) return;

  const parsedPosts = safeReadJson(POSTS_KEY, []);
  let savedPosts = Array.isArray(parsedPosts) ? parsedPosts : [];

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

  const input = container.querySelector("#discover-search-input");
  const searchBtn = container.querySelector("#discover-search-btn");
  const resultsEl = container.querySelector("#discover-results");

  function renderResults(items, query) {
    if (!resultsEl) return;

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
        const isFav = Boolean(post.favorited);
        const favCount = Number(post.favorites ?? (isFav ? 1 : 0));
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
          <p class="post-body">${escapeHtml(post.text || "")}</p>
          <div class="post-stats">
            <span>${Number(post.likes || 0)} Likes</span>
            <span>${Number(post.comments || 0)} Comments</span>
            <span>${favCount} Favorites</span>
          </div>
        </article>
      `;
      })
      .join("");

    resultsEl.querySelectorAll(".favorite-btn").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const activeUser = await requireUserAccess();
        if (!activeUser) return;

        btn.classList.remove("fav-cycling");
        void btn.offsetWidth;
        btn.classList.add("fav-cycling");

        const postId = String(btn.getAttribute("data-id") || "");
        savedPosts = savedPosts.map((item) => {
          if (String(item.id) !== postId) return item;
          const nextFav = !Boolean(item.favorited);
          const currentFavs = Number(item.favorites ?? (item.favorited ? 1 : 0));
          return {
            ...item,
            favorited: nextFav,
            favorites: Math.max(0, currentFavs + (nextFav ? 1 : -1))
          };
        });

        safeWriteJson(POSTS_KEY, savedPosts);
        setTimeout(() => runSearch(input.value), 650);
      });
    });
  }

  async function runSearch(queryText = "") {
    const q = queryText.trim().toLowerCase();

    const localMatches = !q
      ? savedPosts
      : savedPosts.filter(
          (p) =>
            String(p.text || "").toLowerCase().includes(q) ||
            String(p.author || "").toLowerCase().includes(q) ||
            String(p.handle || "").toLowerCase().includes(q)
        );

    renderResults(localMatches, q);

    if (q) {
      try {
        await fetch(`${GATEWAY_URL}/search?q=${encodeURIComponent(q)}`);
      } catch (_) {}
    }
  }

  searchBtn.addEventListener("click", () => runSearch(input.value));

  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      runSearch(input.value);
    }
  });

  container.querySelectorAll(".topic-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const tag = chip.getAttribute("data-query") || "";
      input.value = tag;
      runSearch(tag);
    });
  });

  runSearch("");
}