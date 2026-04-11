/**
 * Direct proxy module - Re-exports from modularized components
 *
 * This file maintains backwards compatibility with the original API
 * while delegating to the new modular implementation.
 */

// Re-export everything from the modularized proxy module
export {
  // Constants
  DEFAULT_UPSTREAM_TIMEOUT_MS,
  MAX_WS_CLOSE_REASON_BYTES,
  MAX_PENDING_WS_FRAMES,
  DEFAULT_MAX_BODY_BYTES,
  DEFAULT_MAX_WS_BYTES,
  DEFAULT_MAX_JSON_BYTES,
  DEFAULT_OPENAI_ORIGIN,
  DEFAULT_CHATGPT_ORIGIN,

  // Core utilities
  nowIso,
  toSafeText,
  toNumber,
  normalizeHeaders,
  redactHeaders,
  isTextContentType,
  truncateText,
  safeJsonParse,
  safeJsonStringify,
  cloneWsFrameData,
  sanitizeForwardHeaders,
  sanitizeBridgeHeaders,
  normalizeSlashes,
  isResponsesBridgePath,
  isCodexResponsesPath,
  isOpenAiApiPath,
  formatTargetEndpoint,
  normalizeWsClosePayload,

  // Target resolution
  resolveProxyTarget,
  mapProxyPath,
  getWsBaseUrl,
  injectCodexBaseUrl,

  // Error handling
  ProxyError,
  summarizeProxyError,
  buildProxyErrorBody,

  // SSE parsing
  parseSseChunkBuffer,
  buildResponsesCreateBody,

  // Message extraction
  collectContentText,
  normalizeMessage,
  findMessageArray,
  createSyntheticMessage,
  findSyntheticInstructionEntries,
  findSyntheticInputEntries,
  extractMessageBody,
  extractUsage,

  // Body capture
  serializeCapturedBody,
  captureChunk,
  enrichSerializedBody,
  enrichWsFrame,

  // WebSocket utilities
  relayWsClose,
  flushPendingWsFrames,
  bufferWsFrame,

  // Main proxy class
  DirectBackendProxy
} from './proxy/index.js';
