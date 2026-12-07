/**
 * opencode-websearch-deepseek
 *
 * A web search provider for OpenCode's built-in `websearch` tool with four
 * backends: the native DeepSeek Search & Fetch APIs (default for DeepSeek), the
 * Anthropic Messages protocol with the server-side `web_search_20250305` tool
 * (backward compatibility and non-DeepSeek providers), Deep Thinking Search
 * with the server-side `deepseek_web_search` tool (opt-in, multi-step research),
 * and DeepSeek's OpenAI-compatible Responses API with the server-side
 * `web_search` tool (opt-in). It registers through the OpenCode V2 plugin API
 * (`ctx.websearch.transform`) — no MCP server required — and additionally
 * exposes search, deep search, URL reading, and image search to Code Mode when
 * the runtime supports tools.
 *
 * DeepSeek is the default provider. `searchApi` defaults to `native` for
 * DeepSeek unless a custom `baseUrl` is set, and for any provider when
 * `searchBaseUrl` is set; use `searchApi: "messages"` for the synthesized
 * answer backend, `searchApi: "deep"` for Deep Thinking Search, or
 * `searchApi: "responses"` for the Responses API backend.
 *
 * The native APIs return structured results, and the top results can be
 * enriched with full page Markdown through the Fetch API. Native results carry
 * publication metadata that is exposed as OpenCode's `time.published` (Unix
 * milliseconds); richer metadata is available through Code Mode.
 *
 * Environment:
 *   DEEPSEEK_API_KEY        DeepSeek API key (default provider).
 *   ANTHROPIC_API_KEY       Anthropic API key (provider "anthropic").
 *   WEBSEARCH_API_KEY       Generic fallback API key.
 *   WEBSEARCH_MODEL         Model override.
 *   WEBSEARCH_DEEP_MODEL    Deep Thinking Search model, defaults to deepseek-flash.
 *   WEBSEARCH_DEEP_BASE_URL Deep Thinking Search Messages endpoint override.
 *   WEBSEARCH_DEEP_API_KEY  API key used only for Deep Thinking Search.
 *   WEBSEARCH_MAX_USES      Max server-side searches per query, defaults to 5.
 *   WEBSEARCH_THINKING      "enabled" (default for deepseek) or "disabled".
 *   WEBSEARCH_THINKING_BUDGET  Messages thinking token budget, defaults to 4096.
 *   WEBSEARCH_SEARCH_API    "native" (default for deepseek), "messages", "deep", or "responses".
 *   WEBSEARCH_SEARCH_BASE_URL  Base URL for the native Search & Fetch APIs.
 *   WEBSEARCH_COUNT         Native result count (1-50), defaults to 10.
 *   WEBSEARCH_NEED_CONTENT  "true" to request page content from native search.
 *   WEBSEARCH_FETCH         Fetch full page Markdown for the top N results.
 *   WEBSEARCH_ORI_QUESTION  Native original-question hint (1-128 characters).
 *   WEBSEARCH_LOCALIZATION  IPv4/IPv6 address used to localize native results.
 *   WEBSEARCH_RESPONSES_MODEL    Responses model, defaults to deepseek-v4-pro.
 *   WEBSEARCH_RESPONSES_BASE_URL Responses endpoint, defaults to
 *                                https://api.deepseek.com/responses.
 */

import { BlockList, isIP } from "node:net"

/** Default DeepSeek model used for search + synthesis. */
export const DEFAULT_MODEL = "deepseek-v4-flash"

/** Default number of server-side searches the model may run per query. */
export const DEFAULT_MAX_USES = 5

/** Default thinking token budget for messages providers. */
export const DEFAULT_THINKING_BUDGET = 4096

/** Minimum accepted thinking token budget. */
export const MIN_THINKING_BUDGET = 1024

/** Maximum accepted thinking token budget (must stay below the 32768 max_tokens default). */
export const MAX_THINKING_BUDGET = 32767

/** Anthropic API version header required by the compatibility layer. */
export const ANTHROPIC_VERSION = "2023-06-01"

/** DeepSeek Anthropic-compatible Messages endpoint. */
export const API_URL = "https://api.deepseek.com/anthropic/v1/messages"

/** DeepSeek native Search endpoint. */
export const SEARCH_URL = "https://api.deepseek.com/v1/tools/search"

/** DeepSeek native Fetch endpoint. */
export const FETCH_URL = "https://api.deepseek.com/v1/tools/fetch"

/** Base URL of the native DeepSeek Search & Fetch APIs. */
export const NATIVE_BASE_URL = "https://api.deepseek.com"

/** Default number of results requested from the native Search API. */
export const DEFAULT_COUNT = 10

/** Maximum number of results accepted by the native Search API. */
export const MAX_COUNT = 50

/** Maximum length of the native `ori_question` field (code points). */
export const MAX_ORI_QUESTION_LENGTH = 128

/** Maximum length of a page or image URL accepted by the server-side tools. */
export const MAX_RESOURCE_URL_LENGTH = 8192

/** Maximum length of an inline base64 image data URL (characters). */
export const MAX_IMAGE_DATA_URL_LENGTH = 32 * 1024 * 1024

/** Default model for the Responses API backend. */
export const DEFAULT_RESPONSES_MODEL = "deepseek-v4-pro"

/** DeepSeek OpenAI-compatible Responses endpoint. */
export const RESPONSES_URL = "https://api.deepseek.com/responses"

/** Output token budget sent to the Responses API. */
export const RESPONSES_MAX_OUTPUT_TOKENS = 32768

/** Server-side URL reading tool type. */
export const READ_URL_TOOL_TYPE = "deepseek_read_url"

/** Question used by `read_url` when the caller does not provide one. */
export const READ_URL_DEFAULT_QUESTION = "Summarize this page."

/** Text sent by `image_search` when the caller does not provide a query. */
export const IMAGE_SEARCH_DEFAULT_QUERY = "Find information about this image."

/** Maximum query length accepted by the messages backend (code points). */
export const MAX_MESSAGE_QUERY_LENGTH = 8192

/** Raw UTF-16 length rejected immediately for the messages backend. */
export const MAX_RAW_MESSAGE_QUERY_LENGTH = 1_000_000

/** Per-API spacing between native requests (Search/Fetch quotas are independent). */
export const RATE_LIMIT_INTERVAL_MS = 210

/** Fallback URL used when a result has no source of its own. */
export const FALLBACK_URL = "https://api.deepseek.com"

/** Server-side web search tool type. */
export const WEB_SEARCH_TOOL_TYPE = "web_search_20250305"

/** Default DeepSeek model used for Deep Thinking Search. */
export const DEFAULT_DEEP_MODEL = "deepseek-flash"

/** Server-side Deep Thinking Search tool type. */
export const DEEP_WEB_SEARCH_TOOL_TYPE = "deepseek_web_search"

/** Provider used when the `provider` option is not set. */
export const DEFAULT_PROVIDER = "deepseek"

/** A provider preset: endpoint, credential sources, and default model. */
export interface ProviderPreset {
  /** Full URL of the Anthropic-compatible Messages endpoint. */
  endpoint: string
  /** Environment variables checked for the API key, in order. */
  keyEnv: string[]
  /** OpenCode integration id used to resolve a stored credential. */
  integrationID: string
  /** Default model when none is configured. */
  defaultModel?: string
}

/**
 * Built-in Anthropic-compatible providers. `options.baseUrl` overrides the
 * endpoint; `options.provider` may name any provider id (resolved through its
 * OpenCode integration).
 */
export const PROVIDER_PRESETS: Record<string, ProviderPreset> = {
  deepseek: {
    endpoint: API_URL,
    keyEnv: ["DEEPSEEK_API_KEY", "WEBSEARCH_API_KEY"],
    integrationID: "deepseek",
    defaultModel: DEFAULT_MODEL,
  },
  anthropic: {
    endpoint: "https://api.anthropic.com/v1/messages",
    keyEnv: ["ANTHROPIC_API_KEY", "WEBSEARCH_API_KEY"],
    integrationID: "anthropic",
  },
}

/** Look up a preset by own key only (never the prototype chain). */
function getPreset(provider: string): ProviderPreset | undefined {
  return Object.hasOwn(PROVIDER_PRESETS, provider)
    ? (PROVIDER_PRESETS[provider] as ProviderPreset)
    : undefined
}

/** Hosts that are known not to serve DeepSeek-compatible web tools. */
const NON_DEEPSEEK_HOSTS = new Set(["api.anthropic.com", "api.openai.com"])

/** Lowercase a hostname and strip trailing DNS dots before host checks. */
function normalizeHostname(hostname: string): string {
  return hostname.toLowerCase().replace(/\.+$/, "")
}

/**
 * System prompt that keeps the model from emitting tool-call XML or looping on
 * further searches, and makes it answer in the user's language.
 */
export const SYSTEM_PROMPT = [
  "You are a web search assistant. Follow these rules strictly:",
  "",
  "1. Use web_search to find relevant, up-to-date information for the user's query.",
  "2. After receiving search results, write a comprehensive, well-structured answer",
  "   in plain text based on what you found. Include specific details, dates, and facts.",
  "3. Do NOT output tool-call XML (no <invoke> tags).",
  "4. Do NOT call web_search again after you have results.",
  "5. Answer in the same language the user used in their query.",
  "6. If search results are poor or irrelevant, explain why and suggest better keywords.",
  "",
  "Your response must be the final answer, not another search request.",
].join("\n")

/**
 * System prompt for Deep Thinking Search. It allows (and expects) multiple
 * search/open/verify rounds before the final answer; it must not stop the model
 * from searching again while facts are still unverified.
 */
export const DEEP_SYSTEM_PROMPT = [
  "You are a deep web research assistant. Follow these rules strictly:",
  "",
  "1. Research the user's query thoroughly with deepseek_web_search. Search,",
  "   open pages, and search again as needed to build a complete picture.",
  "2. Verify important facts against multiple independent sources before",
  "   relying on them. Prefer recent and authoritative information.",
  "3. Then write a comprehensive, well-structured answer in plain text with",
  "   specific details, dates, and facts. Cite the sources you used.",
  "4. Do NOT output tool-call XML (no <invoke> tags).",
  "5. Answer in the same language the user used in their query.",
  "",
  "Your response must be the final answer, not another search request.",
].join("\n")

/**
 * System prompt for server-side URL reading. The page text is never returned
 * to the client; the model reads it in context and answers from it.
 */
export const READ_URL_SYSTEM_PROMPT = [
  "You are a web page reader. Follow these rules strictly:",
  "",
  "1. Read the page at the URL in the user message with deepseek_read_url.",
  "2. Answer the question using only facts from that page.",
  "3. Do NOT output tool-call XML (no <invoke> tags).",
  "4. After reading the page, answer directly; do not read any other URL.",
  "5. Answer in the same language the user used in their question.",
  "6. If the page cannot be read or does not answer the question, say so.",
  "",
  "Your response must be the final answer, not another tool request.",
].join("\n")

/** A single search result returned to OpenCode. */
export interface WebSearchResult {
  url: string
  title: string
  content: string
  /** OpenCode's result metadata; `published` is Unix milliseconds. */
  time: { published?: number }
}

/** A source URL reported by the server-side search. */
export interface DeepSeekSource {
  url: string
  title?: string
  /** Snippet for this source, taken from a `citations[].cited_text` field. */
  content?: string
  /** Display name of the source site (`site_name`). */
  siteName?: string
  /** Display icon URL of the source site (`site_icon`). */
  siteIcon?: string
  /** Native authority tier: -1 unknown, otherwise 0-4. */
  authority?: number
  /** Native rerank relevance score (0-3). */
  rerankScore?: number
  /** Publication time in Unix milliseconds. */
  published?: number
  /** Image address reported by an image search (`image_url`). */
  imageUrl?: string
}

/** Structured source shape returned by the Code Mode tools. */
export interface SourceObject {
  url: string
  title: string
  content: string
  siteName?: string
  authority?: number
  published?: number
  imageUrl?: string
}

/** Search backend: Messages, native Search & Fetch, Deep Thinking Search, or Responses. */
export type SearchApi = "messages" | "native" | "deep" | "responses"

/** Minimal shape of a native Search API response. */
export interface NativeSearchResponse {
  results?: unknown
}

/** Options accepted by {@link buildRequestBody}. */
export interface BuildRequestOptions {
  model: string
  maxUses: number
  thinking: "enabled" | "disabled"
  thinkingBudget?: number
  maxTokens?: number
  system?: string
}

/** Options accepted by {@link buildDeepRequestBody}. */
export interface DeepRequestOptions {
  model: string
  maxTokens?: number
  system?: string
}

/** Minimal shape of a content block in an Anthropic-style response. */
interface ResponseBlock {
  type?: string
  text?: string
  content?: unknown
}

/** Minimal shape of an Anthropic-style Messages response. */
export interface DeepSeekResponse {
  content?: ResponseBlock[]
  [key: string]: unknown
}

/** Minimal slice of the OpenCode plugin context used by this plugin. */
export interface WebsearchProvider {
  id: string
  name: string
  execute: (
    input: { query: string },
    context: { signal?: AbortSignal },
  ) => Promise<WebSearchResult[]>
}

interface WebsearchEditor {
  add(provider: WebsearchProvider): void
  default: {
    set(providerID: string | false): void
  }
}

/** A credential returned by OpenCode for a configured provider. */
export interface StoredCredential {
  type?: string
  key?: string
}

/** Minimal slice of OpenCode's integration API used to read a stored provider key. */
export interface IntegrationContext {
  connection: {
    active(integrationID: string): Promise<unknown>
    resolve(connection: unknown): Promise<StoredCredential | undefined>
  }
}

/** Minimal slice of OpenCode's model API used to read the configured default. */
export interface ModelInfo {
  providerID?: string
  modelID?: string
  id?: string
}

export interface ModelContext {
  default?(): Promise<unknown>
}

