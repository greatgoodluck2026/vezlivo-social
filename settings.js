import {
  getCurrentUser,
  getInitials,
  isLoggedIn,
  isOwnerUser,
  logoutUser,
  openOwnerUsersModal,
  requireUserAccess
} from "./auth.js";
import { isNativeApp } from "./platform.js";

export function mountSettings(container, options = {}) {
  if (!container) return;

  const { onAuthChange, onBack } = options;

  const render = () => {
    const user = getCurrentUser();
    const loggedIn = isLoggedIn(user);
    const isOwner = loggedIn && isOwnerUser(user);
    const runtimeLabel = isNativeApp() ? "Native Mobile" : "Web Preview";

    container.innerHTML = `
      <section class="settings-page">
        <div class="settings-header" style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px;">
          ${
            typeof onBack === "function"
              ? `<button type="button" id="settings-back-btn" class="secondary-btn">← Back</button>`
              : ""
          }
          <h2 style="margin: 0;">Settings</h2>
        </div>

        <div class="post-card settings-account-card">
          ${
            loggedIn
              ? `
                <div class="post-header">
                  <div class="post-user">
                    <div class="avatar-circle">${getInitials(user.name)}</div>
                    <div>
                      <div class="post-author">${user.name} <span class="verified-badge">✓</span></div>
                      <div class="post-meta">${user.handle} • ${user.email}</div>
                      <div class="post-meta">Environment: ${runtimeLabel}</div>
                    </div>
                  </div>
                </div>
              `
              : `
                <div class="post-author">Not signed in</div>
                <div class="post-meta">Sign in to post, interact, and manage your account.</div>
                <div class="post-meta">Environment: ${runtimeLabel}</div>
              `
          }
        </div>

        <div class="post-card settings-actions-card" style="display: flex; flex-direction: column; gap: 10px;">
          ${
            isOwner
              ? `
                <button type="button" id="settings-owner-users-btn" class="secondary-btn settings-btn">
                  Users &amp; Emails (Owner)
                </button>
              `
              : ""
          }

          ${
            loggedIn
              ? `
                <button type="button" id="settings-logout-btn" class="primary-btn settings-btn">
                  Log out
                </button>
              `
              : `
                <button type="button" id="settings-login-btn" class="primary-btn settings-btn">
                  Log in
                </button>
              `
          }
        </div>
      </section>
    `;

    const backBtn = container.querySelector("#settings-back-btn");
    if (backBtn && typeof onBack === "function") {
      backBtn.addEventListener("click", () => onBack());
    }

    const ownerBtn = container.querySelector("#settings-owner-users-btn");
    if (ownerBtn) {
      ownerBtn.addEventListener("click", async () => {
        await openOwnerUsersModal();
        render();
      });
    }

    const logoutBtn = container.querySelector("#settings-logout-btn");
    if (logoutBtn) {
      logoutBtn.addEventListener("click", () => {
        logoutUser();
        render();
        if (typeof onAuthChange === "function") {
          onAuthChange(null);
        }
      });
    }

    const loginBtn = container.querySelector("#settings-login-btn");
    if (loginBtn) {
      loginBtn.addEventListener("click", async () => {
        const activeUser = await requireUserAccess();
        render();
        if (activeUser && typeof onAuthChange === "function") {
          onAuthChange(activeUser);
        }
      });
    }
  };

  render();
}