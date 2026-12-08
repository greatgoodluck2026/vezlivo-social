import { safeReadJson } from "./platform.js";

const DEFAULT_BLOCKED_WORDS = [];
const BLOCKED_WORDS_KEY = "vezlivo_blocked_words";

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesBlockedTerm(normalizedText, rawWord) {
  const term = String(rawWord || "").trim().toLowerCase();
  if (!term) return false;
  if (/\s+/.test(term)) {
    return normalizedText.includes(term);
  }
  const pattern = new RegExp(`(^|[^a-z0-9_@])${escapeRegExp(term)}([^a-z0-9_@]|$)`, "i");
  return pattern.test(normalizedText);
}

export function getBlockedCommentWords() {
  const stored = safeReadJson(BLOCKED_WORDS_KEY, DEFAULT_BLOCKED_WORDS);
  return Array.isArray(stored) ? stored : DEFAULT_BLOCKED_WORDS;
}

export function normalizeCommentText(text) {
  return String(text || "").replace(/\s+/g, " ").trim();
}

export function isCommentAllowed(text, blockedWords = getBlockedCommentWords()) {
  const clean = normalizeCommentText(text).toLowerCase();
  if (!clean) return false;
  if (!Array.isArray(blockedWords) || !blockedWords.length) return true;

  return !blockedWords.some((word) => matchesBlockedTerm(clean, word));
}

export function filterComments(
  comments,
  { query = "", author = "", blockedWords = getBlockedCommentWords() } = {}
) {
  if (!Array.isArray(comments)) return [];

  const q = String(query || "").trim().toLowerCase();
  const a = String(author || "").trim().toLowerCase();

  return comments.filter((c) => {
    if (!c || typeof c !== "object") return false;
    const text = normalizeCommentText(c.text);
    const commentAuthor = String(c.author || "").trim();
    const commentHandle = String(c.authorHandle || c.handle || "").trim();
    const commentEmail = String(c.authorEmail || c.email || "").trim();
    const authorCombined = `${commentAuthor} ${commentHandle} ${commentEmail}`.toLowerCase();

    if (!isCommentAllowed(text, blockedWords)) return false;
    if (a && !authorCombined.includes(a)) return false;
    if (q) {
      const matchesText = text.toLowerCase().includes(q);
      const matchesAuthor = authorCombined.includes(q);
      if (!matchesText && !matchesAuthor) return false;
    }
    return true;
  });
}

export function sortComments(comments, order = "oldest") {
  if (!Array.isArray(comments)) return [];
  const indexed = comments.map((item, idx) => ({ item, idx }));

  if (order === "newest") {
    return indexed
      .sort((a, b) => {
        const timeA = Date.parse(String(a.item?.createdAt || "")) || 0;
        const timeB = Date.parse(String(b.item?.createdAt || "")) || 0;
        if (timeA && timeB && timeA !== timeB) return timeB - timeA;
        return b.idx - a.idx;
      })
      .map((entry) => entry.item);
  }

  if (order === "author") {
    return indexed
      .sort((a, b) => {
        const cmp = String(a.item?.author || "").localeCompare(String(b.item?.author || ""));
        return cmp !== 0 ? cmp : a.idx - b.idx;
      })
      .map((entry) => entry.item);
  }

  return indexed.map((entry) => entry.item);
}