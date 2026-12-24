import {
  readStoredSession,
  getBackendUrl,
  writeStoredSession as writePlatformSession,
  clearStoredSession,
  hydrateAccountSession,
  readVaultedAvatar,
  saveVaultedAvatar
} from "./platform.js";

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
    raw.uid ||
      raw.id ||
      raw.user?.uid ||
      raw.profile?.uid ||
      (resolvedEmail ? `email:${resolvedEmail}` : "")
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
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
    writePlatformSession?.(session);
  } catch (_) {}
}

function getCurrentSession() {
  const fromPlatform = readStoredSession?.();
  if (fromPlatform && (fromPlatform.token || fromPlatform.uid || fromPlatform.email)) {
    return fromPlatform;
  }
  try {
    const raw = localStorage.getItem(SESSION_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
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
    if (serverHydrated) {
      finalSession = buildNormalizedSession(
        serverHydrated,
        serverHydrated.email || baseHydrated.email,
        serverHydrated.avatarKey || baseHydrated.avatarKey
      );
      writeStoredSession(finalSession);
    }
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
  const titleEl = screen.querySelector("#vz-login-title");
  const subtitleEl = screen.querySelector("#vz-login-subtitle");
  const formEl = screen.querySelector("#vz-login-form");
  const emailEl = screen.querySelector("#vz-login-email");
  const setupTokenRow = screen.querySelector("#vz-setup-token-row");
  const setupTokenEl = screen.querySelector("#vz-setup-token");
  const passEl = screen.querySelector("#vz-login-password");
  const presetRow = screen.querySelector("#vz-avatar-preset-row");
  const togglePassBtn = screen.querySelector("#vz-toggle-pass");
  const resendCodeBtn = screen.querySelector("#vz-send-setup-code");
  const forgotBtn = screen.querySelector("#vz-forgot-pass");
  const submitBtn = screen.querySelector("#vz-login-submit");
  const googleBtn = screen.querySelector("#vz-google-btn");
  const switchTextEl = screen.querySelector("#vz-switch-text");
  const switchModeBtn = screen.querySelector("#vz-switch-mode");
  const skipBtn = screen.querySelector("#vz-login-skip");
  const statusEl = screen.querySelector("#vz-login-status");
  const errorEl = screen.querySelector("#vz-login-error");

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

  const setError = (msg) => {
    if (!errorEl) return;
    if (!msg) {
      errorEl.style.display = "none";
      errorEl.textContent = "";
      return;
    }
    errorEl.textContent = msg;
    errorEl.style.display = "block";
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
    emitSessionEvent("vezlivo:auth-skipped", { target: "home" });
    if (typeof window.vezlivoNavigate === "function") {
      window.vezlivoNavigate("home");
    } else {
      window.dispatchEvent(new CustomEvent("vezlivo:navigate", { detail: { page: "home" } }));
    }
  };

  const open = (mode = "login") => {
    applyMode(mode);
    const existing = getCurrentSession();
    if (emailEl && existing?.email) emailEl.value = existing.email;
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

  togglePassBtn?.addEventListener("click", () => {
    if (!passEl) return;
    passEl.type = passEl.type === "password" ? "text" : "password";
  });

  switchModeBtn?.addEventListener("click", () => {
    applyMode(currentMode === "login" ? "register" : "login");
  });

  forgotBtn?.addEventListener("click", () => {
    startPasswordSetup(emailEl?.value);
  });

  resendCodeBtn?.addEventListener("click", () => {
    startPasswordSetup(emailEl?.value);
  });

  googleBtn?.addEventListener("click", async () => {
    emitSessionEvent("vezlivo:google-auth-requested", { mode: currentMode });
    setError("");
    setStatus("Opening Google account chooser...");
    if (googleBtn) googleBtn.disabled = true;

    try {
      const accessToken = await requestGoogleAccountPicker();
      const sessionData = await postAuthJson("/auth/google", { access_token: accessToken });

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
      screen.querySelector('input[name="vzAvatarKey"]:checked')?.value || AVATAR_KEYS.primary;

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
    logout: () => {
      writeStoredSession(null);
      window.vezlivoSession = null;
      emitSessionEvent("vezlivo:account-logged-out", {});
    }
  };

  window.vezlivoAuth = api;
  return api;
}

import { getLikeStateFromDO, toggleLikeInDO } from "./likes-store.js";
export { VideoLikes } from "./videolikes.js";
export { UserActivity } from "./useractivity.js";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,PUT,POST,PATCH,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization,X-User-Id"
};

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
const SETUP_TOKEN_TTL_SEC = 60 * 15; // 15 minutes
const MAX_NOTIFICATIONS_PER_USER = 100;
const MAX_LIKED_ITEMS_PER_USER = 200;

const DEFAULT_AVATAR_KEYS = {
  primary: "avatars/default-1.png",
  secondary: "avatars/default-2.png"
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders }
  });

function getBearerToken(request) {
  const auth = (request.headers.get("Authorization") || "").trim();
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return "";
}

function getHeaderUid(request, url) {
  const headerUid = (request.headers.get("X-User-Id") || "").trim();
  if (headerUid) return headerUid;
  const queryUid = (url?.searchParams?.get("uid") || "").trim();
  if (queryUid) return queryUid;
  return "";
}

function normalizeEmail(raw) {
  const email = String(raw || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : "";
}

function normalizeHandle(raw, fallbackEmail = "") {
  const cleaned = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9._-]/g, "");
  if (cleaned) return `@${cleaned}`;
  const prefix = fallbackEmail.split("@")[0]?.replace(/[^a-z0-9._-]/g, "") || "member";
  return `@${prefix}`;
}

function sanitizeAvatarKey(raw, fallback = DEFAULT_AVATAR_KEYS.primary) {
  const cleaned = String(raw || "").trim().replace(/^\/+/, "");
  if (!cleaned || cleaned.includes("..")) return fallback;
  return cleaned;
}

function appendVersionParam(urlStr, version) {
  const clean = String(urlStr || "").trim();
  if (!clean || !version) return clean;
  const sep = clean.includes("?") ? "&" : "?";
  return `${clean}${sep}v=${encodeURIComponent(String(version))}`;
}

function makeHexToken(byteLen = 24) {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(raw) {
  const bytes = new TextEncoder().encode(String(raw || ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashPassword(password, saltHex) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: enc.encode(saltHex),
      iterations: 100000,
      hash: "SHA-256"
    },
    keyMaterial,
    256
  );
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function extFromContentType(ct) {
  const clean = String(ct || "").toLowerCase();
  if (clean.includes("png")) return "png";
  if (clean.includes("webp")) return "webp";
  if (clean.includes("gif")) return "gif";
  return "jpg";
}

function extFromVideoFilename(filename, contentType) {
  const lowerName = String(filename || "").toLowerCase();
  if (lowerName.endsWith(".mov")) return "mov";
  if (lowerName.endsWith(".webm")) return "webm";
  if (lowerName.endsWith(".m4v")) return "m4v";
  if (lowerName.endsWith(".mp4")) return "mp4";

  const cleanCt = String(contentType || "").toLowerCase();
  if (cleanCt.includes("quicktime") || cleanCt.includes("mov")) return "mov";
  if (cleanCt.includes("webm")) return "webm";
  return "mp4";
}

function buildSingleAvatarUrl(origin, uid, key, version = "") {
  const cleanKey = sanitizeAvatarKey(key, DEFAULT_AVATAR_KEYS.primary);
  let baseUrl = "";
  if (uid && cleanKey.startsWith(`${uid}/`)) {
    baseUrl = `${origin}/profile/avatar?uid=${encodeURIComponent(uid)}&key=${encodeURIComponent(cleanKey)}`;
  } else {
    baseUrl = `${origin}/avatars/${encodeURIComponent(cleanKey)}`;
  }
  return appendVersionParam(baseUrl, version);
}

function buildAvatarUrls(origin, avatarKey, secondaryAvatarKey, uid = "", version = "") {
  return {
    avatarUrl: buildSingleAvatarUrl(origin, uid, avatarKey, version),
    secondaryAvatarUrl: buildSingleAvatarUrl(origin, uid, secondaryAvatarKey, version)
  };
}

async function resolveUid(request, url, kv) {
  const token = getBearerToken(request);
  if (token && kv) {
    const session = await kv.get(`session:${token}`, "json");
    if (session?.uid) {
      return { uid: String(session.uid).trim(), token, authenticated: true };
    }
    return { uid: "", token, authenticated: false };
  }
  const fallbackUid = getHeaderUid(request, url);
  return { uid: fallbackUid, token, authenticated: false };
}

async function loadUsersMap(kv, uids = []) {
  const uniqueUids = [...new Set(uids.map((u) => String(u || "").trim()).filter(Boolean))];
  if (!kv || !uniqueUids.length) return new Map();

  const entries = await Promise.all(
    uniqueUids.map(async (uid) => {
      try {
        const user = await kv.get(`user:${uid}`, "json");
        return [uid, user && typeof user === "object" ? user : null];
      } catch (_) {
        return [uid, null];
      }
    })
  );
  return new Map(entries);
}

async function resolveItemOwnerUid(kv, kind, itemId, fallbackOwnerUid = "", fallbackOwnerHandle = "") {
  if (!kv) return String(fallbackOwnerUid || "").trim();

  if (kind === "video") {
    const rec = await kv.get(`video:${itemId}`, "json");
    if (rec?.uid) return String(rec.uid).trim();
    const index = (await kv.get("videos:index", "json")) || [];
    const match = Array.isArray(index)
      ? index.find((v) => String(v?.id || "") === String(itemId))
      : null;
    if (match?.uid || match?.authorUid) {
      return String(match.uid || match.authorUid).trim();
    }
  } else if (kind === "post") {
    const posts = (await kv.get("posts:list", "json")) || [];
    const match = Array.isArray(posts)
      ? posts.find((p) => String(p?.id || "") === String(itemId))
      : null;
    if (match?.authorUid || match?.uid) {
      return String(match.authorUid || match.uid).trim();
    }
  }

  if (fallbackOwnerUid) return String(fallbackOwnerUid).trim();

  const cleanHandle = String(fallbackOwnerHandle || "").trim().toLowerCase().replace(/^@+/, "");
  if (cleanHandle) {
    const mapped = await kv.get(`handle:${cleanHandle}`);
    if (mapped) return String(mapped).trim();
  }
  return "";
}

function getActivityStub(env, targetUid) {
  if (!env?.ACTIVITY_DO || !targetUid) return null;
  const id = env.ACTIVITY_DO.idFromName(String(targetUid));
  return env.ACTIVITY_DO.get(id);
}

async function fetchUserNotifications(env, kv, targetUid) {
  const stub = getActivityStub(env, targetUid);
  if (stub) {
    try {
      const res = await stub.fetch("https://activity-do/notifications", { method: "GET" });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        return Array.isArray(data?.notifications) ? data.notifications : [];
      }
    } catch (_) {
      // fall through to KV fallback
    }
  }
  if (!kv) return [];
  const raw = (await kv.get(`notifs:${targetUid}`, "json")) || [];
  return Array.isArray(raw) ? raw : [];
}

async function markUserNotificationsRead(env, kv, targetUid, ids = null) {
  const stub = getActivityStub(env, targetUid);
  if (stub) {
    try {
      const res = await stub.fetch("https://activity-do/read", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids })
      });
      if (res.ok) return;
    } catch (_) {
      // fall through to KV fallback
    }
  }
  if (!kv) return;
  const key = `notifs:${targetUid}`;
  const raw = (await kv.get(key, "json")) || [];
  const list = Array.isArray(raw) ? raw : [];
  const idSet = Array.isArray(ids) ? new Set(ids.map(String)) : null;
  const next = list.map((n) =>
    !idSet || idSet.has(String(n?.id || "")) ? { ...n, read: true } : n
  );
  await kv.put(key, JSON.stringify(next), { expirationTtl: 60 * 60 * 24 * 60 });
}

