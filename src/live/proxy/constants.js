/**
 * Proxy module constants
 */

export const DEFAULT_UPSTREAM_TIMEOUT_MS = 15000;
export const MAX_WS_CLOSE_REASON_BYTES = 123;
export const MAX_PENDING_WS_FRAMES = 64;
export const DEFAULT_MAX_BODY_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_WS_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_JSON_BYTES = 4 * 1024 * 1024;
export const DEFAULT_MAX_EVENTS_PER_RUN = 5000;

export const DEFAULT_OPENAI_ORIGIN = 'https://api.openai.com';
export const DEFAULT_CHATGPT_ORIGIN = 'https://chatgpt.com';

/**
 * Valid WebSocket close code ranges
 */
export const WS_CLOSE_CODE_RANGES = {
  MIN_VALID: 1000,
  MAX_NORMAL: 1014,
  MIN_CUSTOM: 3000,
  MAX_CUSTOM: 4999,
  EXCLUDED: [1004, 1005, 1006]
};
