import {
  registerAccount,
  loginAccount,
  logoutAccount,
  fetchMeBackend,
  readStoredSession,
  clearStoredSession
} from "./platform.js";

function emitEvent(name, detail = {}) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(name, { detail }));
}

export async function hydrateSessionOnBoot() {
  const stored = readStoredSession();
  if (!stored?.token && !stored?.uid) return null;

  try {
    const res = await fetchMeBackend({ uid: stored.uid, token: stored.token });
    if (res?.user) {
      emitEvent("vezlivo:account-hydrated", { user: res.user, profile: res.user });
      return res.user;
    }
  } catch (err) {
    const msg = String(err?.message || "");
    if (msg.includes("401") || msg.toLowerCase().includes("missing user identity")) {
      clearStoredSession();
    }
  }
  return null;
}

export function mountAuthModal(container = document.body) {
  let root = container.querySelector("#vezlivo-auth-modal");
  if (!root) {
    root = document.createElement("div");
    root.id = "vezlivo-auth-modal";
    root.innerHTML = `
      <style>
        #vezlivo-auth-modal {
          display: none;
          position: fixed;
          inset: 0;
          z-index: 9999;
          background:
            radial-gradient(circle at 50% 18%, rgba(139, 44, 255, 0.34), transparent 46%),
            radial-gradient(circle at 75% 95%, rgba(112, 34, 235, 0.32), transparent 48%),
            #050408;
          color: #fff;
          font-family: system-ui, -apple-system, sans-serif;
          overflow-y: auto;
          padding: 20px;
        }
        #vezlivo-auth-modal.is-open {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
        }
        .vz-auth-wrap {
          width: 100%;
          max-width: 390px;
          position: relative;
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 14px;
        }
        .vz-auth-skip {
          align-self: flex-end;
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid rgba(255, 255, 255, 0.22);
          color: #fff;
          border-radius: 999px;
          padding: 8px 16px;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
        }
        .vz-auth-badge {
          width: 108px;
          height: 108px;
          border-radius: 50%;
          border: 2px solid rgba(255, 255, 255, 0.72);
          box-shadow: 0 0 0 8px rgba(145, 62, 255, 0.16);
          background: radial-gradient(circle at 50% 35%, #555, #141418 75%);
          display: flex;
          align-items: center;
          justify-content: center;
          position: relative;
          margin-top: 4px;
        }
        .vz-auth-shield {
          position: absolute;
          right: 2px;
          bottom: 2px;
          width: 34px;
          height: 34px;
          border-radius: 10px;
          background: #14121d;
          border: 1.5px solid rgba(255, 255, 255, 0.7);
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 15px;
        }
        .vz-auth-title {
          margin: 4px 0 0;
          font-size: 30px;
          font-weight: 800;
          letter-spacing: -0.02em;
          text-align: center;
        }
        .vz-auth-subtitle {
          margin: 0 0 6px;
          font-size: 15px;
          color: rgba(255, 255, 255, 0.78);
          text-align: center;
        }
        .vz-auth-form {
          width: 100%;
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        .vz-auth-field {
          display: flex;
          align-items: center;
          gap: 12px;
          height: 54px;
          padding: 0 16px;
          border-radius: 999px;
          background: rgba(255, 255, 255, 0.06);
          border: 1.5px solid rgba(255, 255, 255, 0.35);
        }
        .vz-auth-field input {
          flex: 1;
          min-width: 0;
          background: transparent;
          border: none;
          outline: none;
          color: #fff;
          font-size: 16px;
        }
        .vz-auth-field input::placeholder {
          color: rgba(255, 255, 255, 0.55);
        }
        .vz-auth-eye {
          background: none;
          border: none;
          color: rgba(255, 255, 255, 0.8);
          cursor: pointer;
          font-size: 16px;
          padding: 4px;
        }
        .vz-auth-meta {
          width: 100%;
          display: flex;
          justify-content: flex-end;
          margin-top: -2px;
        }
        .vz-auth-link {
          background: none;
          border: none;
          color: #c678ff;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
          padding: 0;
        }
        .vz-auth-primary {
          width: 100%;
          height: 56px;
          border-radius: 999px;
          border: none;
          background: #ffffff;
          color: #09080d;
          font-size: 18px;
          font-weight: 700;
          cursor: pointer;
          margin-top: 2px;
        }
        .vz-auth-primary:disabled {
          opacity: 0.65;
          cursor: not-allowed;
        }
        .vz-auth-divider {
          width: 100%;
          display: flex;
          align-items: center;
          gap: 12px;
          color: rgba(255, 255, 255, 0.65);
          font-size: 14px;
          margin: 2px 0;
        }
        .vz-auth-divider::before,
        .vz-auth-divider::after {
          content: "";
          flex: 1;
          height: 1px;
          background: rgba(255, 255, 255, 0.22);
        }
        .vz-auth-google {
          width: 100%;
          height: 54px;
          border-radius: 999px;
          border: 1.5px solid rgba(255, 255, 255, 0.55);
          background: rgba(15, 13, 24, 0.72);
          color: #fff;
          font-size: 16px;
          font-weight: 600;
          cursor: pointer;
        }
        .vz-auth-footer {
          margin-top: 4px;
          font-size: 14px;
          color: rgba(255, 255, 255, 0.82);
          text-align: center;
        }
        .vz-auth-error {
          min-height: 20px;
          margin: 0;
          font-size: 13px;
          color: #ff7b9c;
          text-align: center;
        }
      </style>
      <div class="vz-auth-wrap">
        <button id="vz-auth-skip" class="vz-auth-skip" type="button">Skip &gt;</button>
        <div class="vz-auth-badge" aria-hidden="true">
          <span style="font-size:44px;opacity:.9;">👤</span>
          <span class="vz-auth-shield">🔒</span>
        </div>
        <h2 id="vz-auth-title" class="vz-auth-title">Welcome Back 👋</h2>
        <p id="vz-auth-subtitle" class="vz-auth-subtitle">Log in to continue</p>

        <form id="vz-auth-form" class="vz-auth-form">
          <div id="vz-auth-name-wrap" class="vz-auth-field" style="display:none;">
            <span>✨</span>
            <input id="vz-auth-name" type="text" placeholder="Display name" autocomplete="name" />
          </div>
          <div class="vz-auth-field">
            <span>👤</span>
            <input id="vz-auth-identifier" type="text" required autocomplete="username" placeholder="Email or Username" />
          </div>
          <div class="vz-auth-field">
            <span>🔒</span>
            <input id="vz-auth-password" type="password" required minlength="6" autocomplete="current-password" placeholder="Password" />
            <button id="vz-auth-toggle-pass" class="vz-auth-eye" type="button" aria-label="Toggle password visibility">🙈</button>
          </div>
          <div class="vz-auth-meta">
            <button id="vz-auth-forgot" class="vz-auth-link" type="button">Forgot password?</button>
          </div>
          <button id="vz-auth-submit" class="vz-auth-primary" type="submit">Log In &gt;</button>
        </form>

        <div class="vz-auth-divider">or</div>
        <button id="vz-auth-google" class="vz-auth-google" type="button">G  Continue with Google</button>

        <p id="vz-auth-error" class="vz-auth-error"></p>
        <div class="vz-auth-footer">
          <span id="vz-auth-switch-text">Don't have an account?</span>
          <button id="vz-auth-toggle-mode" class="vz-auth-link" type="button">Sign Up</button>
        </div>
      </div>
    `;
    container.appendChild(root);
  }

  let mode = "login";
  const skipBtn = root.querySelector("#vz-auth-skip");
  const titleEl = root.querySelector("#vz-auth-title");
  const subtitleEl = root.querySelector("#vz-auth-subtitle");
  const form = root.querySelector("#vz-auth-form");
  const nameWrap = root.querySelector("#vz-auth-name-wrap");
  const nameInput = root.querySelector("#vz-auth-name");
  const idInput = root.querySelector("#vz-auth-identifier");
  const passInput = root.querySelector("#vz-auth-password");
  const eyeBtn = root.querySelector("#vz-auth-toggle-pass");
  const forgotBtn = root.querySelector("#vz-auth-forgot");
  const submitBtn = root.querySelector("#vz-auth-submit");
  const googleBtn = root.querySelector("#vz-auth-google");
  const errorEl = root.querySelector("#vz-auth-error");
  const switchText = root.querySelector("#vz-auth-switch-text");
  const toggleModeBtn = root.querySelector("#vz-auth-toggle-mode");

  const setMode = (nextMode) => {
    mode = nextMode === "register" ? "register" : "login";
    errorEl.textContent = "";
    if (mode === "register") {
      titleEl.textContent = "Create Account ✨";
      subtitleEl.textContent = "Sign up to react, post, and save your profile";
      nameWrap.style.display = "flex";
      passInput.setAttribute("autocomplete", "new-password");
      submitBtn.textContent = "Sign Up >";
      switchText.textContent = "Already have an account?";
      toggleModeBtn.textContent = "Log In";
    } else {
      titleEl.textContent = "Welcome Back 👋";
      subtitleEl.textContent = "Log in to continue";
      nameWrap.style.display = "none";
      passInput.setAttribute("autocomplete", "current-password");
      submitBtn.textContent = "Log In >";
      switchText.textContent = "Don't have an account?";
      toggleModeBtn.textContent = "Sign Up";
    }
  };

  skipBtn.addEventListener("click", () => {
    root.classList.remove("is-open");
    emitEvent("vezlivo:guest-skipped");
  });

  toggleModeBtn.addEventListener("click", () => {
    setMode(mode === "login" ? "register" : "login");
  });

  eyeBtn.addEventListener("click", () => {
    const isHidden = passInput.type === "password";
    passInput.type = isHidden ? "text" : "password";
    eyeBtn.textContent = isHidden ? "👁️" : "🙈";
  });

  forgotBtn.addEventListener("click", () => {
    errorEl.textContent = "Password reset isn't enabled on the backend yet.";
  });

  googleBtn.addEventListener("click", () => {
    errorEl.textContent = "Google sign-in isn't connected yet. Use email and password.";
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.textContent = "";
    submitBtn.disabled = true;

    try {
      const rawId = idInput.value.trim();
      const password = passInput.value;
      const name = nameInput.value.trim() || "Member";
      const isEmail = rawId.includes("@");
      const payload = isEmail
        ? { email: rawId.toLowerCase(), password, name }
        : { handle: rawId, password, name };

      const res =
        mode === "register"
          ? await registerAccount(payload)
          : await loginAccount(payload);

      const user = res?.user || { uid: res?.uid, email: payload.email || "", name };
      emitEvent("vezlivo:account-hydrated", { user, profile: user });
      root.classList.remove("is-open");
      form.reset();
    } catch (err) {
      errorEl.textContent = err?.message || "Authentication failed";
    } finally {
      submitBtn.disabled = false;
    }
  });

  return {
    open(initialMode = "login") {
      setMode(initialMode);
      root.classList.add("is-open");
    },
    close() {
      root.classList.remove("is-open");
    },
    async logout() {
      await logoutAccount();
      emitEvent("vezlivo:account-logged-out");
    }
  };
}
