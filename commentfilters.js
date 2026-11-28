import { safeReadJson } from "./platform.js";

const DEFAULT_BLOCKED_WORDS = [];
const BLOCKED_WORDS_KEY = "vezlivo_blocked_words";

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

  return !blockedWords.some((word) => {
    const w = String(word || "").trim().toLowerCase();
    return w && clean.includes(w);
  });
}

export function filterComments(
  comments,
  { query = "", author = "", blockedWords = getBlockedCommentWords() } = {}
) {
  if (!Array.isArray(comments)) return [];

  const q = String(query || "").trim().toLowerCase();
  const a = String(author || "").trim().toLowerCase();

  return comments.filter((c) => {
    if (!c) return false;
    const text = normalizeCommentText(c.text);
    const commentAuthor = String(c.author || "").trim();

    if (!isCommentAllowed(text, blockedWords)) return false;
    if (a && !commentAuthor.toLowerCase().includes(a)) return false;
    if (q) {
      const matchesText = text.toLowerCase().includes(q);
      const matchesAuthor = commentAuthor.toLowerCase().includes(q);
      if (!matchesText && !matchesAuthor) return false;
    }
    return true;
  });
}

export function sortComments(comments, order = "oldest") {
  if (!Array.isArray(comments)) return [];
  const copy = [...comments];

  if (order === "newest") {
    return copy.reverse();
  }
  if (order === "author") {
    return copy.sort((x, y) =>
      String(x?.author || "").localeCompare(String(y?.author || ""))
    );
  }
  return copy;
}