/** Minimal slice of OpenCode's tool API used to expose the Code Mode tool. */
export interface ToolEditor {
  namespace(input: { name: string; description: string }): void
  add(tool: Record<string, unknown>): void
}

export interface ToolContext {
  transform?(callback: (editor: ToolEditor) => void): Promise<unknown> | unknown
}

/**
 * Options accepted through the `plugins` object form in `opencode.json(c)` and
 * forwarded to the plugin via `ctx.options`:
 *
 * ```jsonc
 * { "plugins": [{ "package": "opencode-websearch-deepseek", "options": {
 *   "provider": "deepseek", "apiKey": "...", "model": "deepseek-v4-flash",
 *   "maxUses": 5, "thinking": "enabled"
 * } }] }
 * ```
 */
export interface WebsearchOptions {
  /** Provider preset (`deepseek`, `anthropic`) or any OpenCode integration id. */
  provider?: string
  /** Full Messages endpoint URL; overrides the preset. */
  baseUrl?: string
  /** Full Messages endpoint URL for Deep Thinking Search only. */
  deepBaseUrl?: string
  /** API key; takes precedence over env and the stored credential. */
  apiKey?: string
  /** Optional API key used only for Deep Thinking Search. */
  deepApiKey?: string
  /** Model used for search and synthesis. */
  model?: string
  /** Model used for Deep Thinking Search (default `deepseek-flash`). */
  deepModel?: string
  /** Max server-side searches per query. */
  maxUses?: number | string
  /** `enabled` or `disabled`. */
  thinking?: string
  /** Thinking token budget for messages providers (1024-32767). */
  thinkingBudget?: number | string
  /** Search backend; native for deepseek or when searchBaseUrl is set, else messages. */
  searchApi?: string
  /** Base URL for the native Search & Fetch APIs. */
  searchBaseUrl?: string
  /** Original user question hint for the native Search API (1-128 characters). */
  oriQuestion?: string
  /** IPv4/IPv6 address used to localize native search results. */
  localization?: string
  /** Number of native results to request (1-50). */
  count?: number | string
  /** Ask the native Search API for page content (`need_content`). */
  needContent?: boolean | string
  /** Fetch full page Markdown for the top N native results (0 disables). */
  fetch?: number | string
  /** Model for the Responses API backend (default `deepseek-v4-pro`). */
  responsesModel?: string
  /** Full Responses endpoint URL (default `https://api.deepseek.com/responses`). */
  responsesBaseUrl?: string
}

/** Context passed to the plugin's `setup`. */
export interface WebsearchContext {
  websearch: {
    transform(callback: (editor: WebsearchEditor) => void): Promise<unknown> | unknown
  }
  /** Plugin options from the `plugins` object form. */
  options?: Record<string, unknown>
  /** Present in OpenCode 2.x; used to reuse a provider credential. */
  integration?: IntegrationContext
  /** Present in OpenCode 2.x; used to read the configured default model. */
  model?: ModelContext
  /** Present in OpenCode 2.x; used to register the Code Mode tool. */
  tool?: ToolContext
}

/** Return a trimmed non-empty string, or undefined for any other value. */
function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

/**
 * Return a non-empty URL string without trimming it, so `parseHttpUrl` can
 * reject raw leading/trailing whitespace and control characters.
 */
function readUrlString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined
}

/** Read a URL environment variable without trimming its raw whitespace. */
function readUrlEnv(name: string): string | undefined {
  const value = process.env[name]
  return value?.trim() ? value : undefined
}

/** Resolve the configured provider id. */
export function resolveProvider(options?: WebsearchOptions): string {
  return readString(options?.provider) ?? DEFAULT_PROVIDER
}

/** Parse and validate an http(s) URL; rejects empty authorities and credentials. */
function parseHttpUrl(value: string, label: string): URL {
  if (/\s|\p{Cc}/u.test(value)) {
    throw new Error(`Invalid ${label}: whitespace and control characters are not allowed`)
  }
  if (/^https?:\/\/[/\\]/i.test(value)) {
    throw new Error(`Invalid ${label}: expected an http(s) URL`)
  }
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`Invalid ${label}: expected an http(s) URL`)
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new Error(`Invalid ${label}: expected an http(s) URL`)
  }
  if (url.username || url.password) {
    throw new Error(`Invalid ${label}: credentials are not allowed`)
  }
  if (url.search || url.hash) {
    throw new Error(`Invalid ${label}: query and fragment are not allowed`)
  }
  return url
}

/**
 * Characters that must never appear raw in a URL sent to a remote API. This
 * covers whitespace/control characters, Unicode line separators, lone
 * surrogates, invisible format characters, and backslashes (which URL parsers
 * can normalize into slashes).
 */
