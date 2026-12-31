import {
  readStoredSession,
  getBackendUrl,
  writeStoredSession as writePlatformSession,
  clearStoredSession,
  hydrateAccountSession,
  logoutAccount,
  readVaultedAvatar,
  saveVaultedAvatar
} from "./platform.js";
import { setProfileSessionState } from "./profile.js";

const SESSION_STORAGE_KEY = "vezlivo_session_v1";
const GOOGLE_CLIENT_ID =
  "492223797547-72ib900cjrnfkjdtv1hbgqslokgeg1nq.apps.googleusercontent.com";

const AVATAR_KEYS = {
  primary: "avatars/default-1.png",
  secondary: "avatars/default-2.png"
};

function getApiBase() {
  return getBackendUrl() || "";
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function extractAvatarFromResponse(data) {
  if (!data || typeof data !== "object") return "";
  return String(
    data.avatarUrl ||
      data.avatar_url ||
      data.avatar ||
      data.photoURL ||
      data.photoUrl ||
      data.profile?.avatarUrl ||
      data.profile?.avatar ||
      data.user?.avatarUrl ||
      data.user?.avatar ||
      ""
  ).trim();
}

function resolveAvatarUrl(keyOrUrl, fallbackKey = "") {
  const raw = String(keyOrUrl || "").trim();
  if (raw && !raw.startsWith("blob:")) {
    if (/^https?:\/\//i.test(raw)) return raw;
  }
  const key = (raw || fallbackKey).replace(/^\/+/, "");
  const base = getApiBase();
  if (!key || !base) return "";
  if (key.startsWith("avatars/")) {
    return `${base}/avatars/${encodeURIComponent(key)}`;
  }
  return `${base}/${key}`;
}

function buildNormalizedSession(raw = {}, fallbackEmail = "", fallbackAvatarKey = "") {
  const resolvedEmail = normalizeEmail(
    raw.email || raw.user?.email || raw.profile?.email || fallbackEmail
  );
  const resolvedHandle = String(
    raw.handle || raw.user?.handle || raw.profile?.handle || ""
  ).trim();
  const resolvedUid = String(
    raw.uid || raw.id || raw.user?.uid || raw.profile?.uid || ""
  ).trim();

  const vaulted = readVaultedAvatar({
    uid: resolvedUid,
    email: resolvedEmail,
    handle: resolvedHandle
  });

  const resolvedAvatarKey = String(
    raw.avatarKey ||
      raw.user?.avatarKey ||
      raw.profile?.avatarKey ||
      vaulted.avatarKey ||
      fallbackAvatarKey ||
      AVATAR_KEYS.primary
  ).trim();

  const resolvedSecondaryKey = String(
    raw.secondaryAvatarKey ||
      raw.user?.secondaryAvatarKey ||
      raw.profile?.secondaryAvatarKey ||
      AVATAR_KEYS.secondary
  ).trim();

  const serverAvatar = extractAvatarFromResponse(raw);
  const isServerDefault = /avatars\/default-[12]\.png/i.test(serverAvatar);
  const vaultedUrl = vaulted.avatarUrl || "";

  const resolvedAvatarUrl =
    (serverAvatar && !isServerDefault
      ? resolveAvatarUrl(serverAvatar, resolvedAvatarKey)
      : "") ||
    vaultedUrl ||
    resolveAvatarUrl(serverAvatar || resolvedAvatarKey, AVATAR_KEYS.primary);

  const stamp =
    raw.avatarUpdatedAt ||
    raw.updatedAt ||
    raw.profile?.avatarUpdatedAt ||
    vaulted.avatarUpdatedAt ||
    Date.now();

  const normalized = {
    ...raw,
    uid: resolvedUid || undefined,
    email: resolvedEmail,
    handle: resolvedHandle,
    name: raw.name || raw.user?.name || raw.profile?.name || "",
    bio: raw.bio ?? raw.user?.bio ?? raw.profile?.bio ?? "",
    avatarKey: resolvedAvatarKey,
    secondaryAvatarKey: resolvedSecondaryKey,
    avatarUrl: resolvedAvatarUrl,
    avatar: resolvedAvatarUrl,
    secondaryAvatarUrl: resolveAvatarUrl(
      raw.secondaryAvatarUrl || resolvedSecondaryKey,
      AVATAR_KEYS.secondary
    ),
    avatarUpdatedAt: stamp
  };

  if (resolvedAvatarUrl || resolvedAvatarKey) {
    saveVaultedAvatar(
      { uid: resolvedUid, email: resolvedEmail, handle: resolvedHandle },
      {
        avatarUrl: resolvedAvatarUrl,
        avatarKey: resolvedAvatarKey,
        avatarUpdatedAt: stamp
      }
    );
  }

  return normalized;
}

function writeStoredSession(session) {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      clearStoredSession?.();
      return;
    }
    writePlatformSession?.(session);
  } catch (_) {}
}

