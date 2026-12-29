import type { PreflightOptions, PreflightResult } from "../scorer";

/**
 * What a publishing channel has to provide. Notegami ships one adapter (X) and shows no
 * channel switcher. Modules should read channel rules from an adapter, not hard-code them.
 */
export interface ChannelLimits {
  /** Characters in a standard post. */
  standard: number;
  /** Hard limit for accounts with long posts. */
  extended: number;
  /** Characters a link counts for. */
  link: number;
}

export interface ChannelAdapter {
  /** Value stored in the drafts.channel and published_posts.channel columns. */
  id: string;
  label: string;
  limits: ChannelLimits;
  /** Minimum hours between two posts. */
  spacingHours: number;
  /** Hours after posting in which early engagement decides reach. */
  auditionHours: number;
  countChars(text: string): number;
  /** Link that opens the channel's composer prefilled. Notegami never posts by itself. */
  composerUrl(text: string, options?: ComposerOptions): string;
  searchUrl(query: string): string;
  preflight(text: string, options?: PreflightOptions): PreflightResult;
}

export interface ComposerOptions {
  /** Post to quote. */
  quoteUrl?: string | null;
}