async function upsertUserNotification(env, kv, ownerUid, notif, remove = false) {
  if (!ownerUid || !notif?.id) return;

  const stub = getActivityStub(env, ownerUid);
  if (stub) {
    try {
      const res = await stub.fetch("https://activity-do/upsert", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notification: notif, remove })
      });
      if (res.ok) return;
    } catch (_) {
      // fall through to KV fallback
    }
  }

  if (!kv) return;
  const key = `notifs:${ownerUid}`;
  const current = (await kv.get(key, "json")) || [];
  const list = Array.isArray(current) ? current : [];
  const filtered = list.filter((n) => String(n?.id || "") !== String(notif.id));
  const next = remove ? filtered : [notif, ...filtered].slice(0, MAX_NOTIFICATIONS_PER_USER);
  await kv.put(key, JSON.stringify(next), { expirationTtl: 60 * 60 * 24 * 60 });
}

async function recordUserLike(kv, uid, kind, itemId, liked) {
  if (!kv || !uid || !itemId) return;
  const cleanKind = String(kind || "video").trim();
  const key = `liked:${cleanKind}:${uid}`;
  const current = (await kv.get(key, "json")) || [];
  const list = Array.isArray(current) ? current : [];
  const filtered = list.filter((entry) => String(entry?.id || "") !== String(itemId));
  const next = liked
    ? [{ id: String(itemId), kind: cleanKind, likedAt: Date.now() }, ...filtered].slice(
        0,
        MAX_LIKED_ITEMS_PER_USER
      )
    : filtered;
  await kv.put(key, JSON.stringify(next));
}

