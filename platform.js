export const BACKEND_API_URL = "https://vezlive-backend.vezlivo-api.workers.dev";

const SESSION_STORAGE_KEYS = [
  "vezlivo_session_v1",
  "vezlivo_user",
  "vezlivo_session",
  "vezlivo_auth_user",
  "vz_user",
  "vz_session_user"
];

const EXTRA_AUTH_KEYS = ["vezlivo_auth", "vezlivo_auth_user", "vz_auth_token"];
const LOGGED_OUT_FLAG_KEY = "vezlivo_logged_out_v1";
const AVATAR_VAULT_KEY = "vezlivo_avatar_vault_v1";
const VIDEOS_CACHE_TTL_MS = 30000;
const videosCache = new Map();

function isExplicitlyLoggedOut() {
  if (typeof window === "undefined") return false;
  try {
    return sessionStorage.getItem(LOGGED_OUT_FLAG_KEY) === "1";
  } catch (_) {
    return false;
  }
}

function setExplicitLoggedOutFlag(loggedOut) {
  if (typeof window === "undefined") return;
  try {
    if (loggedOut) {
      sessionStorage.setItem(LOGGED_OUT_FLAG_KEY, "1");
    } else {
      sessionStorage.removeItem(LOGGED_OUT_FLAG_KEY);
    }
  } catch (_) {}
}

export function isNativeApp() {
  return Boolean(
    typeof window !== "undefined" &&
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === "function" &&
      window.Capacitor.isNativePlatform()
  );
}

export function normalizeUrl(raw) {
  return String(raw || "").trim().replace(/\/+$/, "");
}

export function appendCacheBuster(url, version = Date.now()) {
  const clean = String(url || "").trim();
  if (!clean) return "";
  if (clean.startsWith("data:") || clean.startsWith("blob:")) return clean;
  try {
    const parsed = new URL(clean);
    parsed.searchParams.set("v", String(version));
    return parsed.toString();
  } catch {
    const sep = clean.includes("?") ? "&" : "?";
    return `${clean}${sep}v=${encodeURIComponent(String(version))}`;
  }
}

export function invalidateVideosCache() {
  videosCache.clear();
}