function getCurrentSession() {
  const fromPlatform = readStoredSession?.();
  if (fromPlatform && (fromPlatform.token || fromPlatform.uid || fromPlatform.email)) {
    return fromPlatform;
  }
  return null;
}

function emitSessionEvent(name, detail = {}) {
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

function emitHydrated(session) {
  window.vezlivoSession = session;
  emitSessionEvent("vezlivo:account-hydrated", {
    session,
    user: session,
    profile: session
  });
}

function navigateToPage(page, params = {}) {
  if (typeof window.vezlivoNavigate === "function") {
    window.vezlivoNavigate(page, params);
  } else {
    window.dispatchEvent(new CustomEvent("vezlivo:navigate", { detail: { page, ...params } }));
  }
}

async function postAuthJson(endpoint, payload) {
  const res = await fetch(`${getApiBase()}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || "Could not complete authentication. Please try again.");
    err.status = res.status;
    err.code = data?.code || "";
    err.banReason = data?.banReason || data?.moderation?.banReason || "";
    err.uid = data?.uid || data?.user?.uid || "";
    err.token = data?.token || data?.idToken || "";
    err.email = data?.email || data?.user?.email || "";
    err.user = data?.user || null;
    err.profile = data?.profile || null;
    err.moderation = data?.moderation || null;
    throw err;
  }
  return data;
}

async function requestEmailSession({ email, password, mode, avatarKey }) {
  const endpoint = mode === "register" ? "/auth/register-email" : "/auth/login-email";
  const vaulted = readVaultedAvatar({ email });
  const effectiveAvatarKey = avatarKey || vaulted.avatarKey || AVATAR_KEYS.primary;

  const payload =
    mode === "register"
      ? {
          email,
          password,
          avatarKey: effectiveAvatarKey,
          secondaryAvatarKey: AVATAR_KEYS.secondary
        }
      : {
          email,
          password
        };

  return postAuthJson(endpoint, payload);
}

async function requestPasswordSetupCode(email) {
  return postAuthJson("/auth/request-password-setup", { email });
}

async function completePasswordSetup({ email, token, password }) {
  return postAuthJson("/auth/complete-password-setup", { email, token, password });
}

function ensureGoogleOauth2Script(timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (window.google?.accounts?.oauth2?.initTokenClient) {
      resolve(window.google.accounts.oauth2);
      return;
    }

    const SCRIPT_ID = "vz-gsi-client-script";
    let script = document.getElementById(SCRIPT_ID);
    if (!script) {
      script = document.createElement("script");
      script.id = SCRIPT_ID;
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    const startedAt = Date.now();
    const interval = setInterval(() => {
      if (window.google?.accounts?.oauth2?.initTokenClient) {
        clearInterval(interval);
        resolve(window.google.accounts.oauth2);
        return;
      }
      if (Date.now() - startedAt >= timeoutMs) {
        clearInterval(interval);
        reject(
          new Error("Google sign-in timed out while loading. Check connection or ad-blockers.")
        );
      }
    }, 150);
  });
}

async function requestGoogleAccountPicker() {
  const oauth2 = await ensureGoogleOauth2Script();

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    const timer = setTimeout(() => {
      finish(reject, new Error("Google account selection timed out."));
    }, 90000);

    const client = oauth2.initTokenClient({
      client_id: GOOGLE_CLIENT_ID,
      scope: "openid email profile",
      prompt: "select_account",
      callback: (tokenResponse) => {
        if (tokenResponse?.error) {
          finish(reject, new Error(tokenResponse.error_description || "Google sign-in cancelled."));
          return;
        }
        if (!tokenResponse?.access_token) {
          finish(reject, new Error("No Google access token received."));
          return;
        }
        finish(resolve, tokenResponse.access_token);
      },
      error_callback: (err) => {
        finish(reject, new Error(err?.message || "Could not open Google account chooser."));
      }
    });

    client.requestAccessToken({ prompt: "select_account" });
  });
}

export async function hydrateSessionOnBoot() {
  const existing = getCurrentSession();
  if (!existing) return null;

  const baseHydrated = buildNormalizedSession(
    existing,
    existing.email,
    existing.avatarKey
  );
  writeStoredSession(baseHydrated);

  let finalSession = baseHydrated;
  if (typeof hydrateAccountSession === "function") {
    const serverHydrated = await hydrateAccountSession({
      uid: baseHydrated.uid,
      token: baseHydrated.token
    });
    if (!serverHydrated) return null;
    finalSession = buildNormalizedSession(
      serverHydrated,
      serverHydrated.email || baseHydrated.email,
      serverHydrated.avatarKey || baseHydrated.avatarKey
    );
    writeStoredSession(finalSession);
  }

  emitHydrated(finalSession);
  return finalSession;
}

export function mountAuthModal(rootEl = document.body) {
  if (!rootEl) {
    return { open: () => {}, close: () => {}, skipToHome: () => {}, isOpen: () => false };
  }

  let screen = rootEl.querySelector("#vz-login-screen");
  if (!screen) {
    screen = document.createElement("div");
    screen.id = "vz-login-screen";
    screen.setAttribute("aria-hidden", "true");
    screen.style.cssText = [
      "position:fixed",
      "inset:0",
      "width:100vw",
      "height:100dvh",
      "display:none",
      "flex-direction:column",
      "justify-content:space-between",
      "padding:20px 22px 28px",
      "box-sizing:border-box",
      "overflow-y:auto",
      "z-index:10000",
      "color:#fff",
      "font-family:system-ui,-apple-system,sans-serif",
      "background:radial-gradient(circle at 85% 0%,rgba(139,61,255,0.42),transparent 42%),radial-gradient(circle at 50% 105%,rgba(124,58,237,0.52),transparent 48%),#07050d"
    ].join(";");

    screen.innerHTML = `
      <div style="display:flex;justify-content:flex-end;">
        <button type="button" id="vz-login-skip"
          style="background:rgba(255,255,255,0.07);color:#f3efff;border:1px solid rgba(255,255,255,0.16);border-radius:999px;padding:8px 16px;font-size:14px;font-weight:600;cursor:pointer;">
          Skip &gt;
        </button>
      </div>

      <div style="width:100%;max-width:420px;margin:0 auto;display:flex;flex-direction:column;gap:14px;">
        <div style="display:flex;flex-direction:column;align-items:center;text-align:center;margin-bottom:4px;">
          <div style="position:relative;width:104px;height:104px;border-radius:999px;background:radial-gradient(circle at 35% 25%,rgba(180,155,235,0.28),rgba(24,18,40,0.92));border:2px solid rgba(168,85,247,0.45);display:flex;align-items:center;justify-content:center;box-shadow:0 0 36px rgba(139,61,255,0.35);">
            <svg width="54" height="54" viewBox="0 0 24 24" fill="#d8d2e8" aria-hidden="true">
              <circle cx="12" cy="8" r="4" />
              <path d="M4 20c0-3.8 3.6-6 8-6s8 2.2 8 6" />
            </svg>
            <div style="position:absolute;right:0;bottom:2px;width:34px;height:34px;border-radius:999px;background:#120d1f;border:2px solid rgba(192,132,252,0.55);display:flex;align-items:center;justify-content:center;font-size:15px;">
              🔒
            </div>
          </div>
          <h1 id="vz-login-title" style="margin:18px 0 4px;font-size:30px;font-weight:800;letter-spacing:-0.02em;">Welcome Back 👋</h1>
          <p id="vz-login-subtitle" style="margin:0;color:#b8b0cc;font-size:15px;">Log in to continue</p>
        </div>

        <form id="vz-login-form" style="display:flex;flex-direction:column;gap:12px;">
          <div style="position:relative;display:flex;align-items:center;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.14);border-radius:999px;padding:0 16px;">
            <span style="color:#9e95b8;font-size:16px;margin-right:10px;">👤</span>
            <input id="vz-login-email" type="email" required autocomplete="email" placeholder="Email or username"
              style="width:100%;height:52px;background:transparent;border:none;outline:none;color:#fff;font-size:15px;" />
          </div>

          <div id="vz-setup-token-row" style="display:none;position:relative;align-items:center;background:rgba(255,255,255,0.05);border:1px solid rgba(192,132,252,0.45);border-radius:999px;padding:0 16px;">
            <span style="color:#c084fc;font-size:15px;margin-right:10px;">🔑</span>
            <input id="vz-setup-token" type="text" autocomplete="one-time-code" placeholder="Verification code / token"
              style="width:100%;height:52px;background:transparent;border:none;outline:none;color:#fff;font-size:15px;" />
          </div>

          <div id="vz-password-row" style="position:relative;display:flex;align-items:center;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.14);border-radius:999px;padding:0 16px;">
            <span style="color:#9e95b8;font-size:15px;margin-right:10px;">🔒</span>
            <input id="vz-login-password" type="password" autocomplete="current-password" placeholder="Password (6+ characters)"
              style="width:100%;height:52px;background:transparent;border:none;outline:none;color:#fff;font-size:15px;" />
            <button type="button" id="vz-toggle-pass" aria-label="Toggle password visibility"
              style="background:none;border:none;color:#b8b0cc;font-size:16px;cursor:pointer;padding:4px;">
              👁
            </button>
          </div>

          <div id="vz-avatar-preset-row" style="display:none;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:#cfc7e6;">
            <label style="flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:9px 10px;border-radius:999px;background:rgba(255,255,255,0.05);border:1px solid rgba(168,85,247,0.4);cursor:pointer;">
              <input type="radio" name="vzAvatarKey" value="${AVATAR_KEYS.primary}" checked />
              Preset 1
            </label>
            <label style="flex:1;display:flex;align-items:center;justify-content:center;gap:6px;padding:9px 10px;border-radius:999px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.14);cursor:pointer;">
              <input type="radio" name="vzAvatarKey" value="${AVATAR_KEYS.secondary}" />
              Preset 2
            </label>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;">
            <button type="button" id="vz-send-setup-code"
              style="display:none;background:none;border:none;color:#e9d5ff;font-size:13px;font-weight:600;cursor:pointer;padding:0;">
              Resend code
            </button>
            <button type="button" id="vz-forgot-pass"
              style="margin-left:auto;background:none;border:none;color:#c084fc;font-size:13px;font-weight:600;cursor:pointer;padding:0;">
              Forgot password?
            </button>
          </div>

          <div id="vz-login-status" style="display:none;color:#c4b5fd;font-size:13px;text-align:center;"></div>
          <div id="vz-login-error" style="display:none;color:#ff8a9e;font-size:13px;text-align:center;"></div>
          <div id="vz-login-banned-actions" style="display:none;justify-content:center;margin-top:2px;">
            <button type="button" id="vz-open-moderation"
              style="background:rgba(255,138,158,0.14);color:#ffd1d9;border:1px solid rgba(255,138,158,0.45);border-radius:999px;padding:7px 14px;font-size:12px;font-weight:600;cursor:pointer;">
              View Moderation / Appeal Status
            </button>
          </div>

          <button type="submit" id="vz-login-submit"
            style="width:100%;height:54px;border:none;border-radius:999px;background:linear-gradient(90deg,#d8d4f0 0%,#ffffff 100%);color:#120d1f;font-size:16px;font-weight:700;cursor:pointer;">
            Log In &gt;
          </button>
        </form>

        <div style="display:flex;align-items:center;gap:12px;color:#8e85a8;font-size:13px;margin:2px 0;">
          <span style="flex:1;height:1px;background:rgba(255,255,255,0.12);"></span>
          <span>or</span>
          <span style="flex:1;height:1px;background:rgba(255,255,255,0.12);"></span>
        </div>

        <button type="button" id="vz-google-btn"
          style="width:100%;height:54px;border-radius:999px;background:rgba(255,255,255,0.05);border:1.5px solid rgba(168,85,247,0.65);color:#fff;font-size:15px;font-weight:600;display:flex;align-items:center;justify-content:center;gap:10px;cursor:pointer;">
          <span style="font-weight:800;font-size:17px;">G</span>
          <span>Continue with Google</span>
        </button>

        <div style="text-align:center;font-size:14px;color:#b8b0cc;margin-top:4px;">
          <span id="vz-switch-text">Don't have an account?</span>
          <button type="button" id="vz-switch-mode"
            style="background:none;border:none;color:#c084fc;font-weight:700;font-size:14px;cursor:pointer;margin-left:4px;">
            Sign Up
          </button>
        </div>
      </div>

      <div style="height:8px;"></div>
    `;
    rootEl.appendChild(screen);
  }

  let currentMode = "login";
  let lastBannedPayload = null;
  const titleEl = screen.querySelector("#vz-login-title");
  const subtitleEl = screen.querySelector("#vz-login-subtitle");
  const formEl = screen.querySelector("#vz-login-form");
  const emailEl = /** @type {HTMLInputElement | null} */ (screen.querySelector("#vz-login-email"));
  const setupTokenRow = screen.querySelector("#vz-setup-token-row");
  const setupTokenEl = /** @type {HTMLInputElement | null} */ (screen.querySelector("#vz-setup-token"));
  const passEl = /** @type {HTMLInputElement | null} */ (screen.querySelector("#vz-login-password"));
  const presetRow = screen.querySelector("#vz-avatar-preset-row");
  const togglePassBtn = screen.querySelector("#vz-toggle-pass");
  const resendCodeBtn = /** @type {HTMLButtonElement | null} */ (screen.querySelector("#vz-send-setup-code"));
  const forgotBtn = /** @type {HTMLButtonElement | null} */ (screen.querySelector("#vz-forgot-pass"));
  const submitBtn = /** @type {HTMLButtonElement | null} */ (screen.querySelector("#vz-login-submit"));
  const googleBtn = /** @type {HTMLButtonElement | null} */ (screen.querySelector("#vz-google-btn"));
  const switchTextEl = screen.querySelector("#vz-switch-text");
  const switchModeBtn = screen.querySelector("#vz-switch-mode");
  const skipBtn = screen.querySelector("#vz-login-skip");
  const statusEl = screen.querySelector("#vz-login-status");
  const errorEl = screen.querySelector("#vz-login-error");
  const bannedActionsEl = /** @type {HTMLElement | null} */ (screen.querySelector("#vz-login-banned-actions"));
  const openModerationBtn = screen.querySelector("#vz-open-moderation");

  const setStatus = (msg) => {
    if (!statusEl) return;
    if (!msg) {
      statusEl.style.display = "none";
      statusEl.textContent = "";
      return;
    }
    statusEl.textContent = msg;
    statusEl.style.display = "block";
  };

  const setBannedActionsVisible = (visible) => {
    if (!bannedActionsEl) return;
    bannedActionsEl.style.display = visible ? "flex" : "none";
  };

  const setError = (msg, { banned = false } = {}) => {
    if (!errorEl) return;
    if (!msg) {
      errorEl.style.display = "none";
      errorEl.textContent = "";
      setBannedActionsVisible(false);
      return;
    }
    errorEl.textContent = msg;
    errorEl.style.display = "block";
    setBannedActionsVisible(banned);
  };

  const isBannedAuthError = (err) =>
    err?.code === "ACCOUNT_BANNED" ||
    (err?.status === 403 &&
      (Boolean(err?.banReason) || /banned/i.test(String(err?.message || ""))));

  const formatBannedMessage = (err) => {
    const base = err?.message || "This account is banned.";
    return err?.banReason ? `${base} Reason: ${err.banReason}` : base;
  };

  const enterBannedProfileForAppeal = (payload = {}) => {
    const email = normalizeEmail(payload.email || emailEl?.value || "");
    const banReason = String(
      payload.banReason ||
        payload.moderation?.banReason ||
        payload.user?.banReason ||
        "Community guidelines enforcement"
    ).trim();
    const uid = String(
      payload.uid || payload.user?.uid || payload.profile?.uid || ""
    ).trim();
    const token = String(payload.token || "").trim();
    const moderation = {
      ...(payload.moderation || {}),
      banned: true,
      banReason
    };
    const userObj = {
      ...(payload.user || {}),
      ...(uid ? { uid } : {}),
      ...(email ? { email } : {}),
      ...(token ? { token } : {}),
      banned: true,
      banReason
    };

    lastBannedPayload = {
      uid,
      token,
      email,
      banReason,
      moderation,
      user: userObj,
      profile: payload.profile || userObj
    };

    if (token || uid || email) {
      const existing = getCurrentSession() || {};
      writeStoredSession(
        buildNormalizedSession(
          {
            ...existing,
            ...userObj,
            ...(token ? { token } : {}),
            banned: true,
            banReason
          },
          email || existing.email
        )
      );
    }

    try {
      setProfileSessionState?.({
        uid,
        user: userObj,
        profile: payload.profile || userObj,
        moderation
      });
    } catch (_) {}

    emitSessionEvent("vezlivo:account-banned", {
      ...lastBannedPayload,
      error: payload.error || "This account is banned."
    });

    close();
    navigateToPage("profile", {
      banned: true,
      banReason,
      moderation,
      user: userObj,
      profile: payload.profile || userObj,
      activeTab: "videos",
      clearAuthPrompt: true
    });
  };

  const applyMode = (mode) => {
    currentMode = mode === "register" || mode === "setup" ? mode : "login";

    if (setupTokenRow) {
      setupTokenRow.style.display = currentMode === "setup" ? "flex" : "none";
    }
    if (setupTokenEl) {
      setupTokenEl.required = currentMode === "setup";
    }
    if (passEl) {
      passEl.required = currentMode === "register" || currentMode === "setup";
      passEl.autocomplete = currentMode === "login" ? "current-password" : "new-password";
      passEl.placeholder =
        currentMode === "setup" ? "New password (6+ characters)" : "Password (6+ characters)";
    }
    if (presetRow) {
      presetRow.style.display = currentMode === "register" ? "flex" : "none";
    }
    if (resendCodeBtn) {
      resendCodeBtn.style.display = currentMode === "setup" ? "inline-block" : "none";
    }

    if (currentMode === "register") {
      if (titleEl) titleEl.textContent = "Create Account ✨";
      if (subtitleEl) subtitleEl.textContent = "Sign up with your email and password";
      if (submitBtn) submitBtn.textContent = "Sign Up >";
      if (switchTextEl) switchTextEl.textContent = "Already have an account?";
      if (switchModeBtn) switchModeBtn.textContent = "Log In";
    } else if (currentMode === "setup") {
      if (titleEl) titleEl.textContent = "Set Password 🔑";
      if (subtitleEl) subtitleEl.textContent = "Enter your verification code and new password";
      if (submitBtn) submitBtn.textContent = "Save Password >";
      if (switchTextEl) switchTextEl.textContent = "Back to";
      if (switchModeBtn) switchModeBtn.textContent = "Log In";
    } else {
      if (titleEl) titleEl.textContent = "Welcome Back 👋";
      if (subtitleEl) subtitleEl.textContent = "Log in to continue";
      if (submitBtn) submitBtn.textContent = "Log In >";
      if (switchTextEl) switchTextEl.textContent = "Don't have an account?";
      if (switchModeBtn) switchModeBtn.textContent = "Sign Up";
    }

    setError("");
    setStatus("");
  };

  const close = () => {
    screen.style.display = "none";
    screen.setAttribute("aria-hidden", "true");
    setError("");
    setStatus("");
  };

  const skipToHome = () => {
    close();
    emitSessionEvent("vezlivo:auth-skipped", { target: "home", clearAuthPrompt: true, forceGuest: true });
    navigateToPage("home", { clearAuthPrompt: true, forceGuest: true });
  };

  const open = (mode = "login") => {
    applyMode(mode);
    if (emailEl) emailEl.value = "";
    if (passEl) passEl.value = "";
    if (setupTokenEl) setupTokenEl.value = "";
    screen.style.display = "flex";
    screen.setAttribute("aria-hidden", "false");
  };

  const startPasswordSetup = async (email) => {
    const cleanEmail = normalizeEmail(email);
    if (!cleanEmail) {
      applyMode("setup");
      setError("Enter your email address first to request a verification code.");
      return;
    }

    setError("");
    setStatus("Requesting verification code...");
    if (forgotBtn) forgotBtn.disabled = true;
    if (resendCodeBtn) resendCodeBtn.disabled = true;

    try {
      const data = await requestPasswordSetupCode(cleanEmail);
      applyMode("setup");
      setStatus(data?.message || "If that account exists, a verification code was sent.");
    } catch (err) {
      applyMode("setup");
      setError(err?.message || "Could not request password setup.");
    } finally {
      if (forgotBtn) forgotBtn.disabled = false;
      if (resendCodeBtn) resendCodeBtn.disabled = false;
    }
  };

  skipBtn?.addEventListener("click", skipToHome);

  openModerationBtn?.addEventListener("click", () => {
    enterBannedProfileForAppeal(lastBannedPayload || { email: emailEl?.value });
  });

  togglePassBtn?.addEventListener("click", () => {
    if (!passEl) return;
    passEl.type = passEl.type === "password" ? "text" : "password";
  });

  switchModeBtn?.addEventListener("click", () => {
    applyMode(currentMode === "login" ? "register" : "login");
  });

  forgotBtn?.addEventListener("click", () => {
    void startPasswordSetup(emailEl?.value);
  });

  resendCodeBtn?.addEventListener("click", () => {
    void startPasswordSetup(emailEl?.value);
  });

  googleBtn?.addEventListener("click", async () => {
    emitSessionEvent("vezlivo:google-auth-requested", { mode: currentMode });
    setError("");
    setStatus("Opening Google account chooser...");
    if (googleBtn) googleBtn.disabled = true;

    try {
      const accessToken = await requestGoogleAccountPicker();
      const sessionData = await postAuthJson("/auth/google", { access_token: accessToken });

      if (sessionData?.banned || sessionData?.code === "ACCOUNT_BANNED") {
        enterBannedProfileForAppeal({
          ...sessionData,
          error: sessionData?.error || "This account is banned."
        });
        return;
      }

      let nextSession = buildNormalizedSession(
        sessionData,
        sessionData.email || "",
        sessionData.avatarKey || AVATAR_KEYS.primary
      );
      writeStoredSession(nextSession);

      if (typeof hydrateAccountSession === "function") {
        const serverHydrated = await hydrateAccountSession({
          uid: nextSession.uid,
          token: nextSession.token
        });
        if (serverHydrated) {
          nextSession = buildNormalizedSession(
            serverHydrated,
            serverHydrated.email || nextSession.email,
            serverHydrated.avatarKey || nextSession.avatarKey
          );
          writeStoredSession(nextSession);
        }
      }

      emitHydrated(nextSession);
      close();
    } catch (err) {
      setStatus("");
      if (isBannedAuthError(err)) {
        setError(formatBannedMessage(err), { banned: true });
        enterBannedProfileForAppeal({
          uid: err?.uid,
          token: err?.token,
          email: err?.email,
          banReason: err?.banReason,
          user: err?.user,
          profile: err?.profile,
          moderation: err?.moderation,
          error: err?.message
        });
        return;
      }
      setError(err?.message || "Google sign-in failed. Please try again.");
    } finally {
      if (googleBtn) googleBtn.disabled = false;
    }
  });

  formEl?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = normalizeEmail(emailEl?.value);
    if (!email) {
      setError("Please enter a valid email address.");
      return;
    }

    const password = String(passEl?.value || "");
    const selectedAvatarKey =
      /** @type {HTMLInputElement | null} */ (
        screen.querySelector('input[name="vzAvatarKey"]:checked')
      )?.value || AVATAR_KEYS.primary;

    setError("");
    setStatus("");
    if (submitBtn) submitBtn.disabled = true;

    try {
      if (currentMode === "setup") {
        const token = String(setupTokenEl?.value || "").trim();
        if (!token) {
          setError("Please enter your verification code.");
          return;
        }
        if (password.length < 6) {
          setError("New password must be at least 6 characters.");
          return;
        }

        await completePasswordSetup({ email, token, password });
        if (setupTokenEl) setupTokenEl.value = "";
        if (passEl) passEl.value = "";
        applyMode("login");
        setStatus("Password updated. Log in with your new password.");
        return;
      }

      if (currentMode === "register" && password.length < 6) {
        setError("Password must be at least 6 characters.");
        return;
      }

      const sessionData = await requestEmailSession({
        email,
        password,
        mode: currentMode,
        avatarKey: currentMode === "register" ? selectedAvatarKey : undefined
      });

      if (sessionData?.banned || sessionData?.code === "ACCOUNT_BANNED") {
        enterBannedProfileForAppeal({
          ...sessionData,
          email,
          error: sessionData?.error || "This account is banned."
        });
        return;
      }

      let nextSession = buildNormalizedSession(sessionData, email, selectedAvatarKey);
      writeStoredSession(nextSession);

      if (typeof hydrateAccountSession === "function") {
        const serverHydrated = await hydrateAccountSession({
          uid: nextSession.uid,
          token: nextSession.token
        });
        if (serverHydrated) {
          nextSession = buildNormalizedSession(
            serverHydrated,
            serverHydrated.email || email,
            serverHydrated.avatarKey || nextSession.avatarKey
          );
          writeStoredSession(nextSession);
        }
      }

      emitHydrated(nextSession);
      close();
    } catch (err) {
      if (isBannedAuthError(err)) {
        setError(formatBannedMessage(err), { banned: true });
        enterBannedProfileForAppeal({
          uid: err?.uid,
          token: err?.token,
          email: err?.email || email,
          banReason: err?.banReason,
          user: err?.user,
          profile: err?.profile,
          moderation: err?.moderation,
          error: err?.message
        });
        return;
      }
      if (currentMode === "login" && (err?.status === 404 || err?.code === "ACCOUNT_NOT_FOUND")) {
        applyMode("register");
        setError("No account found for that email. Switched to Sign Up — enter a 6+ char password.");
        return;
      }
      if (currentMode === "register" && (err?.status === 409 || err?.code === "EMAIL_EXISTS")) {
        applyMode("login");
        setError("That email is already registered. Switched to Log In.");
        return;
      }
      if (err?.status === 403 || err?.code === "PASSWORD_SETUP_REQUIRED") {
        await startPasswordSetup(email);
        setError("This account needs a password before signing in.");
        return;
      }
      setError(err?.message || "Could not sign in. Please try again.");
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  const api = {
    open,
    close,
    skipToHome,
    isOpen: () => screen.style.display === "flex",
    logout: async () => {
      const current = getCurrentSession();
      try {
        await logoutAccount({ token: current?.token || "" });
      } catch (_) {
        writeStoredSession(null);
      }
      close();
      window.vezlivoSession = null;
      emitSessionEvent("vezlivo:logged-out", {});
    }
  };

  window.vezlivoAuth = api;
  return api;
}