function hasUnsafeUrlCharacters(value: string): boolean {
  return (
    /\s|\p{Cc}/u.test(value) ||
    /[\u034F\uD800-\uDFFF\u2028\u2029\\]|\p{Cf}|[\u180B-\u180D\u180F\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/u.test(
      value,
    )
  )
}

/** Loopback, private, link-local, multicast, and reserved IPv4 ranges. */
const PRIVATE_IPV4 = new BlockList()
PRIVATE_IPV4.addSubnet("0.0.0.0", 8, "ipv4")
PRIVATE_IPV4.addSubnet("10.0.0.0", 8, "ipv4")
PRIVATE_IPV4.addSubnet("100.64.0.0", 10, "ipv4")
PRIVATE_IPV4.addSubnet("127.0.0.0", 8, "ipv4")
PRIVATE_IPV4.addSubnet("169.254.0.0", 16, "ipv4")
PRIVATE_IPV4.addSubnet("172.16.0.0", 12, "ipv4")
PRIVATE_IPV4.addSubnet("192.0.0.0", 24, "ipv4")
PRIVATE_IPV4.addSubnet("192.0.2.0", 24, "ipv4")
PRIVATE_IPV4.addSubnet("192.168.0.0", 16, "ipv4")
PRIVATE_IPV4.addSubnet("198.18.0.0", 15, "ipv4")
PRIVATE_IPV4.addSubnet("198.51.100.0", 24, "ipv4")
PRIVATE_IPV4.addSubnet("203.0.113.0", 24, "ipv4")
PRIVATE_IPV4.addSubnet("224.0.0.0", 4, "ipv4")
PRIVATE_IPV4.addSubnet("240.0.0.0", 4, "ipv4")
PRIVATE_IPV4.addSubnet("255.255.255.255", 32, "ipv4")

/** Loopback, unique-local, link-local, multicast, and reserved IPv6 ranges. */
const PRIVATE_IPV6 = new BlockList()
PRIVATE_IPV6.addSubnet("::", 128, "ipv6")
PRIVATE_IPV6.addSubnet("::1", 128, "ipv6")
PRIVATE_IPV6.addSubnet("64:ff9b::", 96, "ipv6")
PRIVATE_IPV6.addSubnet("64:ff9b:1::", 48, "ipv6")
PRIVATE_IPV6.addSubnet("2001:db8::", 32, "ipv6")
PRIVATE_IPV6.addSubnet("2002::", 16, "ipv6")
PRIVATE_IPV6.addSubnet("fc00::", 7, "ipv6")
PRIVATE_IPV6.addSubnet("fe80::", 10, "ipv6")
PRIVATE_IPV6.addSubnet("ff00::", 8, "ipv6")

/** Localhost, /etc/hosts aliases, and common cloud metadata hostnames. */
const LOCAL_HOSTNAMES = new Set([
  "localhost",
  "ip6-localhost",
  "ip6-loopback",
  "ip6-localnet",
  "ip6-allnodes",
  "ip6-allrouters",
  "localhost.localdomain",
  "localhost4.localdomain4",
  "localhost6.localdomain6",
  "localhost4",
  "localhost6",
  "localhost4.localdomain",
  "localhost6.localdomain",
  "metadata",
  "metadata.google.internal",
  "instance-data",
  "instance-data.ec2.internal",
  "metadata.azure.internal",
  "metadata.tencentyun.com",
  "metadata.aliyun.com",
  "metadata.oraclecloud.com",
])

/** Extract the IPv4 part of IPv4-compatible/mapped/translated IPv6 literals. */
function mappedIPv4(host: string): string | undefined {
  const dotted = /^::(?:ffff:(?:0:)?)?(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(host)
  if (dotted?.[1]) return dotted[1]
  const hex = /^::(?:ffff:(?:0:)?)?([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host)
  if (!hex?.[1] || !hex[2]) return undefined
  const high = Number.parseInt(hex[1], 16)
  const low = Number.parseInt(hex[2], 16)
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`
}

/** True for literal local/private/multicast/reserved hosts and local aliases. */
function isPrivateHostname(hostname: string): boolean {
  const host = normalizeHostname(hostname).replace(/^\[|\]$/g, "")
  if (LOCAL_HOSTNAMES.has(host) || host.endsWith(".localhost")) return true
  const mapped = mappedIPv4(host)
  if (mapped) return PRIVATE_IPV4.check(mapped, "ipv4")
  const family = isIP(host)
  if (family === 4) return PRIVATE_IPV4.check(host, "ipv4")
  if (family === 6) return PRIVATE_IPV6.check(host, "ipv6")
  return false
}

/**
 * Validate an http(s) URL and reject literal local/private destinations. Only
 * literal IPs and localhost names are checked; a public hostname may still
 * resolve to a private address at fetch time (DNS rebinding is not prevented).
 */
export function parsePublicResourceUrl(value: unknown, label: string): string {
  const text = parseResourceUrl(value, label)
  const url = new URL(text)
  if (isPrivateHostname(url.hostname)) {
    throw new Error(
      `Invalid ${label}: loopback, private, link-local, multicast, and local addresses are not allowed`,
    )
  }
  return text
}

/**
 * Validate an http(s) URL that may carry a query string or fragment, such as a
 * page to read or an image to search. Credentials are always rejected.
 */
export function parseResourceUrl(
  value: unknown,
  label: string,
  maxLength: number = MAX_RESOURCE_URL_LENGTH,
): string {
  const text = typeof value === "string" ? value.trim() : ""
  if (!text) throw new Error(`Invalid ${label}: expected an http(s) URL`)
  if (exceedsCodePoints(text, maxLength)) {
    throw new Error(`Invalid ${label}: must be at most ${maxLength} characters`)
  }
  if (hasUnsafeUrlCharacters(text)) {
    throw new Error(`Invalid ${label}: whitespace and control characters are not allowed`)
  }
  if (/^https?:\/\/[/\\]/i.test(text)) {
    throw new Error(`Invalid ${label}: expected an http(s) URL`)
  }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error(`Invalid ${label}: expected an http(s) URL`)
  }
  if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) {
    throw new Error(`Invalid ${label}: expected an http(s) URL`)
  }
  if (url.username || url.password) {
    throw new Error(`Invalid ${label}: credentials are not allowed`)
  }
  return text
}

const IMAGE_DATA_URL_PREFIX = /^data:image\/(?:jpeg|png|gif|webp);base64,/i

/** True for standard base64 (length multiple of 4, optional trailing padding). */
function isStandardBase64(value: string): boolean {
  return value.length > 0 && value.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(value)
}

/**
 * Validate an image input: an http(s) URL (up to 8192 characters) or a base64
 * JPEG/PNG/GIF/WebP data URL. Local files and other schemes are rejected.
 */
export function parseImageUrl(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : ""
  if (!text) {
    throw new Error("Invalid imageUrl: expected an http(s) URL or a base64 image data URL")
  }
  if (/^data:/i.test(text)) {
    const match = IMAGE_DATA_URL_PREFIX.exec(text)
    if (!match || match[0].length === text.length) {
      throw new Error("Invalid imageUrl: expected a base64 JPEG, PNG, GIF, or WebP data URL")
    }
    if (text.length > MAX_IMAGE_DATA_URL_LENGTH) {
      throw new Error(`Invalid imageUrl: must be at most ${MAX_IMAGE_DATA_URL_LENGTH} characters`)
    }
    if (!isStandardBase64(text.slice(match[0].length))) {
      throw new Error("Invalid imageUrl: base64 data is malformed")
    }
    if (hasUnsafeUrlCharacters(text)) {
      throw new Error("Invalid imageUrl: whitespace and control characters are not allowed")
    }
    return text
  }
  return parsePublicResourceUrl(text, "imageUrl")
}

/** Resolve the Messages endpoint for the configured provider. */
export function resolveEndpoint(options?: WebsearchOptions): string {
  const provider = resolveProvider(options)
  const override = readUrlString(options?.baseUrl)
  if (override) {
    const url = parseHttpUrl(override, "baseUrl")
    const host = normalizeHostname(url.hostname)
    if (provider === DEFAULT_PROVIDER && NON_DEEPSEEK_HOSTS.has(host)) {
      throw new Error(
        `provider "deepseek" cannot use ${host}; set provider "anthropic" or a custom baseUrl`,
      )
    }
    const path = url.pathname.replace(/\/+$/, "")
    url.pathname = path || "/"
    return url.toString()
  }
  const preset = getPreset(provider)
  if (preset) return preset.endpoint
  throw new Error("Unknown provider: set the baseUrl plugin option to its /v1/messages URL")
}

/**
 * Default backend when `searchApi` is not configured. A `searchBaseUrl`
 * (option or env) selects native for any provider and takes priority over
 * `baseUrl`. Otherwise: native for DeepSeek unless a custom Messages `baseUrl`
 * is set; messages for every other provider.
 */
export function defaultSearchApi(options?: WebsearchOptions): SearchApi {
  const searchBaseUrl = readString(options?.searchBaseUrl) ?? readEnv("WEBSEARCH_SEARCH_BASE_URL")
  if (searchBaseUrl) return "native"
  if (resolveProvider(options) !== DEFAULT_PROVIDER) return "messages"
  if (readString(options?.baseUrl)) return "messages"
  return "native"
}

/**
 * Resolve the explicit deep Messages endpoint, preferring `deepBaseUrl`
 * (option or env) over the shared `baseUrl`.
 */
function readDeepBaseUrl(options?: WebsearchOptions): { value: string; label: string } | undefined {
  const deepBaseUrl = readUrlString(options?.deepBaseUrl) ?? readUrlEnv("WEBSEARCH_DEEP_BASE_URL")
  if (deepBaseUrl) return { value: deepBaseUrl, label: "deepBaseUrl" }
  const baseUrl = readUrlString(options?.baseUrl)
  return baseUrl ? { value: baseUrl, label: "baseUrl" } : undefined
}

/** Validate a deep endpoint and reject hosts known not to support DeepSeek tools. */
function parseDeepHttpUrl(value: string, label: string): string {
  const url = parseHttpUrl(value, label)
  const host = normalizeHostname(url.hostname)
  if (NON_DEEPSEEK_HOSTS.has(host)) {
    throw new Error(`Deep Thinking Search requires a DeepSeek-compatible ${label}, not ${host}`)
  }
  const path = url.pathname.replace(/\/+$/, "")
  if (!/\/v1\/messages$/i.test(path)) {
    throw new Error(`Invalid ${label}: expected a full /v1/messages endpoint`)
  }
  url.pathname = path
  return url.toString()
}

const DEEP_REQUIRES_ENDPOINT =
  'Deep Thinking Search requires a DeepSeek-compatible deepBaseUrl or baseUrl, or provider "deepseek" without searchBaseUrl (searchBaseUrl is native-only)'

/**
 * True when a Deep Thinking Search backend can be reached. An explicit
 * DeepSeek-compatible `deepBaseUrl`/`baseUrl` opts in; otherwise the DeepSeek
 * provider qualifies only when native traffic is not redirected through a
 * `searchBaseUrl` proxy (that proxy may be unrelated to DeepSeek).
 */
export function supportsDeepSearch(options?: WebsearchOptions): boolean {
  const explicit = readDeepBaseUrl(options)
  if (explicit) {
    try {
      parseDeepHttpUrl(explicit.value, explicit.label)
      return true
    } catch {
      return false
    }
  }
  if (resolveProvider(options) !== DEFAULT_PROVIDER) return false
  const searchBaseUrl = readString(options?.searchBaseUrl) ?? readEnv("WEBSEARCH_SEARCH_BASE_URL")
  return !searchBaseUrl
}

/**
 * Resolve the Messages endpoint for Deep Thinking Search: `deepBaseUrl` →
 * `baseUrl` → the DeepSeek preset when native is not proxied via
 * `searchBaseUrl`. `searchBaseUrl` is native-only and never enables deep.
 */
export function resolveDeepEndpoint(options?: WebsearchOptions): string {
  const explicit = readDeepBaseUrl(options)
  if (explicit) return parseDeepHttpUrl(explicit.value, explicit.label)
  if (resolveProvider(options) === DEFAULT_PROVIDER) {
    const searchBaseUrl = readString(options?.searchBaseUrl) ?? readEnv("WEBSEARCH_SEARCH_BASE_URL")
    if (!searchBaseUrl) return API_URL
  }
  throw new Error(DEEP_REQUIRES_ENDPOINT)
}

/**
 * Refuse to reuse a native proxy credential on a different deep origin
 * (scheme + host + port). When `searchBaseUrl` is configured and the deep
 * endpoint points elsewhere, a dedicated `deepApiKey`/`WEBSEARCH_DEEP_API_KEY`
 * is mandatory.
 */
function assertDeepKeySeparation(options?: WebsearchOptions): void {
  const searchBaseUrl =
    readUrlString(options?.searchBaseUrl) ?? readUrlEnv("WEBSEARCH_SEARCH_BASE_URL")
  if (!searchBaseUrl) return
  const explicit = readDeepBaseUrl(options)
  if (!explicit) return
  if (readString(options?.deepApiKey) ?? readEnv("WEBSEARCH_DEEP_API_KEY")) return

  const searchOrigin = normalizedOrigin(parseHttpUrl(searchBaseUrl, "searchBaseUrl"))
  const deepOrigin = normalizedOrigin(parseHttpUrl(explicit.value, explicit.label))
  if (searchOrigin !== deepOrigin) {
    throw new Error(
      `Deep Thinking Search would send the native proxy API key to ${deepOrigin}, which differs from the searchBaseUrl origin ${searchOrigin}; set the deepApiKey plugin option or WEBSEARCH_DEEP_API_KEY`,
    )
  }
}

/**
 * Refuse to reuse a native proxy credential on a different Responses origin.
 * Responses has no dedicated key option; a configured deep key (the DeepSeek
 * credential) is accepted as the override.
 */
function assertResponsesKeySeparation(options?: WebsearchOptions): void {
  const searchBaseUrl =
    readUrlString(options?.searchBaseUrl) ?? readUrlEnv("WEBSEARCH_SEARCH_BASE_URL")
  if (!searchBaseUrl) return
  if (readString(options?.deepApiKey) ?? readEnv("WEBSEARCH_DEEP_API_KEY")) return

  const explicit = readResponsesBaseUrl(options)
  const responsesEndpoint = explicit?.value ?? RESPONSES_URL
  const searchOrigin = normalizedOrigin(parseHttpUrl(searchBaseUrl, "searchBaseUrl"))
  const responsesOrigin = normalizedOrigin(
    parseHttpUrl(responsesEndpoint, explicit?.label ?? "responsesBaseUrl"),
  )
  if (searchOrigin !== responsesOrigin) {
    throw new Error(
      `Responses search would send the native proxy API key to ${responsesOrigin}, which differs from the searchBaseUrl origin ${searchOrigin}; set responsesBaseUrl to the proxy endpoint or set the deepApiKey plugin option / WEBSEARCH_DEEP_API_KEY`,
    )
  }
}

/** Validate a configured deep key at startup without sending it. */
function assertConfiguredDeepKey(options?: WebsearchOptions): void {
  const key = readString(options?.deepApiKey) ?? readEnv("WEBSEARCH_DEEP_API_KEY")
  if (key && !/^[\x21-\x7e]+$/.test(key)) {
    throw new Error("The API key contains invalid characters")
  }
}

/**
 * Validate an explicit deepBaseUrl/baseUrl at startup even when another backend
 * is active. A known non-DeepSeek host is not deep-capable and is skipped; a
 * malformed URL or wrong path is a configuration error and must not silently
 * hide the deep tools.
 */
function assertConfiguredDeepEndpoint(options?: WebsearchOptions): void {
  const explicit = readDeepBaseUrl(options)
  if (!explicit) return
  let url: URL
  try {
    url = new URL(explicit.value)
  } catch {
    parseDeepHttpUrl(explicit.value, explicit.label)
    return
  }
  if (NON_DEEPSEEK_HOSTS.has(normalizeHostname(url.hostname))) return
  parseDeepHttpUrl(explicit.value, explicit.label)
}

/** Normalize a URL origin (scheme + lowercased host + non-default port). */
function normalizedOrigin(url: URL): string {
  const port = url.port ? `:${url.port}` : ""
  return `${url.protocol}//${normalizeHostname(url.hostname)}${port}`
}

/** True when a deep-key tool (read_url/image_search) can run safely. */
function canRunDeepTools(options: WebsearchOptions): boolean {
  const override = readString(options.deepApiKey) ?? readEnv("WEBSEARCH_DEEP_API_KEY")
  if (override && !/^[\x21-\x7e]+$/.test(override)) return false
  if (!supportsDeepSearch(options)) return false
  try {
    assertDeepKeySeparation(options)
    return true
  } catch {
    return false
  }
}

/** True when deep_search can run, including the proxy-to-deep key separation. */
function canRunDeepSearch(options: WebsearchOptions, searchApi: SearchApi): boolean {
  return searchApi !== "deep" && canRunDeepTools(options)
}

/** Resolve the Deep Thinking Search model: option → env → default. */
export function resolveDeepModel(options?: WebsearchOptions): string {
  return readString(options?.deepModel) ?? readEnv("WEBSEARCH_DEEP_MODEL") ?? DEFAULT_DEEP_MODEL
}

/**
 * Reject deep mode for a provider that has no DeepSeek-compatible endpoint.
 * `resolveDeepEndpoint` supplies the precise error for invalid URLs/paths and
 * known non-DeepSeek hosts instead of a generic support message.
 */
function assertDeepSupported(options?: WebsearchOptions): void {
  resolveDeepEndpoint(options)
}

/**
 * Resolve the search backend. Unknown explicit values are rejected so a typo
 * does not silently fall back to the other backend.
 */
export function resolveSearchApi(options?: WebsearchOptions): SearchApi {
  const value = options?.searchApi
  if (value !== undefined && value !== null && typeof value !== "string") {
    throw new Error('Invalid searchApi: expected "messages", "native", "deep", or "responses"')
  }
  const raw = readString(value) ?? readEnv("WEBSEARCH_SEARCH_API")
  if (!raw) return defaultSearchApi(options)
  const normalized = raw.toLowerCase()
  if (
    normalized === "messages" ||
    normalized === "native" ||
    normalized === "deep" ||
    normalized === "responses"
  ) {
    return normalized
  }
  throw new Error('Invalid searchApi: expected "messages", "native", "deep", or "responses"')
}

/**
 * Resolve the base URL for the native Search & Fetch APIs. An explicit
 * `searchBaseUrl` wins; otherwise it is derived from a custom Messages
 * endpoint (by stripping its `/v1/messages` suffix), then from the DeepSeek
 * default.
 */
export function resolveSearchBaseUrl(options?: WebsearchOptions): string {
  const strip = (value: string) => value.replace(/\/+$/, "")
  const provider = resolveProvider(options)
  const rejectKnownHost = (url: URL, label: string) => {
    const host = normalizeHostname(url.hostname)
    if (provider === DEFAULT_PROVIDER && NON_DEEPSEEK_HOSTS.has(host)) {
      throw new Error(
        `provider "deepseek" cannot use ${host} for native search; set a custom ${label} or another provider`,
      )
    }
  }

  const override = readUrlString(options?.searchBaseUrl) ?? readUrlEnv("WEBSEARCH_SEARCH_BASE_URL")
  if (override) {
    const url = parseHttpUrl(override, "searchBaseUrl")
    rejectKnownHost(url, "searchBaseUrl")
    const path = strip(url.pathname)
    if (/(^|\/)v1(\/|$)/i.test(path)) {
      throw new Error("Invalid searchBaseUrl: use the API root without /v1")
    }
    return `${url.origin}${path}`
  }

  const baseUrl = readUrlString(options?.baseUrl)
  if (baseUrl) {
    const url = parseHttpUrl(baseUrl, "baseUrl")
    rejectKnownHost(url, "baseUrl")
    const path = strip(url.pathname)
    const suffix = /\/anthropic\/v1\/messages$/i.test(path)
      ? /\/anthropic\/v1\/messages$/i
      : /\/v1\/messages$/i.test(path)
        ? /\/v1\/messages$/i
        : undefined
    if (!suffix) {
      throw new Error(
        'searchApi "native" cannot derive a base URL from baseUrl: set the searchBaseUrl plugin option',
      )
    }
    const derived = strip(path.replace(suffix, ""))
    if (/(^|\/)v1(\/|$)/i.test(derived)) {
      throw new Error("Invalid baseUrl: use the API root without /v1")
    }
    return `${url.origin}${derived}`
  }

  if (provider === DEFAULT_PROVIDER) return NATIVE_BASE_URL
  throw new Error(
    'searchApi "native" requires the deepseek provider or the searchBaseUrl plugin option',
  )
}

/** Resolve the Responses model: option → env → `deepseek-v4-pro`. */
export function resolveResponsesModel(options?: WebsearchOptions): string {
  return (
    readString(options?.responsesModel) ??
    readEnv("WEBSEARCH_RESPONSES_MODEL") ??
    DEFAULT_RESPONSES_MODEL
  )
}

/** Read an explicit Responses endpoint from options or env. */
function readResponsesBaseUrl(
  options?: WebsearchOptions,
): { value: string; label: string } | undefined {
  const override =
    readUrlString(options?.responsesBaseUrl) ?? readUrlEnv("WEBSEARCH_RESPONSES_BASE_URL")
  return override ? { value: override, label: "responsesBaseUrl" } : undefined
}

/**
 * True when the Responses backend can be reached: the DeepSeek provider uses the
 * default endpoint, and any other provider must set an explicit
 * `responsesBaseUrl` (option or env).
 */
export function supportsResponses(options?: WebsearchOptions): boolean {
  return Boolean(readResponsesBaseUrl(options)) || resolveProvider(options) === DEFAULT_PROVIDER
}

/**
 * Resolve the full Responses endpoint. The name `responsesBaseUrl` is kept for
 * configuration symmetry; the value is the full URL that receives the POST.
 */
export function resolveResponsesEndpoint(options?: WebsearchOptions): string {
  const provider = resolveProvider(options)
  const explicit = readResponsesBaseUrl(options)
  if (!explicit) {
    if (provider === DEFAULT_PROVIDER) return RESPONSES_URL
    throw new Error(
      'searchApi "responses" requires the deepseek provider or the responsesBaseUrl plugin option',
    )
  }
  const url = parseHttpUrl(explicit.value, explicit.label)
  const host = normalizeHostname(url.hostname)
  if (provider === DEFAULT_PROVIDER && NON_DEEPSEEK_HOSTS.has(host)) {
    throw new Error(
      `provider "deepseek" cannot use ${host} for Responses search; set a custom responsesBaseUrl or another provider`,
    )
  }
  const path = url.pathname.replace(/\/+$/, "")
  if (!/(^|\/)responses$/i.test(path)) {
    throw new Error("Invalid responsesBaseUrl: expected a URL ending in /responses")
  }
  url.pathname = path
  return url.toString()
}

/** Parse an integer in `[min, max]` from a number or a plain-integer string. */
function pickIntegerInRange(value: unknown, min: number, max: number): number | undefined {
  let parsed: number | undefined
  if (typeof value === "number") {
    parsed = value
  } else if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    parsed = Number(value.trim())
  }
  if (parsed === undefined || !Number.isSafeInteger(parsed)) return undefined
  return parsed >= min && parsed <= max ? parsed : undefined
}

/** Parse a boolean from a boolean or a common string spelling. */
function pickBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value
  if (typeof value !== "string") return undefined
  const normalized = value.trim().toLowerCase()
  if (normalized === "1" || normalized === "true" || normalized === "on" || normalized === "yes") {
    return true
  }
  if (normalized === "0" || normalized === "false" || normalized === "off" || normalized === "no") {
    return false
  }
  return undefined
}

/** True when `value` has more than `limit` Unicode code points (early exit). */
function exceedsCodePoints(value: string, limit: number): boolean {
  // 128 code points cannot exceed 256 UTF-16 units; reject huge inputs in O(1).
  if (value.length > limit * 2) return true
  let count = 0
  for (const _ of value) {
    if (++count > limit) return true
  }
  return false
}

/** Resolve how many native results to request. Invalid input falls back to 10. */
export function resolveCount(raw: unknown = process.env.WEBSEARCH_COUNT): number {
  return pickIntegerInRange(raw, 1, MAX_COUNT) ?? DEFAULT_COUNT
}

/** Resolve the native `need_content` flag. */
export function resolveNeedContent(raw: unknown = process.env.WEBSEARCH_NEED_CONTENT): boolean {
  return pickBoolean(raw) ?? false
}

/** Resolve how many top results to enrich through the Fetch API. */
export function resolveFetchCount(raw: unknown = process.env.WEBSEARCH_FETCH): number {
  return pickIntegerInRange(raw, 0, MAX_COUNT) ?? 0
}

/**
 * Resolve the native `ori_question` hint (option → env → unset) and validate
 * its 1-128 code-point limit. Invalid configured values fail instead of being
 * silently dropped.
 */
export function resolveOriQuestion(options?: WebsearchOptions): string | undefined {
  const raw = readString(options?.oriQuestion) ?? readEnv("WEBSEARCH_ORI_QUESTION")
  if (raw === undefined) return undefined
  if (exceedsCodePoints(raw, MAX_ORI_QUESTION_LENGTH)) {
    throw new Error(`oriQuestion must be at most ${MAX_ORI_QUESTION_LENGTH} characters`)
  }
  return raw
}

/**
 * Resolve the native `localization` IP address (option → env → unset). Only
 * IPv4 and IPv6 literals are accepted; `node:net` `isIP` performs the check.
 */
export function resolveLocalization(options?: WebsearchOptions): string | undefined {
  const raw = readString(options?.localization) ?? readEnv("WEBSEARCH_LOCALIZATION")
  if (raw === undefined) return undefined
  if (isIP(raw) === 0) {
    throw new Error("localization must be an IPv4 or IPv6 address")
  }
  return raw
}

/** Human-readable name for the websearch provider entry. */
function providerDisplay(provider: string): string {
  if (provider === "deepseek") return "DeepSeek Web Search"
  if (provider === "anthropic") return "Anthropic Web Search"
  return getPreset(provider) ? `${provider} Web Search` : "Web Search"
}

/** Read an environment variable, treating blank strings as unset. */
function readEnv(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const value = env[name]
  return value?.trim() ? value.trim() : undefined
}

/** Safe provider label for error messages: known presets only. */
function providerLabel(provider: string): string {
  return getPreset(provider) ? provider : "configured provider"
}

/**
 * Resolve the API key, in order of precedence: the `apiKey` plugin option, the
 * provider's environment variables, then the credential OpenCode stores for the
 * provider's integration (configured via `opencode auth login`).
 */
export async function resolveApiKey(
  ctx: WebsearchContext,
  options?: WebsearchOptions,
  signal?: AbortSignal,
): Promise<string | undefined> {
  if (signal?.aborted) throwCancellation(signal, undefined)
  const fromOptions = readString(options?.apiKey)
  if (fromOptions) return fromOptions

  const provider = resolveProvider(options)
  const preset = getPreset(provider)
  for (const name of preset?.keyEnv ?? ["WEBSEARCH_API_KEY"]) {
    const value = readEnv(name)
    if (value) return value
  }

  const integration = ctx.integration
  if (!integration) return undefined
  const integrationID = preset?.integrationID ?? provider

  try {
    const connection = await withAbort(integration.connection.active(integrationID), signal)
    if (!connection) return undefined
    const credential = await withAbort(integration.connection.resolve(connection), signal)
    return readString(credential?.key)
  } catch (error) {
    if (signal?.aborted) throwCancellation(signal, error)
    // A genuine integration failure is not "no key": surface it with context.
    throw new Error(`Failed to read the ${providerLabel(integrationID)} credential from OpenCode`, {
      cause: error,
    })
  }
}

/**
 * Resolve the model once, in order of precedence: the `model` option, the
 * `WEBSEARCH_MODEL` env var, the configured default model when it belongs to
 * the same provider, then the provider preset default.
 */
export async function resolveModel(
  ctx: WebsearchContext,
  options?: WebsearchOptions,
): Promise<string | undefined> {
  const fromOptions = readString(options?.model)
  if (fromOptions) return fromOptions

  const fromEnv = readEnv("WEBSEARCH_MODEL")
  if (fromEnv) return fromEnv

  const provider = resolveProvider(options)
  try {
    const result = await ctx.model?.default?.()
    const info = ((result as { data?: ModelInfo } | undefined)?.data ??
      (result as ModelInfo | undefined)) as ModelInfo | undefined
    if (info && info.providerID === provider) {
      const id = readString(info.modelID) ?? readString(info.id)
      if (id) return id
    }
  } catch {
    // Ignore; fall through to the preset default.
  }

  return getPreset(provider)?.defaultModel
}

/**
 * Rethrow the cancellation reason from `signal`. Real `Error`/`DOMException`
 * instances are preserved; all other reasons are normalised to an `Error`.
 */
function throwCancellation(signal: AbortSignal, fallback: unknown): never {
  const reason: unknown = signal.reason
  if (reason instanceof Error) throw reason
  if (typeof DOMException !== "undefined" && reason instanceof DOMException) throw reason
  if (typeof reason === "object" && reason !== null) {
    throw new Error("The web search was aborted", { cause: reason })
  }
  if (typeof reason === "string" && reason.trim()) {
    throw new Error(remoteMessage(reason, "The web search was aborted"))
  }
  if (reason !== undefined && reason !== null) {
    // Non-string primitives (e.g. 0) are not useful messages; keep them as cause.
    throw new Error("The web search was aborted", { cause: reason })
  }
  if (fallback instanceof Error) throw fallback
  throw new Error("The web search was aborted")
}

/** Reject with the signal's reason if `signal` aborts before `promise` settles. */
function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) {
    // The passed promise is already created; swallow its later rejection so it
    // does not surface as an unhandled rejection.
    promise.catch(() => {})
    return Promise.reject(signal.reason ?? new Error("The web search was aborted"))
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error("The web search was aborted"))
    signal.addEventListener("abort", onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      },
    )
  })
}

