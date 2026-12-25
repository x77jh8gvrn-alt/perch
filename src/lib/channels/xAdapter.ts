import { scoreDraft, weightedLength } from "../scorer";
import type { ChannelAdapter } from "./types";
import { X_AUDITION_HOURS, X_CHAR_LIMIT, X_LINK_LENGTH, X_PREMIUM_CHAR_LIMIT, X_SPACING_HOURS, xComposerUrl, xSearchUrl } from "./xRules";

export const xAdapter: ChannelAdapter = {
  id: "x",
  label: "X",
  limits: { standard: X_CHAR_LIMIT, extended: X_PREMIUM_CHAR_LIMIT, link: X_LINK_LENGTH },
  spacingHours: X_SPACING_HOURS,
  auditionHours: X_AUDITION_HOURS,
  countChars: (text) => weightedLength(text.trim()),
  composerUrl: xComposerUrl,
  searchUrl: xSearchUrl,
  preflight: (text, options = {}) => scoreDraft(text, { limit: X_CHAR_LIMIT, ...options }),
};

/** The channel every module works with today. */
export const activeChannel: ChannelAdapter = xAdapter;
