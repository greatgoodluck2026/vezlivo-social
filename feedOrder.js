const SEED_KEY = "vezlivo_feed_seed";
const LAST_TOP_KEY = "vezlivo_last_top_video";

export function getOrCreateRefreshSeed(uid = "anon", forceNew = false) {
  const scope = `${String(uid || "anon").trim() || "anon"}`;
  const storageKey = `${SEED_KEY}:${scope}`;

  if (!forceNew) {
    const existing = window.sessionStorage?.getItem(storageKey);
    if (existing) return existing;
  }

  const nextSeed = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  window.sessionStorage?.setItem(storageKey, nextSeed);
  return nextSeed;
}

// Deterministic hash so pagination (offset/limit) stays consistent within one refresh
function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function orderVideosForSession(videos, { uid = "anon", refreshSeed = "" } = {}) {
  if (!Array.isArray(videos) || videos.length <= 1) return videos || [];

  const seedStr = `${uid}:${refreshSeed || getOrCreateRefreshSeed(uid)}`;
  const scored = videos.map((video, idx) => {
    const id = String(video?.id || video?.key || idx);
    return { video, score: hashSeed(`${seedStr}:${id}`) };
  });

  scored.sort((a, b) => a.score - b.score);
  const ordered = scored.map((entry) => entry.video);

  // Rotate once if the same video was at index 0 on the previous load
  const lastTopId = window.sessionStorage?.getItem(`${LAST_TOP_KEY}:${uid}`);
  const currentTopId = String(ordered[0]?.id || ordered[0]?.key || "");
  if (lastTopId && currentTopId === lastTopId && ordered.length > 1) {
    ordered.push(ordered.shift());
  }

  const newTopId = String(ordered[0]?.id || ordered[0]?.key || "");
  if (newTopId) {
    window.sessionStorage?.setItem(`${LAST_TOP_KEY}:${uid}`, newTopId);
  }

  return ordered;
}

// Call this right after switching accounts or signing in as another user
export function switchAccountAndHardRefresh(nextUid = "anon") {
  try {
    // Clear previous session caches so no comment/like state leaks
    for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
      const k = window.sessionStorage.key(i);
      if (k && (k.startsWith("vezlivo:") || k.startsWith("vezlivo_"))) {
        window.sessionStorage.removeItem(k);
      }
    }
    const freshSeed = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    window.sessionStorage.setItem(`${SEED_KEY}:${nextUid}`, freshSeed);
  } catch (_) {
    // Ignore storage quota/privacy errors
  }

  const url = new URL(window.location.href);
  url.searchParams.set("r", String(Date.now()));
  window.location.replace(url.toString());
}