function readAvatarVault() {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(AVATAR_VAULT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (_) {
    return {};
  }
}

function vaultKeysForIdentity({ uid = "", email = "", handle = "" } = {}) {
  const keys = [];
  const cleanUid = String(uid || "").trim();
  const cleanEmail = String(email || "").trim().toLowerCase();
  const cleanHandle = String(handle || "").trim().toLowerCase();
  if (cleanUid) keys.push(`uid:${cleanUid}`);
  if (cleanEmail) keys.push(`email:${cleanEmail}`);
  if (cleanHandle) {
    keys.push(`handle:${cleanHandle.startsWith("@") ? cleanHandle : `@${cleanHandle}`}`);
  }
  return keys;
}

export function readVaultedAvatar(identity = {}) {
  const vault = readAvatarVault();
  for (const k of vaultKeysForIdentity(identity)) {
    const entry = vault[k];
    if (entry && (entry.avatarUrl || entry.avatarKey)) {
      return {
        avatarUrl: String(entry.avatarUrl || "").trim(),
        avatarKey: String(entry.avatarKey || "").trim(),
        avatarUpdatedAt: entry.avatarUpdatedAt || ""
      };
    }
  }
  return { avatarUrl: "", avatarKey: "", avatarUpdatedAt: "" };
}

export function saveVaultedAvatar(
  identity = {},
  { avatarUrl = "", avatarKey = "", avatarUpdatedAt = "" } = {}
) {
  if (typeof window === "undefined") return;
  const cleanUrl = String(avatarUrl || "").trim();
  const cleanKey = String(avatarKey || "").trim();
  if (!cleanUrl && !cleanKey) return;

  const keys = vaultKeysForIdentity(identity);
  if (!keys.length) return;

  const vault = readAvatarVault();
  const existing = readVaultedAvatar(identity);
  const record = {
    avatarUrl: cleanUrl || existing.avatarUrl || "",
    avatarKey: cleanKey || existing.avatarKey || "",
    avatarUpdatedAt: avatarUpdatedAt || existing.avatarUpdatedAt || Date.now()
  };

  for (const k of keys) {
    vault[k] = record;
  }

  try {
    localStorage.setItem(AVATAR_VAULT_KEY, JSON.stringify(vault));
  } catch (_) {}
}

export function buildAvatarUrlFromKey(avatarKey, baseUrl = getBackendUrl()) {
  const cleanKey = String(avatarKey || "").trim().replace(/^\/+/, "");
  if (!cleanKey) return "";
  if (/^https?:\/\//i.test(cleanKey)) return cleanKey;
  const base = normalizeUrl(baseUrl);
  if (!base) return "";
  return `${base}/profile/avatar?key=${encodeURIComponent(cleanKey)}`;
}

export function extractAvatarUrl(payload) {
  if (!payload) return "";
  if (typeof payload === "string") return payload.trim();
  const user = payload.user && typeof payload.user === "object" ? payload.user : payload;
  const profile = payload.profile && typeof payload.profile === "object" ? payload.profile : {};
  const candidate =
    payload.avatarUrl ||
    payload.avatar_url ||
    payload.photoURL ||
    payload.photoUrl ||
    profile.avatarUrl ||
    profile.avatar_url ||
    profile.photoURL ||
    profile.photoUrl ||
    profile.avatar ||
    user.avatarUrl ||
    user.avatar_url ||
    user.photoURL ||
    user.photoUrl ||
    user.avatar ||
    user.picture ||
    user.image ||
    "";
  const clean = String(candidate || "").trim();
  if (clean && !clean.startsWith("blob:")) return clean;

  const key = String(
    payload.avatarKey || profile.avatarKey || user.avatarKey || ""
  ).trim();
  return key ? buildAvatarUrlFromKey(key) : "";
}

export function createTimeoutController(timeoutMs = 25000) {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller
    ? setTimeout(
        () => controller.abort(new Error("Connection timed out — tap Save to retry.")),
        timeoutMs
      )
    : null;
  return {
    signal: controller ? controller.signal : undefined,
    clear: () => {
      if (timer) clearTimeout(timer);
    }
  };
}

function normalizeNetworkError(
  err,
  fallback = "Connection timed out — tap Save to retry.",
  context = ""
) {
  const prefix = context ? `${context}: ` : "";
  if (!err) return new Error(`${prefix}${fallback}`);
  const msg = String(err?.message || err || "");
  if (
    err?.name === "AbortError" ||
    msg.toLowerCase().includes("aborted") ||
    msg.toLowerCase().includes("timeout")
  ) {
    const out = new Error(`${prefix}${fallback}`);
    out.name = "TimeoutError";
    out.cause = err;
    return out;
  }
  const out = new Error(`${prefix}${msg || fallback}`);
  out.name = err?.name || "NetworkError";
  out.cause = err;
  return out;
}

export function getBackendUrl() {
  return normalizeUrl(BACKEND_API_URL);
}

export function getStoredAuthToken() {
  if (isExplicitlyLoggedOut()) return "";
  const stored = readStoredSession();
  const fromSession = String(stored?.token || "").trim();
  if (fromSession) return fromSession;
  if (typeof window === "undefined") return "";
  try {
    return String(
      window.__VEZLIVO_AUTH_TOKEN__ ||
        localStorage.getItem("vz_auth_token") ||
        sessionStorage.getItem("vz_auth_token") ||
        ""
    ).trim();
  } catch (_) {
    return "";
  }
}

export function readStoredSession() {
  if (typeof window === "undefined") return null;
  if (isExplicitlyLoggedOut()) return null;

  for (const key of SESSION_STORAGE_KEYS) {
    for (const store of [localStorage, sessionStorage]) {
      try {
        const raw = store?.getItem(key);
        if (!raw) continue;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          const user = parsed.user && typeof parsed.user === "object" ? parsed.user : {};
          const profile = parsed.profile && typeof parsed.profile === "object" ? parsed.profile : {};
          const uid = String(
            user.uid || user.id || profile.uid || parsed.uid || parsed.id || ""
          ).trim();
          const token = String(
            parsed.token || user.token || parsed.authToken || user.authToken || ""
          ).trim();
          const email = String(user.email || profile.email || parsed.email || "")
            .trim()
            .toLowerCase();
          const handle = String(user.handle || profile.handle || parsed.handle || "").trim();
          if (uid || token || email) {
            const vaulted = readVaultedAvatar({ uid, email, handle });
            const avatarKey = String(
              parsed.avatarKey || user.avatarKey || profile.avatarKey || vaulted.avatarKey || ""
            ).trim();
            const avatar =
              extractAvatarUrl(parsed) ||
              extractAvatarUrl(user) ||
              extractAvatarUrl(profile) ||
              vaulted.avatarUrl ||
              (avatarKey ? buildAvatarUrlFromKey(avatarKey) : "");
            const avatarUpdatedAt =
              parsed.avatarUpdatedAt ||
              user.avatarUpdatedAt ||
              profile.avatarUpdatedAt ||
              vaulted.avatarUpdatedAt ||
              "";
            return {
              ...parsed,
              ...profile,
              ...user,
              uid,
              token,
              email,
              handle,
              avatar,
              avatarUrl: avatar,
              avatarKey,
              avatarUpdatedAt
            };
          }
        }
      } catch (_) {}
    }
  }
  return null;
}

export function writeStoredSession(session = null) {
  if (typeof window === "undefined") return;
  if (!session || typeof session !== "object") {
    clearStoredSession();
    return;
  }

  const wasLoggedOut = isExplicitlyLoggedOut();
  const existing = wasLoggedOut ? {} : readStoredSession() || {};

  const uid = String(
    session.uid || session.user?.uid || session.profile?.uid || existing.uid || ""
  ).trim();
  const token = String(
    session.token || session.user?.token || (wasLoggedOut ? "" : existing.token) || ""
  ).trim();
  const email = String(session.email || session.user?.email || existing.email || "")
    .trim()
    .toLowerCase();
  const handle = String(
    session.handle || session.user?.handle || session.profile?.handle || existing.handle || ""
  ).trim();

  if (!uid && !token && !email) {
    clearStoredSession();
    return;
  }

  setExplicitLoggedOutFlag(false);

  const vaulted = readVaultedAvatar({ uid, email, handle });
  const avatarKey = String(
    session.avatarKey ||
      session.user?.avatarKey ||
      session.profile?.avatarKey ||
      existing.avatarKey ||
      vaulted.avatarKey ||
      ""
  ).trim();
  const incomingAvatar =
    extractAvatarUrl(session) ||
    existing.avatarUrl ||
    existing.avatar ||
    vaulted.avatarUrl ||
    (avatarKey ? buildAvatarUrlFromKey(avatarKey) : "");
  const avatarUpdatedAt =
    session.avatarUpdatedAt ||
    session.user?.avatarUpdatedAt ||
    session.profile?.avatarUpdatedAt ||
    existing.avatarUpdatedAt ||
    vaulted.avatarUpdatedAt ||
    "";

  const merged = {
    ...existing,
    ...session,
    uid,
    token,
    email,
    handle,
    avatar: incomingAvatar,
    avatarUrl: incomingAvatar,
    avatarKey,
    avatarUpdatedAt
  };

  saveVaultedAvatar(
    { uid, email, handle },
    { avatarUrl: incomingAvatar, avatarKey, avatarUpdatedAt }
  );

  const serialized = JSON.stringify(merged);
  for (const key of ["vezlivo_session_v1", "vezlivo_user"]) {
    for (const store of [localStorage, sessionStorage]) {
      try {
        store?.setItem(key, serialized);
      } catch (_) {}
    }
  }
  try {
    window.__VEZLIVO_UID__ = merged.uid;
    window.__VEZLIVO_AUTH_TOKEN__ = merged.token;
    window.vezlivoSession = merged;
  } catch (_) {}
}

export function clearStoredSession() {
  if (typeof window === "undefined") return;
  for (const key of [...SESSION_STORAGE_KEYS, ...EXTRA_AUTH_KEYS]) {
    for (const store of [localStorage, sessionStorage]) {
      try {
        store?.removeItem(key);
      } catch (_) {}
    }
  }
  setExplicitLoggedOutFlag(true);
  try {
    window.__VEZLIVO_UID__ = "";
    window.__VEZLIVO_AUTH_TOKEN__ = "";
    window.vezlivoSession = null;
  } catch (_) {}
}

function buildAuthHeaders({ uid, token, includeJsonContentType = false } = {}) {
  const headers = {};
  if (includeJsonContentType) {
    headers["Content-Type"] = "application/json";
  }

  const loggedOut = isExplicitlyLoggedOut();
  const stored = loggedOut ? null : readStoredSession();
  const effectiveToken = String(token || stored?.token || getStoredAuthToken() || "").trim();
  const effectiveUid = String(uid || (loggedOut ? "" : stored?.uid) || "").trim();

  if (effectiveToken) {
    headers["Authorization"] = `Bearer ${effectiveToken}`;
  } else if (effectiveUid && !loggedOut) {
    headers["X-User-Id"] = effectiveUid;
  }

  return headers;
}

export async function backendRequest(
  path,
  { method = "GET", body, uid, token, timeoutMs = 25000 } = {}
) {
  const baseUrl = getBackendUrl();
  const normalizedPath = String(path || "").startsWith("/") ? path : `/${path}`;
  const targetUrl = `${baseUrl}${normalizedPath}`;
  const headers = buildAuthHeaders({
    uid,
    token,
    includeJsonContentType: body !== undefined
  });

  const timeout = createTimeoutController(timeoutMs);
  try {
    const res = await fetch(targetUrl, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: timeout.signal
    });
    const rawText = await res.text().catch(() => "");
    let data = {};
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch (_) {
        data = { rawText: rawText.slice(0, 200) };
      }
    }
    if (!res.ok || data.ok === false) {
      const err = new Error(
        data.error || `Backend request failed (${res.status}) on ${method} ${normalizedPath}`
      );
      err.status = res.status;
      err.code = data.code || "";
      err.rawText = data.rawText || "";
      throw err;
    }
    return data;
  } catch (err) {
    if (err?.status) throw err;
    const origin = typeof window !== "undefined" ? window.location?.origin || "" : "";
    throw normalizeNetworkError(
      err,
      "Connection timed out — please try again.",
      `${method} ${targetUrl} (origin=${origin})`
    );
  } finally {
    timeout.clear();
  }
}

