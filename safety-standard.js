import {
  getBackendUrl,
  getStoredAuthToken,
  readStoredSession
} from "./platform.js";

export const VEZLIVO_SAFETY_STANDARDS = {
  title: "Vezlivo Safety Standards",
  tagline: "Our community. Our responsibility.",
  footer: "VEZLIVO — Create. Connect. Share.",
  intro: [
    "Welcome to Vezlivo. Our goal is to provide a safe, respectful and creative environment where people can share videos, express themselves, connect with others and build communities.",
    "Everyone using Vezlivo is responsible for helping maintain a safe platform."
  ],
  sections: [
    {
      id: "posting-content",
      heading: "1. Posting Content",
      lead: "Users are welcome to share:",
      items: [
        "Original videos and creative content.",
        "Comedy, entertainment and educational videos.",
        "Music, dance and artistic performances.",
        "Personal experiences and everyday moments.",
        "Positive discussions and opinions.",
        "Content that encourages creativity and learning."
      ],
      outro: "All posted content must respect these Safety Standards."
    },
    {
      id: "violence-dangerous",
      heading: "2. Violence and Dangerous Content",
      lead: "Do not post content that:",
      items: [
        "Encourages physical violence or threats.",
        "Promotes attacks or real-world harm.",
        "Glorifies dangerous criminal activities.",
        "Encourages dangerous challenges or risky stunts.",
        "Promotes cruelty or abuse of people or animals.",
        "Provides instructions for making weapons or causing harm."
      ],
      outro: "Educational or documentary discussions must not encourage people to imitate dangerous activities."
    },
    {
      id: "bullying-harassment-hate",
      heading: "3. Bullying, Harassment and Hate",
      lead: "Vezlivo does not allow:",
      items: [
        "Bullying, intimidation or targeted harassment.",
        "Threats against other users.",
        "Repeated unwanted contact.",
        "Discriminatory attacks against people based on protected characteristics.",
        "Sharing embarrassing content to humiliate someone.",
        "Encouraging others to attack or harass another user."
      ],
      outro: "Disagreements are allowed. Harassment is not."
    },
    {
      id: "sexual-exploitative",
      heading: "4. Sexual and Exploitative Content",
      lead: "Users must not post:",
      items: [
        "Sexual exploitation or abuse.",
        "Sexual content involving minors.",
        "Non-consensual intimate images.",
        "Sexual harassment or coercion.",
        "Explicit sexual material prohibited by Vezlivo's age and content rules.",
        "Content that exploits or endangers vulnerable people."
      ]
    },
    {
      id: "self-harm",
      heading: "5. Self-Harm and Suicide-Related Content",
      lead: "Do not encourage, glorify or promote suicide or self-harm.",
      items: [
        "Content that encourages people to hurt themselves or others is prohibited.",
        "Users discussing difficult experiences should be treated with care and respect."
      ]
    },
    {
      id: "privacy",
      heading: "6. Privacy and Personal Information",
      lead: "Respect everyone's privacy. Do not:",
      items: [
        "Publish another person's private information without permission.",
        "Share passwords or private account credentials.",
        "Reveal someone's private address or phone number to target them.",
        "Record or distribute private conversations without appropriate consent.",
        "Impersonate another person to deceive users."
      ]
    },
    {
      id: "spam-scams-fraud",
      heading: "7. Spam, Scams and Fraud",
      lead: "Do not use Vezlivo to:",
      items: [
        "Defraud or deceive other users.",
        "Distribute malicious links.",
        "Impersonate businesses or individuals.",
        "Promote fake giveaways.",
        "Manipulate engagement using automated accounts.",
        "Repeatedly post misleading advertisements.",
        "Steal accounts or attempt unauthorized access."
      ]
    },
    {
      id: "copyright-ip",
      heading: "8. Copyright and Intellectual Property",
      lead: "Respect the work of other creators. Do not:",
      items: [
        "Upload copyrighted material without authorization.",
        "Repost another creator's work while claiming ownership.",
        "Use another person's identity or branding to mislead viewers.",
        "Distribute content that violates intellectual property rights."
      ],
      outro: "Users should only upload material they own or have permission to use."
    },
    {
      id: "restricted-activities",
      heading: "9. Dangerous and Restricted Activities",
      lead: "Vezlivo does not allow content that promotes or facilitates:",
      items: [
        "Illegal drug activities.",
        "Underage alcohol or nicotine use.",
        "Gambling activities prohibited for minors.",
        "Dangerous substance consumption.",
        "Illegal sales of restricted goods.",
        "Dangerous online challenges."
      ]
    },
    {
      id: "impersonation",
      heading: "10. Fake Accounts and Impersonation",
      lead: "Every user must behave honestly. Do not:",
      items: [
        "Pretend to be another person.",
        "Create accounts to deceive or harass others.",
        "Use fake identities to commit fraud.",
        "Manipulate verification systems.",
        "Misrepresent an account as officially verified."
      ]
    },
    {
      id: "comments-interactions",
      heading: "11. Comments and Direct Interactions",
      lead: "The same Safety Standards apply to:",
      items: [
        "Video comments.",
        "Replies.",
        "Direct messages.",
        "Livestream chats.",
        "Community discussions."
      ],
      outro: "Users must not use these features to threaten, harass, exploit or deceive others."
    },
    {
      id: "reporting-moderation",
      heading: "12. Reporting and Moderation",
      lead: "Users can report content or accounts that violate these standards. Vezlivo may:",
      items: [
        "Remove violating content.",
        "Restrict certain account features (such as temporary comment mutes).",
        "Issue warnings or record strikes on your private moderation history.",
        "Temporarily suspend accounts.",
        "Permanently disable accounts for serious or repeated violations."
      ],
      outro:
        "Reports start as pending and are reviewed according to seriousness and evidence. Account owners can privately view their violation record, reported comment/content, reason, expiration time (if any), and remaining strikes before a ban; reporter identities stay private."
    },
    {
      id: "appeals",
      heading: "13. Appeals",
      lead: "If you believe a strike, mute, or ban was incorrect, you may submit an appeal through your pinned safety notice or moderation screen—even when no expiry timer is shown.",
      items: [
        "Explain what happened or why you believe it was a mistake.",
        "Optionally attach an image or screenshot for context.",
        "Safety and moderation notices stay pinned at the top of Notifications so comments cannot cover them."
      ],
      outro: "Vezlivo manually reviews appeals (including ban appeals) and may reverse an action when appropriate."
    },
    {
      id: "commitment",
      heading: "14. Our Commitment",
      lead: "We want Vezlivo to be a place where creators can express themselves without fear of harassment, exploitation or abuse.",
      items: [
        "These standards may be updated as the platform grows.",
        "By using Vezlivo, you agree to follow our Safety Standards."
      ]
    }
  ]
};

