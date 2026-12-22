import { readStoredSession } from "./platform.js";

const SESSION_STORAGE_KEY = "vezlivo_session_v1";
const API_BASE = "https://vezlivo-api.workers.dev";
const DEFAULT_AVATARS = [
  "/assets/avatar-default.png",
  "/assets/avatar-alt.png"
];

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function writeStoredSession(session) {
  try {
    if (!session) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      return;
    }
    localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(session));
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

async function requestEmailSession({ email, mode, avatarChoice }) {
  const endpoint = mode === "register" ? "/auth/register-email" : "/auth/login-email";
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email,
      avatar: avatarChoice || DEFAULT_AVATARS[0],
      secondaryAvatar: DEFAULT_AVATARS[1]
    })
  });
  if (!res.ok) {
    throw new Error(`Auth request failed (${res.status})`);
  }
  return res.json();
}

export async function hydrateSessionOnBoot() {
  const existing = getCurrentSession();
  if (!existing) {
    return null;
  }

  const hydrated = {
    ...existing,
    email: normalizeEmail(existing.email),
    avatar: existing.avatar || DEFAULT_AVATARS[0],
    secondaryAvatar: existing.secondaryAvatar || DEFAULT_AVATARS[1]
  };

  writeStoredSession(hydrated);
  window.vezlivoSession = hydrated;
  emitSessionEvent("vezlivo:account-hydrated", { session: hydrated });
  return hydrated;
}

export function mountAuthModal(rootEl = document.body) {
  if (!rootEl) {
    return { open: () => {}, close: () => {}, isOpen: () => false };
  }

  let backdrop = rootEl.querySelector("#vz-login-modal");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "vz-login-modal";
    backdrop.setAttribute("aria-hidden", "true");
    backdrop.style.cssText = [
      "position:fixed",
      "inset:0",
      "display:none",
      "align-items:center",
      "justify-content:center",
      "background:rgba(10,8,20,0.78)",
      "z-index:9999",
      "padding:16px"
    ].join(";");

    backdrop.innerHTML = `
      <div style="width:100%;max-width:380px;background:#181326;color:#fff;border:1px solid rgba(255,255,255,0.14);border-radius:16px;padding:20px;box-sizing:border-box;font-family:system-ui,-apple-system,sans-serif;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <h3 id="vz-login-title" style="margin:0;font-size:18px;">Sign in to Vezlivo</h3>
          <button type="button" id="vz-login-close" style="background:none;border:none;color:#cfc7e6;font-size:20px;cursor:pointer;">✕</button>
        </div>
        <form id="vz-login-form" style="display:flex;flex-direction:column;gap:12px;">
          <label style="font-size:13px;color:#cfc7e6;">
            Email (KV account key)
            <input id="vz-login-email" type="email" required placeholder="you@example.com"
              style="width:100%;margin-top:6px;padding:10px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);background:#0f0b1a;color:#fff;box-sizing:border-box;" />
          </label>
          <div style="display:flex;gap:8px;font-size:12px;color:#cfc7e6;">
            <label style="flex:1;display:flex;align-items:center;gap:6px;padding:8px;border-radius:10px;border:1px solid rgba(255,255,255,0.16);cursor:pointer;">
              <input type="radio" name="vzAvatar" value="${DEFAULT_AVATARS[0]}" checked />
              Avatar 1
            </label>
            <label style="flex:1;display:flex;align-items:center;gap:6px;padding:8px;border-radius:10px;border:1px solid rgba(255,255,255,0.16);cursor:pointer;">
              <input type="radio" name="vzAvatar" value="${DEFAULT_AVATARS[1]}" />
              Avatar 2
            </label>
          </div>
          <div id="vz-login-error" style="display:none;color:#ff8a9e;font-size:12px;"></div>
          <button type="submit" id="vz-login-submit"
            style="padding:11px 14px;border:none;border-radius:10px;background:#7c4dff;color:#fff;font-weight:600;cursor:pointer;">
            Continue
          </button>
        </form>
      </div>
    `;
    rootEl.appendChild(backdrop);
  }

  let currentMode = "login";
  const titleEl = backdrop.querySelector("#vz-login-title");
  const formEl = backdrop.querySelector("#vz-login-form");
  const emailEl = backdrop.querySelector("#vz-login-email");
  const errorEl = backdrop.querySelector("#vz-login-error");
  const closeBtn = backdrop.querySelector("#vz-login-close");

  const close = () => {
    backdrop.style.display = "none";
    backdrop.setAttribute("aria-hidden", "true");
    if (errorEl) {
      errorEl.style.display = "none";
      errorEl.textContent = "";
    }
  };

  const open = (mode = "login") => {
    currentMode = mode === "register" ? "register" : "login";
    if (titleEl) {
      titleEl.textContent = currentMode === "register" ? "Create Vezlivo Account" : "Sign in to Vezlivo";
    }
    const existing = getCurrentSession();
    if (emailEl && existing?.email) {
      emailEl.value = existing.email;
    }
    backdrop.style.display = "flex";
    backdrop.setAttribute("aria-hidden", "false");
  };

  closeBtn?.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });

  formEl?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = normalizeEmail(emailEl?.value);
    if (!email) return;

    const selectedAvatar =
      backdrop.querySelector('input[name="vzAvatar"]:checked')?.value || DEFAULT_AVATARS[0];

    try {
      let sessionData;
      try {
        sessionData = await requestEmailSession({
          email,
          mode: currentMode,
          avatarChoice: selectedAvatar
        });
      } catch (_) {
        sessionData = {
          uid: `email:${email}`,
          email,
          avatar: selectedAvatar,
          secondaryAvatar: DEFAULT_AVATARS[1],
          source: "local-fallback"
        };
      }

      const nextSession = {
        ...sessionData,
        email: normalizeEmail(sessionData?.email || email),
        avatar: sessionData?.avatar || selectedAvatar,
        secondaryAvatar: sessionData?.secondaryAvatar || DEFAULT_AVATARS[1]
      };

      writeStoredSession(nextSession);
      window.vezlivoSession = nextSession;
      emitSessionEvent("vezlivo:account-hydrated", { session: nextSession });
      close();
    } catch (err) {
      if (errorEl) {
        errorEl.textContent = err?.message || "Could not sign in.";
        errorEl.style.display = "block";
      }
    }
  });

  const api = {
    open,
    close,
    isOpen: () => backdrop.style.display === "flex",
    logout: () => {
      writeStoredSession(null);
      window.vezlivoSession = null;
      emitSessionEvent("vezlivo:account-logged-out", {});
    }
  };

  window.vezlivoAuth = api;
  return api;
}