export function adminRequest(
  path,
  { method = "GET", body, uid, token, timeoutMs = 25000 } = {}
) {
  return backendRequest(path, { method, body, uid, token, timeoutMs });
}

export async function fetchAdminMediaBlob(key, { uid, token, timeoutMs = 25000 } = {}) {
  const cleanKey = String(key || "")
    .trim()
    .replace(/^(r2|aruto):/i, "")
    .replace(/^\/+/, "");
  if (!cleanKey) throw new Error("Missing media key");

  const baseUrl = getBackendUrl();
  const targetUrl = `${baseUrl}/api/admin/media?key=${encodeURIComponent(cleanKey)}`;
  const headers = buildAuthHeaders({ uid, token });

  const timeout = createTimeoutController(timeoutMs);
  try {
    const res = await fetch(targetUrl, {
      method: "GET",
      headers,
      signal: timeout.signal
    });
    if (!res.ok) {
      const err = new Error(
        res.status === 401 || res.status === 403
          ? `Proof blocked (${res.status})`
          : res.status === 404
            ? "Proof file not found (404)"
            : `Failed to load proof (${res.status})`
      );
      /** @type {any} */ (err).status = res.status;
      throw err;
    }

    const contentType = String(res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json") || contentType.includes("text/html")) {
      const rawText = await res.text().catch(() => "");
      let parsedMessage = "";
      if (rawText) {
        try {
          const parsed = JSON.parse(rawText);
          parsedMessage = String(parsed?.error || parsed?.message || "").trim();
        } catch (_) {}
      }
      throw new Error(parsedMessage || rawText.slice(0, 140) || "Proof response was not an image.");
    }

    const blob = await res.blob();
    if (!blob || blob.size === 0) {
      throw new Error("Proof file is empty.");
    }
    return blob;
  } catch (err) {
    if (err?.status) throw err;
    throw normalizeNetworkError(err, "Failed to load proof.", `GET ${targetUrl}`);
  } finally {
    timeout.clear();
  }
}