function escapeHtml(str = "") {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveAuthToken(explicitToken) {
  if (explicitToken) return String(explicitToken).trim();
  const stored = String(getStoredAuthToken?.() || "").trim();
  if (stored) return stored;
  const session = readStoredSession?.();
  return String(session?.token || session?.idToken || "").trim();
}

export async function fetchMyModeration(token) {
  const bearer = resolveAuthToken(token);
  if (!bearer) return null;

  const base = String(getBackendUrl?.() || "").trim().replace(/\/+$/, "");
  const res = await fetch(`${base}/me/moderation`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${bearer}`
    }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || "Unable to load moderation history.");
  }
  return data;
}

function formatDate(value) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString();
}

export function renderModerationStatusHTML(moderation, errorMsg = "") {
  if (errorMsg) {
    return `
      <section class="vs-status vs-status--error" style="padding:14px;border-radius:12px;background:#fef2f2;border:1px solid #fecaca;color:#991b1b;margin:12px 0;">
        <strong>Moderation History</strong>
        <div style="font-size:13px;margin-top:4px;">${escapeHtml(errorMsg)}</div>
      </section>
    `;
  }

  if (!moderation) {
    return `
      <section class="vs-status" style="padding:14px;border-radius:12px;background:#f9fafb;border:1px solid #e5e7eb;color:#4b5563;margin:12px 0;">
        Sign in to view your private strikes, restrictions, and appeal status.
      </section>
    `;
  }

  const strikes = Number(moderation.strikes ?? 0);
  const maxStrikes = Number(moderation.maxStrikes ?? 5);
  const remaining = Number(
    moderation.remainingStrikes ?? Math.max(0, maxStrikes - strikes)
  );
  const records = Array.isArray(moderation.records) ? moderation.records : [];
  const appeals = Array.isArray(moderation.appeals) ? moderation.appeals : [];

  const statusBadge = moderation.banned
    ? `<span style="padding:2px 8px;border-radius:999px;background:#fee2e2;color:#991b1b;font-size:12px;font-weight:600;">Banned</span>`
    : moderation.isMuted
      ? `<span style="padding:2px 8px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:12px;font-weight:600;">Restricted until ${escapeHtml(formatDate(moderation.mutedUntil))}</span>`
      : `<span style="padding:2px 8px;border-radius:999px;background:#dcfce7;color:#166534;font-size:12px;font-weight:600;">Good standing</span>`;

  const recordsHtml = records.length
    ? `
      <div style="display:flex;flex-direction:column;gap:8px;margin-top:10px;">
        ${records
          .map(
            (r) => `
              <div style="padding:10px 12px;border-radius:10px;background:#fff;border:1px solid #e5e7eb;font-size:13px;">
                <div style="display:flex;justify-content:space-between;gap:8px;">
                  <strong>${escapeHtml(r.reason || "Policy enforcement")}</strong>
                  <span style="font-size:12px;color:#6b7280;">${escapeHtml(r.status || "active")}</span>
                </div>
                <div style="font-size:12px;color:#4b5563;margin-top:4px;">
                  Action: <code>${escapeHtml(r.actionTaken || "-")}</code>
                  ${r.targetType ? ` · Target: <code>${escapeHtml(r.targetType)}</code>` : ""}
                  ${r.createdAt ? ` · ${escapeHtml(formatDate(r.createdAt))}` : ""}
                </div>
                ${
                  r.commentText
                    ? `<blockquote style="margin:6px 0 0;padding:6px 10px;border-left:3px solid #9ca3af;background:#f9fafb;color:#374151;font-size:12px;">${escapeHtml(r.commentText)}</blockquote>`
                    : ""
                }
              </div>
            `
          )
          .join("")}
      </div>
    `
    : `<div style="font-size:13px;color:#6b7280;margin-top:8px;">No strikes or warnings on your record.</div>`;

  const appealsHtml = appeals.length
    ? `
      <div style="margin-top:14px;">
        <div style="font-weight:600;font-size:13px;color:#111827;margin-bottom:6px;">Your Appeals</div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${appeals
            .map(
              (a) => `
                <div style="padding:10px 12px;border-radius:10px;background:#fff;border:1px solid #e5e7eb;font-size:13px;">
                  <div style="display:flex;justify-content:space-between;gap:8px;">
                    <strong>${escapeHtml(a.reason || "Appeal")}</strong>
                    <span style="font-size:12px;color:#6b7280;">${escapeHtml(a.status || "pending")}</span>
                  </div>
                  ${a.adminNote ? `<div style="font-size:12px;color:#374151;margin-top:4px;">Admin note: ${escapeHtml(a.adminNote)}</div>` : ""}
                </div>
              `
            )
            .join("")}
        </div>
      </div>
    `
    : "";

  return `
    <section class="vs-status" style="padding:16px;border-radius:14px;background:#f9fafb;border:1px solid #e5e7eb;margin:12px 0 18px;">
      <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;">
        <div>
          <div style="font-weight:700;font-size:15px;color:#111827;">Your Moderation Record</div>
          <div style="font-size:13px;color:#4b5563;margin-top:2px;">
            Strikes Total: <strong>${strikes} / ${maxStrikes}</strong> · <strong>${remaining}</strong> left before ban
          </div>
        </div>
        ${statusBadge}
      </div>
      ${moderation.banReason ? `<div style="margin-top:8px;font-size:13px;color:#991b1b;">Reason: ${escapeHtml(moderation.banReason)}</div>` : ""}
      ${recordsHtml}
      ${appealsHtml}
    </section>
  `;
}

export function renderSafetyStandardsHTML(doc = VEZLIVO_SAFETY_STANDARDS, moderationSlotHtml = "") {
  const introHtml = doc.intro.map((p) => `<p class="vs-p">${escapeHtml(p)}</p>`).join("");

  const sectionsHtml = doc.sections
    .map((sec) => {
      const itemsHtml = sec.items?.length
        ? `<ul class="vs-list">${sec.items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>`
        : "";
      const outroHtml = sec.outro ? `<p class="vs-outro">${escapeHtml(sec.outro)}</p>` : "";

      return `
        <section class="vs-section" id="${escapeHtml(sec.id)}">
          <h3 class="vs-h3">${escapeHtml(sec.heading)}</h3>
          ${sec.lead ? `<p class="vs-lead">${escapeHtml(sec.lead)}</p>` : ""}
          ${itemsHtml}
          ${outroHtml}
        </section>
      `;
    })
    .join("");

  return `
    <article class="vs-doc">
      <header class="vs-header">
        <h2 class="vs-title">${escapeHtml(doc.title)}</h2>
        <p class="vs-tagline">${escapeHtml(doc.tagline)}</p>
      </header>
      <div data-vs-moderation-slot>${moderationSlotHtml}</div>
      ${introHtml}
      ${sectionsHtml}
      <footer class="vs-footer">${escapeHtml(doc.footer)}</footer>
    </article>
  `;
}

export async function mountSafetyStandards(container, options = {}) {
  const target =
    typeof container === "string" ? document.querySelector(container) : container;
  if (!target) return;

  const doc = options.doc || VEZLIVO_SAFETY_STANDARDS;
  target.innerHTML = renderSafetyStandardsHTML(
    doc,
    options.moderation ? renderModerationStatusHTML(options.moderation) : ""
  );

  if (options.searchInput) {
    const input =
      typeof options.searchInput === "string"
        ? document.querySelector(options.searchInput)
        : options.searchInput;

    input?.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      target.querySelectorAll(".vs-section").forEach((sec) => {
        const match = !q || sec.textContent.toLowerCase().includes(q);
        sec.style.display = match ? "" : "none";
      });
    });
  }

  if (options.loadModeration !== false) {
    const slot = target.querySelector("[data-vs-moderation-slot]");
    try {
      const moderation = await fetchMyModeration(options.token);
      if (slot && moderation) {
        slot.innerHTML = renderModerationStatusHTML(moderation);
      }
    } catch (err) {
      if (slot) {
        slot.innerHTML = renderModerationStatusHTML(
          null,
          err?.message || "Unable to load moderation history."
        );
      }
    }
  }
}

if (typeof window !== "undefined") {
  window.VezlivoSafetyStandard = {
    VEZLIVO_SAFETY_STANDARDS,
    fetchMyModeration,
    renderModerationStatusHTML,
    renderSafetyStandardsHTML,
    mountSafetyStandards
  };
}