function enrichFeedItemWithProfile(item, usersMap, origin) {
  if (!item || typeof item !== "object") return item;
  const uid = String(item.uid || item.authorUid || "").trim();
  const user = uid ? usersMap.get(uid) : null;
  if (!user) return item;

  const avatarKey = sanitizeAvatarKey(
    user.avatarKey || item.avatarKey,
    DEFAULT_AVATAR_KEYS.primary
  );
  const version = user.avatarUpdatedAt || user.updatedAt || item.avatarUpdatedAt || "";
  const publicAvatarUrl = buildSingleAvatarUrl(origin, uid, avatarKey, version);

  return {
    ...item,
    uid,
    author: user.name || item.author || "Member",
    handle: user.handle || item.handle || "",
    email: user.email || item.email || "",
    avatarKey,
    avatar: publicAvatarUrl,
    avatarUrl: publicAvatarUrl,
    avatarUpdatedAt: version
  };
}

async function attachLikesToItems(items, env, kind, viewerUid = "", authenticated = false) {
  if (!env.LIKES_DO || !Array.isArray(items) || !items.length) return items;
  const effectiveViewerUid = authenticated ? String(viewerUid || "").trim() : "";

  return Promise.all(
    items.map(async (item) => {
      if (!item?.id) return { ...item, liked: false };
      try {
        const state = await getLikeStateFromDO(env, {
          kind,
          itemId: item.id,
          userId: effectiveViewerUid
        });
        if (!state || state.ok === false) {
          return { ...item, liked: false };
        }
        return {
          ...item,
          likes: Number(state.count ?? item.likes ?? 0),
          liked: effectiveViewerUid ? Boolean(state.liked) : false
        };
      } catch (_) {
        return { ...item, liked: false };
      }
    })
  );
}

async function handleEmailAuth(request, url, kv, mode) {
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
  const body = await request.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  const password = String(body.password || "");
  const name = String(body.name || "").trim() || "Member";
  const handle = normalizeHandle(body.handle || body.username, email);

  if (!email) {
    return json({ ok: false, error: "Valid email required" }, 400);
  }

  const primaryKey = sanitizeAvatarKey(body.avatarKey || body.avatar, DEFAULT_AVATAR_KEYS.primary);
  const secondaryKey = sanitizeAvatarKey(
    body.secondaryAvatarKey || body.secondaryAvatar,
    DEFAULT_AVATAR_KEYS.secondary
  );

  const authKey = `auth:email:${email}`;
  const existingAuth = await kv.get(authKey, "json");
  const now = Date.now();

  if (mode === "register") {
    if (existingAuth) {
      return json({ ok: false, code: "EMAIL_EXISTS", error: "Email already registered" }, 409);
    }
    if (password.length < 6) {
      return json({ ok: false, error: "Password must be at least 6 characters" }, 400);
    }

    const uid = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const token = makeHexToken(24);
    const salt = makeHexToken(8);
    const passwordHash = await hashPassword(password, salt);
    const authRecord = { uid, email, handle, salt, passwordHash, createdAt: now };

    const { avatarUrl, secondaryAvatarUrl } = buildAvatarUrls(
      url.origin,
      primaryKey,
      secondaryKey,
      uid,
      now
    );

    const user = {
      uid,
      email,
      name,
      handle,
      avatar: avatarUrl,
      avatarUrl,
      avatarKey: primaryKey,
      avatarUpdatedAt: now,
      secondaryAvatarKey: secondaryKey,
      secondaryAvatarUrl,
      createdAt: now,
      updatedAt: now
    };

    await kv.put(authKey, JSON.stringify(authRecord));
    await kv.put(`user:${uid}`, JSON.stringify(user));
    await kv.put(`handle:${handle.replace(/^@+/, "")}`, uid);
    await kv.put(`session:${token}`, JSON.stringify({ uid, email, createdAt: now }), {
      expirationTtl: 60 * 60 * 24 * 30
    });

    return json(
      {
        ok: true,
        uid,
        token,
        email,
        avatarKey: primaryKey,
        secondaryAvatarKey: secondaryKey,
        avatarUrl,
        secondaryAvatarUrl,
        source: "kv",
        user
      },
      201
    );
  }

  const failKey = `auth:fail:${email}`;
  const failState = (await kv.get(failKey, "json")) || { count: 0, lockedUntil: 0 };

  if (failState.lockedUntil && now < failState.lockedUntil) {
    const retryAfterSec = Math.ceil((failState.lockedUntil - now) / 1000);
    return json(
      { ok: false, error: `Too many failed attempts. Try again in ${retryAfterSec}s.` },
      429
    );
  }

  if (!existingAuth) {
    return json(
      {
        ok: false,
        code: "ACCOUNT_NOT_FOUND",
        error: "No account found with that email. Please sign up."
      },
      404
    );
  }

  if (!existingAuth.passwordHash || !existingAuth.salt) {
    return json(
      {
        ok: false,
        code: "PASSWORD_SETUP_REQUIRED",
        error: "This account needs a password setup or reset before signing in."
      },
      403
    );
  }

  if (!password) {
    return json({ ok: false, error: "Password required" }, 401);
  }

  const candidateHash = await hashPassword(password, existingAuth.salt);
  const validPassword = timingSafeEqualHex(candidateHash, existingAuth.passwordHash);
  if (!validPassword) {
    const nextCount = (failState.count || 0) + 1;
    const lockedUntil = nextCount >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : 0;
    await kv.put(failKey, JSON.stringify({ count: nextCount, lockedUntil }), {
      expirationTtl: 60 * 60
    });
    return json(
      {
        ok: false,
        error:
          lockedUntil > 0
            ? "Too many failed attempts. Locked for 15 minutes."
            : "Invalid email or password"
      },
      lockedUntil > 0 ? 429 : 401
    );
  }

  await kv.delete(failKey);

  const uid = existingAuth.uid;
  const token = makeHexToken(24);
  const currentUser = (await kv.get(`user:${uid}`, "json")) || { uid };

  const resolvedPrimaryKey = sanitizeAvatarKey(
    currentUser.avatarKey || (body.avatarKey ? primaryKey : DEFAULT_AVATAR_KEYS.primary),
    DEFAULT_AVATAR_KEYS.primary
  );
  const resolvedSecondaryKey = sanitizeAvatarKey(
    currentUser.secondaryAvatarKey ||
      (body.secondaryAvatarKey ? secondaryKey : DEFAULT_AVATAR_KEYS.secondary),
    DEFAULT_AVATAR_KEYS.secondary
  );
  const version = currentUser.avatarUpdatedAt || currentUser.updatedAt || now;
  const resolvedUrls = buildAvatarUrls(
    url.origin,
    resolvedPrimaryKey,
    resolvedSecondaryKey,
    uid,
    version
  );

  const user = {
    ...currentUser,
    uid,
    email,
    name: currentUser.name || name,
    handle: currentUser.handle || existingAuth.handle || handle,
    avatarKey: resolvedPrimaryKey,
    secondaryAvatarKey: resolvedSecondaryKey,
    avatar: resolvedUrls.avatarUrl,
    avatarUrl: resolvedUrls.avatarUrl,
    secondaryAvatarUrl: resolvedUrls.secondaryAvatarUrl,
    avatarUpdatedAt: version,
    lastSignInAt: now,
    updatedAt: currentUser.updatedAt || now
  };

  await kv.put(`user:${uid}`, JSON.stringify(user));
  await kv.put(`handle:${String(user.handle || "").replace(/^@+/, "")}`, uid);
  await kv.put(`session:${token}`, JSON.stringify({ uid, email, createdAt: now }), {
    expirationTtl: 60 * 60 * 24 * 30
  });

  return json({
    ok: true,
    uid,
    token,
    email,
    avatarKey: resolvedPrimaryKey,
    secondaryAvatarKey: resolvedSecondaryKey,
    avatarUrl: resolvedUrls.avatarUrl,
    secondaryAvatarUrl: resolvedUrls.secondaryAvatarUrl,
    source: "kv",
    user
  });
}