/** Resolve after `ms`, or reject with the signal's reason when aborted. */
function abortableDelay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(signal.reason ?? new Error("The web search was aborted"))
  }
  return new Promise<void>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout>
    const onAbort = () => {
      clearTimeout(timer)
      reject(signal?.reason ?? new Error("The web search was aborted"))
    }
    timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

/** Process-wide pacer: serialize slots and measure from the actual start. */
function createRateLimiter(intervalMs: number) {
  let last = 0
  let tail: Promise<void> = Promise.resolve()
  return {
    next(signal?: AbortSignal): Promise<void> {
      const run = tail.then(async () => {
        if (signal?.aborted) {
          throw signal.reason ?? new Error("The web search was aborted")
        }
        if (last > 0) {
          // `performance.now()` is monotonic, so clock jumps cannot extend a wait.
          const wait = intervalMs - (performance.now() - last)
          if (wait > 0) await abortableDelay(wait, signal)
        }
        if (signal?.aborted) {
          throw signal.reason ?? new Error("The web search was aborted")
        }
        last = performance.now()
      })
      // Keep the chain alive after a cancellation so later callers still run.
      tail = run.catch(() => {})
      // A caller that is still queued can cancel without waiting for its slot.
      return signal ? withAbort(run, signal) : run
    },
  }
}

const searchRateLimiter = createRateLimiter(RATE_LIMIT_INTERVAL_MS)
const fetchRateLimiter = createRateLimiter(RATE_LIMIT_INTERVAL_MS)

/** Resolve `promise`, or `undefined` if it does not settle within `ms`. */
async function raceTimeout<T>(
  promise: Promise<T>,
  ms: number,
  signal?: AbortSignal,
  unref = false,
): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  try {
    const racers: Array<Promise<T | undefined>> = [
      promise,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), ms)
        if (unref) (timer as { unref?: () => void }).unref?.()
      }),
    ]
    if (signal) {
      racers.push(
        new Promise<undefined>((_, reject) => {
          const abort = () => reject(signal.reason ?? new Error("The web search was aborted"))
          onAbort = abort
          if (signal.aborted) abort()
          else signal.addEventListener("abort", abort, { once: true })
        }),
      )
    }
    return await Promise.race(racers)
  } finally {
    if (timer) clearTimeout(timer)
    if (onAbort) signal?.removeEventListener("abort", onAbort)
  }
}

/**
 * Validate a `max_uses` value: a positive safe integer, given as a number or a
 * plain-integer string. Returns `undefined` when unset or invalid.
 */
function pickMaxUses(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? value : undefined
  }
  if (typeof value !== "string") return undefined
  // Strict: only a plain positive integer. Rejects "1e3", "5.5", "5abc" and
  // values outside the safe-integer range (e.g. a 24-digit number).
  const trimmed = value.trim()
  if (!/^\d+$/.test(trimmed)) return undefined
  const parsed = Number(trimmed)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined
}

/**
 * Resolve the `max_uses` value for the search tool declaration.
 * Falls back to {@link DEFAULT_MAX_USES} for missing or invalid input.
 */
export function resolveMaxUses(
  raw: string | number | undefined = process.env.WEBSEARCH_MAX_USES,
): number {
  return pickMaxUses(raw) ?? DEFAULT_MAX_USES
}

/**
 * Validate a thinking mode: only recognised `enabled`/`disabled` spellings
 * count. Returns `undefined` when unset or unrecognised.
 */
function pickThinking(value: unknown): "enabled" | "disabled" | undefined {
  if (typeof value !== "string") return undefined
  const normalized = value.trim().toLowerCase()
  if (
    normalized === "enabled" ||
    normalized === "on" ||
    normalized === "true" ||
    normalized === "1"
  ) {
    return "enabled"
  }
  if (
    normalized === "disabled" ||
    normalized === "off" ||
    normalized === "false" ||
    normalized === "0"
  ) {
    return "disabled"
  }
  return undefined
}

/**
 * Resolve the thinking mode. An explicit `enabled`/`disabled` value wins;
 * otherwise the DeepSeek provider (and an unspecified provider, for backward
 * compatibility) defaults to enabled, while Anthropic and custom providers
 * default to disabled.
 */
export function resolveThinking(
  raw: string | undefined = process.env.WEBSEARCH_THINKING,
  provider?: string,
): "enabled" | "disabled" {
  return (
    pickThinking(raw) ??
    (provider === undefined || provider === DEFAULT_PROVIDER ? "enabled" : "disabled")
  )
}

/**
 * Resolve the messages thinking token budget from a number or plain-integer
 * string in 1024-32767. Missing or invalid input falls back to 4096.
 */
export function resolveThinkingBudget(
  raw: unknown = process.env.WEBSEARCH_THINKING_BUDGET,
): number {
  return (
    pickIntegerInRange(raw, MIN_THINKING_BUDGET, MAX_THINKING_BUDGET) ?? DEFAULT_THINKING_BUDGET
  )
}

/** Build the JSON request body sent to the Messages endpoint. */
export function buildRequestBody(
  query: string,
  options: BuildRequestOptions,
): Record<string, unknown> {
  const tool: Record<string, unknown> = {
    type: WEB_SEARCH_TOOL_TYPE,
    name: "web_search",
    max_uses: options.maxUses,
  }

  const maxTokens = options.maxTokens ?? 32768
  const body: Record<string, unknown> = {
    model: options.model,
    max_tokens: maxTokens,
    // Anthropic-compatible contract: the system prompt is a top-level field,
    // not a `system` role inside `messages`.
    system: options.system ?? SYSTEM_PROMPT,
    messages: [{ role: "user", content: query }],
    tools: [tool],
    tool_choice: { type: "auto" },
  }

  if (options.thinking === "enabled") {
    const thinking: Record<string, unknown> = { type: "enabled" }
    if (options.thinkingBudget !== undefined) {
      if (maxTokens <= MIN_THINKING_BUDGET) {
        throw new Error(
          `max_tokens must be greater than the minimum thinking budget (${MIN_THINKING_BUDGET})`,
        )
      }
      thinking.budget_tokens = Math.max(
        MIN_THINKING_BUDGET,
        Math.min(options.thinkingBudget, maxTokens - 1),
      )
    }
    body.thinking = thinking
  }

  return body
}

/**
 * Build the JSON request body for Deep Thinking Search. The server-side
 * `deepseek_web_search` tool has no `max_uses`, and thinking is always enabled
 * (that combination is what makes the search deep).
 */
export function buildDeepRequestBody(
  query: string,
  options: DeepRequestOptions,
): Record<string, unknown> {
  return {
    model: options.model,
    max_tokens: options.maxTokens ?? 32768,
    system: options.system ?? DEEP_SYSTEM_PROMPT,
    messages: [{ role: "user", content: query }],
    thinking: { type: "enabled" },
    tools: [{ type: DEEP_WEB_SEARCH_TOOL_TYPE, name: "deepseek_web_search" }],
    tool_choice: { type: "auto" },
  }
}