export async function hydrateAccountSession({ uid, token, timeoutMs = 25000 } = {}) {
  if (isExplicitlyLoggedOut() && !token) return null;

  const stored = readStoredSession();
  const effectiveUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();
  if (!effectiveUid && !effectiveToken) return null;

  try {
    const me = await fetchMeBackend({ uid: effectiveUid, token: effectiveToken, timeoutMs });
    const meUser = me?.user && typeof me.user === "object" ? me.user : {};
    const meProfile = me?.profile && typeof me.profile === "object" ? me.profile : {};

    const resolvedUid = String(meUser.uid || meProfile.uid || me?.uid || effectiveUid).trim();
    const resolvedEmail = String(meUser.email || meProfile.email || me?.email || stored?.email || "")
      .trim()
      .toLowerCase();
    const resolvedHandle = String(
      meUser.handle || meProfile.handle || me?.handle || stored?.handle || ""
    ).trim();

    const vaulted = readVaultedAvatar({
      uid: resolvedUid,
      email: resolvedEmail,
      handle: resolvedHandle
    });

    const avatarKey = String(
      me?.avatarKey ||
        meUser.avatarKey ||
        meProfile.avatarKey ||
        stored?.avatarKey ||
        vaulted.avatarKey ||
        ""
    ).trim();

    const avatar =
      extractAvatarUrl(me) ||
      extractAvatarUrl(meUser) ||
      extractAvatarUrl(meProfile) ||
      stored?.avatarUrl ||
      stored?.avatar ||
      vaulted.avatarUrl ||
      (avatarKey ? buildAvatarUrlFromKey(avatarKey) : "");

    const avatarUpdatedAt =
      me?.avatarUpdatedAt ||
      me?.updatedAt ||
      meUser.avatarUpdatedAt ||
      meProfile.avatarUpdatedAt ||
      stored?.avatarUpdatedAt ||
      vaulted.avatarUpdatedAt ||
      "";

    const merged = {
      ...(stored || {}),
      ...meProfile,
      ...meUser,
      uid: resolvedUid,
      token: effectiveToken,
      email: resolvedEmail,
      handle: resolvedHandle,
      avatar,
      avatarUrl: avatar,
      avatarKey,
      avatarUpdatedAt
    };

    writeStoredSession(merged);
    return merged;
  } catch (err) {
    if (err?.status === 401 || err?.status === 403) {
      clearStoredSession();
      window.dispatchEvent(new CustomEvent("vezlivo:account-logged-out"));
      return null;
    }
    return stored;
  }
}