async function handleRequestPasswordSetup(request, kv) {
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
  const body = await request.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  if (!email) return json({ ok: false, error: "Valid email required" }, 400);

  const authRecord = await kv.get(`auth:email:${email}`, "json");
  if (authRecord) {
    const rawToken = makeHexToken(24);
    const tokenHash = await sha256Hex(rawToken);
    await kv.put(
      `auth:setup:${tokenHash}`,
      JSON.stringify({ email, uid: authRecord.uid, createdAt: Date.now() }),
      { expirationTtl: SETUP_TOKEN_TTL_SEC }
    );
  }

  return json({ ok: true, message: "If that account exists, a verification code was sent." });
}

async function handleCompletePasswordSetup(request, kv) {
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
  const body = await request.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  const rawToken = String(body.token || "").trim();
  const newPassword = String(body.password || "");

  if (!email || !rawToken || newPassword.length < 6) {
    return json({ ok: false, error: "Email, valid token, and 6+ char password required" }, 400);
  }

  const tokenHash = await sha256Hex(rawToken);
  const setupKey = `auth:setup:${tokenHash}`;
  const challenge = await kv.get(setupKey, "json");
  if (!challenge || challenge.email !== email) {
    return json({ ok: false, error: "Invalid or expired verification token" }, 400);
  }

  const authKey = `auth:email:${email}`;
  const authRecord = await kv.get(authKey, "json");
  if (!authRecord) {
    await kv.delete(setupKey);
    return json({ ok: false, error: "Account not found" }, 404);
  }

  const salt = makeHexToken(8);
  const passwordHash = await hashPassword(newPassword, salt);

  await kv.delete(setupKey);
  await kv.put(
    authKey,
    JSON.stringify({ ...authRecord, salt, passwordHash, passwordUpdatedAt: Date.now() })
  );

  return json({ ok: true, message: "Password updated. You can now sign in." });
}

