// Put your live gateway URL here whenever it changes (e.g. "https://your-gateway-domain.com")
const LIVE_GATEWAY_URL = "https://vezlivo-architecture.vezlivo-api.workers.dev";
const GATEWAY_STORAGE_KEY = "vezlivo_gateway_url";
const OFFLINE_QUOTA_KEY = "vezlivo_offline_watch_quota_v1";

const STAGE_INITIAL_LIMIT = 7;
const STAGE_FIRST_REFRESH_LIMIT = 3;

let lastConnectivityCheck = { checkedAt: 0, online: true };

function normalizeUrl(raw) {
  return String(raw || "").trim().replace(/\/+$/, "");
}

function normalizeMediaKey(keyOrUrl) {
  const raw = String(keyOrUrl || "").trim();
  if (!raw) return "";
  if (raw.startsWith("blob:") || raw.startsWith("data:")) {
    return raw;
  }

  let pathOnly = raw;
  if (/^https?:\/\//i.test(raw)) {
    try {
      pathOnly = new URL(raw).pathname || "";
    } catch {
      pathOnly = raw;
    }
  }

  return pathOnly
    .replace(/^\/+/, "")
    .replace(/^media\//i, "")
    .replace(/^uploads?\//i, "")
    .replace(/^\/+/, "");
}

export function isNativeApp() {
  return Boolean(
    typeof window !== "undefined" &&
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === "function" &&
      window.Capacitor.isNativePlatform()
  );
}

export function setGatewayUrl(url) {
  try {
    const clean = normalizeUrl(url);
    if (!clean) {
      localStorage.removeItem(GATEWAY_STORAGE_KEY);
      return "";
    }
    localStorage.setItem(GATEWAY_STORAGE_KEY, clean);
    return clean;
  } catch {
    return normalizeUrl(url);
  }
}

export function getGatewayUrl(port = 3000) {
  if (typeof window !== "undefined") {
    const globalOverride = normalizeUrl(window.__VEZLIVO_GATEWAY_URL__);
    if (globalOverride) {
      return globalOverride;
    }

    try {
      const storedOverride = normalizeUrl(localStorage.getItem(GATEWAY_STORAGE_KEY));
      if (storedOverride) {
        return storedOverride;
      }
    } catch {
      // Ignore storage access errors
    }
  }

  const liveUrl = normalizeUrl(LIVE_GATEWAY_URL);
  if (liveUrl) {
    return liveUrl;
  }

  if (typeof window === "undefined") {
    return `http://localhost:${port}`;
  }

  const protocol = window.location.protocol === "https:" ? "https:" : "http:";
  const hostname = window.location.hostname || "localhost";
  return `${protocol}//${hostname}:${port}`;
}

export function getMediaUrl(keyOrUrl, port = 3000) {
  const normalized = normalizeMediaKey(keyOrUrl);
  if (!normalized) return "";
  if (normalized.startsWith("blob:") || normalized.startsWith("data:")) {
    return normalized;
  }
  const encodedKey = normalized
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return `${getGatewayUrl(port)}/media/${encodedKey}`;
}

export function getUploadUrl(keyOrName, port = 3000) {
  const normalized = normalizeMediaKey(keyOrName);
  if (!normalized) return "";
  const encodedKey = normalized
    .split("/")
    .filter(Boolean)
    .map(encodeURIComponent)
    .join("/");
  return `${getGatewayUrl(port)}/upload/${encodedKey}`;
}

export function safeReadJson(key, fallback = null) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function safeWriteJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function fetchWithTimeout(url, options = {}, timeoutMs = 3500) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  return fetch(url, {
    ...options,
    signal: controller ? controller.signal : options.signal
  }).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

export async function checkGatewayReachable({ force = false, timeoutMs = 2500 } = {}) {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    lastConnectivityCheck = { checkedAt: Date.now(), online: false };
    return false;
  }

  const now = Date.now();
  if (!force && now - lastConnectivityCheck.checkedAt < 4000) {
    return lastConnectivityCheck.online;
  }

  try {
    const res = await fetchWithTimeout(`${getGatewayUrl(3000)}/health`, { cache: "no-store" }, timeoutMs);
    const ok = Boolean(res && res.ok);
    lastConnectivityCheck = { checkedAt: Date.now(), online: ok };
    if (ok) {
      resetOfflineQuotaOnOnline();
    }
    return ok;
  } catch {
    lastConnectivityCheck = { checkedAt: Date.now(), online: false };
    return false;
  }
}

function defaultOfflineQuotaState() {
  return {
    reopenCount: 0, // 0 => 7 videos, 1 => 3 videos, >=2 => watched-only
    sessionWatchedIds: [],
    allWatchedIds: [],
    hitLimitInSession: false,
    updatedAt: Date.now()
  };
}

export function getOfflineWatchState() {
  const stored = safeReadJson(OFFLINE_QUOTA_KEY, null);
  if (!stored || typeof stored !== "object") {
    return defaultOfflineQuotaState();
  }
  return {
    reopenCount: Math.max(0, Number(stored.reopenCount || 0)),
    sessionWatchedIds: Array.isArray(stored.sessionWatchedIds) ? stored.sessionWatchedIds.map(String) : [],
    allWatchedIds: Array.isArray(stored.allWatchedIds) ? stored.allWatchedIds.map(String) : [],
    hitLimitInSession: Boolean(stored.hitLimitInSession),
    updatedAt: Number(stored.updatedAt || Date.now())
  };
}

function saveOfflineWatchState(nextState) {
  safeWriteJson(OFFLINE_QUOTA_KEY, {
    ...nextState,
    updatedAt: Date.now()
  });
}

export function getOfflineVideoLimit(state = getOfflineWatchState()) {
  if (state.reopenCount === 0) return STAGE_INITIAL_LIMIT;
  if (state.reopenCount === 1) return STAGE_FIRST_REFRESH_LIMIT;
  return 0; // Stage 2+: only previously watched videos are allowed
}

// Call once on app boot when offline so refresh/reopen escalates 7 -> 3 -> watched-only
export function registerOfflineAppBoot() {
  const state = getOfflineWatchState();
  const nextReopen = state.hitLimitInSession || state.sessionWatchedIds.length > 0
    ? Math.min(2, state.reopenCount + 1)
    : state.reopenCount;

  const nextState = {
    ...state,
    reopenCount: nextReopen,
    sessionWatchedIds: [],
    hitLimitInSession: false
  };
  saveOfflineWatchState(nextState);
  return nextState;
}

// Returns { allowed: boolean, reason: string, state }
export function recordOfflineVideoWatch(videoId) {
  const idStr = String(videoId ?? "").trim();
  const state = getOfflineWatchState();
  const allWatchedSet = new Set(state.allWatchedIds);
  const sessionSet = new Set(state.sessionWatchedIds);

  // Stage 2+ (3rd open while offline): only previously watched videos are allowed
  if (state.reopenCount >= 2) {
    const wasWatchedBefore = idStr && allWatchedSet.has(idStr);
    if (!wasWatchedBefore) {
      const lockedState = { ...state, hitLimitInSession: true };
      saveOfflineWatchState(lockedState);
      return { allowed: false, reason: "watched_only_mode", state: lockedState };
    }
    return { allowed: true, reason: "previously_watched", state };
  }

  const limit = getOfflineVideoLimit(state);

  if (idStr && sessionSet.has(idStr)) {
    return { allowed: true, reason: "already_counted_in_session", state };
  }

  if (sessionSet.size >= limit) {
    const lockedState = { ...state, hitLimitInSession: true };
    saveOfflineWatchState(lockedState);
    return {
      allowed: false,
      reason: state.reopenCount === 0 ? "initial_7_limit_reached" : "refresh_3_limit_reached",
      state: lockedState
    };
  }

  if (idStr) {
    sessionSet.add(idStr);
    allWatchedSet.add(idStr);
  }

  const updated = {
    ...state,
    sessionWatchedIds: Array.from(sessionSet),
    allWatchedIds: Array.from(allWatchedSet),
    hitLimitInSession: sessionSet.size >= limit
  };
  saveOfflineWatchState(updated);
  return { allowed: true, reason: "within_offline_quota", state: updated };
}

export function resetOfflineQuotaOnOnline() {
  const state = getOfflineWatchState();
  if (state.reopenCount === 0 && !state.hitLimitInSession && state.sessionWatchedIds.length === 0) {
    return state;
  }
  const reset = {
    ...state,
    reopenCount: 0,
    sessionWatchedIds: [],
    hitLimitInSession: false
  };
  saveOfflineWatchState(reset);
  return reset;
}