export async function registerEmailAccount({
  email,
  password,
  name,
  handle,
  avatarKey,
  secondaryAvatarKey,
  timeoutMs = 25000
} = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const vaulted = readVaultedAvatar({ email: cleanEmail, handle });
  const effectiveAvatarKey = avatarKey || vaulted.avatarKey || undefined;

  const data = await backendRequest("/auth/register-email", {
    method: "POST",
    body: {
      email: cleanEmail,
      password,
      name,
      handle,
      avatarKey: effectiveAvatarKey,
      secondaryAvatarKey
    },
    timeoutMs
  });
  writeStoredSession({ ...data, ...(data.user || {}), email: cleanEmail, handle });
  const hydrated = await hydrateAccountSession({
    uid: data?.uid || data?.user?.uid,
    token: data?.token,
    timeoutMs
  });
  return { ...data, session: hydrated };
}

export async function loginEmailAccount({
  email,
  password,
  name,
  handle,
  avatarKey,
  secondaryAvatarKey,
  timeoutMs = 25000
} = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const vaulted = readVaultedAvatar({ email: cleanEmail, handle });
  const effectiveAvatarKey = avatarKey || vaulted.avatarKey || undefined;

  const data = await backendRequest("/auth/login-email", {
    method: "POST",
    body: {
      email: cleanEmail,
      password,
      name,
      handle,
      avatarKey: effectiveAvatarKey,
      secondaryAvatarKey
    },
    timeoutMs
  });
  writeStoredSession({
    ...data,
    ...(data.user || {}),
    email: cleanEmail,
    handle: handle || data?.user?.handle || "",
    avatarUrl: vaulted.avatarUrl || undefined,
    avatarKey: effectiveAvatarKey
  });
  const hydrated = await hydrateAccountSession({
    uid: data?.uid || data?.user?.uid,
    token: data?.token,
    timeoutMs
  });
  return { ...data, session: hydrated };
}

export async function registerAccount({ email, name, handle, password, timeoutMs = 25000 } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const data = await backendRequest("/auth/register", {
    method: "POST",
    body: { email: cleanEmail, name, handle, password },
    timeoutMs
  });
  const user = data.user || { uid: data.uid, email: cleanEmail, name, handle };
  writeStoredSession({
    ...user,
    uid: data.uid || user.uid,
    email: user.email || cleanEmail,
    token: data.token || ""
  });
  return data;
}

export async function loginAccount({ email, handle, password, timeoutMs = 25000 } = {}) {
  const cleanEmail = String(email || "").trim().toLowerCase();
  const vaulted = readVaultedAvatar({ email: cleanEmail, handle });
  const data = await backendRequest("/auth/login", {
    method: "POST",
    body: { email: cleanEmail, handle, password },
    timeoutMs
  });
  const user = data.user || { uid: data.uid, email: cleanEmail, handle };
  writeStoredSession({
    ...user,
    uid: data.uid || user.uid,
    email: user.email || cleanEmail,
    token: data.token || "",
    avatarUrl: vaulted.avatarUrl || undefined,
    avatarKey: vaulted.avatarKey || undefined
  });
  return data;
}

export async function logoutAccount({ token, timeoutMs = 10000 } = {}) {
  const stored = readStoredSession();
  if (stored) {
    saveVaultedAvatar(
      { uid: stored.uid, email: stored.email, handle: stored.handle },
      {
        avatarUrl: stored.avatarUrl || stored.avatar || "",
        avatarKey: stored.avatarKey || "",
        avatarUpdatedAt: stored.avatarUpdatedAt || ""
      }
    );
  }
  const effectiveToken = String(token || stored?.token || getStoredAuthToken() || "").trim();
  try {
    if (effectiveToken) {
      await backendRequest("/auth/logout", {
        method: "POST",
        token: effectiveToken,
        timeoutMs
      });
    }
  } catch (_) {}
  invalidateVideosCache();
  clearStoredSession();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("vezlivo:account-logged-out"));
  }
}

export async function fetchMeBackend({ uid, token, timeoutMs = 25000 } = {}) {
  const stored = readStoredSession();
  const effectiveUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();
  const query = effectiveUid ? `?uid=${encodeURIComponent(effectiveUid)}` : "";
  return backendRequest(`/me${query}`, {
    method: "GET",
    uid: effectiveUid,
    token: effectiveToken,
    timeoutMs
  });
}