async function handleGoogleAuth(request, url, kv, env) {
  if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
  const body = await request.json().catch(() => ({}));
  const accessToken = String(body.access_token || "").trim();
  const credential = String(body.credential || "").trim();

  let googleUser = null;

  if (accessToken) {
    const infoRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    if (!infoRes.ok) {
      return json({ ok: false, error: "Invalid Google access token" }, 401);
    }
    googleUser = await infoRes.json();
  } else if (credential) {
    const verifyRes = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
    );
    if (!verifyRes.ok) {
      return json({ ok: false, error: "Invalid Google token" }, 401);
    }
    googleUser = await verifyRes.json();
    if (env.GOOGLE_CLIENT_ID && googleUser.aud !== env.GOOGLE_CLIENT_ID) {
      return json({ ok: false, error: "Token audience mismatch" }, 401);
    }
  } else {
    return json({ ok: false, error: "Missing Google token" }, 400);
  }

  if (googleUser.email_verified !== "true" && googleUser.email_verified !== true) {
    return json({ ok: false, error: "Google email not verified" }, 403);
  }

  const email = normalizeEmail(googleUser.email);
  if (!email) {
    return json({ ok: false, error: "No valid email from Google" }, 400);
  }

  const now = Date.now();
  const authKey = `auth:email:${email}`;
  let existingAuth = await kv.get(authKey, "json");
  let uid;
  let user;

  if (existingAuth) {
    uid = existingAuth.uid;
    const currentUser = (await kv.get(`user:${uid}`, "json")) || { uid };
    const avatarKey = sanitizeAvatarKey(currentUser.avatarKey, DEFAULT_AVATAR_KEYS.primary);
    const version = currentUser.avatarUpdatedAt || currentUser.updatedAt || now;
    const urls = buildAvatarUrls(
      url.origin,
      avatarKey,
      currentUser.secondaryAvatarKey || DEFAULT_AVATAR_KEYS.secondary,
      uid,
      version
    );
    user = {
      ...currentUser,
      uid,
      email,
      name: currentUser.name || googleUser.name || "Member",
      avatarKey,
      avatar: urls.avatarUrl,
      avatarUrl: urls.avatarUrl,
      avatarUpdatedAt: version,
      lastSignInAt: now,
      updatedAt: currentUser.updatedAt || now
    };
  } else {
    uid = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const handle = normalizeHandle(googleUser.name, email);
    const urls = buildAvatarUrls(
      url.origin,
      DEFAULT_AVATAR_KEYS.primary,
      DEFAULT_AVATAR_KEYS.secondary,
      uid,
      now
    );
    existingAuth = {
      uid,
      email,
      handle,
      provider: "google",
      googleSub: googleUser.sub,
      createdAt: now
    };
    user = {
      uid,
      email,
      name: googleUser.name || "Member",
      handle,
      avatar: googleUser.picture || urls.avatarUrl,
      avatarUrl: googleUser.picture || urls.avatarUrl,
      avatarKey: DEFAULT_AVATAR_KEYS.primary,
      avatarUpdatedAt: now,
      secondaryAvatarKey: DEFAULT_AVATAR_KEYS.secondary,
      secondaryAvatarUrl: urls.secondaryAvatarUrl,
      createdAt: now,
      updatedAt: now
    };
    await kv.put(authKey, JSON.stringify(existingAuth));
  }

  const token = makeHexToken(24);
  await kv.put(`user:${uid}`, JSON.stringify(user));
  await kv.put(`handle:${String(user.handle || "").replace(/^@+/, "")}`, uid);
  await kv.put(`session:${token}`, JSON.stringify({ uid, email, createdAt: now }), {
    expirationTtl: 60 * 60 * 24 * 30
  });

  return json({
    ok: true,
    uid,
    token,
    email,
    avatarKey: user.avatarKey,
    avatarUrl: user.avatarUrl,
    source: "kv",
    user
  });
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const url = new URL(request.url);
    const kv = env.VEZLIVO_KV || env.KV;
    const path = url.pathname;

    if (path === "/health" && request.method === "GET") {
      return json({
        ok: true,
        store: kv ? "kv" : "none",
        bindings: {
          kv: Boolean(kv),
          r2: Boolean(env.MEDIA_BUCKET),
          likesDo: Boolean(env.LIKES_DO),
          activityDo: Boolean(env.ACTIVITY_DO),
          queue: Boolean(env.NOTIFICATIONS_QUEUE),
          streamConfigured: Boolean(env.STREAM_ACCOUNT_ID && env.STREAM_API_TOKEN)
        }
      });
    }

    if (path.startsWith("/avatars/") && request.method === "GET") {
      if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);
      const rawKey = decodeURIComponent(path.slice("/avatars/".length)).replace(/^\/+/, "");
      if (!rawKey || rawKey.includes("..")) {
        return json({ ok: false, error: "Invalid avatar key" }, 400);
      }

      const candidates = rawKey.startsWith("avatars/")
        ? [rawKey, rawKey.slice("avatars/".length)]
        : [rawKey, `avatars/${rawKey}`];

      let obj = null;
      for (const candidate of candidates) {
        obj = await env.MEDIA_BUCKET.get(candidate);
        if (obj) break;
      }
      if (!obj) return json({ ok: false, error: "Avatar not found" }, 404);

      const headers = new Headers(corsHeaders);
      obj.writeHttpMetadata(headers);
      headers.set("etag", obj.httpEtag);
      headers.set("Cache-Control", "public, max-age=300");
      return new Response(obj.body, { headers });
    }

    if (path === "/profile/avatar" && request.method === "GET") {
      if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);
      const queryUid = (url.searchParams.get("uid") || "").trim();
      let key = (url.searchParams.get("key") || "").trim().replace(/^\/+/, "");

      if (!key && queryUid && kv) {
        const user = (await kv.get(`user:${queryUid}`, "json")) || {};
        key = String(user.avatarKey || "").trim();
      }
      if (!key && queryUid) key = `${queryUid}/avatar.jpg`;
      if (!key || key.includes("..")) {
        return json({ ok: false, error: "Invalid avatar key" }, 400);
      }

      const obj = await env.MEDIA_BUCKET.get(key);
      if (!obj) return json({ ok: false, error: "Not found" }, 404);

      const headers = new Headers(corsHeaders);
      obj.writeHttpMetadata(headers);
      headers.set("etag", obj.httpEtag);
      headers.set("Cache-Control", "public, max-age=300");
      return new Response(obj.body, { headers });
    }

    if (path === "/videos" && request.method === "GET") {
      const { uid: viewerUid, authenticated } = await resolveUid(request, url, kv);
      if (!kv) return json({ ok: true, videos: [] });
      const filterUid = (url.searchParams.get("uid") || "").trim();
      const list = (await kv.get("videos:index", "json")) || [];
      const rawVideos = Array.isArray(list)
        ? filterUid
          ? list.filter((v) => String(v?.uid || "") === filterUid)
          : list
        : [];

      const usersMap = await loadUsersMap(
        kv,
        rawVideos.map((v) => v?.uid || v?.authorUid)
      );
      const enriched = rawVideos.map((v) => enrichFeedItemWithProfile(v, usersMap, url.origin));
      const videos = await attachLikesToItems(enriched, env, "video", viewerUid, authenticated);
      return json({ ok: true, videos });
    }

    if (path.startsWith("/videos/") && path !== "/videos/upload" && request.method === "GET") {
      if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);
      const rawKey = decodeURIComponent(path.slice("/videos/".length)).replace(/^\/+/, "");
      const key = rawKey.startsWith("videos/") ? rawKey : `videos/${rawKey}`;
      if (!key.startsWith("videos/") || key.includes("..")) {
        return json({ ok: false, error: "Invalid video key" }, 400);
      }

      const rangeHeader = request.headers.get("Range");
      const object = rangeHeader
        ? await env.MEDIA_BUCKET.get(key, { range: request.headers })
        : await env.MEDIA_BUCKET.get(key);

      if (!object) return json({ ok: false, error: "Video not found" }, 404);

      const headers = new Headers(corsHeaders);
      object.writeHttpMetadata(headers);
      headers.set("Content-Type", object.httpMetadata?.contentType || "video/mp4");
      headers.set("Accept-Ranges", "bytes");
      headers.set("etag", object.httpEtag);
      headers.set("Cache-Control", "public, max-age=3600");

      if (object.range) {
        const { offset, length } = object.range;
        const end = offset + length - 1;
        headers.set("Content-Range", `bytes ${offset}-${end}/${object.size}`);
        headers.set("Content-Length", String(length));
        return new Response(object.body, { status: 206, headers });
      }

      headers.set("Content-Length", String(object.size));
      return new Response(object.body, { status: 200, headers });
    }

    if (path === "/posts" && request.method === "GET") {
      const { uid: viewerUid, authenticated } = await resolveUid(request, url, kv);
      if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
      const rawPosts = (await kv.get("posts:list", "json")) || [];
      const list = Array.isArray(rawPosts) ? rawPosts : [];
      const usersMap = await loadUsersMap(
        kv,
        list.map((p) => p?.authorUid || p?.uid)
      );
      const enriched = list.map((p) => enrichFeedItemWithProfile(p, usersMap, url.origin));
      const posts = await attachLikesToItems(enriched, env, "post", viewerUid, authenticated);
      return json({ ok: true, posts });
    }

    if (path === "/auth/register-email" && request.method === "POST") {
      return handleEmailAuth(request, url, kv, "register");
    }

    if (path === "/auth/login-email" && request.method === "POST") {
      return handleEmailAuth(request, url, kv, "login");
    }

    if (path === "/auth/google" && request.method === "POST") {
      return handleGoogleAuth(request, url, kv, env);
    }

    if (path === "/auth/request-password-setup" && request.method === "POST") {
      return handleRequestPasswordSetup(request, kv);
    }

    if (path === "/auth/complete-password-setup" && request.method === "POST") {
      return handleCompletePasswordSetup(request, kv);
    }

    if (path === "/auth/register" && request.method === "POST") {
      if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
      const body = await request.json().catch(() => ({}));
      const email = normalizeEmail(body.email);
      const password = String(body.password || "");
      const name = String(body.name || "").trim() || "Member";
      const handle = normalizeHandle(body.handle || body.username, email);

      if (!email || password.length < 6) {
        return json({ ok: false, error: "Valid email and 6+ char password required" }, 400);
      }

      const authKey = `auth:email:${email}`;
      const existing = await kv.get(authKey, "json");
      if (existing) {
        return json({ ok: false, error: "Email already registered" }, 409);
      }

      const uid = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      const salt = makeHexToken(8);
      const passwordHash = await hashPassword(password, salt);
      const token = makeHexToken(24);
      const now = Date.now();
      const urls = buildAvatarUrls(
        url.origin,
        DEFAULT_AVATAR_KEYS.primary,
        DEFAULT_AVATAR_KEYS.secondary,
        uid,
        now
      );

      const user = {
        uid,
        email,
        name,
        handle,
        avatar: urls.avatarUrl,
        avatarUrl: urls.avatarUrl,
        avatarKey: DEFAULT_AVATAR_KEYS.primary,
        avatarUpdatedAt: now,
        secondaryAvatarKey: DEFAULT_AVATAR_KEYS.secondary,
        secondaryAvatarUrl: urls.secondaryAvatarUrl,
        createdAt: now,
        updatedAt: now
      };

      await kv.put(authKey, JSON.stringify({ uid, email, handle, salt, passwordHash, createdAt: now }));
      await kv.put(`user:${uid}`, JSON.stringify(user));
      await kv.put(`handle:${handle.replace(/^@+/, "")}`, uid);
      await kv.put(`session:${token}`, JSON.stringify({ uid, email, createdAt: now }), {
        expirationTtl: 60 * 60 * 24 * 30
      });

      return json({ ok: true, uid, token, source: "kv", user }, 201);
    }

    if (path === "/auth/login" && request.method === "POST") {
      if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
      const body = await request.json().catch(() => ({}));
      const email = normalizeEmail(body.email);
      const password = String(body.password || "");

      if (!email || !password) {
        return json({ ok: false, error: "Email and password required" }, 400);
      }

      const failKey = `auth:fail:${email}`;
      const failState = (await kv.get(failKey, "json")) || { count: 0, lockedUntil: 0 };
      const now = Date.now();

      if (failState.lockedUntil && now < failState.lockedUntil) {
        const retryAfterSec = Math.ceil((failState.lockedUntil - now) / 1000);
        return json(
          { ok: false, error: `Too many failed attempts. Try again in ${retryAfterSec}s.` },
          429
        );
      }

      const authRecord = await kv.get(`auth:email:${email}`, "json");
      if (!authRecord || !authRecord.passwordHash || !authRecord.salt) {
        const nextCount = (failState.count || 0) + 1;
        const lockedUntil = nextCount >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : 0;
        await kv.put(failKey, JSON.stringify({ count: nextCount, lockedUntil }), {
          expirationTtl: 60 * 60
        });
        return json({ ok: false, error: "Invalid email or password" }, 401);
      }

      const candidateHash = await hashPassword(password, authRecord.salt);
      const validPassword = timingSafeEqualHex(candidateHash, authRecord.passwordHash);

      if (!validPassword) {
        const nextCount = (failState.count || 0) + 1;
        const lockedUntil = nextCount >= MAX_FAILED_ATTEMPTS ? now + LOCKOUT_MS : 0;
        await kv.put(failKey, JSON.stringify({ count: nextCount, lockedUntil }), {
          expirationTtl: 60 * 60
        });
        return json(
          {
            ok: false,
            error:
              lockedUntil > 0
                ? "Too many failed attempts. Locked for 15 minutes."
                : "Invalid email or password"
          },
          lockedUntil > 0 ? 429 : 401
        );
      }

      await kv.delete(failKey);

      const token = makeHexToken(24);
      await kv.put(`session:${token}`, JSON.stringify({ uid: authRecord.uid, email, createdAt: now }), {
        expirationTtl: 60 * 60 * 24 * 30
      });

      const currentUser = (await kv.get(`user:${authRecord.uid}`, "json")) || { uid: authRecord.uid };
      const avatarKey = sanitizeAvatarKey(
        currentUser.avatarKey,
        DEFAULT_AVATAR_KEYS.primary
      );
      const version = currentUser.avatarUpdatedAt || currentUser.updatedAt || now;
      const urls = buildAvatarUrls(
        url.origin,
        avatarKey,
        currentUser.secondaryAvatarKey || DEFAULT_AVATAR_KEYS.secondary,
        authRecord.uid,
        version
      );
      const user = {
        ...currentUser,
        uid: authRecord.uid,
        email,
        handle: currentUser.handle || authRecord.handle,
        avatarKey,
        avatar: urls.avatarUrl,
        avatarUrl: urls.avatarUrl,
        avatarUpdatedAt: version,
        lastSignInAt: now
      };
      await kv.put(`user:${authRecord.uid}`, JSON.stringify(user));

      return json({
        ok: true,
        uid: authRecord.uid,
        token,
        avatarKey,
        avatarUrl: urls.avatarUrl,
        source: "kv",
        user
      });
    }

    if (path === "/auth/logout" && request.method === "POST") {
      const token = getBearerToken(request);
      if (token && kv) {
        await kv.delete(`session:${token}`);
      }
      return json({ ok: true });
    }

    const { uid, authenticated } = await resolveUid(request, url, kv);
    if (!authenticated || !uid) {
      return json({ ok: false, error: "Authentication required" }, 401);
    }

    if (path === "/me/likes" && request.method === "GET") {
      if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
      const kind = (url.searchParams.get("kind") || "video").trim();
      const entries = (await kv.get(`liked:${kind}:${uid}`, "json")) || [];
      const ids = Array.isArray(entries)
        ? entries.map((e) => String(e?.id || "").trim()).filter(Boolean)
        : [];

      if (!ids.length) {
        return json({ ok: true, videos: [], posts: [], count: 0 });
      }

      if (kind === "post") {
        const rawPosts = (await kv.get("posts:list", "json")) || [];
        const postMap = new Map(
          (Array.isArray(rawPosts) ? rawPosts : []).map((p) => [String(p?.id || ""), p])
        );
        const matched = ids.map((id) => postMap.get(id)).filter(Boolean);
        const usersMap = await loadUsersMap(
          kv,
          matched.map((p) => p?.authorUid || p?.uid)
        );
        const enriched = matched.map((p) => enrichFeedItemWithProfile(p, usersMap, url.origin));
        const hydrated = await attachLikesToItems(enriched, env, "post", uid, true);
        return json({ ok: true, posts: hydrated, count: hydrated.length });
      }

      const index = (await kv.get("videos:index", "json")) || [];
      const indexMap = new Map(
        (Array.isArray(index) ? index : []).map((v) => [String(v?.id || ""), v])
      );

      const rawItems = await Promise.all(
        ids.map(async (id) => {
          const rec = await kv.get(`video:${id}`, "json");
          return rec || indexMap.get(id) || null;
        })
      );

      const existing = rawItems.filter(Boolean);
      const usersMap = await loadUsersMap(
        kv,
        existing.map((v) => v?.uid || v?.authorUid)
      );
      const enriched = existing.map((v) => enrichFeedItemWithProfile(v, usersMap, url.origin));
      const hydrated = await attachLikesToItems(enriched, env, "video", uid, true);

      return json({ ok: true, videos: hydrated, count: hydrated.length });
    }

    if (path === "/notifications" && request.method === "GET") {
      const raw = await fetchUserNotifications(env, kv, uid);
      const notifications = raw.filter((n) => String(n?.actorUid || "") !== uid);
      return json({ ok: true, notifications });
    }

    if (path === "/notifications/read" && request.method === "POST") {
      const body = await request.json().catch(() => ({}));
      const ids = Array.isArray(body.ids) ? body.ids.map(String) : null;
      await markUserNotificationsRead(env, kv, uid, ids);
      return json({ ok: true });
    }

    if (path === "/likes/state" && request.method === "GET") {
      if (!env.LIKES_DO) return json({ ok: false, error: "LIKES_DO not bound" }, 501);
      const itemId = (url.searchParams.get("itemId") || "").trim();
      const kind = (url.searchParams.get("kind") || "video").trim();
      if (!itemId) return json({ ok: false, error: "itemId required" }, 400);
      const state = await getLikeStateFromDO(env, { kind, itemId, userId: uid });
      return json({ ...state, liked: Boolean(state?.liked) });
    }

    if (path === "/likes/toggle" && request.method === "POST") {
      if (!env.LIKES_DO) return json({ ok: false, error: "LIKES_DO not bound" }, 501);
      const body = await request.json().catch(() => ({}));
      const itemId = String(body.itemId ?? body.videoId ?? "").trim();
      const kind = String(body.kind || "video").trim();
      if (!itemId) return json({ ok: false, error: "itemId required" }, 400);

      const state = await toggleLikeInDO(env, { kind, itemId, userId: uid });
      const liked = Boolean(state?.liked);

      await recordUserLike(kv, uid, kind, itemId, liked);

      const ownerUid = await resolveItemOwnerUid(
        kv,
        kind,
        itemId,
        body.ownerUid,
        body.ownerHandle
      );

      if (!ownerUid || ownerUid === uid) {
        return json({ ...state, liked });
      }

      const notifId = `like:${kind}:${itemId}:${uid}`;
      const actorRecord = kv ? (await kv.get(`user:${uid}`, "json")) || {} : {};
      const actorName = String(
        body.actor?.name || actorRecord.name || actorRecord.handle || "Member"
      ).trim();
      const actorHandle = String(body.actor?.handle || actorRecord.handle || "").trim();
      const actorAvatar = String(
        actorRecord.avatarUrl ||
          actorRecord.avatar ||
          (actorRecord.avatarKey
            ? buildSingleAvatarUrl(
                url.origin,
                uid,
                actorRecord.avatarKey,
                actorRecord.avatarUpdatedAt || ""
              )
            : body.actor?.avatar || "")
      ).trim();

      const notif = {
        id: notifId,
        type: "like",
        itemKind: kind,
        itemId,
        actorUid: uid,
        actorName,
        actorHandle,
        actorAvatar,
        thumbText: String(body.thumbText || "").slice(0, 80),
        createdAt: Date.now(),
        read: false
      };

      await upsertUserNotification(env, kv, ownerUid, notif, !liked);

      if (liked && env.NOTIFICATIONS_QUEUE) {
        await env.NOTIFICATIONS_QUEUE.send({
          type: "like.created",
          ownerUid,
          actorUid: uid,
          kind,
          itemId
        });
      }

      return json({ ...state, liked });
    }

    if (path === "/videos/upload" && request.method === "PUT") {
      if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);
      const contentType = request.headers.get("Content-Type") || "video/mp4";
      if (!contentType.startsWith("video/")) {
        return json({ ok: false, error: "Only video uploads are allowed" }, 400);
      }

      const body = await request.arrayBuffer();
      if (!body || body.byteLength === 0) {
        return json({ ok: false, error: "Empty video file" }, 400);
      }
      if (body.byteLength > MAX_VIDEO_BYTES) {
        return json({ ok: false, error: "Video exceeds 80MB direct upload limit" }, 413);
      }

      const filename = (url.searchParams.get("filename") || "clip.mp4").trim();
      const ext = extFromVideoFilename(filename, contentType);
      const createdAt = Date.now();
      const videoId = `vid_${createdAt}_${crypto.randomUUID().slice(0, 8)}`;
      const key = `videos/${uid}/${videoId}.${ext}`;

      await env.MEDIA_BUCKET.put(key, body, {
        httpMetadata: { contentType }
      });

      const userRecord = kv ? (await kv.get(`user:${uid}`, "json")) || {} : {};
      const videoUrl = `${url.origin}/videos/${encodeURIComponent(key)}`;
      const record = {
        id: videoId,
        uid,
        author: userRecord.name || "Member",
        handle: userRecord.handle || "",
        email: userRecord.email || "",
        avatar: userRecord.avatarUrl || userRecord.avatar || "",
        key,
        videoKey: key,
        videoUrl,
        src: videoUrl,
        mediaType: "video",
        kind: "video",
        createdAt
      };

      if (kv) {
        await kv.put(`video:${videoId}`, JSON.stringify(record));
        const currentIndex = (await kv.get("videos:index", "json")) || [];
        const nextIndex = [
          record,
          ...(Array.isArray(currentIndex)
            ? currentIndex.filter((v) => String(v?.id || "") !== videoId)
            : [])
        ].slice(0, 100);
        await kv.put("videos:index", JSON.stringify(nextIndex));
      }

      return json({ ok: true, ...record }, 201);
    }

    if (path === "/me" && request.method === "GET") {
      if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
      const rawUser = (await kv.get(`user:${uid}`, "json")) || { uid };
      const avatarKey = sanitizeAvatarKey(rawUser.avatarKey, DEFAULT_AVATAR_KEYS.primary);
      const version = rawUser.avatarUpdatedAt || rawUser.updatedAt || "";
      const avatarUrl = buildSingleAvatarUrl(url.origin, uid, avatarKey, version);
      const user = {
        ...rawUser,
        uid,
        avatarKey,
        avatar: avatarUrl,
        avatarUrl,
        avatarUpdatedAt: version
      };
      const settings = (await kv.get(`settings:${uid}`, "json")) || {};
      return json({ ok: true, user, avatarKey, avatarUrl, settings });
    }

    if (path === "/profile" && request.method === "PATCH") {
      if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
      const body = await request.json().catch(() => ({}));
      const current = (await kv.get(`user:${uid}`, "json")) || { uid };
      const avatarKey = sanitizeAvatarKey(
        body.avatarKey || current.avatarKey,
        DEFAULT_AVATAR_KEYS.primary
      );
      const updatedAt = Date.now();
      const avatarUrl = buildSingleAvatarUrl(url.origin, uid, avatarKey, updatedAt);
      const next = {
        ...current,
        ...body,
        uid,
        avatarKey,
        avatar: avatarUrl,
        avatarUrl,
        avatarUpdatedAt: updatedAt,
        updatedAt
      };
      await kv.put(`user:${uid}`, JSON.stringify(next));
      return json({ ok: true, user: next, avatarKey, avatarUrl, updatedAt });
    }

    if (path === "/profile/avatar" && request.method === "PUT") {
      if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);
      const contentType = request.headers.get("Content-Type") || "image/jpeg";
      if (!contentType.startsWith("image/")) {
        return json({ ok: false, error: "Only image uploads are allowed" }, 400);
      }

      const bytes = await request.arrayBuffer();
      if (!bytes || bytes.byteLength === 0) {
        return json({ ok: false, error: "Empty image body" }, 400);
      }
      if (bytes.byteLength > 5 * 1024 * 1024) {
        return json({ ok: false, error: "Avatar must be 5MB or smaller" }, 413);
      }

      const updatedAt = Date.now();
      const ext = extFromContentType(contentType);
      const key = `${uid}/avatars/avatar-${updatedAt}.${ext}`;

      await env.MEDIA_BUCKET.put(key, bytes, {
        httpMetadata: { contentType }
      });

      const avatarUrl = buildSingleAvatarUrl(url.origin, uid, key, updatedAt);

      if (kv) {
        const current = (await kv.get(`user:${uid}`, "json")) || { uid };
        const nextUser = {
          ...current,
          uid,
          avatarKey: key,
          avatar: avatarUrl,
          avatarUrl,
          avatarUpdatedAt: updatedAt,
          updatedAt
        };
        await kv.put(`user:${uid}`, JSON.stringify(nextUser));
      }

      return json({ ok: true, uid, key, avatarUrl, updatedAt });
    }

    if (path === "/settings" && request.method === "GET") {
      if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
      const settings = (await kv.get(`settings:${uid}`, "json")) || {};
      return json({ ok: true, settings });
    }

    if (path === "/settings" && request.method === "PUT") {
      if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
      const body = await request.json().catch(() => ({}));
      const current = (await kv.get(`settings:${uid}`, "json")) || {};
      const next = { ...current, ...body };
      await kv.put(`settings:${uid}`, JSON.stringify(next));
      return json({ ok: true, settings: next });
    }

    if (path === "/posts" && request.method === "POST") {
      if (!kv) return json({ ok: false, error: "KV not bound" }, 500);
      const body = await request.json().catch(() => ({}));
      const posts = (await kv.get("posts:list", "json")) || [];
      const item = { id: body.id || crypto.randomUUID(), authorUid: uid, createdAt: Date.now(), ...body };
      await kv.put("posts:list", JSON.stringify([item, ...posts].slice(0, 200)));
      if (env.NOTIFICATIONS_QUEUE) {
        await env.NOTIFICATIONS_QUEUE.send({ type: "post.created", postId: item.id, authorUid: uid });
      }
      return json({ ok: true, post: item }, 201);
    }

    if (path.startsWith("/media/")) {
      if (!env.MEDIA_BUCKET) return json({ ok: false, error: "MEDIA_BUCKET not bound" }, 501);
      const key = `${uid}/${path.slice("/media/".length).replace(/^\/+/, "")}`;
      if (request.method === "PUT") {
        const contentType = request.headers.get("Content-Type") || "application/octet-stream";
        await env.MEDIA_BUCKET.put(key, request.body, { httpMetadata: { contentType } });
        return json({ ok: true, key });
      }
      if (request.method === "GET") {
        const obj = await env.MEDIA_BUCKET.get(key);
        if (!obj) return json({ ok: false, error: "Not found" }, 404);
        const headers = new Headers(corsHeaders);
        obj.writeHttpMetadata(headers);
        headers.set("etag", obj.httpEtag);
        return new Response(obj.body, { headers });
      }
    }

    return json({ ok: false, error: "Not found" }, 404);
  }
};