/** Options accepted by {@link buildNativeSearchBody}. */
export interface NativeSearchBodyOptions {
  count: number
  needContent: boolean
  oriQuestion?: string
  localization?: string
}

/**
 * Build the native Search API body. `ori_question` and `localization` are
 * omitted unless configured; the API treats a missing `ori_question` as not
 * provided.
 */
export function buildNativeSearchBody(
  query: string,
  options: NativeSearchBodyOptions,
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    query,
    count: options.count,
    need_content: options.needContent,
  }
  if (options.oriQuestion !== undefined) body.ori_question = options.oriQuestion
  if (options.localization !== undefined) body.localization = options.localization
  return body
}

/** Options accepted by {@link buildReadUrlRequestBody}. */
export interface ReadUrlRequestOptions {
  model?: string
  maxTokens?: number
}

/**
 * Build the Messages request for server-side URL reading. Thinking is disabled
 * so the model reads links instead of running deep thinking search.
 */
export function buildReadUrlRequestBody(
  url: string,
  question: string,
  options?: ReadUrlRequestOptions,
): Record<string, unknown> {
  return {
    model: options?.model ?? DEFAULT_DEEP_MODEL,
    max_tokens: options?.maxTokens ?? 32768,
    system: READ_URL_SYSTEM_PROMPT,
    messages: [{ role: "user", content: `${question}\n\n${url}` }],
    tools: [{ type: READ_URL_TOOL_TYPE, name: READ_URL_TOOL_TYPE }],
    tool_choice: { type: "auto" },
    thinking: { type: "disabled" },
  }
}

/** Options accepted by {@link buildImageSearchRequestBody}. */
export interface ImageSearchRequestOptions {
  model?: string
  maxTokens?: number
}

/**
 * Build the Messages request for image search. External images use a URL
 * source; base64 data URLs use the Anthropic `base64` source, because the
 * `url` source does not accept data URLs. The server-side
 * `deepseek_web_search` tool performs the search.
 */
export function buildImageSearchRequestBody(
  imageUrl: string,
  query: string,
  options?: ImageSearchRequestOptions,
): Record<string, unknown> {
  const dataUrl = /^data:(image\/(?:jpeg|png|gif|webp));base64,(.*)$/is.exec(imageUrl)
  const image = dataUrl
    ? {
        type: "image",
        source: {
          type: "base64",
          media_type: (dataUrl[1] ?? "image/jpeg").toLowerCase(),
          data: dataUrl[2] ?? "",
        },
      }
    : { type: "image", source: { type: "url", url: imageUrl } }
  return {
    model: options?.model ?? DEFAULT_DEEP_MODEL,
    max_tokens: options?.maxTokens ?? 32768,
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: query }, image],
      },
    ],
    tools: [{ type: DEEP_WEB_SEARCH_TOOL_TYPE, name: "deepseek_web_search" }],
    tool_choice: { type: "auto" },
    thinking: { type: "disabled" },
  }
}

/** Options accepted by {@link buildResponsesRequestBody}. */
export interface ResponsesRequestOptions {
  model: string
  maxOutputTokens?: number
}

/** Build the OpenAI-compatible Responses API body for the `web_search` tool. */
export function buildResponsesRequestBody(
  query: string,
  options: ResponsesRequestOptions,
): Record<string, unknown> {
  return {
    model: options.model,
    max_output_tokens: options.maxOutputTokens ?? RESPONSES_MAX_OUTPUT_TOKENS,
    input: query,
    tools: [{ type: "web_search" }],
    reasoning: { effort: "none" },
  }
}

/**
 * Merge duplicate sources by URL while preserving first-seen order. Missing
 * `title`/`content` fields are filled from later duplicates; invalid and
 * non-http(s) URLs are dropped. Trailing numeric anchors (`#1`, `#2`) only
 * affect the dedupe key, so numbered page variants merge while meaningful
 * fragments such as `#section` stay distinct.
 */
export function dedupeSources(sources: readonly DeepSeekSource[]): DeepSeekSource[] {
  const byUrl = new Map<string, DeepSeekSource>()
  for (const source of Array.isArray(sources) ? sources : []) {
    if (typeof source?.url !== "string" || !isHttpSourceUrl(source.url)) continue
    const key = source.url.replace(/#\d+$/, "")
    const existing = byUrl.get(key)
    if (!existing) {
      byUrl.set(key, { ...source })
      continue
    }
    if (!existing.title && source.title) existing.title = source.title
    if (!existing.content && source.content) existing.content = source.content
    if (!existing.siteName && source.siteName) existing.siteName = source.siteName
    if (!existing.siteIcon && source.siteIcon) existing.siteIcon = source.siteIcon
    if (existing.authority === undefined && source.authority !== undefined) {
      existing.authority = source.authority
    }
    if (existing.rerankScore === undefined && source.rerankScore !== undefined) {
      existing.rerankScore = source.rerankScore
    }
    if (existing.published === undefined && source.published !== undefined) {
      existing.published = source.published
    }
    if (!existing.imageUrl && source.imageUrl) existing.imageUrl = source.imageUrl
  }
  return [...byUrl.values()]
}

/** Only http(s) URLs with a host and no credentials are usable sources. */
function isHttpSourceUrl(value: string): boolean {
  if (value.length > MAX_RESOURCE_URL_LENGTH) return false
  if (!/^https?:\/\//i.test(value)) return false
  if (/^https?:\/\/[/\\]/i.test(value)) return false
  if (hasUnsafeUrlCharacters(value)) return false
  try {
    const url = new URL(value)
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    )
  } catch {
    return false
  }
}

/** Read a finite number from an API field. */
function readFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

/** Clamp a finite numeric API field to the documented range. */
function clampFiniteNumber(value: unknown, min: number, max: number): number | undefined {
  const number = readFiniteNumber(value)
  if (number === undefined) return undefined
  return Math.min(max, Math.max(min, number))
}

/**
 * Parse a publication timestamp (RFC 3339 for native/deep results; the
 * read-link result may use another date format) to Unix milliseconds.
 */
function parsePublished(value: unknown): number | undefined {
  const text = readString(value)
  if (!text || text.length < 8) return undefined
  const ms = Date.parse(text)
  return Number.isFinite(ms) ? ms : undefined
}

/** Attach display metadata shared by native and web-tool search results. */
function applySourceMetadata(source: DeepSeekSource, item: Record<string, unknown>): void {
  const siteName = readString(item.site_name)
  if (siteName) source.siteName = siteName
  const siteIcon = readString(item.site_icon)
  if (siteIcon) source.siteIcon = siteIcon
  const authority = clampFiniteNumber(item.authority, -1, 4)
  if (authority !== undefined) source.authority = authority
  const rerankScore = clampFiniteNumber(item.rerank_score, 0, 3)
  if (rerankScore !== undefined) source.rerankScore = rerankScore
  const published =
    parsePublished(item.date) ?? parsePublished(item.page_age) ?? parsePublished(item.published_at)
  if (published !== undefined) source.published = published
  const imageUrl = readString(item.image_url)
  if (imageUrl && isHttpSourceUrl(imageUrl)) source.imageUrl = imageUrl
}

/**
 * Map native Search API results to the plugin's source shape. Page `content`
 * wins when present, then the API's model-oriented `summary` (600-800 chars),
 * then the short `snippet`. Display metadata is preserved for Code Mode and
 * `date` becomes `published` in Unix milliseconds.
 */
export function mapNativeResults(results: unknown): DeepSeekSource[] {
  if (!Array.isArray(results)) return []
  const mapped: DeepSeekSource[] = []
  // The API caps `count` at 50; never process more than that even if a proxy
  // returns an unexpectedly large array.
  for (const item of results.slice(0, MAX_COUNT) as Array<Record<string, unknown>>) {
    const url = readString(item?.url)
    if (!url || !isHttpSourceUrl(url)) continue
    const content =
      readString(item.content) ?? readString(item.summary) ?? readString(item.snippet) ?? ""
    const title = readString(item.title)
    const source: DeepSeekSource = { url, content }
    if (title) source.title = title
    applySourceMetadata(source, item)
    mapped.push(source)
  }
  return dedupeSources(mapped)
}

/** Options accepted by {@link extractAnswerAndSources}. */
export interface ExtractOptions {
  /** Concatenate text blocks exactly as received (deep responses). */
  compactText?: boolean
  /** Use `citations[].cited_text` as source content (Anthropic compatibility). */
  citationContent?: boolean
}

/**
 * Split a response into a synthesized answer and its source URLs. Sources
 * reported by multiple search rounds are de-duplicated by URL.
 *
 * DeepSeek's `cited_text` is answer text around the citation, not source text.
 * Deep callers therefore pass `{ compactText: true, citationContent: false }`:
 * source content comes from search snippets, while citations only add
 * URLs/titles.
 */
export function extractAnswerAndSources(
  data: DeepSeekResponse,
  options?: ExtractOptions,
): {
  answer: string
  sources: DeepSeekSource[]
} {
  const collected: DeepSeekSource[] = []
  const textParts: string[] = []
  const compactText = options?.compactText === true
  const citationContent = options?.citationContent !== false

  const blocks = Array.isArray(data?.content) ? data.content : []
  let toolError: string | undefined

  for (const block of blocks) {
    // Compact mode keeps only the final answer text after the last tool
    // result, so a pre-tool preamble cannot leak into the answer.
    const toolBlock =
      block?.type === "server_tool_use" ||
      block?.type === "web_search_tool_result" ||
      block?.type === "web_search_tool_result_error" ||
      block?.type === "web_fetch_tool_result" ||
      block?.type === "web_fetch_tool_result_error"
    if (compactText && toolBlock) textParts.length = 0

    if (block?.type === "web_search_tool_result") {
      if (Array.isArray(block.content)) {
        for (const item of block.content as Array<Record<string, unknown>>) {
          if (item?.type === "web_search_tool_result_error") {
            toolError = remoteMessage(item.error_code, "web_search_tool_result_error")
          }
          if (item?.type === "web_search_result" && typeof item.url === "string") {
            const url = item.url.trim()
            if (!url) continue
            const snippet = readString(item.snippet)
            const source: DeepSeekSource = {
              url,
              title: typeof item.title === "string" ? item.title : url,
              ...(snippet ? { content: snippet } : {}),
            }
            applySourceMetadata(source, item)
            collected.push(source)
          }
        }
      } else {
        const content = block.content as { type?: unknown; error_code?: unknown } | undefined
        if (content && content.type === "web_search_tool_result_error") {
          toolError = remoteMessage(content.error_code, "web_search_tool_result_error")
        }
      }
    } else if (
      block?.type === "web_fetch_tool_result" ||
      block?.type === "web_fetch_tool_result_error"
    ) {
      const content = block.content as
        | {
            type?: unknown
            url?: unknown
            title?: unknown
            content?: { title?: unknown }
            error_code?: unknown
            published_at?: unknown
          }
        | undefined
      if (
        block.type === "web_fetch_tool_result_error" ||
        content?.type === "web_fetch_tool_result_error"
      ) {
        toolError = remoteMessage(content?.error_code, "web_fetch_tool_result_error")
      } else if (content && content.type === "web_fetch_result") {
        const url = readString(content.url)
        if (url) {
          const title = readString(content.content?.title) ?? readString(content.title) ?? url
          // Server-side page content is not exposed here; citations and search
          // snippets may add metadata/content later through dedupe.
          const source: DeepSeekSource = { url, title, content: "" }
          const published = parsePublished(content.published_at)
          if (published !== undefined) source.published = published
          collected.push(source)
        }
      }
    } else if (block?.type === "text" && typeof block.text === "string") {
      if (compactText) {
        // Deep responses split text at citation boundaries; concatenate the
        // fragments exactly so no artificial paragraph breaks are introduced.
        textParts.push(block.text)
      } else if (block.text.trim()) {
        textParts.push(block.text.trim())
      }
    }

    // In messages mode, `cited_text` is Anthropic-compatible source snippet
    // text. In deep mode it is answer text, so it must not become source
    // content; the citation still contributes its URL and title.
    const citations = (block as { citations?: unknown } | undefined)?.citations
    if (Array.isArray(citations)) {
      for (const citation of citations as Array<Record<string, unknown>>) {
        const url = readString(citation?.url)
        if (!url) continue
        if (citationContent) {
          if (typeof citation.cited_text === "string" && citation.cited_text.trim()) {
            collected.push({ url, content: citation.cited_text.trim() })
          }
        } else {
          const title = readString(citation.title)
          collected.push(title ? { url, title } : { url })
        }
      }
    }
  }

  const answer = compactText ? textParts.join("").trim() : textParts.join("\n\n")
  const sources = dedupeSources(collected)
  if (toolError && !answer && sources.length === 0) {
    throw new Error(`Web search error: ${toolError}`)
  }
  return { answer, sources }
}

/** Read a URL citation from a Responses annotation (flat or nested form). */
function readUrlCitation(value: unknown): { url: string; title?: string } | undefined {
  if (!value || typeof value !== "object") return undefined
  const annotation = value as Record<string, unknown>
  const nested = annotation.url_citation
  const citation =
    nested && typeof nested === "object" ? (nested as Record<string, unknown>) : annotation
  const url = readString(citation.url)
  if (!url) return undefined
  const title = readString(citation.title)
  return title ? { url, title } : { url }
}

/** Strip DeepSeek's internal `#ws_call_id=...` trace fragment from a URL. */
function cleanSourceUrl(value: string): string {
  return value.replace(/#ws_call_id=[^#]*$/i, "")
}

/** Delimiter pairs whose closing characters may be sentence punctuation. */
const URL_DELIMITER_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
]

/** Trailing sentence punctuation and Markdown emphasis stripped from URLs. */
const TRAILING_URL_PUNCTUATION = new Set([
  ".",
  ",",
  ";",
  ":",
  "!",
  "?",
  "*",
  "…",
  "。",
  "、",
  "，",
  "！",
  "？",
  "；",
  "：",
  "．",
  "）",
  "］",
  "｝",
  "〉",
  "》",
  "】",
  "」",
  "』",
])

/** Count delimiter pairs once so trailing-closer trimming stays linear. */
function countDelimiters(value: string): Map<string, { open: number; close: number }> {
  const counts = new Map<string, { open: number; close: number }>()
  for (const [, close] of URL_DELIMITER_PAIRS) counts.set(close, { open: 0, close: 0 })
  for (const current of value) {
    for (const [open, close] of URL_DELIMITER_PAIRS) {
      const entry = counts.get(close)
      if (!entry) continue
      if (current === open) entry.open++
      else if (current === close) entry.close++
    }
  }
  return counts
}

/**
 * Remove trailing sentence punctuation and only unbalanced closing delimiters.
 * Counts are computed once and the result is sliced once, so a URL with many
 * trailing `)` characters is linear rather than quadratic.
 */
function trimExtractedUrl(value: string): string {
  let end = value.length
  while (end > 0 && TRAILING_URL_PUNCTUATION.has(value[end - 1] ?? "")) end--
  const counts = countDelimiters(value)
  for (;;) {
    if (end === 0) break
    const close = value[end - 1]
    const pair = URL_DELIMITER_PAIRS.find(([, delimiter]) => delimiter === close)
    if (!pair) break
    const entry = counts.get(pair[1])
    if (!entry || entry.close <= entry.open) break
    end--
    entry.close--
    while (end > 0 && TRAILING_URL_PUNCTUATION.has(value[end - 1] ?? "")) end--
  }
  return value.slice(0, end)
}

/**
 * Validate and normalize an extracted URL. Candidates longer than the API URL
 * limit are dropped before parsing, triple-slash/backslash forms are rejected,
 * and inferred sources follow the same local/private host policy as explicit
 * tool URLs. Balanced parentheses such as
 * `https://en.wikipedia.org/wiki/Python_(programming_language)` survive.
 */
function normalizeExtractedUrl(raw: string): string | undefined {
  if (raw.length > MAX_RESOURCE_URL_LENGTH) return undefined
  const candidate = trimExtractedUrl(cleanSourceUrl(raw.trim()))
  if (!candidate || /^https?:\/\/[/\\]/i.test(candidate)) return undefined
  try {
    const url = new URL(candidate)
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return undefined
    if (url.username || url.password || isPrivateHostname(url.hostname)) return undefined
    const normalized = url.toString()
    return isHttpSourceUrl(normalized) ? normalized : undefined
  } catch {
    return undefined
  }
}

/**
 * Read a Markdown link target starting after `](`, respecting one or more
 * balanced nested parentheses. The scan is bounded by the API URL limit so a
 * malformed answer with many `[x](` fragments cannot scan to the end each time.
 * Angle-bracketed targets may contain spaces; an optional `"title"` is ignored.
 */
function readMarkdownTarget(text: string, start: number): { url: string; end: number } | undefined {
  const limit = Math.min(text.length, start + MAX_RESOURCE_URL_LENGTH + 1)
  let depth = 1
  let escaped = false
  for (let index = start; index < limit; index++) {
    const char = text[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === "\\") {
      escaped = true
      continue
    }
    if (char === "(") {
      depth++
      continue
    }
    if (char !== ")") continue
    depth--
    if (depth > 0) continue
    let raw = text.slice(start, index).trim()
    if (raw.startsWith("<")) {
      const closeAngle = raw.indexOf(">")
      if (closeAngle < 0) return undefined
      raw = raw.slice(1, closeAngle)
    } else {
      const whitespace = raw.search(/\s/)
      if (whitespace >= 0) raw = raw.slice(0, whitespace)
    }
    return { url: raw, end: index + 1 }
  }
  return undefined
}

/** Maximum Markdown/bare URL candidates inspected before giving up. */
const MAX_FALLBACK_CANDIDATES = 1000

/**
 * Last-resort source extraction for Responses replies whose structured sources
 * and annotations are absent (observed on the live DeepSeek endpoint): collect
 * Markdown links and bare URLs from the answer, capped and de-duplicated.
 * This is a heuristic: prose links can become sources, so it is only used when
 * no structured sources exist.
 */
function extractLinksFromAnswer(text: string): DeepSeekSource[] {
  const sources: DeepSeekSource[] = []
  const seen = new Set<string>()
  const markdownSpans: Array<[number, number]> = []
  let candidates = 0
  const push = (rawUrl: string, title?: string): boolean => {
    if (sources.length >= 10 || rawUrl.length > MAX_RESOURCE_URL_LENGTH) return false
    const url = normalizeExtractedUrl(rawUrl)
    if (!url || seen.has(url)) return false
    seen.add(url)
    sources.push(title ? { url, title } : { url })
    return true
  }
  for (const match of text.matchAll(/\[([^\]]*)\]\(/g)) {
    if (sources.length >= 10 || candidates++ >= MAX_FALLBACK_CANDIDATES) break
    const start = (match.index ?? 0) + match[0].length
    const target = readMarkdownTarget(text, start)
    if (!target) continue
    if (push(target.url, readString(match[1]))) {
      markdownSpans.push([start, target.end - 1])
    }
  }
  for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    if (sources.length >= 10 || candidates++ >= MAX_FALLBACK_CANDIDATES) break
    const index = match.index ?? 0
    if (markdownSpans.some(([start, end]) => index >= start && index < end)) continue
    push(match[0])
  }
  return sources
}