export async function fetchNotificationsBackend({ uid, token, timeoutMs = 25000 } = {}) {
  const stored = readStoredSession();
  const effectiveUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || getStoredAuthToken() || "").trim();
  const query = effectiveUid ? `?uid=${encodeURIComponent(effectiveUid)}` : "";
  return backendRequest(`/notifications${query}`, {
    method: "GET",
    uid: effectiveUid,
    token: effectiveToken,
    timeoutMs
  });
}

export async function uploadAvatarFile(file, { uid, token, timeoutMs = 60000 } = {}) {
  if (!file) throw new Error("No image file selected");

  const stored = readStoredSession();
  const cleanUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();

  if (!cleanUid || cleanUid === "demo-user") {
    throw new Error("Missing signed-in user ID for avatar upload");
  }

  const baseUrl = getBackendUrl();
  const contentType = file.type || "image/jpeg";
  const headers = {
    ...buildAuthHeaders({ uid: cleanUid, token: effectiveToken }),
    "Content-Type": contentType
  };

  const timeout = createTimeoutController(timeoutMs);
  try {
    const res = await fetch(`${baseUrl}/profile/avatar?uid=${encodeURIComponent(cleanUid)}`, {
      method: "PUT",
      headers,
      body: file,
      signal: timeout.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
      throw new Error(data.error || `Avatar upload failed (${res.status})`);
    }

    const rawUrl = extractAvatarUrl(data);
    const version = data.updatedAt || Date.now();
    const avatarKey = data.key || data.objectKey || stored?.avatarKey || "";
    const avatarUrl = rawUrl ? appendCacheBuster(rawUrl, version) : "";

    writeStoredSession({
      uid: cleanUid,
      email: stored?.email || "",
      handle: stored?.handle || "",
      token: effectiveToken,
      avatarKey,
      avatar: rawUrl || avatarUrl,
      avatarUrl: rawUrl || avatarUrl,
      avatarUpdatedAt: version
    });
    invalidateVideosCache();

    return {
      ...data,
      key: avatarKey,
      avatarUrl,
      rawAvatarUrl: rawUrl
    };
  } catch (err) {
    throw normalizeNetworkError(err, "Upload timed out — tap Save to retry.", "PUT /profile/avatar");
  } finally {
    timeout.clear();
  }
}

export async function uploadVideoFile(
  file,
  { uid, token, onProgress, timeoutMs = 300000, presignEndpoint = "/videos/upload-url" } = {}
) {
  if (!file) throw new Error("No video file selected");

  const stored = readStoredSession();
  const cleanUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();

  if (!cleanUid || cleanUid === "demo-user") {
    throw new Error("Missing signed-in user ID for video upload");
  }

  const baseUrl = getBackendUrl();
  const contentType = file.type || "video/mp4";
  const filename = file.name || "clip.mp4";
  const authHeaders = buildAuthHeaders({ uid: cleanUid, token: effectiveToken });

  const xhrPut = (url, extraHeaders = {}) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", url, true);
      xhr.timeout = timeoutMs;

      Object.entries(extraHeaders).forEach(([k, v]) => {
        if (v !== undefined && v !== null && v !== "") xhr.setRequestHeader(k, String(v));
      });

      xhr.upload.onprogress = (evt) => {
        if (!evt.lengthComputable || typeof onProgress !== "function") return;
        const pct = Math.min(99, Math.max(1, Math.round((evt.loaded / evt.total) * 95) + 4));
        onProgress(pct);
      };

      xhr.onerror = () => reject(new Error("Network error while uploading video."));
      xhr.ontimeout = () => reject(new Error("Video upload timed out — please retry."));
      xhr.onload = () => {
        const raw = xhr.responseText || "";
        let data = {};
        try {
          data = raw ? JSON.parse(raw) : {};
        } catch (_) {}
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(new Error(data.error || `Video upload failed (${xhr.status})`));
          return;
        }
        resolve({ status: xhr.status, data });
      };

      xhr.send(file);
    });

  if (typeof onProgress === "function") onProgress(3);

  try {
    const presignRes = await backendRequest(presignEndpoint, {
      method: "POST",
      uid: cleanUid,
      token: effectiveToken,
      body: { uid: cleanUid, filename, contentType, size: file.size },
      timeoutMs: 20000
    });

    if (presignRes?.uploadUrl && presignRes?.videoUrl) {
      await xhrPut(presignRes.uploadUrl, { "Content-Type": contentType });
      invalidateVideosCache();
      if (typeof onProgress === "function") onProgress(100);
      return {
        ok: true,
        key: presignRes.key || "",
        videoUrl: presignRes.videoUrl
      };
    }
  } catch (err) {
    if (err?.status && ![404, 405, 501].includes(err.status)) {
      throw err;
    }
  }

  const params = new URLSearchParams({ uid: cleanUid, filename });
  const { data } = await xhrPut(`${baseUrl}/videos/upload?${params.toString()}`, {
    ...authHeaders,
    "Content-Type": contentType
  });

  if (data.ok === false || !data?.videoUrl) {
    throw new Error(data.error || "Video upload failed");
  }
  invalidateVideosCache();
  if (typeof onProgress === "function") onProgress(100);
  return data;
}

