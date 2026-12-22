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
      <div class="vz-auth-card" style="width:100%;max-width:360px;padding:20px;border-radius:14px;background:#141418;color:#fff;font-family:system-ui,sans-serif;border:1px solid rgba(255,255,255,.12);">
        <h3 id="vz-auth-title" style="margin:0 0 12px;font-size:18px;">Sign in to Vezlivo</h3>
        <form id="vz-auth-form" style="display:flex;flex-direction:column;gap:10px;">
          <input id="vz-auth-name" type="text" placeholder="Display name" style="display:none;padding:10px 12px;border-radius:8px;border:1px solid #333;background:#0c0c0f;color:#fff;" />
          <input id="vz-auth-email" type="email" required autocomplete="email" placeholder="Email" style="padding:10px 12px;border-radius:8px;border:1px solid #333;background:#0c0c0f;color:#fff;" />
          <input id="vz-auth-password" type="password" required minlength="6" autocomplete="current-password" placeholder="Password (6+ chars)" style="padding:10px 12px;border-radius:8px;border:1px solid #333;background:#0c0c0f;color:#fff;" />
          <button id="vz-auth-submit" type="submit" style="padding:11px 12px;border-radius:8px;border:none;background:#4f8cff;color:#fff;font-weight:600;cursor:pointer;">Sign In</button>
        </form>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;font-size:13px;">
          <button id="vz-auth-toggle" type="button" style="background:none;border:none;color:#9ec5ff;cursor:pointer;padding:0;">Need an account? Register</button>
          <button id="vz-auth-close" type="button" style="background:none;border:none;color:#aaa;cursor:pointer;padding:0;">Close</button>
        </div>
        <p id="vz-auth-error" style="color:#ff7b7b;font-size:13px;margin:10px 0 0;min-height:18px;"></p>
      </div>
    `;
    root.style.cssText =
      "display:none;position:fixed;inset:0;background:rgba(0,0,0,.72);z-index:9999;align-items:center;justify-content:center;padding:16px;";
    container.appendChild(root);
  }

  let mode = "login";
  const title = root.querySelector("#vz-auth-title");
  const form = root.querySelector("#vz-auth-form");
  const nameInput = root.querySelector("#vz-auth-name");
  const emailInput = root.querySelector("#vz-auth-email");
  const passInput = root.querySelector("#vz-auth-password");
  const submitBtn = root.querySelector("#vz-auth-submit");
  const toggleBtn = root.querySelector("#vz-auth-toggle");
  const closeBtn = root.querySelector("#vz-auth-close");
  const errorEl = root.querySelector("#vz-auth-error");

  const setMode = (nextMode) => {
    mode = nextMode;
    errorEl.textContent = "";
    if (mode === "register") {
      title.textContent = "Create Vezlivo account";
      nameInput.style.display = "block";
      passInput.setAttribute("autocomplete", "new-password");
      submitBtn.textContent = "Register";
      toggleBtn.textContent = "Have an account? Sign in";
    } else {
      title.textContent = "Sign in to Vezlivo";
      nameInput.style.display = "none";
      passInput.setAttribute("autocomplete", "current-password");
      submitBtn.textContent = "Sign In";
      toggleBtn.textContent = "Need an account? Register";
    }
  };

  toggleBtn.addEventListener("click", () => setMode(mode === "login" ? "register" : "login"));
  closeBtn.addEventListener("click", () => {
    root.style.display = "none";
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    errorEl.textContent = "";
    submitBtn.disabled = true;

    try {
      const email = emailInput.value.trim();
      const password = passInput.value;
      const name = nameInput.value.trim() || "Member";

      const res =
        mode === "register"
          ? await registerAccount({ email, password, name })
          : await loginAccount({ email, password });

      const user = res?.user || { uid: res?.uid, email, name };
      emitEvent("vezlivo:account-hydrated", { user, profile: user });
      root.style.display = "none";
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
      root.style.display = "flex";
    },
    close() {
      root.style.display = "none";
    },
    async logout() {
      await logoutAccount();
      emitEvent("vezlivo:account-logged-out");
    }
  };
}