/**
 * Extract the synthesized answer and sources from an OpenAI-compatible
 * Responses response. Search results come from `web_search_call.action.sources`
 * (with snippets and display metadata), while answer text and citation links
 * come from `message` output items.
 */
export function extractResponsesAnswerAndSources(data: unknown): {
  answer: string
  sources: DeepSeekSource[]
} {
  if (!data || typeof data !== "object") {
    throw new Error("Web search API returned an invalid response")
  }
  const record = data as Record<string, unknown>
  const error = record.error as Record<string, unknown> | undefined
  if (record.status === "failed") {
    const detail = readString(error?.message) ?? readString(error?.code) ?? "response_failed"
    throw new Error(`Web search API error: ${remoteMessage(detail, "response_failed")}`)
  }
  if (record.status === "incomplete") {
    const details = record.incomplete_details as Record<string, unknown> | undefined
    const reason = readString(details?.reason) ?? "incomplete"
    throw new Error(
      `Web search API error: response incomplete (${remoteMessage(reason, "incomplete")})`,
    )
  }
  if (!Array.isArray(record.output)) {
    const message = readString(error?.message)
    if (message) throw new Error(`Web search API error: ${remoteMessage(message, "unknown error")}`)
    const fallback = readString(record.output_text)
    if (fallback) return { answer: fallback, sources: extractLinksFromAnswer(fallback) }
    throw new Error("Web search API returned an invalid response")
  }

  const collected: DeepSeekSource[] = []
  const textParts: string[] = []
  let toolError: string | undefined

  for (const item of record.output) {
    if (!item || typeof item !== "object") continue
    const entry = item as Record<string, unknown>
    if (entry.type === "web_search_call") {
      if (entry.status === "failed") {
        const itemError = entry.error as Record<string, unknown> | undefined
        toolError = remoteMessage(
          readString(itemError?.code) ?? readString(itemError?.message),
          "web_search_call",
        )
      }
      const action = entry.action as Record<string, unknown> | undefined
      const sources = Array.isArray(action?.sources)
        ? action.sources
        : Array.isArray(entry.sources)
          ? entry.sources
          : []
      for (const value of sources) {
        if (!value || typeof value !== "object") continue
        const sourceRecord = value as Record<string, unknown>
        const url = cleanSourceUrl(readString(sourceRecord.url) ?? "")
        if (!url || !isHttpSourceUrl(url)) continue
        const title = readString(sourceRecord.title)
        const content = readString(sourceRecord.snippet)
        const source: DeepSeekSource = { url }
        if (title) source.title = title
        if (content) source.content = content
        applySourceMetadata(source, sourceRecord)
        collected.push(source)
      }
      // Opened pages may be reported as an `open_page` action rather than in
      // `action.sources`; keep their URL/title/publication date.
      const page = action?.page as Record<string, unknown> | undefined
      const actionUrl = cleanSourceUrl(readString(action?.url) ?? readString(page?.url) ?? "")
      if (actionUrl && isHttpSourceUrl(actionUrl)) {
        const source: DeepSeekSource = { url: actionUrl }
        const title = readString(page?.title) ?? readString(action?.title)
        if (title) source.title = title
        const published = parsePublished(page?.published_at)
        if (published !== undefined) source.published = published
        collected.push(source)
      }
      continue
    }
    if (entry.type !== "message") continue
    // Only a final answer (or a message with no phase) contributes text;
    // commentary, analysis, and other phases are ignored.
    if (typeof entry.phase === "string" && entry.phase !== "final_answer") continue
    if (typeof entry.content === "string") {
      if (entry.content.trim()) textParts.push(entry.content)
      continue
    }
    if (!Array.isArray(entry.content)) continue
    const parts: string[] = []
    for (const value of entry.content) {
      if (!value || typeof value !== "object") continue
      const part = value as Record<string, unknown>
      if (part.type !== "output_text" && part.type !== "text") continue
      if (typeof part.text !== "string") continue
      parts.push(part.text)
      const annotations = Array.isArray(part.annotations)
        ? part.annotations
        : Array.isArray(entry.annotations)
          ? entry.annotations
          : []
      for (const annotation of annotations) {
        const citation = readUrlCitation(annotation)
        if (!citation) continue
        const url = cleanSourceUrl(citation.url)
        if (!isHttpSourceUrl(url)) continue
        collected.push(citation.title ? { url, title: citation.title } : { url })
      }
    }
    const text = parts.join("")
    if (text.trim()) textParts.push(text)
  }

  const answer = textParts.join("\n\n").trim() || (readString(record.output_text) ?? "")
  let sources = dedupeSources(collected)
  // The live DeepSeek Responses endpoint may omit `action.sources` and
  // `url_citation` annotations; fall back to links written in the answer.
  if (sources.length === 0 && answer) sources = extractLinksFromAnswer(answer)
  if (toolError && !answer && sources.length === 0) {
    throw new Error(`Web search error: ${toolError}`)
  }
  return { answer, sources }
}

/**
 * Build the result list OpenCode expects: the synthesized answer first (when
 * present), followed by the individual sources.
 */
export function toResults(
  answer: string,
  sources: readonly DeepSeekSource[] = [],
): WebSearchResult[] {
  const valid = (Array.isArray(sources) ? sources : []).filter(
    (source): source is DeepSeekSource =>
      typeof source?.url === "string" && isHttpSourceUrl(source.url),
  )
  const results: WebSearchResult[] = []
  if (answer) {
    // The synthesized answer reuses the first source's URL so it links to a
    // real page; the same source is also listed below (intentional).
    results.push({
      url: valid[0]?.url ?? FALLBACK_URL,
      title: "Web search answer",
      content: answer,
      time: {},
    })
  }
  for (const source of valid) {
    results.push({
      url: source.url,
      title: source.title || source.url,
      content: source.content ?? "",
      time:
        source.published !== undefined && Number.isFinite(source.published)
          ? { published: source.published }
          : {},
    })
  }
  if (results.length === 0) {
    results.push({
      url: FALLBACK_URL,
      title: "Web search",
      content: "The search returned no results.",
      time: {},
    })
  }
  return results
}

/** Textual form of a search result, for the non-Code-Mode (native) context. */
export function toContent(answer: string, sources: readonly DeepSeekSource[]): string {
  const valid = (Array.isArray(sources) ? sources : []).filter(
    (source): source is DeepSeekSource =>
      typeof source?.url === "string" && isHttpSourceUrl(source.url),
  )
  if (valid.length === 0) return answer
  const lines = valid.map((source) => `- ${source.title || source.url} — ${source.url}`)
  const prefix = answer ? `${answer}\n\n` : ""
  return `${prefix}Sources:\n${lines.join("\n")}`
}

/** Normalise sources into the structured output shape (title defaults to url). */
export function toSourceObjects(sources: readonly DeepSeekSource[]): SourceObject[] {
  return (Array.isArray(sources) ? sources : [])
    .filter(
      (source): source is DeepSeekSource =>
        typeof source?.url === "string" && isHttpSourceUrl(source.url),
    )
    .map((source) => {
      const object: SourceObject = {
        url: source.url,
        title: source.title || source.url,
        content: source.content ?? "",
      }
      if (source.siteName) object.siteName = source.siteName
      const authority = clampFiniteNumber(source.authority, -1, 4)
      if (authority !== undefined) object.authority = authority
      if (source.published !== undefined && Number.isFinite(source.published)) {
        object.published = source.published
      }
      if (source.imageUrl && isHttpSourceUrl(source.imageUrl)) {
        object.imageUrl = source.imageUrl
      }
      return object
    })
}

/** Read and validate the API key, with a provider-specific error. */
async function requireApiKey(
  ctx: WebsearchContext,
  options: WebsearchOptions | undefined,
  signal?: AbortSignal,
): Promise<{ provider: string; apiKey: string }> {
  const provider = resolveProvider(options)
  const apiKey = await resolveApiKey(ctx, options, signal)
  if (!apiKey) {
    throw new Error(
      `No API key for provider "${providerLabel(provider)}": set its environment variable, pass the apiKey plugin option, or sign in to the "${providerLabel(provider)}" provider in OpenCode`,
    )
  }
  if (!/^[\x21-\x7e]+$/.test(apiKey)) {
    throw new Error("The API key contains invalid characters")
  }
  return { provider, apiKey }
}