export async function fetchVideosBackend({
  uid,
  token,
  allUsers = false,
  limit = 20,
  cursor = "",
  force = false,
  timeoutMs = 25000
} = {}) {
  const stored = readStoredSession();
  const cleanUid = allUsers ? "" : String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();
  const params = new URLSearchParams();
  if (cleanUid) params.set("uid", cleanUid);
  if (limit) params.set("limit", String(limit));
  if (cursor) params.set("cursor", String(cursor));
  const query = params.toString() ? `?${params.toString()}` : "";
  const cacheKey = `${cleanUid || "all"}:${limit}:${cursor}`;

  if (!force) {
    const cached = videosCache.get(cacheKey);
    if (cached && Date.now() - cached.at < VIDEOS_CACHE_TTL_MS) {
      return cached.data;
    }
  }

  const data = await backendRequest(`/videos${query}`, {
    method: "GET",
    uid: cleanUid,
    token: effectiveToken,
    timeoutMs
  });
  videosCache.set(cacheKey, { at: Date.now(), data });
  return data;
}

export async function updateProfileBackend(patch, { uid, token, timeoutMs = 25000 } = {}) {
  const stored = readStoredSession();
  const cleanUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || "").trim();
  if (!cleanUid) throw new Error("Missing signed-in user ID for profile update");

  const data = await backendRequest(`/profile?uid=${encodeURIComponent(cleanUid)}`, {
    method: "PATCH",
    body: patch,
    uid: cleanUid,
    token: effectiveToken,
    timeoutMs
  });

  const returnedUser = data.user && typeof data.user === "object" ? data.user : {};
  const returnedProfile = data.profile && typeof data.profile === "object" ? data.profile : {};
  const avatarKey =
    returnedUser.avatarKey ||
    returnedProfile.avatarKey ||
    patch?.avatarKey ||
    stored?.avatarKey ||
    "";
  const avatarUrl =
    extractAvatarUrl(returnedUser) ||
    extractAvatarUrl(returnedProfile) ||
    extractAvatarUrl(patch) ||
    stored?.avatarUrl ||
    (avatarKey ? buildAvatarUrlFromKey(avatarKey) : "");
  const updatedAt = data.updatedAt || patch?.avatarUpdatedAt || Date.now();

  writeStoredSession({
    ...returnedProfile,
    ...returnedUser,
    uid: cleanUid,
    email: returnedUser.email || returnedProfile.email || stored?.email || "",
    handle: returnedUser.handle || returnedProfile.handle || stored?.handle || "",
    token: effectiveToken,
    avatarKey,
    avatar: avatarUrl,
    avatarUrl,
    avatarUpdatedAt: updatedAt
  });
  invalidateVideosCache();

  return data;
}

export async function fetchStickersBackend({ uid, token, timeoutMs = 25000 } = {}) {
  const stored = isExplicitlyLoggedOut() ? null : readStoredSession();
  const effectiveUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || getStoredAuthToken() || "").trim();
  if (!effectiveToken && !effectiveUid) return null;

  const data = await backendRequest("/stickers", {
    method: "GET",
    uid: effectiveUid,
    token: effectiveToken,
    timeoutMs
  });

  if (Array.isArray(data?.stickers)) return data.stickers;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data)) return data;
  return [];
}

export async function saveStickerBackend(payload, { uid, token, timeoutMs = 25000 } = {}) {
  const stored = isExplicitlyLoggedOut() ? null : readStoredSession();
  const effectiveUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || getStoredAuthToken() || "").trim();
  if (!effectiveToken && !effectiveUid) {
    throw new Error("Sign in to save stickers across devices.");
  }

  const data = await backendRequest("/stickers", {
    method: "POST",
    body: payload,
    uid: effectiveUid,
    token: effectiveToken,
    timeoutMs
  });
  return data?.sticker || data?.data || data;
}

export async function uploadStickerFileBackend(
  file,
  { label = "", source = "upload", uid, token, timeoutMs = 60000 } = {}
) {
  if (!file) throw new Error("No sticker file selected");

  const stored = isExplicitlyLoggedOut() ? null : readStoredSession();
  const effectiveUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || getStoredAuthToken() || "").trim();
  if (!effectiveToken && !effectiveUid) return null;

  const headers = buildAuthHeaders({ uid: effectiveUid, token: effectiveToken });

  const fd = new FormData();
  fd.append("file", file, file.name || "sticker.png");
  fd.append("source", source);
  if (label) fd.append("label", label);

  const timeout = createTimeoutController(timeoutMs);
  try {
    const res = await fetch(`${getBackendUrl()}/stickers`, {
      method: "POST",
      headers,
      body: fd,
      signal: timeout.signal
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `Failed to upload sticker (${res.status})`);
    }
    return data?.sticker || data?.data || data;
  } catch (err) {
    if (err?.status) throw err;
    throw normalizeNetworkError(err, "Sticker upload timed out.", "POST /stickers");
  } finally {
    timeout.clear();
  }
}

export async function deleteStickerBackend(stickerId, { uid, token, timeoutMs = 25000 } = {}) {
  const cleanId = String(stickerId || "").trim();
  if (!cleanId) return;

  const stored = isExplicitlyLoggedOut() ? null : readStoredSession();
  const effectiveUid = String(uid || stored?.uid || "").trim();
  const effectiveToken = String(token || stored?.token || getStoredAuthToken() || "").trim();
  if (!effectiveToken && !effectiveUid) return;

  return backendRequest(`/stickers/${encodeURIComponent(cleanId)}`, {
    method: "DELETE",
    uid: effectiveUid,
    token: effectiveToken,
    timeoutMs
  });
}

export async function fetchCommentsBackend({ kind, itemId, limit = 50, timeoutMs = 25000 } = {}) {
  const qs = new URLSearchParams({
    kind: kind === "post" ? "post" : "video",
    itemId: String(itemId || ""),
    limit: String(limit)
  });
  return backendRequest(`/comments?${qs.toString()}`, { method: "GET", timeoutMs });
}

export async function postCommentBackend(payload, { uid, token, timeoutMs = 60000 } = {}) {
  if (payload instanceof FormData) {
    const headers = buildAuthHeaders({ uid, token });
    const timeout = createTimeoutController(timeoutMs);
    try {
      const res = await fetch(`${getBackendUrl()}/comments`, {
        method: "POST",
        headers,
        body: payload,
        signal: timeout.signal
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.ok === false) {
        const err = new Error(data?.error || `Comment upload failed (${res.status})`);
        /** @type {any} */ (err).status = res.status;
        /** @type {any} */ (err).code = data?.code || "";
        throw err;
      }
      return data;
    } catch (err) {
      if (err?.status) throw err;
      throw normalizeNetworkError(err, "Comment upload timed out.", "POST /comments");
    } finally {
      timeout.clear();
    }
  }

  return backendRequest("/comments", { method: "POST", body: payload, uid, token, timeoutMs });
}

export async function uploadCommentMediaBackend(
  file,
  { kind, itemId, scope = "comment", authorUid = "", uid, token, timeoutMs = 60000 } = {}
) {
  const headers = buildAuthHeaders({ uid, token });

  for (const endpoint of ["/comments/upload", "/upload/comment", "/upload"]) {
    const fd = new FormData();
    fd.append("kind", kind);
    fd.append("itemId", itemId);
    fd.append("item_id", itemId);
    fd.append("scope", scope);
    if (authorUid) {
      fd.append("authorUid", authorUid);
      fd.append("uid", authorUid);
    }
    fd.append("file", file, file.name || `${scope}.jpg`);
    fd.append("image", file, file.name || `${scope}.jpg`);

    const timeout = createTimeoutController(timeoutMs);
    try {
      const res = await fetch(`${getBackendUrl()}${endpoint}`, {
        method: "POST",
        headers,
        body: fd,
        signal: timeout.signal
      });
      if (!res.ok) continue;
      const data = await res.json().catch(() => null);
      const url = String(
        data?.url ||
          data?.mediaUrl ||
          data?.media_url ||
          data?.imageUrl ||
          data?.image_url ||
          data?.publicUrl ||
          data?.keyUrl ||
          ""
      ).trim();
      if (/^(https?:\/\/|\/)/i.test(url)) return url;
    } catch (_) {
      // try next fallback endpoint
    } finally {
      timeout.clear();
    }
  }
  return "";
}

export async function notifyCommentLikeBackend(payload, { uid, token, timeoutMs = 15000 } = {}) {
  return backendRequest("/comments/like", { method: "POST", body: payload, uid, token, timeoutMs });
}

export async function deleteCommentBackend(commentId, payload, { uid, token, timeoutMs = 25000 } = {}) {
  return backendRequest(`/comments/${encodeURIComponent(commentId)}`, {
    method: "DELETE",
    body: payload,
    uid,
    token,
    timeoutMs
  });
}

export async function reportCommentBackend(commentId, payload, { uid, token, timeoutMs = 25000 } = {}) {
  return backendRequest(`/comments/${encodeURIComponent(commentId)}/report`, {
    method: "POST",
    body: payload,
    uid,
    token,
    timeoutMs
  });
}