/**
 * Resolve the deep-only API key (`deepApiKey` option or
 * `WEBSEARCH_DEEP_API_KEY`), falling back to the normal provider key. This
 * keeps a native proxy credential from being sent to DeepSeek by default.
 */
async function requireDeepApiKey(
  ctx: WebsearchContext,
  options: WebsearchOptions | undefined,
  signal?: AbortSignal,
): Promise<string> {
  assertDeepKeySeparation(options)
  const override = readString(options?.deepApiKey) ?? readEnv("WEBSEARCH_DEEP_API_KEY")
  if (!override) return (await requireApiKey(ctx, options, signal)).apiKey
  if (!/^[\x21-\x7e]+$/.test(override)) {
    throw new Error("The API key contains invalid characters")
  }
  return override
}

/**
 * Resolve the Responses key: the normal provider credential, or the configured
 * deep key when a native proxy credential must not be sent to the Responses
 * origin. {@link assertResponsesKeySeparation} enforces that choice.
 */
async function requireResponsesApiKey(
  ctx: WebsearchContext,
  options: WebsearchOptions | undefined,
  signal?: AbortSignal,
): Promise<string> {
  assertResponsesKeySeparation(options)
  const override = readString(options?.deepApiKey) ?? readEnv("WEBSEARCH_DEEP_API_KEY")
  if (!override) return (await requireApiKey(ctx, options, signal)).apiKey
  if (!/^[\x21-\x7e]+$/.test(override)) {
    throw new Error("The API key contains invalid characters")
  }
  return override
}

/** Pull a human-readable message out of an OpenAI-style error body. */
function extractErrorMessage(text: string): string {
  try {
    const parsed = JSON.parse(text) as { error?: { message?: unknown } }
    const message = parsed?.error?.message
    if (typeof message === "string" && message.trim()) return message.trim()
  } catch {
    // Not JSON: use the raw body.
  }
  return text
}

/** Normalize a remote error code/message for an error string. */
function remoteMessage(value: unknown, fallback: string): string {
  const text = typeof value === "string" && value.trim() ? value.trim() : fallback
  const head = text.slice(0, 4096)
  const sanitized = head
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, " ")
    .replace(/\p{Cf}/gu, (char) => {
      const code = char.codePointAt(0) ?? 0
      // Preserve ZWJ and tag sequences used by emoji; strip other format chars.
      return code === 0x200d || code === 0xe0001 || (code >= 0xe0020 && code <= 0xe007f)
        ? char
        : " "
    })
    .replace(/[ \t]+/g, " ")
    .trim()
  const result = Array.from(sanitized)
    .slice(0, 300)
    .join("")
    .replace(/[\uD800-\uDFFF]/gu, "\uFFFD")
  const visible = Array.from(result).some((char) => {
    const code = char.codePointAt(0) ?? 0
    return !(
      code === 0x200d ||
      code === 0xe0001 ||
      (code >= 0xe0020 && code <= 0xe007f) ||
      (code >= 0xfe00 && code <= 0xfe0f)
    )
  })
  return visible ? result : fallback
}

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024
const MAX_ERROR_BYTES = 64 * 1024

/** Read a response stream up to `maxBytes`, then stop (bounded memory). */
async function readStreamLimited(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let text = ""
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await withAbort(reader.read(), signal)
      if (done) break
      if (!value) continue
      const remaining = maxBytes - bytes
      if (remaining <= 0) break
      if (value.byteLength >= remaining) {
        text += decoder.decode(value.subarray(0, remaining), { stream: true })
        void reader.cancel().catch(() => {})
        break
      }
      bytes += value.byteLength
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // Already released.
    }
  }
}

/** Read a text body, streaming when the transport exposes a body. */
async function readTextLimited(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<string> {
  const body = response.body
  if (!body) return withAbort(response.text(), signal)
  return readStreamLimited(body, maxBytes, signal)
}

/** Read a JSON body, streaming when the transport exposes a body. */
async function readJsonLimited(
  response: Response,
  maxBytes: number,
  signal?: AbortSignal,
): Promise<unknown> {
  const body = response.body
  if (!body) return withAbort(response.json(), signal)
  const text = await readStreamLimited(body, maxBytes, signal)
  try {
    return JSON.parse(text)
  } catch {
    throw new Error("Web search API returned an invalid response")
  }
}

/** POST JSON to an endpoint and parse the response with bounded readers. */
async function postJsonRequest(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  if (signal?.aborted) throwCancellation(signal, undefined)
  const response = await withAbort(
    fetch(url, {
      method: "POST",
      redirect: "error",
      signal,
      headers,
      body: JSON.stringify(body),
    }),
    signal,
  )

  if (!response.ok) {
    const text = await readTextLimited(response, MAX_ERROR_BYTES, signal).catch(
      (error: unknown) => {
        if (signal?.aborted) return throwCancellation(signal, error)
        if ((error as { name?: string } | undefined)?.name === "AbortError") throw error
        const detail = error instanceof Error ? error.message : String(error)
        return `[body read failed: ${detail}]`
      },
    )
    if (signal?.aborted) throwCancellation(signal, undefined)
    throw new Error(
      `Web search API error ${response.status}: ${remoteMessage(extractErrorMessage(text), "unknown error")}`,
    )
  }

  const data = await readJsonLimited(response, MAX_RESPONSE_BYTES, signal)
  if (signal?.aborted) throwCancellation(signal, undefined)
  return data
}

/** POST JSON to a native DeepSeek tool endpoint and parse the response. */
async function postNativeTool(
  url: string,
  apiKey: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  return postJsonRequest(
    url,
    { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body,
    signal,
  )
}

/** POST JSON to an Anthropic-compatible Messages endpoint. */
async function postMessagesRequest(
  endpoint: string,
  apiKey: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<DeepSeekResponse> {
  const data = await postJsonRequest(
    endpoint,
    {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body,
    signal,
  )
  return data as DeepSeekResponse
}

/** POST JSON to the OpenAI-compatible Responses endpoint. */
async function postResponsesRequest(
  endpoint: string,
  apiKey: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<unknown> {
  return postJsonRequest(
    endpoint,
    { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body,
    signal,
  )
}

/** Validate an Anthropic-style response envelope or surface its error body. */
function ensureMessagesResponse(data: DeepSeekResponse): DeepSeekResponse {
  if (!data || !Array.isArray(data.content)) {
    const message = (data as { error?: { message?: unknown } } | undefined)?.error?.message
    if (typeof message === "string" && message.trim()) {
      throw new Error(`Web search API error: ${remoteMessage(message, "unknown error")}`)
    }
    throw new Error("Web search API returned an invalid response")
  }
  return data
}

/** Fetch one page as Markdown; any non-abort failure is treated as absent. */
async function fetchNativePage(
  baseUrl: string,
  apiKey: string,
  url: string,
  signal?: AbortSignal,
): Promise<{ title?: string; content?: string } | undefined> {
  try {
    await fetchRateLimiter.next(signal)
    const data = (await postNativeTool(`${baseUrl}/v1/tools/fetch`, apiKey, { url }, signal)) as
      | { title?: unknown; content?: unknown }
      | undefined
    return { title: readString(data?.title), content: readString(data?.content) }
  } catch (error) {
    if (signal?.aborted) throwCancellation(signal, error)
    return undefined
  }
}

/** Replace the top-N snippets with full page Markdown, respecting 5 QPS. */
async function enrichWithFetch(
  baseUrl: string,
  apiKey: string,
  sources: readonly DeepSeekSource[],
  limit: number,
  signal?: AbortSignal,
): Promise<DeepSeekSource[]> {
  const enriched = [...sources]
  const count = Math.min(limit, enriched.length)
  let failed = 0
  for (let index = 0; index < count; index++) {
    const source = enriched[index]
    if (!source) continue
    const page = await fetchNativePage(baseUrl, apiKey, source.url, signal)
    if (!page) {
      failed++
      continue
    }
    enriched[index] = {
      ...source,
      title: page.title || source.title,
      content: page.content || source.content,
    }
  }
  if (failed > 0) {
    console.warn(
      `[opencode-websearch-deepseek] fetch enrichment failed for ${failed} of ${count} results`,
    )
  }
  return enriched
}

/** Run one search through the native Search & Fetch APIs. */
async function nativeSearch(
  ctx: WebsearchContext,
  options: WebsearchOptions,
  query: string,
  signal?: AbortSignal,
): Promise<{ answer: string; sources: DeepSeekSource[] }> {
  // The native Search API accepts 1-128 Unicode characters.
  if (exceedsCodePoints(query, 128)) {
    throw new Error("query must be at most 128 characters for the native search API")
  }
  const count =
    pickIntegerInRange(options.count, 1, MAX_COUNT) ?? resolveCount(readEnv("WEBSEARCH_COUNT"))
  const needContent =
    pickBoolean(options.needContent) ?? resolveNeedContent(readEnv("WEBSEARCH_NEED_CONTENT"))
  const fetchCount =
    pickIntegerInRange(options.fetch, 0, MAX_COUNT) ?? resolveFetchCount(readEnv("WEBSEARCH_FETCH"))
  const oriQuestion = resolveOriQuestion(options)
  const localization = resolveLocalization(options)
  const { apiKey } = await requireApiKey(ctx, options, signal)
  const baseUrl = resolveSearchBaseUrl(options)

  await searchRateLimiter.next(signal)
  const data = (await postNativeTool(
    `${baseUrl}/v1/tools/search`,
    apiKey,
    buildNativeSearchBody(query, { count, needContent, oriQuestion, localization }),
    signal,
  )) as NativeSearchResponse | undefined

  if (!data || !Array.isArray(data.results)) {
    const message = (data as { error?: { message?: unknown } } | undefined)?.error?.message
    if (typeof message === "string" && message.trim()) {
      throw new Error(`Web search API error: ${remoteMessage(message, "unknown error")}`)
    }
    throw new Error("Web search API returned no results array")
  }

  let sources = mapNativeResults(data.results)
  if (fetchCount > 0 && sources.length > 0) {
    sources = await enrichWithFetch(baseUrl, apiKey, sources, fetchCount, signal)
  }
  // A cancellation may arrive after the last fetch completed.
  if (signal?.aborted) throwCancellation(signal, undefined)
  return { answer: "", sources }
}

/** Trim an optional tool input and enforce the messages query/question cap. */
function resolveToolText(raw: unknown, fallback: string, label: string): string {
  const text = typeof raw === "string" ? raw.trim() : ""
  const value = text || fallback
  if (exceedsCodePoints(value, MAX_MESSAGE_QUERY_LENGTH)) {
    throw new Error(`${label} must be at most ${MAX_MESSAGE_QUERY_LENGTH} characters`)
  }
  return value
}

/** Error used when a deep-only tool is not configured with a usable endpoint. */
const DEEP_TOOL_REQUIRES_ENDPOINT =
  'This tool requires a DeepSeek-compatible deepBaseUrl or baseUrl, or provider "deepseek" without searchBaseUrl'

/**
 * Read one page through DeepSeek's server-side `deepseek_read_url` tool. The
 * page text stays on the server; only the answer, URL/title, and publication
 * date are returned.
 */
export async function readUrlPage(
  ctx: WebsearchContext,
  options: WebsearchOptions,
  url: unknown,
  question: unknown,
  signal?: AbortSignal,
): Promise<{ answer: string; sources: DeepSeekSource[] }> {
  const target = parsePublicResourceUrl(url, "url")
  const prompt = resolveToolText(question, READ_URL_DEFAULT_QUESTION, "question")
  if (signal?.aborted) throwCancellation(signal, undefined)
  if (!supportsDeepSearch(options)) throw new Error(DEEP_TOOL_REQUIRES_ENDPOINT)
  const endpoint = resolveDeepEndpoint(options)
  const apiKey = await requireDeepApiKey(ctx, options, signal)
  const data = ensureMessagesResponse(
    await postMessagesRequest(endpoint, apiKey, buildReadUrlRequestBody(target, prompt), signal),
  )
  return extractAnswerAndSources(data, { compactText: true, citationContent: false })
}

/**
 * Search by image through DeepSeek's server-side `deepseek_web_search` tool.
 * External http(s) images and inline base64 data URLs are supported.
 */
export async function imageSearch(
  ctx: WebsearchContext,
  options: WebsearchOptions,
  imageUrl: unknown,
  query: unknown,
  signal?: AbortSignal,
): Promise<{ answer: string; sources: DeepSeekSource[] }> {
  const image = parseImageUrl(imageUrl)
  const prompt = resolveToolText(query, IMAGE_SEARCH_DEFAULT_QUERY, "query")
  if (signal?.aborted) throwCancellation(signal, undefined)
  if (!supportsDeepSearch(options)) throw new Error(DEEP_TOOL_REQUIRES_ENDPOINT)
  const endpoint = resolveDeepEndpoint(options)
  const apiKey = await requireDeepApiKey(ctx, options, signal)
  const data = ensureMessagesResponse(
    await postMessagesRequest(endpoint, apiKey, buildImageSearchRequestBody(image, prompt), signal),
  )
  return extractAnswerAndSources(data, { compactText: true, citationContent: false })
}

/**
 * Run one search through the configured provider. Shared by the websearch
 * provider and the Code Mode tool so both always behave identically.
 */
export async function searchDeepSeek(
  ctx: WebsearchContext,
  options: WebsearchOptions,
  model: string | undefined,
  query: string,
  signal?: AbortSignal,
  searchApi: SearchApi = resolveSearchApi(options),
): Promise<{ answer: string; sources: DeepSeekSource[] }> {
  const provider = resolveProvider(options)
  // Reject absurd raw input before any linear work, for every backend.
  if (typeof query === "string" && query.length > MAX_RAW_MESSAGE_QUERY_LENGTH) {
    throw new Error("query is too long")
  }
  const trimmedQuery = typeof query === "string" ? query.trim() : ""
  try {
    if (!trimmedQuery) throw new Error("query must be a non-empty string")
    if (searchApi === "native" && exceedsCodePoints(trimmedQuery, 128)) {
      throw new Error("query must be at most 128 characters for the native search API")
    }
    if (searchApi !== "native" && exceedsCodePoints(trimmedQuery, MAX_MESSAGE_QUERY_LENGTH)) {
      throw new Error(`query must be at most ${MAX_MESSAGE_QUERY_LENGTH} characters`)
    }
    // Cancellation wins over configuration and credential lookups.
    if (signal?.aborted) throwCancellation(signal, undefined)
    if (searchApi === "native") {
      return await nativeSearch(ctx, options, trimmedQuery, signal)
    }

    if (searchApi === "deep") assertDeepSupported(options)
    if (searchApi === "responses") {
      if (!supportsResponses(options)) {
        throw new Error(
          'searchApi "responses" requires the deepseek provider or the responsesBaseUrl plugin option',
        )
      }
      // The Responses backend resolves its own model; OpenCode's model API is
      // never consulted for non-messages backends.
      const endpoint = resolveResponsesEndpoint(options)
      const apiKey = await requireResponsesApiKey(ctx, options, signal)
      const body = buildResponsesRequestBody(trimmedQuery, {
        model: resolveResponsesModel(options),
      })
      const data = await postResponsesRequest(endpoint, apiKey, body, signal)
      return extractResponsesAnswerAndSources(data)
    }

    // Resolve the endpoint first so an unknown provider fails before key/model.
    const endpoint = searchApi === "deep" ? resolveDeepEndpoint(options) : resolveEndpoint(options)
    const apiKey =
      searchApi === "deep"
        ? await requireDeepApiKey(ctx, options, signal)
        : (await requireApiKey(ctx, options, signal)).apiKey

    let body: Record<string, unknown>
    if (searchApi === "deep") {
      // Deep Thinking Search always enables thinking and never sends max_uses;
      // the model comes from deepModel/env, not OpenCode's model lookup.
      body = buildDeepRequestBody(trimmedQuery, { model: resolveDeepModel(options) })
    } else {
      if (!model) {
        throw new Error(
          `No model for provider "${providerLabel(provider)}": set the model plugin option or WEBSEARCH_MODEL`,
        )
      }
      const thinking =
        pickThinking(options.thinking) ?? resolveThinking(readEnv("WEBSEARCH_THINKING"), provider)
      const thinkingBudget =
        provider !== DEFAULT_PROVIDER
          ? (pickIntegerInRange(options.thinkingBudget, MIN_THINKING_BUDGET, MAX_THINKING_BUDGET) ??
            resolveThinkingBudget(readEnv("WEBSEARCH_THINKING_BUDGET")))
          : undefined
      body = buildRequestBody(trimmedQuery, {
        model,
        maxUses: pickMaxUses(options.maxUses) ?? resolveMaxUses(readEnv("WEBSEARCH_MAX_USES")),
        thinking,
        ...(thinkingBudget !== undefined ? { thinkingBudget } : {}),
      })
    }

    const data = ensureMessagesResponse(await postMessagesRequest(endpoint, apiKey, body, signal))
    if (searchApi === "deep") {
      return extractAnswerAndSources(data, { compactText: true, citationContent: false })
    }
    if (provider === DEFAULT_PROVIDER) {
      // DeepSeek Messages responses split text at citation boundaries; join the
      // fragments exactly while keeping cited_text as Anthropic-style content.
      return extractAnswerAndSources(data, { compactText: true })
    }
    return extractAnswerAndSources(data)
  } catch (error) {
    // `fetch`/`json` reject with the raw signal reason; normalise any
    // cancellation so callers always receive an Error.
    if (signal?.aborted) throwCancellation(signal, error)
    throw error
  }
}

/** OpenCode plugin definition. */
export const plugin = {
  id: "websearch.deepseek",

  async setup(ctx: WebsearchContext): Promise<void> {
    const options = (ctx.options ?? {}) as WebsearchOptions
    const provider = resolveProvider(options)
    const searchApi = resolveSearchApi(options)
    const configuredSearchBaseUrl =
      readUrlString(options.searchBaseUrl) ?? readUrlEnv("WEBSEARCH_SEARCH_BASE_URL")
    if (searchApi === "native" || configuredSearchBaseUrl) {
      // Validate the native endpoint at startup (fail fast), including an
      // explicit searchBaseUrl that is configured while another backend is active.
      resolveSearchBaseUrl(options)
    }
    // Validate an explicit deepBaseUrl/baseUrl even in messages/responses mode;
    // otherwise a malformed value would silently hide the deep tools.
    assertConfiguredDeepEndpoint(options)
    if (searchApi === "deep") {
      // Deep Thinking Search needs an explicit DeepSeek-compatible Messages
      // endpoint; searchBaseUrl is native-only and must not route deep there.
      assertDeepSupported(options)
      assertDeepKeySeparation(options)
      assertConfiguredDeepKey(options)
    }
    if (searchApi === "responses") {
      // Validate the Responses endpoint and model at startup (fail fast). The
      // model is configured, never taken from OpenCode's model API.
      resolveResponsesEndpoint(options)
      resolveResponsesModel(options)
      assertResponsesKeySeparation(options)
      assertConfiguredDeepKey(options)
    }

    // Resolve the model once (messages only); a timed-out lookup uses the
    // preset immediately and refreshes in the background when the model API
    // responds. Native, deep, and Responses modes never touch OpenCode's model
    // API.
    const modelPromise = searchApi === "messages" ? resolveModel(ctx, options) : undefined
    const initialModel = modelPromise ? await raceTimeout(modelPromise, 2000) : undefined
    let cachedModel: string | undefined = modelPromise
      ? (initialModel ?? getPreset(provider)?.defaultModel)
      : undefined
    let modelResolved = initialModel !== undefined
    let refreshing = false
    const refreshModel = () => {
      if (refreshing || modelResolved || !modelPromise) return
      refreshing = true
      void raceTimeout(modelPromise, 5000, undefined, true)
        .then((resolved) => {
          if (resolved !== undefined) {
            cachedModel = resolved
            modelResolved = true
          }
        })
        .catch(() => {})
        .finally(() => {
          refreshing = false
        })
    }
    let nextModelRetry = 0
    const getModel = async (signal?: AbortSignal): Promise<string | undefined> => {
      if (searchApi !== "messages") return undefined
      if (signal?.aborted) throwCancellation(signal, undefined)
      if (modelResolved) return cachedModel
      if (cachedModel) {
        refreshModel()
        return cachedModel
      }
      if (!modelPromise) return undefined
      if (Date.now() < nextModelRetry) {
        refreshModel()
        return undefined
      }
      try {
        const resolved = await raceTimeout(modelPromise, 2000, signal)
        if (signal?.aborted) throwCancellation(signal, undefined)
        if (resolved !== undefined) {
          cachedModel = resolved
          modelResolved = true
          return resolved
        }
      } catch (error) {
        if (signal?.aborted) throwCancellation(signal, error)
        throw error
      }
      nextModelRetry = Date.now() + 30_000
      refreshModel()
      return undefined
    }

    await ctx.websearch.transform((editor) => {
      editor.add({
        id: provider,
        name: providerDisplay(provider),
        execute: async ({ query }, context) => {
          if (context?.signal?.aborted) throwCancellation(context.signal, undefined)
          const model = await getModel(context?.signal)
          const { answer, sources } = await searchDeepSeek(
            ctx,
            options,
            model,
            query,
            context?.signal,
            searchApi,
          )
          return toResults(answer, sources)
        },
      })
      editor.default.set(provider)
    })

    // Expose the same search to Code Mode when the runtime supports tools.
    const tool = ctx.tool
    if (tool && typeof tool.transform === "function") {
      try {
        await tool.transform((editor) => {
          editor.namespace({ name: "websearch", description: "Web search" })
          const output = {
            type: "object",
            properties: {
              answer: { type: "string" },
              sources: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    url: { type: "string" },
                    title: { type: "string" },
                    content: { type: "string" },
                    siteName: { type: "string" },
                    authority: { type: "number" },
                    published: {
                      type: "number",
                      description: "Publication time in Unix milliseconds.",
                    },
                    imageUrl: { type: "string" },
                  },
                  required: ["url", "title"],
                },
              },
            },
            required: ["answer", "sources"],
          }
          editor.add({
            name: "search",
            description:
              searchApi === "deep"
                ? "Deep thinking search: multi-step web research that searches, opens pages, and verifies facts before answering."
                : searchApi === "responses"
                  ? "Search the web with DeepSeek's Responses API and return a synthesized answer with source URLs."
                  : "Search the web and return relevant results with source URLs.",
            input: {
              type: "object",
              properties: {
                query: {
                  type: "string",
                  minLength: 1,
                  ...(searchApi === "responses" ? { maxLength: MAX_MESSAGE_QUERY_LENGTH } : {}),
                  description:
                    searchApi === "native"
                      ? "Search query (up to 128 characters after trimming)"
                      : "Search query (up to 8192 characters after trimming)",
                },
              },
              required: ["query"],
              additionalProperties: false,
            },
            output,
            options: {
              namespace: "websearch",
              codemode: true,
              pinned: true,
              permission: "websearch",
            },
            execute: async (input: { query?: unknown }, context: { signal?: AbortSignal }) => {
              const query = typeof input?.query === "string" ? input.query : ""
              if (context?.signal?.aborted) throwCancellation(context.signal, undefined)
              const model = await getModel(context?.signal)
              const { answer, sources } = await searchDeepSeek(
                ctx,
                options,
                model,
                query,
                context?.signal,
                searchApi,
              )
              return {
                output: { answer, sources: toSourceObjects(sources) },
                content: toContent(answer, sources) || "The search returned no results.",
              }
            },
          })

          // In deep mode `search` already runs Deep Thinking Search; otherwise
          // expose it as an explicit opt-in tool only when it can actually run
          // (including proxy/deep key separation).
          if (canRunDeepSearch(options, searchApi)) {
            editor.add({
              name: "deep_search",
              description:
                "Deep thinking search: multi-step web research that searches, opens pages, and verifies facts before answering. Slower and more expensive than `search`.",
              input: {
                type: "object",
                properties: {
                  query: {
                    type: "string",
                    minLength: 1,
                    description: "Research query (up to 8192 characters after trimming)",
                  },
                },
                required: ["query"],
                additionalProperties: false,
              },
              output,
              options: {
                namespace: "websearch",
                codemode: true,
                pinned: true,
                permission: "websearch",
              },
              execute: async (input: { query?: unknown }, context: { signal?: AbortSignal }) => {
                const query = typeof input?.query === "string" ? input.query : ""
                if (context?.signal?.aborted) throwCancellation(context.signal, undefined)
                const { answer, sources } = await searchDeepSeek(
                  ctx,
                  options,
                  undefined,
                  query,
                  context?.signal,
                  "deep",
                )
                return {
                  output: { answer, sources: toSourceObjects(sources) },
                  content: toContent(answer, sources) || "The search returned no results.",
                }
              },
            })
          }

          // URL reading and image search use the deep Messages endpoint and the
          // deep-only key, independently of the configured `searchApi`.
          if (canRunDeepTools(options)) {
            editor.add({
              name: "read_url",
              description:
                "Read a web page and answer a question about its content. Returns the answer plus the page URL and title; page text is not exposed.",
              input: {
                type: "object",
                properties: {
                  url: {
                    type: "string",
                    minLength: 1,
                    description: "Page URL (http or https, up to 8192 characters)",
                  },
                  question: {
                    type: "string",
                    minLength: 1,
                    description:
                      "Question to answer from the page (up to 8192 characters; defaults to a summary)",
                  },
                },
                required: ["url"],
                additionalProperties: false,
              },
              output,
              options: {
                namespace: "websearch",
                codemode: true,
                pinned: true,
                permission: "websearch",
              },
              execute: async (
                input: { url?: unknown; question?: unknown },
                context: { signal?: AbortSignal },
              ) => {
                if (context?.signal?.aborted) throwCancellation(context.signal, undefined)
                const { answer, sources } = await readUrlPage(
                  ctx,
                  options,
                  input?.url,
                  input?.question,
                  context?.signal,
                )
                return {
                  output: { answer, sources: toSourceObjects(sources) },
                  content: toContent(answer, sources) || "The page could not be read.",
                }
              },
            })

            editor.add({
              name: "image_search",
              description:
                "Search the web by image. Accepts an http(s) image URL or a base64 JPEG/PNG/GIF/WebP data URL and returns an answer with source URLs.",
              input: {
                type: "object",
                properties: {
                  imageUrl: {
                    type: "string",
                    minLength: 1,
                    description:
                      "Image URL (http or https, up to 8192 characters) or a base64 image data URL",
                  },
                  query: {
                    type: "string",
                    minLength: 1,
                    description:
                      "What to find or ask about the image (up to 8192 characters; optional)",
                  },
                },
                required: ["imageUrl"],
                additionalProperties: false,
              },
              output,
              options: {
                namespace: "websearch",
                codemode: true,
                pinned: true,
                permission: "websearch",
              },
              execute: async (
                input: { imageUrl?: unknown; query?: unknown },
                context: { signal?: AbortSignal },
              ) => {
                if (context?.signal?.aborted) throwCancellation(context.signal, undefined)
                const { answer, sources } = await imageSearch(
                  ctx,
                  options,
                  input?.imageUrl,
                  input?.query,
                  context?.signal,
                )
                return {
                  output: { answer, sources: toSourceObjects(sources) },
                  content: toContent(answer, sources) || "The image search returned no results.",
                }
              },
            })
          }
        })
      } catch (error) {
        // Best effort: the websearch provider still works without the tool.
        console.warn(
          "[opencode-websearch-deepseek] Code Mode tool registration failed:",
          error instanceof Error ? error.message : String(error),
        )
      }
    }
  },
}

export default plugin
