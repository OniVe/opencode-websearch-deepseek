import { afterAll, beforeAll, beforeEach, test } from "bun:test"
import assert from "node:assert/strict"

import plugin, {
  ANTHROPIC_VERSION,
  API_URL,
  buildDeepRequestBody,
  buildImageSearchRequestBody,
  buildNativeSearchBody,
  buildReadUrlRequestBody,
  buildRequestBody,
  buildResponsesRequestBody,
  DEEP_SYSTEM_PROMPT,
  DEFAULT_COUNT,
  DEFAULT_DEEP_MODEL,
  DEFAULT_MAX_USES,
  DEFAULT_PROVIDER,
  DEFAULT_RESPONSES_MODEL,
  DEFAULT_THINKING_BUDGET,
  dedupeSources,
  extractAnswerAndSources,
  extractResponsesAnswerAndSources,
  FETCH_URL,
  IMAGE_SEARCH_DEFAULT_QUERY,
  imageSearch,
  MAX_COUNT,
  MAX_IMAGE_DATA_URL_LENGTH,
  MAX_ORI_QUESTION_LENGTH,
  MAX_RESOURCE_URL_LENGTH,
  mapNativeResults,
  PROVIDER_PRESETS,
  parseImageUrl,
  READ_URL_DEFAULT_QUESTION,
  READ_URL_SYSTEM_PROMPT,
  READ_URL_TOOL_TYPE,
  RESPONSES_MAX_OUTPUT_TOKENS,
  RESPONSES_URL,
  readUrlPage,
  resolveApiKey,
  resolveCount,
  resolveDeepEndpoint,
  resolveDeepModel,
  resolveEndpoint,
  resolveFetchCount,
  resolveLocalization,
  resolveMaxUses,
  resolveModel,
  resolveNeedContent,
  resolveOriQuestion,
  resolveProvider,
  resolveResponsesEndpoint,
  resolveResponsesModel,
  resolveSearchApi,
  resolveSearchBaseUrl,
  resolveThinking,
  resolveThinkingBudget,
  SEARCH_URL,
  supportsDeepSearch,
  supportsResponses,
  toContent,
  toResults,
  toSourceObjects,
} from "../dist/index.js"

const ENV_KEYS = [
  "DEEPSEEK_API_KEY",
  "ANTHROPIC_API_KEY",
  "WEBSEARCH_API_KEY",
  "WEBSEARCH_MODEL",
  "WEBSEARCH_DEEP_MODEL",
  "WEBSEARCH_DEEP_BASE_URL",
  "WEBSEARCH_DEEP_API_KEY",
  "WEBSEARCH_MAX_USES",
  "WEBSEARCH_THINKING",
  "WEBSEARCH_THINKING_BUDGET",
  "WEBSEARCH_SEARCH_API",
  "WEBSEARCH_SEARCH_BASE_URL",
  "WEBSEARCH_COUNT",
  "WEBSEARCH_NEED_CONTENT",
  "WEBSEARCH_FETCH",
  "WEBSEARCH_ORI_QUESTION",
  "WEBSEARCH_LOCALIZATION",
  "WEBSEARCH_RESPONSES_MODEL",
  "WEBSEARCH_RESPONSES_BASE_URL",
]

const savedEnv = {}
const savedFetch = globalThis.fetch

beforeAll(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key]
    delete process.env[key]
  }
})

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key]
})

afterAll(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key]
    else process.env[key] = savedEnv[key]
  }
  globalThis.fetch = savedFetch
})

test("resolveMaxUses defaults to 5 and accepts a positive override", () => {
  assert.equal(resolveMaxUses(undefined), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses(""), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses(" 12 "), 12)
  assert.equal(resolveMaxUses("0"), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses("-3"), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses("nope"), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses("5abc"), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses("5.5"), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses("1e3"), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses("999999999999999999999999"), DEFAULT_MAX_USES)
  // Numeric input (from plugin options) is accepted; other types stay total.
  assert.equal(resolveMaxUses(42), 42)
  assert.equal(resolveMaxUses(0), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses(-3), DEFAULT_MAX_USES)
  assert.equal(resolveMaxUses(null), DEFAULT_MAX_USES)
})

test("resolveThinking is provider-aware and explicit values win", () => {
  assert.equal(resolveThinking(undefined), "enabled")
  assert.equal(resolveThinking("enabled"), "enabled")
  assert.equal(resolveThinking("DISABLED"), "disabled")
  assert.equal(resolveThinking("off"), "disabled")
  assert.equal(resolveThinking("false"), "disabled")
  assert.equal(resolveThinking("0"), "disabled")
  assert.equal(resolveThinking(0), "enabled")
  assert.equal(resolveThinking(null), "enabled")
  assert.equal(resolveThinking(undefined, "deepseek"), "enabled")
  assert.equal(resolveThinking(undefined, "anthropic"), "disabled")
  assert.equal(resolveThinking(undefined, "custom"), "disabled")
  assert.equal(resolveThinking("enabled", "custom"), "enabled")
  assert.equal(resolveThinking("enabled", "anthropic"), "enabled")
  assert.equal(resolveThinking("disabled", "deepseek"), "disabled")
})

test("resolveThinkingBudget defaults to 4096 and enforces 1024-32767", () => {
  assert.equal(DEFAULT_THINKING_BUDGET, 4096)
  assert.equal(resolveThinkingBudget(undefined), 4096)
  assert.equal(resolveThinkingBudget(""), 4096)
  assert.equal(resolveThinkingBudget("4096"), 4096)
  assert.equal(resolveThinkingBudget(8192), 8192)
  assert.equal(resolveThinkingBudget(1024), 1024)
  assert.equal(resolveThinkingBudget(32767), 32767)
  assert.equal(resolveThinkingBudget(1023), 4096)
  assert.equal(resolveThinkingBudget(32768), 4096)
  assert.equal(resolveThinkingBudget(32769), 4096)
  assert.equal(resolveThinkingBudget("1024.5"), 4096)
  assert.equal(resolveThinkingBudget("nope"), 4096)
  assert.equal(resolveThinkingBudget(null), 4096)
})

test("buildRequestBody declares the search tool with max_uses", () => {
  const body = buildRequestBody("hello", { model: "m", maxUses: 7, thinking: "enabled" })
  assert.equal(body.model, "m")
  assert.deepEqual(body.tools, [{ type: "web_search_20250305", name: "web_search", max_uses: 7 }])
  assert.deepEqual(body.tool_choice, { type: "auto" })
  assert.deepEqual(body.thinking, { type: "enabled" })
  assert.equal(typeof body.system, "string")
  assert.deepEqual(body.messages, [{ role: "user", content: "hello" }])
})

test("buildRequestBody omits thinking when disabled", () => {
  const body = buildRequestBody("hello", { model: "m", maxUses: 5, thinking: "disabled" })
  assert.equal("thinking" in body, false)
})

test("buildRequestBody includes a budget only when provided", () => {
  const body = buildRequestBody("hello", {
    model: "m",
    maxUses: 5,
    thinking: "enabled",
    thinkingBudget: 8192,
  })
  assert.deepEqual(body.thinking, { type: "enabled", budget_tokens: 8192 })

  const noBudget = buildRequestBody("hello", { model: "m", maxUses: 5, thinking: "enabled" })
  assert.deepEqual(noBudget.thinking, { type: "enabled" })

  const clamped = buildRequestBody("hello", {
    model: "m",
    maxUses: 5,
    thinking: "enabled",
    thinkingBudget: 32767,
  })
  assert.deepEqual(clamped.thinking, { type: "enabled", budget_tokens: 32767 })

  const clampedDefault = buildRequestBody("hello", {
    model: "m",
    maxUses: 5,
    thinking: "enabled",
    thinkingBudget: 32768,
  })
  assert.deepEqual(clampedDefault.thinking, { type: "enabled", budget_tokens: 32767 })

  const clampedToMaxTokens = buildRequestBody("hello", {
    model: "m",
    maxUses: 5,
    thinking: "enabled",
    thinkingBudget: 8192,
    maxTokens: 4096,
  })
  assert.deepEqual(clampedToMaxTokens.thinking, { type: "enabled", budget_tokens: 4095 })

  const equalToMaxTokens = buildRequestBody("hello", {
    model: "m",
    maxUses: 5,
    thinking: "enabled",
    thinkingBudget: 4096,
    maxTokens: 4096,
  })
  assert.deepEqual(equalToMaxTokens.thinking, { type: "enabled", budget_tokens: 4095 })

  const belowMin = buildRequestBody("hello", {
    model: "m",
    maxUses: 5,
    thinking: "enabled",
    thinkingBudget: 500,
  })
  assert.deepEqual(belowMin.thinking, { type: "enabled", budget_tokens: 1024 })

  assert.throws(
    () =>
      buildRequestBody("hello", {
        model: "m",
        maxUses: 5,
        thinking: "enabled",
        thinkingBudget: 1024,
        maxTokens: 1024,
      }),
    /max_tokens must be greater than the minimum thinking budget/,
  )

  const disabled = buildRequestBody("hello", {
    model: "m",
    maxUses: 5,
    thinking: "disabled",
    thinkingBudget: 8192,
  })
  assert.equal("thinking" in disabled, false)
})

test("dedupeSources merges duplicate URLs and drops invalid ones", () => {
  const sources = [
    { url: "https://a", title: "A" },
    { url: "https://b" },
    { url: "https://a", title: "A again", content: "snippet" },
    { url: 123 },
    { url: "" },
  ]
  assert.deepEqual(dedupeSources(sources), [
    { url: "https://a", title: "A", content: "snippet" },
    { url: "https://b" },
  ])
})

test("dedupeSources merges numeric anchors but keeps section fragments", () => {
  const sources = [
    { url: "https://x.example/page#1", title: "First" },
    { url: "https://x.example/page#2", content: "snippet" },
    { url: "https://x.example/page#section", title: "Section" },
  ]
  assert.deepEqual(dedupeSources(sources), [
    { url: "https://x.example/page#1", title: "First", content: "snippet" },
    { url: "https://x.example/page#section", title: "Section" },
  ])
})

test("extractAnswerAndSources joins text and de-duplicates sources", () => {
  const { answer, sources } = extractAnswerAndSources({
    content: [
      { type: "text", text: "First paragraph." },
      {
        type: "web_search_tool_result",
        content: [
          { type: "web_search_result", url: "https://a", title: "A" },
          { type: "web_search_result", url: "https://b", title: "B" },
        ],
      },
      { type: "text", text: "Second paragraph." },
      {
        type: "web_search_tool_result",
        content: [{ type: "web_search_result", url: "https://a", title: "A duplicate" }],
      },
    ],
  })
  assert.equal(answer, "First paragraph.\n\nSecond paragraph.")
  assert.deepEqual(sources, [
    { url: "https://a", title: "A" },
    { url: "https://b", title: "B" },
  ])
})

test("extractAnswerAndSources tolerates hostile payloads and reads citation snippets", () => {
  assert.deepEqual(extractAnswerAndSources({ content: 42 }), { answer: "", sources: [] })
  assert.deepEqual(extractAnswerAndSources({ content: "oops" }), { answer: "", sources: [] })
  assert.deepEqual(extractAnswerAndSources({ content: null }), { answer: "", sources: [] })
  assert.deepEqual(extractAnswerAndSources({}), { answer: "", sources: [] })

  const { sources } = extractAnswerAndSources({
    content: [
      {
        type: "text",
        text: "Answer.",
        citations: [{ url: "https://a", cited_text: "quoted text" }],
      },
      {
        type: "web_search_tool_result",
        content: [{ type: "web_search_result", url: "https://a", title: "A" }],
      },
    ],
  })
  assert.deepEqual(sources, [{ url: "https://a", title: "A", content: "quoted text" }])
})

test("extractAnswerAndSources prefers search snippets over citation text", () => {
  const { sources } = extractAnswerAndSources({
    content: [
      {
        type: "web_search_tool_result",
        content: [
          {
            type: "web_search_result",
            url: "https://a",
            title: "A",
            snippet: "source snippet",
          },
        ],
      },
      {
        type: "text",
        text: "Answer.",
        citations: [{ url: "https://a", cited_text: "answer text" }],
      },
    ],
  })
  assert.deepEqual(sources, [{ url: "https://a", title: "A", content: "source snippet" }])
})

test("compactText concatenates deep text blocks exactly", () => {
  const data = {
    content: [
      { type: "text", text: "First part" },
      { type: "text", text: " and second" },
      { type: "text", text: ". Third." },
    ],
  }
  assert.equal(
    extractAnswerAndSources(data, { compactText: true }).answer,
    "First part and second. Third.",
  )
  assert.equal(extractAnswerAndSources(data).answer, "First part\n\nand second\n\n. Third.")
})

test("compactText drops pre-tool text and keeps the final answer", () => {
  const data = {
    content: [
      { type: "text", text: "I'll search for this information." },
      {
        type: "server_tool_use",
        id: "toolu_1",
        name: "web_search",
        input: { query: "capital of France" },
      },
      {
        type: "web_search_tool_result",
        content: [{ type: "web_search_result", url: "https://a", title: "A", snippet: "Paris" }],
      },
      { type: "text", text: "## The capital of France is Paris." },
    ],
  }
  assert.equal(
    extractAnswerAndSources(data, { compactText: true }).answer,
    "## The capital of France is Paris.",
  )
  assert.equal(
    extractAnswerAndSources(data).answer,
    "I'll search for this information.\n\n## The capital of France is Paris.",
  )
})

test("citationContent false keeps citation URLs without cited text", () => {
  const { sources } = extractAnswerAndSources(
    {
      content: [
        {
          type: "text",
          text: "Answer.",
          citations: [
            { url: "https://c", title: "C", cited_text: "answer text" },
            { url: "https://d", cited_text: "more answer text" },
          ],
        },
      ],
    },
    { citationContent: false },
  )
  assert.deepEqual(sources, [{ url: "https://c", title: "C" }, { url: "https://d" }])
})

test("toResults returns the answer first, then sources, and never empty", () => {
  const results = toResults("answer", [{ url: "https://a", title: "A" }])
  assert.equal(results.length, 2)
  assert.equal(results[0].url, "https://a")
  assert.equal(results[0].title, "Web search answer")
  assert.equal(results[0].content, "answer")

  const empty = toResults("", [])
  assert.equal(empty.length, 1)
  assert.equal(empty[0].title, "Web search")

  // `sources` is optional; toResults must stay total when called directly.
  assert.equal(toResults("answer").length, 1)
  assert.equal(toResults("answer", undefined).length, 1)
})

/**
 * Register the plugin against a fake context and return the captured provider.
 */
async function register() {
  let captured
  const fake = {
    options: { searchApi: "messages" },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  }
  await plugin.setup(fake)
  assert.ok(captured, "setup() must register a provider")
  return captured
}

/** Register the plugin with explicit options and return the captured provider. */
async function registerWith(options) {
  let captured
  const fake = {
    options,
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  }
  await plugin.setup(fake)
  assert.ok(captured, "setup() must register a provider")
  return captured
}

/** Register the plugin and return its Code Mode tools keyed by name. */
async function registerTools(options, extra = {}) {
  const tools = {}
  await plugin.setup({
    options,
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
    tool: {
      async transform(callback) {
        callback({
          namespace() {},
          add(tool) {
            tools[tool.name] = tool
          },
        })
      },
    },
    ...extra,
  })
  return tools
}

test("setup registers the DeepSeek provider", async () => {
  const provider = await register()
  assert.equal(provider.id, "deepseek")
  assert.equal(provider.name, "DeepSeek Web Search")
})

test("default backend is native for DeepSeek and skips the model", async () => {
  let captured
  let modelCalls = 0
  const fake = {
    options: { apiKey: "test-key" },
    model: {
      async default() {
        modelCalls++
        return { providerID: "deepseek", modelID: "should-not-be-used" }
      },
    },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  }
  await plugin.setup(fake)

  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ results: [{ url: "https://a.example/x", title: "A", summary: "S" }] }),
    }
  }

  const results = await captured.execute({ query: "hi" }, {})
  assert.equal(seen.url, SEARCH_URL)
  assert.deepEqual(JSON.parse(seen.init.body), { query: "hi", count: 10, need_content: false })
  assert.equal(results[0].url, "https://a.example/x")
  assert.equal(results[0].content, "S")
  assert.equal(modelCalls, 0)
})

test("anthropic provider still defaults to messages", async () => {
  let captured
  const fake = {
    options: { provider: "anthropic", apiKey: "k", model: "claude-test" },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  }
  await plugin.setup(fake)

  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ content: [{ type: "text", text: "OK" }] }),
    }
  }

  const results = await captured.execute({ query: "hi" }, {})
  assert.equal(seen.url, "https://api.anthropic.com/v1/messages")
  assert.equal(results[0].content, "OK")
  assert.equal("thinking" in JSON.parse(seen.init.body), false)
})

test("anthropic explicit thinking sends the configured budget", async () => {
  const reply = {
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ content: [{ type: "text", text: "OK" }] }),
  }
  const explicit = await registerWith({
    provider: "anthropic",
    apiKey: "k",
    model: "claude-test",
    thinking: "enabled",
    thinkingBudget: 8192,
  })
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return reply
  }
  await explicit.execute({ query: "hi" }, {})
  assert.deepEqual(body.thinking, { type: "enabled", budget_tokens: 8192 })

  const defaults = await registerWith({
    provider: "anthropic",
    apiKey: "k",
    model: "claude-test",
    thinking: "enabled",
    thinkingBudget: "bogus",
  })
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return reply
  }
  await defaults.execute({ query: "hi" }, {})
  assert.deepEqual(body.thinking, { type: "enabled", budget_tokens: DEFAULT_THINKING_BUDGET })

  process.env.WEBSEARCH_THINKING_BUDGET = "2048"
  const fromEnv = await registerWith({
    provider: "anthropic",
    apiKey: "k",
    model: "claude-test",
    thinking: "enabled",
  })
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return reply
  }
  await fromEnv.execute({ query: "hi" }, {})
  assert.deepEqual(body.thinking, { type: "enabled", budget_tokens: 2048 })
  delete process.env.WEBSEARCH_THINKING_BUDGET
})

test("custom provider thinking defaults off and uses a budget when enabled", async () => {
  const reply = {
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ content: [{ type: "text", text: "OK" }] }),
  }
  const base = {
    provider: "custom-x",
    baseUrl: "https://custom.example/v1/messages",
    apiKey: "k",
    model: "custom-model",
  }
  let body
  const plain = await registerWith(base)
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return reply
  }
  await plain.execute({ query: "hi" }, {})
  assert.equal("thinking" in body, false)

  const enabled = await registerWith({
    ...base,
    thinking: "enabled",
    thinkingBudget: 2048,
  })
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return reply
  }
  await enabled.execute({ query: "hi" }, {})
  assert.deepEqual(body.thinking, { type: "enabled", budget_tokens: 2048 })
})

test("deepseek messages keeps thinking enabled without a budget", async () => {
  const provider = await registerWith({
    searchApi: "messages",
    apiKey: "k",
    model: "deepseek-v4-flash",
  })
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ content: [{ type: "text", text: "OK" }] }),
    }
  }
  await provider.execute({ query: "hi" }, {})
  assert.deepEqual(body.thinking, { type: "enabled" })
})

test("deepseek messages joins citation-split text blocks exactly", async () => {
  const provider = await registerWith({
    searchApi: "messages",
    apiKey: "k",
    model: "deepseek-v4-flash",
  })
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "text",
          text: "First part",
          citations: [{ url: "https://a", cited_text: "quote" }],
        },
        { type: "text", text: " and second" },
        { type: "text", text: ". Third" },
      ],
    }),
  })
  const results = await provider.execute({ query: "hi" }, {})
  assert.equal(results[0].content, "First part and second. Third")
  assert.equal(results[1].url, "https://a")
  assert.equal(results[1].content, "quote")
})

test("execute sends the API key, version header, and improvements", async () => {
  const provider = await register()

  process.env.DEEPSEEK_API_KEY = "test-key"
  delete process.env.WEBSEARCH_API_KEY
  process.env.WEBSEARCH_MAX_USES = "9"
  process.env.WEBSEARCH_THINKING = "disabled"
  delete process.env.WEBSEARCH_MODEL

  let seen
  let calls = 0
  globalThis.fetch = async (url, init) => {
    calls++
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        content: [
          {
            type: "web_search_tool_result",
            content: [
              { type: "web_search_result", url: "https://a", title: "A" },
              { type: "web_search_result", url: "https://a", title: "A dup" },
            ],
          },
          {
            type: "text",
            text: "The answer.",
            citations: [{ url: "https://a", cited_text: "snippet" }],
          },
        ],
      }),
      text: async () => "",
    }
  }

  const results = await provider.execute({ query: "hi" }, {})

  assert.equal(seen.url, API_URL)
  assert.equal(seen.init.redirect, "error")
  assert.equal(calls, 1)
  assert.equal(seen.init.headers["anthropic-version"], ANTHROPIC_VERSION)
  assert.equal(seen.init.headers["x-api-key"], "test-key")

  const body = JSON.parse(seen.init.body)
  assert.equal(body.model, "deepseek-v4-flash")
  assert.equal(body.tools[0].max_uses, 9)
  assert.equal("thinking" in body, false)
  assert.equal(typeof body.system, "string")
  assert.deepEqual(body.messages, [{ role: "user", content: "hi" }])

  assert.equal(results.length, 2)
  assert.equal(results[0].content, "The answer.")
  assert.equal(results[1].url, "https://a")
  assert.equal(results[1].content, "snippet")
})

test("execute fails fast without an API key", async () => {
  const provider = await register()
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.WEBSEARCH_API_KEY
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /No API key/)
})

test("execute is total when the context argument is omitted", async () => {
  const provider = await register()
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.WEBSEARCH_API_KEY
  await assert.rejects(() => provider.execute({ query: "hi" }), /No API key/)
})

test("execute rejects an API key with control characters", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "bad\nkey"
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /invalid characters/)
})

test("execute surfaces a non-2xx body", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => "boom".repeat(200),
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    /Web search API error 500: boom/,
  )
})

test("execute preserves an AbortError on a non-2xx body", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const abortError = new Error("aborted")
  abortError.name = "AbortError"
  const controller = new AbortController()
  controller.abort(abortError)
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => {
      throw abortError
    },
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error?.name === "AbortError",
  )
})

test("execute preserves a custom abort reason on a non-2xx body", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  const reason = new Error("custom cancel")
  controller.abort(reason)
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => {
      throw reason
    },
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    /custom cancel/,
  )
})

test("execute preserves cancellation when the non-2xx body resolves after abort", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  const reason = new Error("late cancel")
  controller.abort(reason)
  globalThis.fetch = async () => ({
    ok: false,
    status: 503,
    text: async () => "partial body",
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    /late cancel/,
  )
})

test("execute preserves an AbortError from the body read when the signal is not aborted", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const abortError = new Error("aborted while reading")
  abortError.name = "AbortError"
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => {
      throw abortError
    },
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) => error?.name === "AbortError",
  )
})

test("execute normalises a primitive abort reason to an Error", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  controller.abort("cancel-string")
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => "body",
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && /cancel-string/.test(error.message),
  )
})

test("execute reuses the stored DeepSeek credential when no env key is set", async () => {
  let captured
  const fake = {
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
    options: { searchApi: "messages" },
    integration: {
      connection: {
        active: async (id) =>
          id === "deepseek" ? { type: "credential", id: "cred_1" } : undefined,
        resolve: async () => ({ type: "api", key: "sk-stored-key" }),
      },
    },
  }
  await plugin.setup(fake)
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.WEBSEARCH_API_KEY

  let seen
  globalThis.fetch = async (_url, init) => {
    seen = init
    return {
      ok: true,
      status: 200,
      json: async () => ({ content: [{ type: "text", text: "stored ok" }] }),
      text: async () => "",
    }
  }
  const results = await captured.execute({ query: "hi" }, {})
  assert.equal(seen.headers["x-api-key"], "sk-stored-key")
  assert.equal(results[0].content, "stored ok")
})

test("environment key takes precedence over the stored credential", async () => {
  let captured
  let resolveCalls = 0
  const fake = {
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
    options: { searchApi: "messages" },
    integration: {
      connection: {
        active: async () => {
          resolveCalls++
          return { type: "credential" }
        },
        resolve: async () => {
          resolveCalls++
          return { key: "sk-stored" }
        },
      },
    },
  }
  await plugin.setup(fake)
  process.env.DEEPSEEK_API_KEY = "sk-env"

  let seen
  globalThis.fetch = async (_url, init) => {
    seen = init
    return {
      ok: true,
      status: 200,
      json: async () => ({ content: [{ type: "text", text: "env ok" }] }),
      text: async () => "",
    }
  }
  await captured.execute({ query: "hi" }, {})
  assert.equal(seen.headers["x-api-key"], "sk-env")
  assert.equal(resolveCalls, 0)
})

test("plugin options configure key, model, max_uses, and thinking", async () => {
  let captured
  const fake = {
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
    options: {
      searchApi: "messages",
      apiKey: "sk-option-key",
      model: "my-model",
      maxUses: 9,
      thinking: "disabled",
    },
  }
  await plugin.setup(fake)
  process.env.DEEPSEEK_API_KEY = "sk-env"
  delete process.env.WEBSEARCH_MODEL
  delete process.env.WEBSEARCH_MAX_USES
  delete process.env.WEBSEARCH_THINKING

  let seen
  globalThis.fetch = async (_url, init) => {
    seen = init
    return {
      ok: true,
      status: 200,
      json: async () => ({ content: [{ type: "text", text: "ok" }] }),
      text: async () => "",
    }
  }
  await captured.execute({ query: "hi" }, {})

  assert.equal(seen.headers["x-api-key"], "sk-option-key")
  const body = JSON.parse(seen.body)
  assert.equal(body.model, "my-model")
  assert.equal(body.tools[0].max_uses, 9)
  assert.equal("thinking" in body, false)
})

test("invalid options fall back to environment variables", async () => {
  let captured
  const fake = {
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
    options: { searchApi: "messages", model: "", maxUses: "abc", thinking: "garbage" },
  }
  process.env.WEBSEARCH_MODEL = "env-model"
  await plugin.setup(fake)
  process.env.DEEPSEEK_API_KEY = "test-key"
  process.env.WEBSEARCH_MAX_USES = "7"
  process.env.WEBSEARCH_THINKING = "disabled"

  let seen
  globalThis.fetch = async (_url, init) => {
    seen = init
    return {
      ok: true,
      status: 200,
      json: async () => ({ content: [{ type: "text", text: "ok" }] }),
      text: async () => "",
    }
  }
  await captured.execute({ query: "hi" }, {})
  const body = JSON.parse(seen.body)
  assert.equal(body.model, "env-model")
  assert.equal(body.tools[0].max_uses, 7)
  assert.equal("thinking" in body, false)
  delete process.env.WEBSEARCH_MODEL
  delete process.env.WEBSEARCH_MAX_USES
  delete process.env.WEBSEARCH_THINKING
})

test("dedupeSources and toResults are total for hostile input", () => {
  assert.deepEqual(dedupeSources(null), [])
  assert.deepEqual(dedupeSources(undefined), [])

  const results = toResults("a", [null, { url: "" }, { url: 5 }, { url: "https://x", title: "X" }])
  assert.equal(results.length, 2)
  assert.equal(results[0].title, "Web search answer")
  assert.equal(results[1].url, "https://x")
})

test("execute tolerates a null context", async () => {
  const provider = await register()
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.WEBSEARCH_API_KEY
  await assert.rejects(() => provider.execute({ query: "hi" }, null), /No API key/)
})

test("execute normalises a plain-object abort reason to an Error", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  controller.abort({ code: 42 })
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => "body",
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && error.name !== "AbortError",
  )
})

test("execute falls back to a message for an empty abort reason", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  controller.abort("")
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => "body",
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && error.message === "The web search was aborted",
  )
})

test("execute surfaces a credential lookup failure instead of 'no key'", async () => {
  let captured
  const fake = {
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
    integration: {
      connection: {
        active: async () => {
          throw new Error("integration down")
        },
        resolve: async () => undefined,
      },
    },
  }
  await plugin.setup(fake)
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.WEBSEARCH_API_KEY
  await assert.rejects(
    () => captured.execute({ query: "hi" }, {}),
    (error) =>
      error instanceof Error &&
      /Failed to read the deepseek credential/.test(error.message) &&
      error.cause instanceof Error,
  )
})

test("execute reports a non-2xx body read failure", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: false,
    status: 502,
    text: async () => {
      throw new Error("socket hang up")
    },
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    /body read failed: socket hang up/,
  )
})

test("execute normalises a raw abort reason from fetch", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  controller.abort("raw-cancel")
  // undici rejects fetch with the raw signal reason (here: a string).
  globalThis.fetch = async () => {
    throw "raw-cancel"
  }
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && error.message === "raw-cancel",
  )
})

test("execute normalises a raw abort reason from response.json", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  controller.abort({ code: 7 })
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => {
      throw { code: 7 }
    },
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && error.message === "The web search was aborted",
  )
})

test("execute checks cancellation before returning results", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  controller.abort(new Error("stop-now"))
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ content: [{ type: "text", text: "ok" }] }),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    /stop-now/,
  )
})

test("execute uses a fallback message for a non-string abort reason", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  controller.abort(0)
  globalThis.fetch = async () => {
    throw 0
  }
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && error.message === "The web search was aborted",
  )
})

test("execute wraps an AbortError-like object without a message", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  controller.abort({ name: "AbortError", message: "" })
  globalThis.fetch = async () => {
    throw { name: "AbortError", message: "" }
  }
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && error.name !== "AbortError",
  )
})

test("execute cancels while resolving the stored credential", async () => {
  let captured
  const fake = {
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
    integration: {
      connection: {
        active: () => new Promise(() => {}),
        resolve: async () => undefined,
      },
    },
  }
  await plugin.setup(fake)
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.WEBSEARCH_API_KEY
  const controller = new AbortController()
  const promise = captured.execute({ query: "hi" }, { signal: controller.signal })
  controller.abort("cancel-cred")
  await assert.rejects(promise, /cancel-cred/)
})

test("execute does not leak a rejection when the credential lookup fails after abort", async () => {
  let captured
  const fake = {
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
    integration: {
      connection: {
        active: () => Promise.reject(new Error("active-boom")),
        resolve: async () => undefined,
      },
    },
  }
  await plugin.setup(fake)
  delete process.env.DEEPSEEK_API_KEY
  delete process.env.WEBSEARCH_API_KEY
  const controller = new AbortController()
  controller.abort("cancel-pre")
  await assert.rejects(
    () => captured.execute({ query: "hi" }, { signal: controller.signal }),
    /cancel-pre/,
  )
})

test("execute tolerates a hostile abort reason getter", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const reason = {}
  Object.defineProperty(reason, "name", {
    get() {
      throw new Error("hostile")
    },
  })
  const controller = new AbortController()
  controller.abort(reason)
  globalThis.fetch = async () => {
    throw reason
  }
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && error.message === "The web search was aborted",
  )
})

test("resolveProvider defaults to deepseek", () => {
  assert.equal(resolveProvider({}), DEFAULT_PROVIDER)
  assert.equal(resolveProvider({ provider: "anthropic" }), "anthropic")
  assert.equal(resolveProvider({ provider: "  " }), DEFAULT_PROVIDER)
})

test("resolveEndpoint maps providers and honours baseUrl", () => {
  assert.equal(resolveEndpoint({ provider: "deepseek" }), API_URL)
  assert.equal(resolveEndpoint({}), API_URL)
  assert.equal(resolveEndpoint({ provider: "anthropic" }), "https://api.anthropic.com/v1/messages")
  assert.equal(
    resolveEndpoint({ provider: "anthropic", baseUrl: "http://x/v1/messages" }),
    "http://x/v1/messages",
  )
  assert.equal(
    resolveEndpoint({ provider: "anthropic", baseUrl: "https://x/v1/messages//" }),
    "https://x/v1/messages",
  )
  assert.equal(
    resolveEndpoint({ provider: "custom", baseUrl: "https://proxy.example/v1/messages/" }),
    "https://proxy.example/v1/messages",
  )
  assert.throws(() => resolveEndpoint({ provider: "custom" }), /baseUrl/)
})

test("PROVIDER_PRESETS exposes deepseek and anthropic", () => {
  assert.equal(PROVIDER_PRESETS.deepseek.endpoint, API_URL)
  assert.equal(PROVIDER_PRESETS.deepseek.defaultModel, "deepseek-v4-flash")
  assert.equal(PROVIDER_PRESETS.anthropic.integrationID, "anthropic")
})

test("resolveApiKey reads ANTHROPIC_API_KEY for the anthropic provider", async () => {
  delete process.env.DEEPSEEK_API_KEY
  process.env.ANTHROPIC_API_KEY = "sk-ant-test"
  const key = await resolveApiKey({ websearch: { transform() {} } }, { provider: "anthropic" })
  assert.equal(key, "sk-ant-test")
})

test("resolveModel prefers options, then env, then the provider preset", async () => {
  const ctx = { websearch: { transform() {} } }
  assert.equal(await resolveModel(ctx, { model: "opt-model" }), "opt-model")
  process.env.WEBSEARCH_MODEL = "env-model"
  assert.equal(await resolveModel(ctx, {}), "env-model")
  delete process.env.WEBSEARCH_MODEL
  assert.equal(await resolveModel(ctx, {}), "deepseek-v4-flash")
  assert.equal(await resolveModel(ctx, { provider: "anthropic" }), undefined)
})

test("resolveModel uses the configured default only for the same provider", async () => {
  const same = {
    websearch: { transform() {} },
    model: {
      async default() {
        return { data: { providerID: "deepseek", modelID: "deepseek-flash" } }
      },
    },
  }
  assert.equal(await resolveModel(same, {}), "deepseek-flash")

  const other = {
    websearch: { transform() {} },
    model: {
      async default() {
        return { data: { providerID: "opencode", modelID: "exo-free" } }
      },
    },
  }
  assert.equal(await resolveModel(other, {}), "deepseek-v4-flash")
})

test("setup registers the Code Mode tool", async () => {
  let namespaced
  const tools = {}
  const fake = {
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
    tool: {
      async transform(callback) {
        callback({
          namespace(n) {
            namespaced = n
          },
          add(t) {
            tools[t.name] = t
          },
        })
      },
    },
  }
  await plugin.setup(fake)
  assert.equal(namespaced?.name, "websearch")
  assert.deepEqual(Object.keys(tools).sort(), ["deep_search", "image_search", "read_url", "search"])
  assert.deepEqual(tools.search.options, {
    namespace: "websearch",
    codemode: true,
    pinned: true,
    permission: "websearch",
  })
  assert.deepEqual(tools.search.input.required, ["query"])
  assert.ok(tools.search.output)
  assert.deepEqual(tools.deep_search.options, {
    namespace: "websearch",
    codemode: true,
    pinned: true,
    permission: "websearch",
  })
  assert.deepEqual(tools.deep_search.input.required, ["query"])
  assert.ok(tools.deep_search.output)

  const item = tools.search.output.properties.sources.items
  assert.deepEqual(item.required, ["url", "title"])
  assert.deepEqual(Object.keys(item.properties).sort(), [
    "authority",
    "content",
    "imageUrl",
    "published",
    "siteName",
    "title",
    "url",
  ])
  assert.equal(item.additionalProperties, undefined)

  for (const name of ["read_url", "image_search"]) {
    assert.deepEqual(tools[name].options, {
      namespace: "websearch",
      codemode: true,
      pinned: true,
      permission: "websearch",
    })
    assert.ok(tools[name].output)
  }
  assert.deepEqual(tools.read_url.input.required, ["url"])
  assert.equal("question" in tools.read_url.input.properties, true)
  assert.equal("additionalProperties" in tools.read_url.input, true)
  assert.deepEqual(tools.image_search.input.required, ["imageUrl"])
  assert.equal("query" in tools.image_search.input.properties, true)
  assert.match(tools.read_url.description, /page/i)
  assert.match(tools.image_search.description, /image/i)
})

test("Code Mode tool returns structured output and text content", async () => {
  const tools = {}
  const fake = {
    options: { searchApi: "messages" },
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
    tool: {
      async transform(callback) {
        callback({
          namespace() {},
          add(t) {
            tools[t.name] = t
          },
        })
      },
    },
  }
  await plugin.setup(fake)
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_search_tool_result",
          content: [{ type: "web_search_result", url: "https://a", title: "A" }],
        },
        { type: "text", text: "the answer" },
      ],
    }),
  })

  const result = await tools.search.execute({ query: "hi" }, {})
  assert.equal(result.output.answer, "the answer")
  assert.equal(result.output.sources[0].url, "https://a")
  assert.match(result.content, /the answer/)
  assert.match(result.content, /Sources:/)
  assert.match(result.content, /https:\/\/a/)
})

test("setup works without the tool domain", async () => {
  let captured
  const fake = {
    websearch: {
      async transform(callback) {
        callback({
          add(p) {
            captured = p
          },
          default: { set() {} },
        })
      },
    },
  }
  await plugin.setup(fake)
  assert.ok(captured)
  assert.equal(captured.id, "deepseek")
})

test("resolveEndpoint rejects prototype-chain provider names", () => {
  for (const provider of ["__proto__", "constructor", "toString"]) {
    assert.throws(() => resolveEndpoint({ provider }), /Unknown provider/)
  }
})

test("resolveEndpoint rejects a non-http baseUrl", () => {
  assert.throws(() => resolveEndpoint({ baseUrl: "ftp://x/v1/messages" }), /Invalid baseUrl/)
  assert.throws(() => resolveEndpoint({ baseUrl: "javascript:alert(1)" }), /Invalid baseUrl/)
})

test("resolveEndpoint normalizes URLs and rejects raw whitespace", () => {
  assert.equal(
    resolveEndpoint({ baseUrl: "https:evil.example/v1/messages" }),
    "https://evil.example/v1/messages",
  )
  for (const value of [
    "https://evil.example/v1/messages\nnext",
    "https://evil.example/v1/messages\tnext",
    "https://evil.example/v1/messages\n",
    "https://evil.example/v1/messages\t",
    "https://evil.example/v1 messages",
    "https://evil.example/v1/messages\u0000",
  ]) {
    assert.throws(() => resolveEndpoint({ baseUrl: value }), /whitespace and control/)
  }
})

test("deepseek messages rejects official non-DeepSeek baseUrl hosts", () => {
  assert.throws(
    () =>
      resolveEndpoint({
        provider: "deepseek",
        baseUrl: "https://api.anthropic.com/v1/messages",
      }),
    /cannot use api\.anthropic\.com/,
  )
  assert.throws(
    () =>
      resolveEndpoint({
        provider: "deepseek",
        baseUrl: "https://API.OPENAI.COM.:443/v1/messages",
      }),
    /cannot use api\.openai\.com/,
  )
  assert.equal(
    resolveEndpoint({ provider: "deepseek", baseUrl: "https://proxy.example/v1/messages" }),
    "https://proxy.example/v1/messages",
  )
  assert.equal(
    resolveEndpoint({ provider: "anthropic", baseUrl: "https://api.anthropic.com/v1/messages" }),
    "https://api.anthropic.com/v1/messages",
  )
})

test("Code Mode tool normalises title for citation-only sources", async () => {
  const tools = {}
  const fake = {
    options: { searchApi: "messages" },
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
    tool: {
      async transform(callback) {
        callback({
          namespace() {},
          add(t) {
            tools[t.name] = t
          },
        })
      },
    },
  }
  await plugin.setup(fake)
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [{ type: "text", text: "ans", citations: [{ url: "https://c", cited_text: "q" }] }],
    }),
  })
  const result = await tools.search.execute({ query: "hi" }, {})
  assert.equal(result.output.sources[0].url, "https://c")
  assert.equal(result.output.sources[0].title, "https://c")
  assert.equal(result.output.sources[0].content, "q")
})

test("Code Mode tool rejects an empty query", async () => {
  const tools = {}
  const fake = {
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
    tool: {
      async transform(callback) {
        callback({
          namespace() {},
          add(t) {
            tools[t.name] = t
          },
        })
      },
    },
  }
  await plugin.setup(fake)
  process.env.DEEPSEEK_API_KEY = "test-key"
  await assert.rejects(() => tools.search.execute({ query: "   " }, {}), /non-empty/)
  await assert.rejects(() => tools.search.execute({}, {}), /non-empty/)
})

test("search rejects an empty query on the provider path too", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  await assert.rejects(() => provider.execute({ query: "   " }, {}), /non-empty/)
})

test("unknown provider without baseUrl fails before the model check", async () => {
  let captured
  const fake = {
    websearch: {
      async transform(callback) {
        callback({
          add(p) {
            captured = p
          },
          default: { set() {} },
        })
      },
    },
    options: { provider: "custom-provider", apiKey: "k", model: "m" },
  }
  await plugin.setup(fake)
  await assert.rejects(() => captured.execute({ query: "hi" }, {}), /Unknown provider/)
})

test("toContent omits the leading blank line when the answer is empty", () => {
  const content = toContent("", [{ url: "https://a", title: "A" }])
  assert.match(content, /^Sources:/)
  assert.match(content, /https:\/\/a/)
})

test("resolveSearchApi defaults to native for DeepSeek and messages otherwise", () => {
  delete process.env.WEBSEARCH_SEARCH_API
  delete process.env.WEBSEARCH_SEARCH_BASE_URL
  assert.equal(resolveSearchApi(undefined), "native")
  assert.equal(resolveSearchApi({}), "native")
  assert.equal(resolveSearchApi({ provider: "anthropic" }), "messages")
  assert.equal(resolveSearchApi({ provider: "custom" }), "messages")
  assert.equal(resolveSearchApi({ searchBaseUrl: "https://native.example" }), "native")
  assert.equal(resolveSearchApi({ baseUrl: "https://proxy.example/v1/messages" }), "messages")
  assert.equal(
    resolveSearchApi({
      baseUrl: "https://proxy.example/v1/messages",
      searchBaseUrl: "https://native.example",
    }),
    "native",
  )
  assert.equal(
    resolveSearchApi({ provider: "anthropic", searchBaseUrl: "https://native.example" }),
    "native",
  )
  assert.equal(resolveSearchApi({ searchApi: "native" }), "native")
  assert.equal(resolveSearchApi({ searchApi: " NATIVE " }), "native")
  assert.equal(resolveSearchApi({ searchApi: "messages" }), "messages")
  process.env.WEBSEARCH_SEARCH_API = "messages"
  assert.equal(resolveSearchApi({}), "messages")
  process.env.WEBSEARCH_SEARCH_API = "native"
  assert.equal(resolveSearchApi({ provider: "anthropic" }), "native")
  delete process.env.WEBSEARCH_SEARCH_API
  process.env.WEBSEARCH_SEARCH_BASE_URL = "https://env-native.example"
  assert.equal(resolveSearchApi({ provider: "anthropic" }), "native")
  delete process.env.WEBSEARCH_SEARCH_BASE_URL
  assert.throws(() => resolveSearchApi({ searchApi: "web" }), /Invalid searchApi/)
  assert.throws(() => resolveSearchApi({ searchApi: 5 }), /Invalid searchApi/)
})

test("resolveSearchBaseUrl prefers the override and derives from baseUrl", () => {
  delete process.env.WEBSEARCH_SEARCH_BASE_URL
  assert.equal(resolveSearchBaseUrl({}), "https://api.deepseek.com")
  assert.equal(
    resolveSearchBaseUrl({ baseUrl: "https://api.deepseek.com/anthropic/v1/messages" }),
    "https://api.deepseek.com",
  )
  assert.equal(
    resolveSearchBaseUrl({ baseUrl: "https://example.com/v1/messages" }),
    "https://example.com",
  )
  assert.equal(
    resolveSearchBaseUrl({ baseUrl: "https://gw.example/proxy/v1/messages" }),
    "https://gw.example/proxy",
  )
  assert.equal(
    resolveSearchBaseUrl({ searchBaseUrl: "https://search.example.com/" }),
    "https://search.example.com",
  )
  assert.equal(
    resolveSearchBaseUrl({ searchBaseUrl: "https://search.example.com/api/" }),
    "https://search.example.com/api",
  )
  process.env.WEBSEARCH_SEARCH_BASE_URL = "https://env.example.com"
  assert.equal(resolveSearchBaseUrl({}), "https://env.example.com")
  delete process.env.WEBSEARCH_SEARCH_BASE_URL
  assert.throws(
    () => resolveSearchBaseUrl({ searchBaseUrl: "https://api.anthropic.com" }),
    /cannot use api\.anthropic\.com/,
  )
  assert.throws(
    () => resolveSearchBaseUrl({ searchBaseUrl: "https://API.OPENAI.COM.:443" }),
    /cannot use api\.openai\.com/,
  )
  assert.throws(
    () => resolveSearchBaseUrl({ baseUrl: "https://api.anthropic.com/v1/messages" }),
    /cannot use api\.anthropic\.com/,
  )
  assert.throws(
    () => resolveSearchBaseUrl({ baseUrl: "https://API.OPENAI.COM.:443/v1/messages" }),
    /cannot use api\.openai\.com/,
  )
  assert.equal(
    resolveSearchBaseUrl({ searchBaseUrl: "https://proxy.example" }),
    "https://proxy.example",
  )
  assert.equal(
    resolveSearchBaseUrl({ provider: "anthropic", searchBaseUrl: "https://api.anthropic.com" }),
    "https://api.anthropic.com",
  )
  assert.throws(
    () => resolveSearchBaseUrl({ provider: "anthropic" }),
    /requires the deepseek provider/,
  )
  assert.throws(
    () => resolveSearchBaseUrl({ baseUrl: "https://api.deepseek.com/v1" }),
    /cannot derive/,
  )
  assert.throws(
    () => resolveSearchBaseUrl({ baseUrl: "https://h.example/v1/v1/messages" }),
    /without \/v1/,
  )
  assert.throws(() => resolveSearchBaseUrl({ searchBaseUrl: "ftp://x" }), /Invalid searchBaseUrl/)
  assert.throws(() => resolveSearchBaseUrl({ searchBaseUrl: "https://" }), /Invalid searchBaseUrl/)
  assert.throws(
    () => resolveSearchBaseUrl({ searchBaseUrl: "https:///v1" }),
    /Invalid searchBaseUrl/,
  )
  for (const value of [
    "https://user:topsecret@host/x",
    "https:/user:topsecret@host/x",
    "https:\\user:topsecret@host",
    "https:user:topsecret@host/x",
    "//user:topsecret@host/x",
    "/user:topsecret@host",
    "\\user:topsecret@host",
    "user:topsecret@host",
    "https://user:pa?ss@topsecret@host",
    "https://gw.example/v1/messages?api_key=topsecret\nnext",
  ]) {
    assert.throws(
      () => resolveSearchBaseUrl({ searchBaseUrl: value }),
      (error) => error instanceof Error && !error.message.includes("topsecret"),
    )
  }
  assert.throws(
    () => resolveSearchBaseUrl({ searchBaseUrl: "https://user:pa@ss@host/x" }),
    (error) =>
      error instanceof Error && !error.message.includes("pa@ss") && !error.message.includes("@ss"),
  )
  assert.throws(
    () => resolveSearchBaseUrl({ searchBaseUrl: "https://x.example/v1" }),
    /without \/v1/,
  )
  assert.throws(
    () => resolveSearchBaseUrl({ searchBaseUrl: "https://x.example/v1/tools" }),
    /without \/v1/,
  )
  assert.throws(
    () => resolveSearchBaseUrl({ searchBaseUrl: "https://x.example/v1/messages" }),
    /without \/v1/,
  )
  assert.throws(
    () => resolveSearchBaseUrl({ searchBaseUrl: "https://x.example/api/v1/messages" }),
    /without \/v1/,
  )
  assert.equal(
    resolveSearchBaseUrl({ searchBaseUrl: "https:search.example/api/" }),
    "https://search.example/api",
  )
  assert.equal(
    resolveSearchBaseUrl({ searchBaseUrl: "https://x.example/v10" }),
    "https://x.example/v10",
  )
  process.env.WEBSEARCH_SEARCH_BASE_URL = "https://x.example/v1/messages"
  assert.throws(() => resolveSearchBaseUrl({}), /without \/v1/)
  delete process.env.WEBSEARCH_SEARCH_BASE_URL
  assert.throws(
    () =>
      resolveSearchBaseUrl({ searchBaseUrl: "https://gw.example/v1/messages?api_key=SECRET123" }),
    (error) => error instanceof Error && !error.message.includes("SECRET123"),
  )
  assert.throws(() => resolveSearchBaseUrl({ baseUrl: "ftp://x" }), /Invalid baseUrl/)
  assert.throws(() => resolveSearchBaseUrl({ baseUrl: "https://" }), /Invalid baseUrl/)
  assert.throws(
    () => resolveSearchBaseUrl({ baseUrl: "https://gw.example/v1/messages?x=1" }),
    /query and fragment are not allowed/,
  )
})

test("native numeric and boolean options are clamped with safe defaults", () => {
  delete process.env.WEBSEARCH_COUNT
  delete process.env.WEBSEARCH_NEED_CONTENT
  delete process.env.WEBSEARCH_FETCH

  assert.equal(resolveCount(undefined), DEFAULT_COUNT)
  assert.equal(resolveCount("3"), 3)
  assert.equal(resolveCount(MAX_COUNT), MAX_COUNT)
  assert.equal(resolveCount(0), DEFAULT_COUNT)
  assert.equal(resolveCount(MAX_COUNT + 1), DEFAULT_COUNT)
  assert.equal(resolveCount("5.5"), DEFAULT_COUNT)
  assert.equal(resolveCount("abc"), DEFAULT_COUNT)

  assert.equal(resolveNeedContent(undefined), false)
  assert.equal(resolveNeedContent(true), true)
  assert.equal(resolveNeedContent("TRUE"), true)
  assert.equal(resolveNeedContent("0"), false)
  assert.equal(resolveNeedContent("nope"), false)

  assert.equal(resolveFetchCount(undefined), 0)
  assert.equal(resolveFetchCount("2"), 2)
  assert.equal(resolveFetchCount(0), 0)
  assert.equal(resolveFetchCount(-1), 0)
  assert.equal(resolveFetchCount(MAX_COUNT + 1), 0)
})

test("mapNativeResults prefers content, then summary, then snippet", () => {
  assert.deepEqual(
    mapNativeResults([
      { url: "https://a", title: "A", summary: "sum", snippet: "snip" },
      { url: "https://b", snippet: "snip b" },
      { url: "https://c", content: "page", summary: "sum c" },
      { url: "https://a", summary: "duplicate" },
      { title: "no url" },
      null,
      42,
    ]),
    [
      { url: "https://a", title: "A", content: "sum" },
      { url: "https://b", content: "snip b" },
      { url: "https://c", content: "page" },
    ],
  )
  assert.deepEqual(
    mapNativeResults([
      { url: "https://d", content: "first" },
      { url: "https://d", title: "D" },
    ]),
    [{ url: "https://d", title: "D", content: "first" }],
  )
  const many = Array.from({ length: MAX_COUNT + 10 }, (_, index) => ({
    url: `https://x/${index}`,
    title: `T${index}`,
  }))
  assert.equal(mapNativeResults(many).length, MAX_COUNT)
  assert.deepEqual(mapNativeResults("oops"), [])
})

test("native search sends Bearer auth and the native request body", async () => {
  const provider = await registerWith({
    searchApi: "native",
    apiKey: "native-key",
    count: 4,
    needContent: true,
  })

  let seen
  let calls = 0
  globalThis.fetch = async (url, init) => {
    calls++
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({
        results: [
          { url: "https://a", title: "A", summary: "sum a" },
          { url: "https://b", title: "B", snippet: "snip b" },
        ],
      }),
    }
  }

  const results = await provider.execute({ query: "  hi  " }, {})

  assert.equal(seen.url, SEARCH_URL)
  assert.equal(seen.init.redirect, "error")
  assert.equal(calls, 1)
  assert.equal(seen.init.headers.authorization, "Bearer native-key")
  assert.equal(seen.init.headers["x-api-key"], undefined)
  assert.equal(seen.init.headers["anthropic-version"], undefined)
  assert.deepEqual(JSON.parse(seen.init.body), { query: "hi", count: 4, need_content: true })
  assert.equal(results.length, 2)
  assert.equal(results[0].content, "sum a")
  assert.equal(results[1].content, "snip b")
})

test("native search fetches full Markdown for the top N results", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k", count: 3, fetch: 2 })
  const fetchCalls = []

  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body)
    fetchCalls.push({ url, body })
    if (url === SEARCH_URL) {
      return {
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => ({
          results: [
            { url: "https://a", title: "A", summary: "sum a" },
            { url: "https://b", title: "B", summary: "sum b" },
            { url: "https://c", title: "C", summary: "sum c" },
          ],
        }),
      }
    }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ title: `Full ${body.url}`, content: `# Full\n${body.url}` }),
    }
  }

  const results = await provider.execute({ query: "hi" }, {})

  const fetches = fetchCalls.filter((call) => call.url === FETCH_URL)
  assert.equal(fetches.length, 2)
  assert.deepEqual(
    fetches.map((call) => call.body),
    [{ url: "https://a" }, { url: "https://b" }],
  )
  assert.equal(results[0].content, "# Full\nhttps://a")
  assert.equal(results[1].title, "Full https://b")
  assert.equal(results[2].content, "sum c")
})

test("native fetch failures are best effort", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k", count: 1, fetch: 1 })
  const originalWarn = console.warn
  console.warn = () => {}

  try {
    globalThis.fetch = async (url) => {
      if (url === SEARCH_URL) {
        return {
          ok: true,
          status: 200,
          text: async () => "",
          json: async () => ({ results: [{ url: "https://a", title: "A", summary: "sum a" }] }),
        }
      }
      return { ok: false, status: 404, text: async () => "no content", json: async () => ({}) }
    }

    const results = await provider.execute({ query: "hi" }, {})
    assert.equal(results[0].content, "sum a")
  } finally {
    console.warn = originalWarn
  }
})

test("native search surfaces the OpenAI-style error message", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    text: async () => JSON.stringify({ error: { message: "QPS limit exceeded" } }),
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    /Web search API error 429: QPS limit exceeded/,
  )
})

test("native search honours an already-aborted signal", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  const controller = new AbortController()
  controller.abort(new Error("stop now"))
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    /stop now/,
  )
  assert.equal(calls, 0)
})

test("native mode skips model resolution at setup", async () => {
  let modelCalls = 0
  const fake = {
    options: { searchApi: "native", apiKey: "k" },
    model: {
      async default() {
        modelCalls++
        throw new Error("should not be called")
      },
    },
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
  }
  await plugin.setup(fake)
  assert.equal(modelCalls, 0)
})

test("native mode validates its configuration at setup", async () => {
  const fake = (options) => ({
    options,
    websearch: {
      async transform() {
        throw new Error("must not be reached")
      },
    },
  })
  await assert.rejects(() => plugin.setup(fake({ searchApi: "bogus" })), /Invalid searchApi/)
  await assert.rejects(
    () => plugin.setup(fake({ searchApi: "native", provider: "anthropic" })),
    /requires the deepseek provider/,
  )
  await assert.rejects(
    () => plugin.setup(fake({ searchApi: "native", searchBaseUrl: "https://api.anthropic.com" })),
    /cannot use api\.anthropic\.com/,
  )
  await assert.rejects(
    () =>
      plugin.setup(
        fake({ searchApi: "native", baseUrl: "https://API.OPENAI.COM.:443/v1/messages" }),
      ),
    /cannot use api\.openai\.com/,
  )
})

test("invalid searchBaseUrl fails setup even when another backend is active", async () => {
  let reached = false
  const fake = (options) => ({
    options,
    websearch: {
      async transform() {
        reached = true
        throw new Error("must not be reached")
      },
    },
  })
  await assert.rejects(
    () =>
      plugin.setup(
        fake({
          searchApi: "messages",
          provider: "deepseek",
          apiKey: "k",
          searchBaseUrl: "not a url",
        }),
      ),
    /Invalid searchBaseUrl/,
  )
  assert.equal(reached, false)

  process.env.WEBSEARCH_SEARCH_BASE_URL = "https://native.example/v1"
  await assert.rejects(
    () => plugin.setup(fake({ searchApi: "messages", apiKey: "k" })),
    /without \/v1/,
  )
  assert.equal(reached, false)

  const valid = await registerWith({
    searchApi: "messages",
    apiKey: "k",
    model: "m",
    searchBaseUrl: "https://native.example",
  })
  assert.equal(valid.id, "deepseek")
})

test("Code Mode tool returns native results with an empty answer", async () => {
  const tools = {}
  const fake = {
    options: { searchApi: "native", apiKey: "k", count: 2 },
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
    tool: {
      async transform(callback) {
        callback({
          namespace() {},
          add(tool) {
            tools[tool.name] = tool
          },
        })
      },
    },
  }
  await plugin.setup(fake)

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ results: [{ url: "https://a", title: "A", summary: "sum" }] }),
  })

  const result = await tools.search.execute({ query: "hi" }, {})
  assert.equal(result.output.answer, "")
  assert.deepEqual(result.output.sources, [{ url: "https://a", title: "A", content: "sum" }])
  assert.match(result.content, /^Sources:/)
})

test("native search defaults to count 10, need_content false, and no fetch", async () => {
  delete process.env.WEBSEARCH_COUNT
  delete process.env.WEBSEARCH_NEED_CONTENT
  delete process.env.WEBSEARCH_FETCH
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })

  let calls = 0
  let body
  globalThis.fetch = async (_url, init) => {
    calls++
    body = JSON.parse(init.body)
    return { ok: true, status: 200, text: async () => "", json: async () => ({ results: [] }) }
  }

  await provider.execute({ query: "hi" }, {})
  assert.equal(calls, 1)
  assert.deepEqual(body, { query: "hi", count: 10, need_content: false })
})

test("native search rejects a query longer than 128 characters", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  await assert.rejects(() => provider.execute({ query: "x".repeat(129) }, {}), /at most 128/)
  assert.equal(calls, 0)

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ results: [] }),
  })
  await provider.execute({ query: "x".repeat(128) }, {})
  await provider.execute({ query: "😀".repeat(128) }, {})
  await assert.rejects(() => provider.execute({ query: "😀".repeat(129) }, {}), /at most 128/)
})

test("native search trims padding without rejecting a short query", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return { ok: true, status: 200, text: async () => "", json: async () => ({ results: [] }) }
  }
  for (const padding of [300, 1148, 1200]) {
    await provider.execute({ query: `${" ".repeat(padding)}hello` }, {})
    assert.equal(body.query, "hello")
  }
  for (const padding of [127, 128, 200, 255, 256]) {
    await provider.execute({ query: `${" ".repeat(padding)}hi${" ".repeat(padding)}` }, {})
    assert.equal(body.query, "hi")
  }
})

test("aborting during fetch enrichment stops the remaining fetches", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k", count: 2, fetch: 2 })
  const controller = new AbortController()
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(url)
    if (url === SEARCH_URL) {
      return {
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => ({
          results: [
            { url: "https://a", summary: "a" },
            { url: "https://b", summary: "b" },
          ],
        }),
      }
    }
    controller.abort(new Error("mid-fetch"))
    throw controller.signal.reason
  }

  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    /mid-fetch/,
  )
  assert.equal(calls.filter((url) => url === FETCH_URL).length, 1)
})

test("native search checks for cancellation after parsing the response", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  const controller = new AbortController()
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => {
      controller.abort("after-json")
      return { results: [{ url: "https://a", summary: "a" }] }
    },
  })

  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && /after-json/.test(error.message),
  )
})

test("fetch enrichment spaces request starts to respect 5 QPS", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k", count: 2, fetch: 2 })
  const started = []
  globalThis.fetch = async (url) => {
    started.push({ url, at: Date.now() })
    if (url === SEARCH_URL) {
      return {
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => ({
          results: [
            { url: "https://a", summary: "a" },
            { url: "https://b", summary: "b" },
          ],
        }),
      }
    }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ title: "T", content: "C" }),
    }
  }

  await provider.execute({ query: "hi" }, {})
  const fetches = started.filter((call) => call.url === FETCH_URL)
  assert.equal(fetches.length, 2)
  assert.ok(fetches[1].at - fetches[0].at >= 205, "fetch starts must be ~200ms apart")
})

test("request pacing is shared by concurrent calls", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k", count: 1, fetch: 1 })
  const started = []
  globalThis.fetch = async (url) => {
    started.push({ url, at: Date.now() })
    if (url === SEARCH_URL) {
      return {
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => ({ results: [{ url: "https://a", summary: "a" }] }),
      }
    }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ title: "T", content: "C" }),
    }
  }

  await Promise.all([
    provider.execute({ query: "first" }, {}),
    provider.execute({ query: "second" }, {}),
    provider.execute({ query: "third" }, {}),
  ])

  const searchStarts = started.filter((call) => call.url === SEARCH_URL).map((call) => call.at)
  const fetchStarts = started.filter((call) => call.url === FETCH_URL).map((call) => call.at)
  assert.equal(searchStarts.length, 3)
  assert.equal(fetchStarts.length, 3)
  for (let index = 1; index < searchStarts.length; index++) {
    assert.ok(
      searchStarts[index] - searchStarts[index - 1] >= 205,
      "concurrent searches must be paced",
    )
  }
  for (let index = 1; index < fetchStarts.length; index++) {
    assert.ok(
      fetchStarts[index] - fetchStarts[index - 1] >= 205,
      "concurrent fetches must be paced",
    )
  }
})

test("setup snapshots searchApi for later calls", async () => {
  process.env.WEBSEARCH_SEARCH_API = "native"
  const provider = await registerWith({ apiKey: "k" })
  delete process.env.WEBSEARCH_SEARCH_API

  let url
  globalThis.fetch = async (target) => {
    url = target
    return { ok: true, status: 200, text: async () => "", json: async () => ({ results: [] }) }
  }
  await provider.execute({ query: "hi" }, {})
  assert.equal(url, SEARCH_URL)
})

test("Code Mode tool reports an empty native result set", async () => {
  const tools = {}
  const fake = {
    options: { searchApi: "native", apiKey: "k" },
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
    tool: {
      async transform(callback) {
        callback({
          namespace() {},
          add(tool) {
            tools[tool.name] = tool
          },
        })
      },
    },
  }
  await plugin.setup(fake)

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ results: [] }),
  })
  const result = await tools.search.execute({ query: "hi" }, {})
  assert.deepEqual(result.output, { answer: "", sources: [] })
  assert.match(result.content, /no results/)
})

test("messages mode sends nothing for an already-aborted signal", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  controller.abort(new Error("pre-abort"))
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    /pre-abort/,
  )
  assert.equal(calls, 0)
})

test("native fetch failures produce one warning without the key", async () => {
  const provider = await registerWith({
    searchApi: "native",
    apiKey: "secret-key",
    count: 3,
    fetch: 3,
  })
  const warnings = []
  const originalWarn = console.warn
  console.warn = (...args) => warnings.push(args.join(" "))
  try {
    globalThis.fetch = async (url) => {
      if (url === SEARCH_URL) {
        return {
          ok: true,
          status: 200,
          text: async () => "",
          json: async () => ({
            results: [
              { url: "https://a", summary: "a" },
              { url: "https://b", summary: "b" },
              { url: "https://c", summary: "c" },
            ],
          }),
        }
      }
      return { ok: false, status: 404, text: async () => "nope", json: async () => ({}) }
    }
    await provider.execute({ query: "hi" }, {})
  } finally {
    console.warn = originalWarn
  }
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /3 of 3/)
  assert.doesNotMatch(warnings[0], /secret-key/)
})

test("aborting during the fetch pacing delay stops the run", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k", count: 3, fetch: 3 })
  const controller = new AbortController()
  const warnings = []
  const originalWarn = console.warn
  console.warn = (...args) => warnings.push(args.join(" "))
  let fetchCalls = 0
  let firstFetchAt = 0
  globalThis.fetch = async (url) => {
    if (url === SEARCH_URL) {
      return {
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => ({
          results: [
            { url: "https://a", summary: "a" },
            { url: "https://b", summary: "b" },
            { url: "https://c", summary: "c" },
          ],
        }),
      }
    }
    fetchCalls++
    if (fetchCalls === 1) {
      firstFetchAt = Date.now()
      setTimeout(() => controller.abort(new Error("gap-abort")), 50)
    }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ title: "T", content: "C" }),
    }
  }

  try {
    await assert.rejects(
      () => provider.execute({ query: "hi" }, { signal: controller.signal }),
      /gap-abort/,
    )
  } finally {
    console.warn = originalWarn
  }
  assert.equal(fetchCalls, 1)
  // fetchCalls === 1 already proves the next paced slot never fired. Keep a
  // generous wall-clock bound so CI event-loop stalls do not fail the run.
  assert.ok(Date.now() - firstFetchAt < 1000, "abort must not wait for the next paced fetch slot")
  assert.equal(warnings.length, 0, "an aborted run must not warn about fetch failures")
})

test("aborting on the last fetch rejects instead of succeeding", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k", count: 1, fetch: 1 })
  const controller = new AbortController()
  globalThis.fetch = async (url) => {
    if (url === SEARCH_URL) {
      return {
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => ({ results: [{ url: "https://a", summary: "a" }] }),
      }
    }
    controller.abort(new Error("last-fetch"))
    throw controller.signal.reason
  }

  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    /last-fetch/,
  )
})

test("mapNativeResults drops non-http and credential URLs", () => {
  assert.deepEqual(
    mapNativeResults([
      { url: "javascript:alert(1)", title: "x" },
      { url: "file:///etc/passwd" },
      { url: "https://user:pass@host/x" },
      { url: "relative/path" },
      { url: `https://long.example/${"a".repeat(8200)}` },
      { url: "https://ok.example/x", title: "OK", summary: "sum" },
    ]),
    [{ url: "https://ok.example/x", title: "OK", content: "sum" }],
  )
})

test("messages sources drop non-http URLs", () => {
  const { sources } = extractAnswerAndSources({
    content: [
      {
        type: "text",
        text: "answer",
        citations: [
          { url: "javascript:alert(1)", cited_text: "x" },
          { url: "https://ok.example/x", cited_text: "snippet" },
        ],
      },
      {
        type: "web_search_tool_result",
        content: [
          { type: "web_search_result", url: "file:///etc/passwd", title: "F" },
          { type: "web_search_result", url: "https://ok.example/x", title: "OK" },
        ],
      },
    ],
  })
  assert.deepEqual(sources, [{ url: "https://ok.example/x", title: "OK", content: "snippet" }])
  assert.deepEqual(
    extractAnswerAndSources({
      content: [
        {
          type: "web_search_tool_result",
          content: [{ type: "web_search_result", url: " https://ok.example/x ", title: "X" }],
        },
      ],
    }).sources,
    [{ url: "https://ok.example/x", title: "X" }],
  )
})

test("pre-abort wins before the credential lookup", async () => {
  let activeCalls = 0
  let resolveCalls = 0
  let captured
  const controller = new AbortController()
  controller.abort(new Error("pre-credential"))

  await plugin.setup({
    options: { searchApi: "native" },
    integration: {
      connection: {
        async active() {
          activeCalls++
          return {}
        },
        async resolve() {
          resolveCalls++
          return { key: "k" }
        },
      },
    },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  })

  await assert.rejects(
    () => captured.execute({ query: "hi" }, { signal: controller.signal }),
    /pre-credential/,
  )
  assert.equal(activeCalls, 0)
  assert.equal(resolveCalls, 0)
})

test("aborting a queued caller rejects without waiting for its slot", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k", count: 1 })
  const controller = new AbortController()
  const bodies = []
  globalThis.fetch = async (url, init) => {
    if (url === SEARCH_URL) {
      bodies.push(JSON.parse(init.body).query)
      return { ok: true, status: 200, text: async () => "", json: async () => ({ results: [] }) }
    }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ title: "T", content: "C" }),
    }
  }

  const first = provider.execute({ query: "first" }, {})
  const second = provider.execute({ query: "second" }, {})
  const third = provider.execute({ query: "third" }, {})
  const queued = provider.execute({ query: "queued" }, { signal: controller.signal })
  let abortAt = 0
  setTimeout(() => {
    abortAt = Date.now()
    controller.abort(new Error("queued-abort"))
  }, 30)

  await assert.rejects(() => queued, /queued-abort/)
  assert.ok(Date.now() - abortAt < 100, "queued abort must not wait for its slot")
  await Promise.all([first, second, third])
  await new Promise((resolve) => setTimeout(resolve, 320))
  assert.deepEqual(bodies, ["first", "second", "third"])

  // The chain must stay alive after a queued cancellation.
  await provider.execute({ query: "after" }, {})
  assert.deepEqual(bodies, ["first", "second", "third", "after"])
})

test("native search rejects an oversized query", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  const huge = "a".repeat(10_000_000)
  const whitespace = " ".repeat(10_000_000)
  const started = Date.now()
  await assert.rejects(() => provider.execute({ query: huge }, {}), /too long/)
  await assert.rejects(() => provider.execute({ query: whitespace }, {}), /too long/)
  assert.ok(Date.now() - started < 100)
  assert.equal(calls, 0)
})

test("exporters drop non-http source URLs", () => {
  const sources = [{ url: "javascript:alert(1)" }, { url: "https://ok.example/x", title: "OK" }]
  assert.deepEqual(
    toResults("", sources).map((result) => result.url),
    ["https://ok.example/x"],
  )
  assert.doesNotMatch(toContent("", sources), /javascript/)
  assert.deepEqual(toSourceObjects(sources), [
    { url: "https://ok.example/x", title: "OK", content: "" },
  ])
})

test("URL validation rejects control characters and backslashes", () => {
  assert.deepEqual(
    mapNativeResults([
      { url: "https://ok.example/a\njavascript:alert(1)", title: "x" },
      { url: "https://ok.example/a\u2028b", title: "y" },
      { url: "https:\\ok.example\\a", title: "z" },
      { url: "https://ok.example/a\u0085b", title: "nel" },
      { url: "https://ok.example/a\u200bb", title: "zw" },
      { url: "https://ok.example/a\u2060b", title: "wj" },
      { url: "https://ok.example/a\u00adb", title: "shy" },
      { url: "https://ok.example/a\uFE0Fb", title: "vs16" },
      { url: "https://ok.example/a\u{E0100}b", title: "vs-supp" },
      { url: "https://ok.example/a\u180Bb", title: "fvs" },
      { url: "https://ok.example/a\u034Fb", title: "cgj" },
      { url: "https:///x", title: "empty-authority" },
      { url: "https:/example.com/a", title: "single-slash" },
      { url: "https://ok.example/ok", title: "OK" },
    ]),
    [{ url: "https://ok.example/ok", title: "OK", content: "" }],
  )
})

test("resolveApiKey honours an already-aborted signal", async () => {
  const controller = new AbortController()
  controller.abort(new Error("pre-key"))
  let active = 0
  await assert.rejects(
    () =>
      resolveApiKey(
        {
          integration: {
            connection: {
              async active() {
                active++
                return {}
              },
              async resolve() {
                return { key: "k" }
              },
            },
          },
        },
        {},
        controller.signal,
      ),
    /pre-key/,
  )
  assert.equal(active, 0)
})

test("pre-abort skips the lazy model lookup", async () => {
  let modelCalls = 0
  let captured
  await plugin.setup({
    options: { provider: "anthropic", apiKey: "k" },
    model: {
      async default() {
        modelCalls++
        await new Promise((resolve) => setTimeout(resolve, 200))
        return { providerID: "other", modelID: "x" }
      },
    },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  })
  const afterSetup = modelCalls
  const controller = new AbortController()
  controller.abort(new Error("pre-model"))
  const started = Date.now()
  await assert.rejects(
    () => captured.execute({ query: "hi" }, { signal: controller.signal }),
    /pre-model/,
  )
  assert.ok(Date.now() - started < 50)
  assert.equal(modelCalls, afterSetup)
})

test("native search rejects a 200 response without a results array", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ error: { message: "bad endpoint" } }),
  })
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /bad endpoint/)
})

test("messages rejects a 200 response without content", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ type: "error", error: { message: "Overloaded" } }),
  })
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /Overloaded/)

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ content: [] }),
  })
  const results = await provider.execute({ query: "hi" }, {})
  assert.equal(results[0].content, "The search returned no results.")
})

test("tool pre-abort skips the lazy model lookup", async () => {
  let modelCalls = 0
  const tools = {}
  await plugin.setup({
    options: { provider: "anthropic", apiKey: "k" },
    model: {
      async default() {
        modelCalls++
        await new Promise((resolve) => setTimeout(resolve, 200))
        return { providerID: "other", modelID: "x" }
      },
    },
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
    tool: {
      async transform(callback) {
        callback({
          namespace() {},
          add(tool) {
            tools[tool.name] = tool
          },
        })
      },
    },
  })
  const afterSetup = modelCalls
  const controller = new AbortController()
  controller.abort(new Error("pre-tool-model"))
  const started = Date.now()
  await assert.rejects(
    () => tools.search.execute({ query: "hi" }, { signal: controller.signal }),
    /pre-tool-model/,
  )
  assert.ok(Date.now() - started < 50)
  assert.equal(modelCalls, afterSetup)
})

test("messages rejects a query above the backend cap", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  let calls = 0
  const ok = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ content: [] }),
  })
  globalThis.fetch = async () => {
    calls++
    return ok()
  }
  await assert.rejects(() => provider.execute({ query: "a".repeat(8193) }, {}), /at most 8192/)
  assert.equal(calls, 0)
  await assert.rejects(() => provider.execute({ query: "😀".repeat(8193) }, {}), /at most 8192/)
  await assert.rejects(() => provider.execute({ query: "a".repeat(1_000_001) }, {}), /too long/)
  assert.equal(calls, 0)

  globalThis.fetch = ok
  await provider.execute({ query: "a".repeat(8192) }, {})
  await provider.execute({ query: `${" ".repeat(8193)}hi` }, {})
  await provider.execute({ query: "😀".repeat(4097) }, {})
})

test("messages does not return results aborted during response parsing", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => {
      controller.abort("abort-after-body")
      return { content: [{ type: "text", text: "answer" }] }
    },
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && /abort-after-body/.test(error.message),
  )
})

test("a timed-out model lookup does not block and recovers in the background", async () => {
  let captured
  await plugin.setup({
    options: { provider: "deepseek", searchApi: "messages", apiKey: "k" },
    model: {
      async default() {
        await new Promise((resolve) => setTimeout(resolve, 2500))
        return { providerID: "deepseek", modelID: "recovered" }
      },
    },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  })
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return { ok: true, status: 200, text: async () => "", json: async () => ({ content: [] }) }
  }
  const started = Date.now()
  await captured.execute({ query: "first" }, {})
  assert.ok(Date.now() - started < 500)
  assert.equal(body.model, "deepseek-v4-flash")

  await new Promise((resolve) => setTimeout(resolve, 2800))
  await captured.execute({ query: "second" }, {})
  assert.equal(body.model, "recovered")
})

test("native options fall back to environment variables", async () => {
  process.env.WEBSEARCH_COUNT = "7"
  process.env.WEBSEARCH_NEED_CONTENT = "true"
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return { ok: true, status: 200, text: async () => "", json: async () => ({ results: [] }) }
  }
  await provider.execute({ query: "hi" }, {})
  assert.deepEqual(body, { query: "hi", count: 7, need_content: true })
})

test("API error messages are truncated to 300 characters", async () => {
  const long = "E".repeat(1000)
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => long,
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) => error instanceof Error && error.message.length <= 330,
  )

  const nativeProvider = await registerWith({ searchApi: "native", apiKey: "k" })
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ error: { message: long } }),
  })
  await assert.rejects(
    () => nativeProvider.execute({ query: "hi" }, {}),
    (error) => error instanceof Error && error.message.length <= 330,
  )
})

test("configuration errors do not echo provider values", async () => {
  const secret = `sk-live-${"S".repeat(200)}`
  assert.throws(
    () => resolveEndpoint({ provider: secret }),
    (error) => error instanceof Error && !error.message.includes(secret),
  )
  let captured
  await plugin.setup({
    options: { provider: secret, baseUrl: "https://h/v1/messages" },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  })
  await assert.rejects(
    () => captured.execute({ query: "hi" }, {}),
    (error) => error instanceof Error && !error.message.includes(secret),
  )
})

test("messages surfaces a web search tool error", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const cases = [
    [
      {
        type: "web_search_tool_result",
        content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" },
      },
      /max_uses_exceeded/,
    ],
    [
      { type: "web_search_tool_result", content: { type: "web_search_tool_result_error" } },
      /web_search_tool_result_error/,
    ],
    [
      {
        type: "web_search_tool_result",
        content: { type: "web_search_tool_result_error", error_code: "   " },
      },
      /web_search_tool_result_error/,
    ],
    [
      {
        type: "web_search_tool_result",
        content: [{ type: "web_search_tool_result_error", error_code: "unavailable" }],
      },
      /unavailable/,
    ],
    [
      { type: "web_search_tool_result", content: [{ type: "web_search_tool_result_error" }] },
      /web_search_tool_result_error/,
    ],
  ]
  for (const [block, expected] of cases) {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ content: [block] }),
    })
    await assert.rejects(
      () => provider.execute({ query: "hi" }, {}),
      (error) => error instanceof Error && expected.test(error.message),
    )
  }

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_search_tool_result",
          content: { type: "web_search_tool_result_error", error_code: "E".repeat(1000) },
        },
      ],
    }),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) => error instanceof Error && error.message.length <= 330,
  )
})

test("tool schema describes the backend query limit", async () => {
  const tools = {}
  const fake = (options) => ({
    options,
    websearch: {
      async transform(callback) {
        callback({ add() {}, default: { set() {} } })
      },
    },
    tool: {
      async transform(callback) {
        callback({
          namespace() {},
          add(tool) {
            tools[tool.name] = tool
          },
        })
      },
    },
  })
  const reset = () => {
    for (const key of Object.keys(tools)) delete tools[key]
  }

  reset()
  await plugin.setup(fake({ searchApi: "native", apiKey: "k" }))
  assert.equal("maxLength" in tools.search.input.properties.query, false)
  assert.match(tools.search.input.properties.query.description, /128/)
  assert.match(tools.search.input.properties.query.description, /after trimming/)
  assert.equal("maxLength" in tools.deep_search.input.properties.query, false)
  assert.match(tools.deep_search.input.properties.query.description, /8192/)
  assert.match(tools.deep_search.input.properties.query.description, /after trimming/)

  reset()
  await plugin.setup(fake({ searchApi: "messages", apiKey: "k" }))
  assert.equal("maxLength" in tools.search.input.properties.query, false)
  assert.match(tools.search.input.properties.query.description, /8192/)
  assert.match(tools.search.input.properties.query.description, /after trimming/)
  assert.equal("maxLength" in tools.deep_search.input.properties.query, false)
  assert.match(tools.deep_search.input.properties.query.description, /8192/)

  reset()
  await plugin.setup(fake({ apiKey: "k" }))
  assert.equal("maxLength" in tools.search.input.properties.query, false)
  assert.match(tools.search.input.properties.query.description, /128/)

  reset()
  await plugin.setup(fake({ searchApi: "deep", apiKey: "k" }))
  assert.equal("maxLength" in tools.search.input.properties.query, false)
  assert.match(tools.search.input.properties.query.description, /8192/)
  assert.equal(tools.deep_search, undefined)
})

test("unknown provider gets a neutral display name", async () => {
  let captured
  await plugin.setup({
    options: { provider: "custom-x", baseUrl: "https://h/v1/messages", apiKey: "k" },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  })
  assert.equal(captured.name, "Web Search")
  assert.doesNotMatch(captured.name, /custom-x/)
})

test("plain AbortError-like objects are wrapped", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  const controller = new AbortController()
  controller.abort({ name: "AbortError", message: "spoofed" })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) =>
      error instanceof Error && !(error instanceof DOMException) && /aborted/.test(error.message),
  )
})

test("non-2xx bodies are sanitized", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => "denied\u0000\u001b[31mred\u0007\u202e\u2028\u200b\u2060text",
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) =>
      error instanceof Error &&
      !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e]/.test(error.message),
  )
})

test("fetch abort reasons are normalized mid-flight", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  const controller = new AbortController()
  globalThis.fetch = async () => {
    controller.abort("raw-fetch")
    throw controller.signal.reason
  }
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: controller.signal }),
    (error) => error instanceof Error && /raw-fetch/.test(error.message),
  )
})

test("native non-2xx bodies are sanitized", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    text: async () => "denied\u0000\u001b[31mred\u0007\u202e\u2028\u200b\u2060text",
    json: async () => ({}),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) =>
      error instanceof Error &&
      !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u200b\u2060]/.test(error.message),
  )
})

test("200 error messages are sanitized on both backends", async () => {
  const messages = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ error: { message: "bad\u001b[31mred\u202e\u200b\u2060" } }),
  })
  await assert.rejects(
    () => messages.execute({ query: "hi" }, {}),
    (error) => error instanceof Error && !/[\u001b\u202e\u200b\u2060]/.test(error.message),
  )

  const native = await registerWith({ searchApi: "native", apiKey: "k" })
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ error: { message: "bad\u001b[31mred\u202e\u200b\u2060" } }),
  })
  await assert.rejects(
    () => native.execute({ query: "hi" }, {}),
    (error) => error instanceof Error && !/[\u001b\u202e\u200b\u2060]/.test(error.message),
  )
})

test("tool error codes are truncated by code points and well-formed", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  for (const code of ["𝕏".repeat(500), `${"a".repeat(299)}\uD800b`]) {
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({
        content: [
          {
            type: "web_search_tool_result",
            content: { type: "web_search_tool_result_error", error_code: code },
          },
        ],
      }),
    })
    await assert.rejects(
      () => provider.execute({ query: "hi" }, {}),
      (error) =>
        error instanceof Error &&
        Array.from(error.message).length <= 330 &&
        error.message.isWellFormed(),
    )
  }
})

test("abort wins when the transport ignores the signal", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  globalThis.fetch = () => new Promise(() => {})
  const started = Date.now()
  const call = provider.execute({ query: "hi" }, { signal: controller.signal })
  setTimeout(() => controller.abort(new Error("transport-abort")), 10)
  await assert.rejects(() => call, /transport-abort/)
  assert.ok(Date.now() - started < 200)
})

test("large error bodies are streamed and capped", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => new Response("E".repeat(100_000), { status: 500 })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) => error instanceof Error && error.message.length <= 330 && /E{10}/.test(error.message),
  )
})

test("success bodies with a stream are parsed", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => new Response(JSON.stringify({ content: [] }), { status: 200 })
  const results = await provider.execute({ query: "hi" }, {})
  assert.equal(results[0].content, "The search returned no results.")
})

test("abort during a response stream rejects", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const controller = new AbortController()
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("{"))
    },
    pull() {
      return new Promise(() => {})
    },
  })
  globalThis.fetch = async () => new Response(stream, { status: 200 })
  const call = provider.execute({ query: "hi" }, { signal: controller.signal })
  setTimeout(() => controller.abort(new Error("stream-abort")), 10)
  await assert.rejects(() => call, /stream-abort/)
})

test("error messages are extracted from large JSON bodies", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const body = JSON.stringify({ pad: "x".repeat(10_000), error: { message: "TARGET" } })
  globalThis.fetch = async () => new Response(body, { status: 500 })
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /TARGET/)
})

test("tool error codes are exactly 300 code points", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_search_tool_result",
          content: { type: "web_search_tool_result_error", error_code: "𝕏".repeat(500) },
        },
      ],
    }),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) => {
      if (!(error instanceof Error)) return false
      const code = error.message.replace("Web search error: ", "")
      return Array.from(code).length === 300 && error.message.isWellFormed()
    },
  )
})

test("tool registration failure is logged and setup still succeeds", async () => {
  let captured
  const warnings = []
  const original = console.warn
  console.warn = (...args) => warnings.push(args.join(" "))
  try {
    await plugin.setup({
      websearch: {
        async transform(callback) {
          callback({
            add(provider) {
              captured = provider
            },
            default: { set() {} },
          })
        },
      },
      tool: {
        async transform() {
          throw new Error("tool-domain-boom")
        },
      },
    })
  } finally {
    console.warn = original
  }
  assert.ok(captured)
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /tool-domain-boom/)
})

test("native abort wins when the transport ignores the signal", async () => {
  const provider = await registerWith({ searchApi: "native", apiKey: "k" })
  await new Promise((resolve) => setTimeout(resolve, 250))
  const controller = new AbortController()
  globalThis.fetch = () => new Promise(() => {})
  const started = Date.now()
  const call = provider.execute({ query: "hi" }, { signal: controller.signal })
  setTimeout(() => controller.abort(new Error("native-transport-abort")), 10)
  await assert.rejects(() => call, /native-transport-abort/)
  assert.ok(Date.now() - started < 300)
})

test("a single oversized chunk keeps its prefix", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`PREFIX-${"E".repeat(100_000)}`))
      controller.close()
    },
  })
  globalThis.fetch = async () => new Response(stream, { status: 500 })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) => error instanceof Error && /PREFIX-/.test(error.message),
  )
})

test("error body reads stop at the cap", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  let pulls = 0
  const stream = new ReadableStream({
    pull(controller) {
      pulls++
      if (pulls > 100) {
        controller.close()
        return
      }
      controller.enqueue(new TextEncoder().encode("E".repeat(1024)))
    },
  })
  globalThis.fetch = async () => new Response(stream, { status: 500 })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) => error instanceof Error,
  )
  assert.ok(pulls >= 64 && pulls <= 66, `pulls=${pulls}`)
})

test("a non-resolving cancel does not hang the call", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(`PREFIX-${"E".repeat(100_000)}`))
    },
    cancel() {
      return new Promise(() => {})
    },
  })
  globalThis.fetch = async () => new Response(stream, { status: 500 })
  const started = Date.now()
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /PREFIX-/)
  assert.ok(Date.now() - started < 500)
})

test("error sanitizer preserves ZWJ/tag emoji but strips other format chars", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  const code = "A\u200D\u{E0061}\u200B\u2060\u202EB"
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_search_tool_result",
          content: { type: "web_search_tool_result_error", error_code: code },
        },
      ],
    }),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) => {
      if (!(error instanceof Error)) return false
      return (
        error.message.includes("\u200D") &&
        error.message.includes("\u{E0061}") &&
        !/[\u200B\u2060\u202E]/.test(error.message)
      )
    },
  )
})

test("invisible-only tool errors fall back to a code", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_search_tool_result",
          content: {
            type: "web_search_tool_result_error",
            error_code: "\u200D\u{E0061}\uFE0F",
          },
        },
      ],
    }),
  })
  await assert.rejects(
    () => provider.execute({ query: "hi" }, {}),
    (error) => error instanceof Error && /web_search_tool_result_error/.test(error.message),
  )
})

test("messages keeps an answer when a tool error is non-fatal", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_search_tool_result",
          content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" },
        },
        {
          type: "web_search_tool_result",
          content: [{ type: "web_search_result", url: "https://a", title: "A" }],
        },
        { type: "text", text: "ANSWER" },
      ],
    }),
  })
  const results = await provider.execute({ query: "hi" }, {})
  assert.equal(results[0].content, "ANSWER")
  assert.equal(results[1].url, "https://a")
})

test("success bodies are capped at 8 MiB", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  let pulls = 0
  const chunk = new TextEncoder().encode("x".repeat(65_536))
  const stream = new ReadableStream({
    pull(controller) {
      pulls++
      if (pulls > 200) {
        controller.close()
        return
      }
      controller.enqueue(chunk)
    },
  })
  globalThis.fetch = async () => new Response(stream, { status: 200 })
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /invalid response/)
  assert.ok(pulls >= 128 && pulls <= 130, `pulls=${pulls}`)
})

test("messages rejects a fatal tool error without valid sources", async () => {
  const provider = await register()
  process.env.DEEPSEEK_API_KEY = "test-key"
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_search_tool_result",
          content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" },
        },
        {
          type: "web_search_tool_result",
          content: [{ type: "web_search_result", url: "https://", title: "bad" }],
        },
      ],
    }),
  })
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /max_uses_exceeded/)
})

test("a slow model is awaited on the first search without a preset", async () => {
  let captured
  await plugin.setup({
    options: { provider: "anthropic", apiKey: "k" },
    model: {
      async default() {
        await new Promise((resolve) => setTimeout(resolve, 2500))
        return { providerID: "anthropic", modelID: "claude-warm" }
      },
    },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  })
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return { ok: true, status: 200, text: async () => "", json: async () => ({ content: [] }) }
  }
  await captured.execute({ query: "hi" }, {})
  assert.equal(body.model, "claude-warm")
})

test("a late model lookup is picked up after the refresh window", async () => {
  let calls = 0
  let captured
  await plugin.setup({
    options: { provider: "deepseek", searchApi: "messages", apiKey: "k" },
    model: {
      async default() {
        calls++
        await new Promise((resolve) => setTimeout(resolve, 8000))
        return { providerID: "deepseek", modelID: "late" }
      },
    },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  })
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return { ok: true, status: 200, text: async () => "", json: async () => ({ content: [] }) }
  }
  await captured.execute({ query: "first" }, {})
  await new Promise((resolve) => setTimeout(resolve, 5200))
  await captured.execute({ query: "second" }, {})
  await new Promise((resolve) => setTimeout(resolve, 1000))
  await captured.execute({ query: "third" }, {})
  assert.equal(body.model, "late")
  assert.equal(calls, 1)
})

test("resolveSearchApi accepts deep from options and env", () => {
  assert.equal(resolveSearchApi({ searchApi: "deep" }), "deep")
  assert.equal(resolveSearchApi({ searchApi: " DEEP " }), "deep")
  process.env.WEBSEARCH_SEARCH_API = "deep"
  assert.equal(resolveSearchApi({}), "deep")
  delete process.env.WEBSEARCH_SEARCH_API
  assert.throws(
    () => resolveSearchApi({ searchApi: "thinking" }),
    /Invalid searchApi: expected "messages", "native", "deep", or "responses"/,
  )
  assert.throws(
    () => resolveSearchApi({ searchApi: 5 }),
    /Invalid searchApi: expected "messages", "native", "deep", or "responses"/,
  )
})

test("supportsDeepSearch requires a DeepSeek-compatible explicit endpoint", () => {
  assert.equal(supportsDeepSearch(), true)
  assert.equal(supportsDeepSearch({ provider: "deepseek" }), true)
  assert.equal(supportsDeepSearch({ provider: "anthropic" }), false)
  assert.equal(
    supportsDeepSearch({ provider: "anthropic", baseUrl: "https://proxy.example/v1/messages" }),
    true,
  )
  assert.equal(
    supportsDeepSearch({ provider: "anthropic", deepBaseUrl: "https://proxy.example/v1/messages" }),
    true,
  )
  assert.equal(
    supportsDeepSearch({ provider: "anthropic", baseUrl: "https://api.anthropic.com/v1/messages" }),
    false,
  )
  assert.equal(
    supportsDeepSearch({ provider: "openai", baseUrl: "https://api.openai.com/v1/messages" }),
    false,
  )
  assert.equal(
    supportsDeepSearch({
      provider: "deepseek",
      deepBaseUrl: "https://api.anthropic.com/v1/messages",
    }),
    false,
  )
  assert.equal(
    supportsDeepSearch({
      provider: "deepseek",
      deepBaseUrl: "https://API.ANTHROPIC.COM.:443/v1/messages",
    }),
    false,
  )
  assert.equal(
    supportsDeepSearch({ provider: "openai", baseUrl: "https://API.OPENAI.COM.:443/v1/messages" }),
    false,
  )
  assert.equal(supportsDeepSearch({ provider: "deepseek", deepBaseUrl: "not a url" }), false)
  assert.equal(supportsDeepSearch({ deepBaseUrl: "https://proxy.example" }), false)

  // A native proxy does not opt deep into the DeepSeek default endpoint.
  assert.equal(
    supportsDeepSearch({ provider: "deepseek", searchBaseUrl: "https://native-proxy.example" }),
    false,
  )
  process.env.WEBSEARCH_SEARCH_BASE_URL = "https://env-native-proxy.example"
  assert.equal(supportsDeepSearch({ provider: "deepseek" }), false)
  delete process.env.WEBSEARCH_SEARCH_BASE_URL

  // An explicit deep/base endpoint still enables deep alongside native proxying.
  assert.equal(
    supportsDeepSearch({
      provider: "deepseek",
      searchBaseUrl: "https://native-proxy.example",
      baseUrl: "https://deep-proxy.example/v1/messages",
    }),
    true,
  )
  assert.equal(
    supportsDeepSearch({
      provider: "deepseek",
      searchBaseUrl: "https://native-proxy.example",
      deepBaseUrl: "https://deep-proxy.example/v1/messages",
    }),
    true,
  )

  process.env.WEBSEARCH_DEEP_BASE_URL = "https://env-deep.example/v1/messages"
  assert.equal(supportsDeepSearch({ provider: "anthropic" }), true)
  delete process.env.WEBSEARCH_DEEP_BASE_URL
})

test("resolveDeepEndpoint picks deepBaseUrl, baseUrl, then the DeepSeek preset", () => {
  assert.equal(resolveDeepEndpoint(), API_URL)
  assert.equal(
    resolveDeepEndpoint({
      provider: "deepseek",
      deepBaseUrl: "https:deep.example/v1/messages",
    }),
    "https://deep.example/v1/messages",
  )
  assert.equal(
    resolveDeepEndpoint({
      provider: "deepseek",
      deepBaseUrl: "https://deep.example/v1/messages",
      baseUrl: "https://base.example/v1/messages",
    }),
    "https://deep.example/v1/messages",
  )
  assert.equal(
    resolveDeepEndpoint({
      provider: "anthropic",
      baseUrl: "https://proxy.example/v1/messages",
    }),
    "https://proxy.example/v1/messages",
  )
  assert.throws(
    () =>
      resolveDeepEndpoint({
        provider: "deepseek",
        searchBaseUrl: "https://native-proxy.example",
      }),
    /searchBaseUrl is native-only/,
  )
  assert.throws(
    () => resolveDeepEndpoint({ provider: "anthropic" }),
    /DeepSeek-compatible deepBaseUrl or baseUrl/,
  )
  assert.throws(
    () =>
      resolveDeepEndpoint({
        provider: "anthropic",
        baseUrl: "https://api.anthropic.com/v1/messages",
      }),
    /DeepSeek-compatible/,
  )
  assert.throws(
    () =>
      resolveDeepEndpoint({
        provider: "deepseek",
        deepBaseUrl: "https://api.openai.com/v1/messages",
      }),
    /DeepSeek-compatible/,
  )
  assert.throws(
    () =>
      resolveDeepEndpoint({
        provider: "deepseek",
        deepBaseUrl: "https://API.ANTHROPIC.COM.:443/v1/messages",
      }),
    /not api\.anthropic\.com/,
  )
  assert.throws(
    () =>
      resolveDeepEndpoint({
        provider: "deepseek",
        deepBaseUrl: "https://Api.OpenAI.com.:443/v1/messages",
      }),
    /not api\.openai\.com/,
  )
  assert.throws(
    () => resolveDeepEndpoint({ deepBaseUrl: "https://proxy.example" }),
    /full \/v1\/messages endpoint/,
  )
  assert.equal(
    resolveDeepEndpoint({ deepBaseUrl: "https://proxy.example/api/v1/messages" }),
    "https://proxy.example/api/v1/messages",
  )
  assert.equal(
    resolveDeepEndpoint({ deepBaseUrl: "https://proxy.example/v1/messages/" }),
    "https://proxy.example/v1/messages",
  )
  assert.equal(
    resolveDeepEndpoint({ deepBaseUrl: "https://proxy.example/v1/messages//" }),
    "https://proxy.example/v1/messages",
  )
  assert.throws(
    () => resolveDeepEndpoint({ deepBaseUrl: "https://proxy.example/v1/messages/extra" }),
    /full \/v1\/messages endpoint/,
  )
  assert.throws(
    () => resolveDeepEndpoint({ deepBaseUrl: "https://deep.example/v1/messages\nnext" }),
    /whitespace and control/,
  )
  process.env.WEBSEARCH_DEEP_BASE_URL = "https://env-deep.example/v1/messages"
  assert.equal(
    resolveDeepEndpoint({ provider: "anthropic" }),
    "https://env-deep.example/v1/messages",
  )
  delete process.env.WEBSEARCH_DEEP_BASE_URL
})

test("buildDeepRequestBody enables thinking and the deep web search tool", () => {
  const body = buildDeepRequestBody("hello", { model: "deepseek-flash" })
  assert.equal(body.model, "deepseek-flash")
  assert.equal(body.max_tokens, 32768)
  assert.deepEqual(body.thinking, { type: "enabled" })
  assert.deepEqual(body.tools, [{ type: "deepseek_web_search", name: "deepseek_web_search" }])
  assert.equal("max_uses" in body.tools[0], false)
  assert.deepEqual(body.tool_choice, { type: "auto" })
  assert.equal(body.system, DEEP_SYSTEM_PROMPT)
  assert.deepEqual(body.messages, [{ role: "user", content: "hello" }])
  assert.match(DEEP_SYSTEM_PROMPT, /multiple independent sources/)
  assert.match(DEEP_SYSTEM_PROMPT, /search again as needed/)
  assert.doesNotMatch(DEEP_SYSTEM_PROMPT, /Do NOT call web_search again/)

  const custom = buildDeepRequestBody("q", {
    model: "m",
    maxTokens: 1234,
    system: "custom system",
  })
  assert.equal(custom.max_tokens, 1234)
  assert.equal(custom.system, "custom system")
})

test("resolveDeepModel prefers the option, then env, then the default", () => {
  assert.equal(DEFAULT_DEEP_MODEL, "deepseek-flash")
  assert.equal(resolveDeepModel(), "deepseek-flash")
  assert.equal(resolveDeepModel({}), "deepseek-flash")
  assert.equal(resolveDeepModel({ deepModel: "  " }), "deepseek-flash")
  process.env.WEBSEARCH_DEEP_MODEL = "env-deep-model"
  assert.equal(resolveDeepModel(), "env-deep-model")
  assert.equal(resolveDeepModel({ deepModel: "option-deep-model" }), "option-deep-model")
  delete process.env.WEBSEARCH_DEEP_MODEL
})

test("extractAnswerAndSources reads deep searches, fetched pages, and citations", () => {
  const { answer, sources } = extractAnswerAndSources(
    {
      content: [
        {
          type: "web_search_tool_result",
          content: [
            {
              type: "web_search_result",
              url: "https://a.example/x",
              title: "A",
              snippet: "search snippet a",
            },
          ],
        },
        {
          type: "web_fetch_tool_result",
          content: {
            type: "web_fetch_result",
            url: "https://b.example/y",
            content: { title: "B", source: { data: "" } },
          },
        },
        {
          type: "web_fetch_tool_result",
          content: {
            type: "web_fetch_result",
            url: "https://c.example/z",
            content: { source: { data: "" } },
          },
        },
        {
          type: "text",
          text: "Deep answer",
          citations: [
            { url: "https://b.example/y", cited_text: "answer text b" },
            { url: "https://a.example/x", cited_text: "answer text a" },
            { url: "https://d.example/w", title: "D citation", cited_text: "answer text d" },
          ],
        },
        { type: "text", text: ". Done." },
      ],
    },
    { compactText: true, citationContent: false },
  )
  assert.equal(answer, "Deep answer. Done.")
  assert.deepEqual(sources, [
    { url: "https://a.example/x", title: "A", content: "search snippet a" },
    { url: "https://b.example/y", title: "B", content: "" },
    { url: "https://c.example/z", title: "https://c.example/z", content: "" },
    { url: "https://d.example/w", title: "D citation" },
  ])
})

test("extractAnswerAndSources surfaces deep fetch errors", () => {
  assert.throws(
    () =>
      extractAnswerAndSources({
        content: [
          {
            type: "web_fetch_tool_result",
            content: {
              type: "web_fetch_tool_result_error",
              error_code: "url_not_accessible",
            },
          },
        ],
      }),
    /Web search error: url_not_accessible/,
  )
  assert.throws(
    () =>
      extractAnswerAndSources({
        content: [
          {
            type: "web_fetch_tool_result_error",
            content: { error_code: "url_not_accessible" },
          },
        ],
      }),
    /Web search error: url_not_accessible/,
  )

  const { answer, sources } = extractAnswerAndSources({
    content: [
      {
        type: "web_fetch_tool_result",
        content: { type: "web_fetch_tool_result_error", error_code: "url_not_accessible" },
      },
      {
        type: "web_search_tool_result",
        content: [{ type: "web_search_result", url: "https://ok.example/x", title: "OK" }],
      },
    ],
  })
  assert.equal(answer, "")
  assert.deepEqual(sources, [{ url: "https://ok.example/x", title: "OK" }])
})

test("deep setup validates the endpoint and skips the model", async () => {
  let captured
  let modelCalls = 0
  await plugin.setup({
    options: { searchApi: "deep", apiKey: "k" },
    model: {
      async default() {
        modelCalls++
        return { providerID: "deepseek", modelID: "must-not-be-used" }
      },
    },
    websearch: {
      async transform(callback) {
        callback({
          add(p) {
            captured = p
          },
          default: { set() {} },
        })
      },
    },
  })
  assert.ok(captured)
  assert.equal(modelCalls, 0)

  let reached = false
  await assert.rejects(
    () =>
      plugin.setup({
        options: { searchApi: "deep", provider: "anthropic", apiKey: "k" },
        websearch: {
          async transform() {
            reached = true
            throw new Error("must not be reached")
          },
        },
      }),
    /Deep Thinking Search requires a DeepSeek-compatible deepBaseUrl or baseUrl/,
  )
  assert.equal(reached, false)

  await assert.rejects(
    () =>
      plugin.setup({
        options: {
          searchApi: "deep",
          provider: "anthropic",
          baseUrl: "https://api.anthropic.com/v1/messages",
          apiKey: "k",
        },
        websearch: {
          async transform() {
            reached = true
            throw new Error("must not be reached")
          },
        },
      }),
    /not api\.anthropic\.com/,
  )
  assert.equal(reached, false)

  await assert.rejects(
    () =>
      plugin.setup({
        options: {
          searchApi: "deep",
          searchBaseUrl: "https://native-proxy.example",
          apiKey: "k",
        },
        websearch: {
          async transform() {
            reached = true
            throw new Error("must not be reached")
          },
        },
      }),
    /searchBaseUrl is native-only/,
  )
  assert.equal(reached, false)

  captured = undefined
  await plugin.setup({
    options: {
      searchApi: "deep",
      provider: "anthropic",
      baseUrl: "https://proxy.example/v1/messages",
      apiKey: "k",
    },
    model: {
      async default() {
        modelCalls++
        throw new Error("must not be called")
      },
    },
    websearch: {
      async transform(callback) {
        callback({
          add(p) {
            captured = p
          },
          default: { set() {} },
        })
      },
    },
  })
  assert.ok(captured)
  assert.equal(modelCalls, 0)
})

test("deep and responses setup reject invalid deep keys", async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  for (const searchApi of ["deep", "responses"]) {
    await assert.rejects(
      () => registerWith({ searchApi, apiKey: "k", deepApiKey: "bad\nkey" }),
      /invalid characters/,
    )
    await assert.rejects(
      () => registerWith({ searchApi, apiKey: "k", deepApiKey: "bad key" }),
      /invalid characters/,
    )
  }
  process.env.WEBSEARCH_DEEP_API_KEY = "bad\nkey"
  await assert.rejects(() => registerWith({ searchApi: "deep", apiKey: "k" }), /invalid characters/)
  await assert.rejects(
    () => registerWith({ searchApi: "responses", apiKey: "k" }),
    /invalid characters/,
  )
  assert.equal(calls, 0)
})

test("malformed deepBaseUrl or baseUrl fails setup in deep-capable modes", async () => {
  let reached = false
  const fake = (options) => ({
    options,
    websearch: {
      async transform() {
        reached = true
        throw new Error("must not be reached")
      },
    },
  })
  await assert.rejects(
    () =>
      plugin.setup(
        fake({
          searchApi: "messages",
          provider: "deepseek",
          apiKey: "k",
          model: "m",
          deepBaseUrl: "not a url",
        }),
      ),
    /Invalid deepBaseUrl/,
  )
  assert.equal(reached, false)

  await assert.rejects(
    () =>
      plugin.setup(
        fake({
          searchApi: "responses",
          apiKey: "k",
          baseUrl: "https://proxy.example",
        }),
      ),
    /full \/v1\/messages endpoint/,
  )
  assert.equal(reached, false)

  const anthropic = await registerWith({
    provider: "anthropic",
    apiKey: "k",
    model: "m",
    baseUrl: "https://api.anthropic.com/v1/messages",
  })
  assert.equal(anthropic.id, "anthropic")
})

test("deep key separation is required when proxy origins differ", async () => {
  const register = async (options) => {
    let captured
    await plugin.setup({
      options,
      websearch: {
        async transform(callback) {
          callback({
            add(p) {
              captured = p
            },
            default: { set() {} },
          })
        },
      },
    })
    return captured
  }
  const base = {
    searchApi: "deep",
    searchBaseUrl: "https://native-proxy.example",
    deepBaseUrl: "https://deep-host.example/v1/messages",
    apiKey: "proxy-key",
  }

  await assert.rejects(() => register(base), /deepApiKey/)
  assert.ok(await register({ ...base, deepApiKey: "deep-key" }))

  const sameHost = {
    ...base,
    deepBaseUrl: "https://native-proxy.example/v1/messages",
  }
  assert.ok(await register(sameHost))

  assert.ok(
    await register({
      ...base,
      searchBaseUrl: "https://native-proxy.example:8443",
      deepBaseUrl: "https://native-proxy.example:8443/v1/messages",
    }),
  )
  await assert.rejects(
    () =>
      register({
        ...base,
        searchBaseUrl: "https://native-proxy.example:8443",
        deepBaseUrl: "https://native-proxy.example:9443/v1/messages",
      }),
    /deepApiKey/,
  )
  await assert.rejects(
    () =>
      register({
        ...base,
        searchBaseUrl: "https://native-proxy.example",
        deepBaseUrl: "http://native-proxy.example/v1/messages",
      }),
    /deepApiKey/,
  )

  process.env.WEBSEARCH_DEEP_API_KEY = "env-deep-key"
  assert.ok(await register(base))
  delete process.env.WEBSEARCH_DEEP_API_KEY
})

test("deep_search is omitted when proxy/deep key separation is missing", async () => {
  const base = {
    searchApi: "native",
    searchBaseUrl: "https://native-proxy.example",
    deepBaseUrl: "https://deep-host.example/v1/messages",
    apiKey: "proxy-key",
  }
  const withoutKey = await registerTools(base)
  assert.deepEqual(Object.keys(withoutKey), ["search"])

  const withKey = await registerTools({ ...base, deepApiKey: "deep-key" })
  assert.deepEqual(Object.keys(withKey).sort(), [
    "deep_search",
    "image_search",
    "read_url",
    "search",
  ])

  await assert.rejects(
    () =>
      plugin.setup({
        options: { ...base, searchApi: "deep" },
        websearch: {
          async transform() {
            throw new Error("must not be reached")
          },
        },
      }),
    /deepApiKey/,
  )
})

test("read_url and image_search enforce proxy/deep key separation", async () => {
  const ctx = { websearch: { transform() {} } }
  const base = {
    searchApi: "native",
    searchBaseUrl: "https://native-proxy.example",
    deepBaseUrl: "https://deep-host.example/v1/messages",
    apiKey: "proxy-key",
  }
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  await assert.rejects(() => readUrlPage(ctx, base, "https://example.com", "q"), /deepApiKey/)
  await assert.rejects(() => imageSearch(ctx, base, "https://example.com/i.png", "q"), /deepApiKey/)
  assert.equal(calls, 0)

  const withoutKey = await registerTools(base)
  assert.deepEqual(Object.keys(withoutKey), ["search"])
  const withKey = await registerTools({ ...base, deepApiKey: "deep-key" })
  assert.deepEqual(Object.keys(withKey).sort(), [
    "deep_search",
    "image_search",
    "read_url",
    "search",
  ])
})

test("invalid deep key characters suppress deep-key tools", async () => {
  const tools = await registerTools({
    searchApi: "native",
    apiKey: "k",
    deepApiKey: "bad\nkey",
  })
  assert.deepEqual(Object.keys(tools), ["search"])
  assert.equal(tools.deep_search, undefined)
  assert.equal(tools.read_url, undefined)
  assert.equal(tools.image_search, undefined)

  process.env.WEBSEARCH_DEEP_API_KEY = "bad\nkey"
  const fromEnv = await registerTools({ searchApi: "native", apiKey: "k" })
  assert.deepEqual(Object.keys(fromEnv), ["search"])
})

test("deep runtime enforces key separation after config changes", async () => {
  const options = {
    searchApi: "deep",
    searchBaseUrl: "https://native-proxy.example",
    deepBaseUrl: "https://native-proxy.example/v1/messages",
    apiKey: "proxy-key",
  }
  const provider = await registerWith(options)
  options.deepBaseUrl = "https://other-host.example/v1/messages"

  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /deepApiKey/)
  assert.equal(calls, 0)
})

test("a native proxy does not auto-enable deep or deep_search", async () => {
  const tools = await registerTools({
    searchApi: "native",
    searchBaseUrl: "https://native-proxy.example",
    apiKey: "proxy-key",
  })
  assert.deepEqual(Object.keys(tools), ["search"])
  assert.equal(tools.deep_search, undefined)

  let reached = false
  await assert.rejects(
    () =>
      plugin.setup({
        options: {
          searchApi: "deep",
          searchBaseUrl: "https://native-proxy.example",
          apiKey: "proxy-key",
        },
        websearch: {
          async transform() {
            reached = true
            throw new Error("must not be reached")
          },
        },
      }),
    /searchBaseUrl is native-only/,
  )
  assert.equal(reached, false)
})

test("deep execution honours deepBaseUrl and deepApiKey", async () => {
  const provider = await registerWith({
    searchApi: "deep",
    apiKey: "native-proxy-key",
    deepBaseUrl: "https:deep-proxy.example/v1/messages",
    deepApiKey: "deep-only-key",
    deepModel: "deep-custom",
  })
  let seen
  const reply = {
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ content: [{ type: "text", text: "OK" }] }),
  }
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return reply
  }

  await provider.execute({ query: "hi" }, {})
  assert.equal(seen.url, "https://deep-proxy.example/v1/messages")
  assert.equal(seen.init.headers["x-api-key"], "deep-only-key")
  assert.equal(JSON.parse(seen.init.body).model, "deep-custom")

  process.env.WEBSEARCH_DEEP_API_KEY = "env-deep-key"
  const envKeyProvider = await registerWith({ searchApi: "deep", apiKey: "native-proxy-key" })
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return reply
  }
  await envKeyProvider.execute({ query: "hi" }, {})
  assert.equal(seen.url, API_URL)
  assert.equal(seen.init.headers["x-api-key"], "env-deep-key")
  delete process.env.WEBSEARCH_DEEP_API_KEY
})

test("deep execution sends the deep body and returns answer plus sources", async () => {
  const provider = await registerWith({
    searchApi: "deep",
    apiKey: "k",
    model: "opencode-model",
    maxUses: 99,
    thinking: "disabled",
  })
  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({
        content: [
          {
            type: "web_search_tool_result",
            content: [
              {
                type: "web_search_result",
                url: "https://a.example/x",
                title: "A",
                snippet: "deep snippet a",
              },
            ],
          },
          {
            type: "web_fetch_tool_result",
            content: {
              type: "web_fetch_result",
              url: "https://b.example/y",
              content: { title: "B", source: { data: "" } },
            },
          },
          {
            type: "text",
            text: "Deep answer.",
            citations: [{ url: "https://b.example/y", cited_text: "quote b" }],
          },
        ],
      }),
    }
  }

  const results = await provider.execute({ query: "  research  " }, {})

  assert.equal(seen.url, API_URL)
  assert.equal(seen.init.redirect, "error")
  assert.equal(seen.init.headers["x-api-key"], "k")
  assert.equal(seen.init.headers["anthropic-version"], ANTHROPIC_VERSION)
  assert.deepEqual(JSON.parse(seen.init.body), {
    model: "deepseek-flash",
    max_tokens: 32768,
    system: DEEP_SYSTEM_PROMPT,
    messages: [{ role: "user", content: "research" }],
    thinking: { type: "enabled" },
    tools: [{ type: "deepseek_web_search", name: "deepseek_web_search" }],
    tool_choice: { type: "auto" },
  })

  assert.equal(results[0].content, "Deep answer.")
  assert.equal(results[0].url, "https://a.example/x")
  assert.equal(results[1].url, "https://a.example/x")
  assert.equal(results[1].content, "deep snippet a")
  assert.equal(results[2].url, "https://b.example/y")
  assert.equal(results[2].content, "")
})

test("deep execution honours deepModel and the 8192 query cap", async () => {
  const provider = await registerWith({
    searchApi: "deep",
    apiKey: "k",
    deepModel: "deep-custom",
  })
  let body
  let calls = 0
  globalThis.fetch = async (_url, init) => {
    calls++
    body = JSON.parse(init.body)
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ content: [{ type: "text", text: "OK" }] }),
    }
  }

  await assert.rejects(() => provider.execute({ query: "a".repeat(8193) }, {}), /at most 8192/)
  await assert.rejects(() => provider.execute({ query: "😀".repeat(8193) }, {}), /at most 8192/)
  assert.equal(calls, 0)

  await provider.execute({ query: "a".repeat(8192) }, {})
  assert.equal(body.model, "deep-custom")
  assert.deepEqual(body.thinking, { type: "enabled" })
  assert.equal(calls, 1)
})

test("Code Mode deep_search runs deep research in native mode", async () => {
  const tools = await registerTools({ searchApi: "native", apiKey: "k" })
  assert.deepEqual(Object.keys(tools).sort(), ["deep_search", "image_search", "read_url", "search"])
  assert.equal("maxLength" in tools.deep_search.input.properties.query, false)
  assert.match(tools.deep_search.input.properties.query.description, /8192/)
  assert.match(tools.deep_search.input.properties.query.description, /after trimming/)
  assert.equal(tools.deep_search.input.required[0], "query")
  assert.deepEqual(tools.deep_search.options, {
    namespace: "websearch",
    codemode: true,
    pinned: true,
    permission: "websearch",
  })
  assert.match(tools.deep_search.description, /Slower and more expensive/)

  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({
        content: [
          {
            type: "web_search_tool_result",
            content: [
              {
                type: "web_search_result",
                url: "https://a.example/x",
                title: "A",
                snippet: "tool snippet a",
              },
            ],
          },
          { type: "text", text: "deep tool answer" },
        ],
      }),
    }
  }

  const result = await tools.deep_search.execute({ query: "deep query" }, {})
  assert.equal(body.model, "deepseek-flash")
  assert.deepEqual(body.tools, [{ type: "deepseek_web_search", name: "deepseek_web_search" }])
  assert.deepEqual(body.thinking, { type: "enabled" })
  assert.equal(result.output.answer, "deep tool answer")
  assert.deepEqual(result.output.sources, [
    { url: "https://a.example/x", title: "A", content: "tool snippet a" },
  ])
  assert.match(result.content, /deep tool answer/)
  assert.match(result.content, /Sources:/)
})

test("Code Mode omits deep_search without a compatible endpoint", async () => {
  const tools = await registerTools({ provider: "anthropic", apiKey: "k", model: "claude" })
  assert.deepEqual(Object.keys(tools), ["search"])
  assert.equal(tools.deep_search, undefined)
  assert.equal("maxLength" in tools.search.input.properties.query, false)
  assert.match(tools.search.input.properties.query.description, /8192/)
  assert.match(tools.search.input.properties.query.description, /after trimming/)
})

test("Code Mode search is already deep when searchApi is deep", async () => {
  const tools = await registerTools({ searchApi: "deep", apiKey: "k" })
  assert.deepEqual(Object.keys(tools).sort(), ["image_search", "read_url", "search"])
  assert.equal(tools.deep_search, undefined)
  assert.match(tools.search.description, /^Deep thinking search/)
  assert.equal("maxLength" in tools.search.input.properties.query, false)
  assert.match(tools.search.input.properties.query.description, /8192/)
  assert.match(tools.search.input.properties.query.description, /after trimming/)

  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({
        content: [{ type: "text", text: "deep search tool" }],
      }),
    }
  }
  const result = await tools.search.execute({ query: "q" }, {})
  assert.deepEqual(body.tools, [{ type: "deepseek_web_search", name: "deepseek_web_search" }])
  assert.equal(body.model, "deepseek-flash")
  assert.equal(result.output.answer, "deep search tool")
  assert.deepEqual(result.output.sources, [])
})

test("native ori_question and localization are validated and options win over env", () => {
  assert.deepEqual(
    buildNativeSearchBody("q", {
      count: 3,
      needContent: false,
      oriQuestion: "original question",
      localization: "203.0.113.5",
    }),
    {
      query: "q",
      count: 3,
      need_content: false,
      ori_question: "original question",
      localization: "203.0.113.5",
    },
  )
  assert.deepEqual(buildNativeSearchBody("q", { count: 3, needContent: true }), {
    query: "q",
    count: 3,
    need_content: true,
  })

  assert.equal(resolveOriQuestion({}), undefined)
  assert.equal(resolveLocalization({}), undefined)
  assert.equal(resolveOriQuestion({ oriQuestion: "  hello  " }), "hello")
  assert.equal(
    resolveOriQuestion({ oriQuestion: "😀".repeat(MAX_ORI_QUESTION_LENGTH) }),
    "😀".repeat(MAX_ORI_QUESTION_LENGTH),
  )
  assert.throws(
    () => resolveOriQuestion({ oriQuestion: "😀".repeat(MAX_ORI_QUESTION_LENGTH + 1) }),
    /at most 128/,
  )
  assert.throws(() => resolveOriQuestion({ oriQuestion: "x".repeat(129) }), /at most 128/)

  assert.equal(resolveLocalization({ localization: "198.51.100.7" }), "198.51.100.7")
  assert.equal(resolveLocalization({ localization: "2001:db8::1" }), "2001:db8::1")
  for (const value of ["999.1.1.1", "example.com", "1.2.3", "2001:db8::zz", ""]) {
    if (value === "") {
      assert.equal(resolveLocalization({ localization: value }), undefined)
    } else {
      assert.throws(() => resolveLocalization({ localization: value }), /IPv4 or IPv6/)
    }
  }

  process.env.WEBSEARCH_ORI_QUESTION = "env question"
  process.env.WEBSEARCH_LOCALIZATION = "192.0.2.55"
  assert.equal(resolveOriQuestion({}), "env question")
  assert.equal(resolveLocalization({}), "192.0.2.55")
  assert.equal(resolveOriQuestion({ oriQuestion: "option question" }), "option question")
  assert.equal(resolveLocalization({ localization: "203.0.113.9" }), "203.0.113.9")
  assert.equal(resolveOriQuestion({ oriQuestion: "   " }), "env question")
  process.env.WEBSEARCH_ORI_QUESTION = "x".repeat(129)
  assert.throws(() => resolveOriQuestion({}), /at most 128/)
})

test("native search sends ori_question and localization from options and env", async () => {
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return { ok: true, status: 200, text: async () => "", json: async () => ({ results: [] }) }
  }

  const provider = await registerWith({
    searchApi: "native",
    apiKey: "k",
    oriQuestion: "original question",
    localization: "2001:db8::1",
  })
  await provider.execute({ query: "hi" }, {})
  assert.deepEqual(body, {
    query: "hi",
    count: 10,
    need_content: false,
    ori_question: "original question",
    localization: "2001:db8::1",
  })

  process.env.WEBSEARCH_ORI_QUESTION = "env question"
  process.env.WEBSEARCH_LOCALIZATION = "203.0.113.9"
  const fromEnv = await registerWith({ searchApi: "native", apiKey: "k" })
  await fromEnv.execute({ query: "hi" }, {})
  assert.equal(body.ori_question, "env question")
  assert.equal(body.localization, "203.0.113.9")

  const absent = await registerWith({ searchApi: "native", apiKey: "k" })
  delete process.env.WEBSEARCH_ORI_QUESTION
  delete process.env.WEBSEARCH_LOCALIZATION
  await absent.execute({ query: "hi" }, {})
  assert.equal("ori_question" in body, false)
  assert.equal("localization" in body, false)
})

test("invalid native ori_question or localization rejects before fetch", async () => {
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }

  const badQuestion = await registerWith({
    searchApi: "native",
    apiKey: "k",
    oriQuestion: "x".repeat(129),
  })
  await assert.rejects(() => badQuestion.execute({ query: "hi" }, {}), /oriQuestion/)

  const badIp = await registerWith({
    searchApi: "native",
    apiKey: "k",
    localization: "not-an-ip",
  })
  await assert.rejects(() => badIp.execute({ query: "hi" }, {}), /localization/)

  process.env.WEBSEARCH_LOCALIZATION = "300.1.1.1"
  const badEnv = await registerWith({ searchApi: "native", apiKey: "k" })
  await assert.rejects(() => badEnv.execute({ query: "hi" }, {}), /localization/)
  assert.equal(calls, 0)
})

test("mapNativeResults maps display metadata and RFC3339 dates", () => {
  const published = Date.parse("2026-06-01T00:00:00+00:00")
  assert.deepEqual(
    mapNativeResults([
      {
        url: "https://a.example/x",
        title: "A",
        snippet: "S",
        site_name: "Example News",
        site_icon: "https://cdn.example/icon.png",
        authority: 4,
        rerank_score: 2.7,
        date: "2026-06-01T00:00:00+00:00",
      },
    ]),
    [
      {
        url: "https://a.example/x",
        title: "A",
        content: "S",
        siteName: "Example News",
        siteIcon: "https://cdn.example/icon.png",
        authority: 4,
        rerankScore: 2.7,
        published,
      },
    ],
  )

  const [invalid] = mapNativeResults([
    { url: "https://b.example/x", date: "not-a-date" },
    { url: "https://c.example/x", date: 12345 },
    { url: "https://d.example/x", date: null },
  ])
  assert.equal(invalid.url, "https://b.example/x")
  assert.equal("published" in invalid, false)
  assert.deepEqual(toResults("", [invalid])[0].time, {})
  assert.deepEqual(
    toResults("", [{ url: "https://e.example/x", published: Number.NaN }])[0].time,
    {},
  )
})

test("metadata authority and rerank scores are clamped to their ranges", () => {
  assert.deepEqual(
    mapNativeResults([
      { url: "https://a", authority: 99, rerank_score: 9 },
      { url: "https://b", authority: -5, rerank_score: -2 },
      { url: "https://c", authority: "3", rerank_score: "2" },
    ]),
    [
      { url: "https://a", content: "", authority: 4, rerankScore: 3 },
      { url: "https://b", content: "", authority: -1, rerankScore: 0 },
      { url: "https://c", content: "" },
    ],
  )
  assert.deepEqual(toSourceObjects([{ url: "https://a", authority: 99 }]), [
    { url: "https://a", title: "https://a", content: "", authority: 4 },
  ])
  assert.deepEqual(toSourceObjects([{ url: "https://b", authority: -5 }]), [
    { url: "https://b", title: "https://b", content: "", authority: -1 },
  ])
})

test("toResults exposes published time only when valid and on sources", () => {
  const published = Date.parse("2026-06-01T00:00:00Z")
  const results = toResults("answer", [
    { url: "https://a", title: "A", published },
    { url: "https://b", title: "B" },
  ])
  assert.equal(results.length, 3)
  assert.deepEqual(results[0].time, {})
  assert.deepEqual(results[1].time, { published })
  assert.deepEqual(results[2].time, {})
})

test("extractAnswerAndSources maps web-search and fetch metadata", () => {
  const published = Date.parse("2026-06-01T00:00:00+00:00")
  const { sources } = extractAnswerAndSources({
    content: [
      {
        type: "web_search_tool_result",
        content: [
          {
            type: "web_search_result",
            url: "https://a.example/x",
            title: "A",
            snippet: "S",
            site_name: "Site A",
            site_icon: "https://cdn.example/a.png",
            page_age: "2026-06-01T00:00:00+00:00",
            image_url: "https://img.example/a.png",
          },
        ],
      },
      {
        type: "web_fetch_tool_result",
        content: {
          type: "web_fetch_result",
          url: "https://b.example/y",
          content: { type: "document", title: "B" },
          published_at: "2026-05-01",
        },
      },
    ],
  })
  assert.deepEqual(sources, [
    {
      url: "https://a.example/x",
      title: "A",
      content: "S",
      siteName: "Site A",
      siteIcon: "https://cdn.example/a.png",
      published,
      imageUrl: "https://img.example/a.png",
    },
    {
      url: "https://b.example/y",
      title: "B",
      content: "",
      published: Date.parse("2026-05-01"),
    },
  ])
})

test("dedupeSources merges optional metadata from duplicate URLs", () => {
  assert.deepEqual(
    dedupeSources([
      { url: "https://a" },
      {
        url: "https://a",
        siteName: "Site",
        siteIcon: "https://icon",
        authority: 2,
        rerankScore: 1.5,
        published: 123,
        imageUrl: "https://img/a.png",
      },
    ]),
    [
      {
        url: "https://a",
        siteName: "Site",
        siteIcon: "https://icon",
        authority: 2,
        rerankScore: 1.5,
        published: 123,
        imageUrl: "https://img/a.png",
      },
    ],
  )
})

test("toSourceObjects exposes optional Code Mode metadata and drops internals", () => {
  assert.deepEqual(
    toSourceObjects([
      {
        url: "https://a",
        title: "A",
        content: "C",
        siteName: "Site",
        siteIcon: "https://icon",
        authority: 3,
        rerankScore: 2,
        published: 123,
        imageUrl: "https://img/a.png",
      },
      { url: "https://b", imageUrl: "javascript:alert(1)" },
    ]),
    [
      {
        url: "https://a",
        title: "A",
        content: "C",
        siteName: "Site",
        authority: 3,
        published: 123,
        imageUrl: "https://img/a.png",
      },
      { url: "https://b", title: "https://b", content: "" },
    ],
  )
})

test("Code Mode search returns native metadata", async () => {
  const tools = await registerTools({ searchApi: "native", apiKey: "k" })
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      results: [
        {
          url: "https://a",
          title: "A",
          summary: "S",
          site_name: "Site",
          authority: 3,
          rerank_score: 2.4,
          date: "2026-06-01T00:00:00+00:00",
        },
      ],
    }),
  })
  const result = await tools.search.execute({ query: "hi" }, {})
  assert.deepEqual(result.output.sources, [
    {
      url: "https://a",
      title: "A",
      content: "S",
      siteName: "Site",
      authority: 3,
      published: Date.parse("2026-06-01T00:00:00+00:00"),
    },
  ])
})

test("buildReadUrlRequestBody uses deepseek-flash and the URL-reading tool", () => {
  const body = buildReadUrlRequestBody("https://example.com/a?b=1#c", "What is this?")
  assert.equal(body.model, "deepseek-flash")
  assert.equal(body.max_tokens, 32768)
  assert.equal(body.system, READ_URL_SYSTEM_PROMPT)
  assert.deepEqual(body.messages, [
    { role: "user", content: "What is this?\n\nhttps://example.com/a?b=1#c" },
  ])
  assert.deepEqual(body.tools, [{ type: READ_URL_TOOL_TYPE, name: READ_URL_TOOL_TYPE }])
  assert.deepEqual(body.tool_choice, { type: "auto" })
  assert.deepEqual(body.thinking, { type: "disabled" })
  assert.equal(READ_URL_TOOL_TYPE, "deepseek_read_url")
  assert.match(READ_URL_SYSTEM_PROMPT, /deepseek_read_url/)
})

test("readUrlPage extracts the answer and read-link source", async () => {
  const ctx = { websearch: { transform() {} } }
  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({
        content: [
          {
            type: "server_tool_use",
            name: "deepseek_read_url",
            input: { action: "read_link", url: "https://www.rfc-editor.org/rfc/rfc2606.html" },
            kind: "read_link",
          },
          {
            type: "web_fetch_tool_result",
            content: {
              type: "web_fetch_result",
              url: "https://www.rfc-editor.org/rfc/rfc2606.html",
              content: { type: "document", title: "RFC 2606" },
              published_at: "2026-01-01",
            },
            kind: "read_link",
            signature: "encrypted-page",
          },
          { type: "text", text: "Section 2 is about reserved TLDs." },
        ],
      }),
    }
  }

  const result = await readUrlPage(
    ctx,
    { apiKey: "k" },
    "https://www.rfc-editor.org/rfc/rfc2606.html",
    "What is section 2 about?",
  )
  assert.equal(seen.url, API_URL)
  assert.equal(seen.init.headers["x-api-key"], "k")
  assert.equal(seen.init.headers["anthropic-version"], ANTHROPIC_VERSION)
  const body = JSON.parse(seen.init.body)
  assert.equal(
    body.messages[0].content,
    "What is section 2 about?\n\nhttps://www.rfc-editor.org/rfc/rfc2606.html",
  )
  assert.deepEqual(result, {
    answer: "Section 2 is about reserved TLDs.",
    sources: [
      {
        url: "https://www.rfc-editor.org/rfc/rfc2606.html",
        title: "RFC 2606",
        content: "",
        published: Date.parse("2026-01-01"),
      },
    ],
  })
})

test("readUrlPage defaults the question and uses the deep key", async () => {
  const ctx = { websearch: { transform() {} } }
  let body
  let headers
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    headers = init.headers
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ content: [{ type: "text", text: "Summary." }] }),
    }
  }

  await readUrlPage(
    ctx,
    { apiKey: "normal-key", deepApiKey: "deep-key" },
    "https://example.com",
    "",
  )
  assert.equal(body.messages[0].content, `${READ_URL_DEFAULT_QUESTION}\n\nhttps://example.com`)
  assert.equal(body.model, "deepseek-flash")
  assert.equal(headers["x-api-key"], "deep-key")
})

test("readUrlPage validates URLs and the question length before fetch", async () => {
  const ctx = { websearch: { transform() {} } }
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }

  for (const url of [
    "ftp://example.com/x",
    "file:///etc/passwd",
    "data:text/html;base64,AAAA",
    "relative/path",
    "https://user:pass@example.com/x",
    "https://example.com/a b",
    "https://example.com/a\nb",
    "https:///example.com/x",
    "https://\\example.com/x",
    `https://example.com/${"a".repeat(MAX_RESOURCE_URL_LENGTH)}`,
  ]) {
    await assert.rejects(
      () => readUrlPage(ctx, { apiKey: "k" }, url, "q"),
      /Invalid url|at most 8192|whitespace/,
    )
  }
  await assert.rejects(
    () => readUrlPage(ctx, { apiKey: "k" }, "https://example.com", "😀".repeat(8193)),
    /at most 8192/,
  )
  assert.equal(calls, 0)
})

test("read_url and image_search reject local, private, and multicast literals", async () => {
  const ctx = { websearch: { transform() {} } }
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  const blocked = [
    "http://127.0.0.1/x",
    "http://127.1.2.3/x",
    "http://10.0.0.1/x",
    "http://172.16.0.1/x",
    "http://192.168.1.1/x",
    "http://169.254.169.254/latest/meta-data",
    "http://0.0.0.0/x",
    "http://224.0.0.1/x",
    "http://100.64.0.1/x",
    "http://198.18.0.1/x",
    "http://240.0.0.1/x",
    "http://255.255.255.255/x",
    "http://192.0.0.1/x",
    "http://192.0.2.1/x",
    "http://198.51.100.1/x",
    "http://203.0.113.1/x",
    "http://2130706433/x",
    "http://0x7f000001/x",
    "http://0177.0.0.1/x",
    "http://localhost/x",
    "http://foo.localhost/x",
    "http://ip6-localhost/x",
    "http://ip6-loopback/x",
    "http://ip6-localnet/x",
    "http://ip6-allnodes/x",
    "http://ip6-allrouters/x",
    "http://localhost.localdomain/x",
    "http://localhost4/x",
    "http://localhost6/x",
    "http://localhost4.localdomain/x",
    "http://localhost6.localdomain/x",
    "http://localhost4.localdomain4/x",
    "http://localhost6.localdomain6/x",
    "http://metadata.google.internal/x",
    "http://metadata/x",
    "http://instance-data/x",
    "http://instance-data.ec2.internal/x",
    "http://metadata.azure.internal/x",
    "http://metadata.tencentyun.com/x",
    "http://metadata.aliyun.com/x",
    "http://metadata.oraclecloud.com/x",
    "http://[::1]/x",
    "http://[::]/x",
    "http://[fc00::1]/x",
    "http://[fe80::1]/x",
    "http://[ff02::1]/x",
    "http://[2002::1]/x",
    "http://[64:ff9b::1]/x",
    "http://[64:ff9b:1::1]/x",
    "http://[2001:db8::1]/x",
    "http://[::127.0.0.1]/x",
    "http://[::7f00:1]/x",
    "http://[::ffff:127.0.0.1]/x",
    "http://[::ffff:7f00:1]/x",
    "http://[::ffff:192.168.1.1]/x",
    "http://[::ffff:c0a8:101]/x",
    "http://[::ffff:0:127.0.0.1]/x",
    "http://[::ffff:0:7f00:1]/x",
  ]
  for (const url of blocked) {
    await assert.rejects(() => readUrlPage(ctx, { apiKey: "k" }, url, "q"), /loopback, private/)
    await assert.rejects(() => imageSearch(ctx, { apiKey: "k" }, url, "q"), /loopback, private/)
  }
  assert.equal(calls, 0)

  assert.equal(parseImageUrl("https://8.8.8.8/i.png"), "https://8.8.8.8/i.png")
  assert.equal(
    parseImageUrl("https://[2001:4860:4860::8888]/i.png"),
    "https://[2001:4860:4860::8888]/i.png",
  )
})

test("read_url requires a DeepSeek-compatible endpoint and is registered independently", async () => {
  const ctx = { websearch: { transform() {} } }
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }

  await assert.rejects(
    () =>
      readUrlPage(
        ctx,
        { provider: "anthropic", apiKey: "k", model: "claude-test" },
        "https://example.com",
        "q",
      ),
    /requires a DeepSeek-compatible/,
  )
  assert.equal(calls, 0)

  const noEndpoint = await registerTools({
    provider: "anthropic",
    apiKey: "k",
    model: "claude-test",
  })
  assert.equal(noEndpoint.read_url, undefined)
  assert.equal(noEndpoint.image_search, undefined)

  const withDeep = await registerTools({
    provider: "anthropic",
    apiKey: "k",
    model: "claude-test",
    deepBaseUrl: "https://deep.example/v1/messages",
  })
  assert.ok(withDeep.read_url)
  assert.ok(withDeep.image_search)

  const responses = await registerTools({ searchApi: "responses", apiKey: "k" })
  assert.ok(responses.read_url)
  assert.ok(responses.image_search)
})

test("readUrlPage surfaces a page read error", async () => {
  const ctx = { websearch: { transform() {} } }
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_fetch_tool_result",
          content: { type: "web_fetch_tool_result_error", error_code: "url_not_accessible" },
        },
      ],
    }),
  })
  await assert.rejects(
    () => readUrlPage(ctx, { apiKey: "k" }, "https://example.com", "q"),
    /url_not_accessible/,
  )
})

test("readUrlPage honours pre-abort and mid-flight abort", async () => {
  const ctx = { websearch: { transform() {} } }
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  const pre = new AbortController()
  pre.abort(new Error("read-pre-abort"))
  await assert.rejects(
    () => readUrlPage(ctx, { apiKey: "k" }, "https://example.com", "q", pre.signal),
    /read-pre-abort/,
  )
  assert.equal(calls, 0)

  const mid = new AbortController()
  globalThis.fetch = () => new Promise(() => {})
  const call = readUrlPage(ctx, { apiKey: "k" }, "https://example.com", "q", mid.signal)
  setTimeout(() => mid.abort(new Error("read-mid-abort")), 10)
  await assert.rejects(() => call, /read-mid-abort/)
})

test("Code Mode read_url returns structured output and validates its input", async () => {
  const tools = await registerTools({ searchApi: "native", apiKey: "k" })
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_fetch_tool_result",
          content: {
            type: "web_fetch_result",
            url: "https://example.com",
            content: { type: "document", title: "Example Domain" },
          },
          kind: "read_link",
        },
        { type: "text", text: "This is the example domain." },
      ],
    }),
  })

  const result = await tools.read_url.execute({ url: "https://example.com" }, {})
  assert.equal(result.output.answer, "This is the example domain.")
  assert.deepEqual(result.output.sources, [
    { url: "https://example.com", title: "Example Domain", content: "" },
  ])
  assert.match(result.content, /This is the example domain\./)
  assert.match(result.content, /Sources:/)

  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  await assert.rejects(() => tools.read_url.execute({}, {}), /Invalid url/)
  await assert.rejects(() => tools.read_url.execute({ url: 5 }, {}), /Invalid url/)
  assert.equal(calls, 0)
})

test("buildImageSearchRequestBody uses URL and base64 image sources", () => {
  const external = buildImageSearchRequestBody("https://img.example/a.png", "What is this?")
  assert.equal(external.model, "deepseek-flash")
  assert.equal(external.max_tokens, 32768)
  assert.deepEqual(external.messages, [
    {
      role: "user",
      content: [
        { type: "text", text: "What is this?" },
        { type: "image", source: { type: "url", url: "https://img.example/a.png" } },
      ],
    },
  ])
  assert.deepEqual(external.tools, [{ type: "deepseek_web_search", name: "deepseek_web_search" }])
  assert.deepEqual(external.tool_choice, { type: "auto" })
  assert.deepEqual(external.thinking, { type: "disabled" })

  const inline = buildImageSearchRequestBody("data:image/png;base64,AAAA", "q")
  assert.deepEqual(inline.messages[0].content[1], {
    type: "image",
    source: { type: "base64", media_type: "image/png", data: "AAAA" },
  })
})

test("parseImageUrl accepts http(s) and base64 images and rejects other inputs", () => {
  assert.equal(parseImageUrl("https://img.example/a.png?x=1"), "https://img.example/a.png?x=1")
  assert.equal(parseImageUrl("data:image/jpeg;base64,AAAA"), "data:image/jpeg;base64,AAAA")
  assert.equal(parseImageUrl("data:image/jpeg;base64,AAA="), "data:image/jpeg;base64,AAA=")
  assert.equal(parseImageUrl("data:image/jpeg;base64,AA=="), "data:image/jpeg;base64,AA==")
  for (const value of [
    "",
    "file:///etc/passwd",
    "C:\\images\\a.png",
    "relative/image.png",
    "data:text/html;base64,AAAA",
    "data:image/svg+xml;base64,AAAA",
    "data:image/jpeg;base64,",
    "data:image/jpeg;base64,AA AA",
    "data:image/jpeg;base64,!!!!",
    "data:image/jpeg;base64,AAA",
    "data:image/jpeg;base64,AA=A",
    "data:image/jpeg;base64,AA-_",
    "https://user:pass@img.example/a.png",
    "https://img.example/a b.png",
    "https:///img.example/a.png",
    "https://\\img.example/a.png",
    `https://img.example/${"a".repeat(MAX_RESOURCE_URL_LENGTH)}`,
  ]) {
    assert.throws(() => parseImageUrl(value), /Invalid imageUrl/)
  }
  const maxPayload = MAX_IMAGE_DATA_URL_LENGTH - 22 - 2
  assert.equal(
    parseImageUrl(`data:image/png;base64,${"A".repeat(maxPayload)}`).length,
    MAX_IMAGE_DATA_URL_LENGTH - 2,
  )
  assert.throws(
    () => parseImageUrl(`data:image/png;base64,${"A".repeat(MAX_IMAGE_DATA_URL_LENGTH)}`),
    /at most 33554432 characters/,
  )
})

test("imageSearch maps image results, metadata, and the deep key", async () => {
  const ctx = { websearch: { transform() {} } }
  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({
        content: [
          {
            type: "web_search_tool_result",
            content: [
              {
                type: "web_search_result",
                url: "https://a.example/x",
                title: "A",
                snippet: "S",
                site_name: "Site A",
                site_icon: "https://cdn.example/a.png",
                page_age: "2026-06-01T00:00:00+00:00",
                image_url: "https://img.example/a.png",
              },
            ],
          },
          { type: "text", text: "The image matches A." },
        ],
      }),
    }
  }

  const result = await imageSearch(
    ctx,
    { apiKey: "normal-key", deepApiKey: "deep-key" },
    "https://img.example/query.png",
    "Find this image",
  )
  assert.equal(seen.url, API_URL)
  assert.equal(seen.init.headers["x-api-key"], "deep-key")
  const body = JSON.parse(seen.init.body)
  assert.equal(body.model, "deepseek-flash")
  assert.deepEqual(body.messages[0].content[0], { type: "text", text: "Find this image" })
  assert.deepEqual(body.tools, [{ type: "deepseek_web_search", name: "deepseek_web_search" }])
  assert.deepEqual(result, {
    answer: "The image matches A.",
    sources: [
      {
        url: "https://a.example/x",
        title: "A",
        content: "S",
        siteName: "Site A",
        siteIcon: "https://cdn.example/a.png",
        published: Date.parse("2026-06-01T00:00:00+00:00"),
        imageUrl: "https://img.example/a.png",
      },
    ],
  })
})

test("imageSearch uses the default query and accepts a base64 image", async () => {
  const ctx = { websearch: { transform() {} } }
  let body
  globalThis.fetch = async (_url, init) => {
    body = JSON.parse(init.body)
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ content: [{ type: "text", text: "Red." }] }),
    }
  }
  const result = await imageSearch(ctx, { apiKey: "k" }, "data:image/png;base64,AAAA", "")
  assert.equal(result.answer, "Red.")
  assert.equal(body.messages[0].content[0].text, IMAGE_SEARCH_DEFAULT_QUERY)
  assert.deepEqual(body.messages[0].content[1], {
    type: "image",
    source: { type: "base64", media_type: "image/png", data: "AAAA" },
  })
})

test("imageSearch validates input, gating, and abort", async () => {
  const ctx = { websearch: { transform() {} } }
  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  await assert.rejects(
    () => imageSearch(ctx, { apiKey: "k" }, "file:///x.png", "q"),
    /Invalid imageUrl/,
  )
  await assert.rejects(
    () => imageSearch(ctx, { apiKey: "k" }, "https://img.example/a.png", "😀".repeat(8193)),
    /at most 8192/,
  )
  await assert.rejects(
    () =>
      imageSearch(
        ctx,
        { provider: "anthropic", apiKey: "k", model: "claude-test" },
        "https://img.example/a.png",
        "q",
      ),
    /requires a DeepSeek-compatible/,
  )
  assert.equal(calls, 0)

  const pre = new AbortController()
  pre.abort(new Error("image-pre-abort"))
  await assert.rejects(
    () => imageSearch(ctx, { apiKey: "k" }, "https://img.example/a.png", "q", pre.signal),
    /image-pre-abort/,
  )
  assert.equal(calls, 0)

  const mid = new AbortController()
  globalThis.fetch = () => new Promise(() => {})
  const call = imageSearch(ctx, { apiKey: "k" }, "https://img.example/a.png", "q", mid.signal)
  setTimeout(() => mid.abort(new Error("image-mid-abort")), 10)
  await assert.rejects(() => call, /image-mid-abort/)
})

test("Code Mode image_search returns imageUrl in structured output", async () => {
  const tools = await registerTools({ searchApi: "native", apiKey: "k" })
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({
      content: [
        {
          type: "web_search_tool_result",
          content: [
            {
              type: "web_search_result",
              url: "https://a.example/x",
              title: "A",
              snippet: "S",
              image_url: "https://img.example/a.png",
            },
          ],
        },
        { type: "text", text: "Found it." },
      ],
    }),
  })

  const result = await tools.image_search.execute({ imageUrl: "https://img.example/query.png" }, {})
  assert.equal(result.output.answer, "Found it.")
  assert.deepEqual(result.output.sources, [
    {
      url: "https://a.example/x",
      title: "A",
      content: "S",
      imageUrl: "https://img.example/a.png",
    },
  ])
  assert.match(result.content, /Sources:/)
})

test("resolveResponsesModel and resolveResponsesEndpoint apply precedence and gating", () => {
  assert.equal(DEFAULT_RESPONSES_MODEL, "deepseek-v4-pro")
  assert.equal(RESPONSES_URL, "https://api.deepseek.com/responses")
  assert.equal(RESPONSES_MAX_OUTPUT_TOKENS, 32768)
  assert.equal(resolveResponsesModel({}), "deepseek-v4-pro")
  process.env.WEBSEARCH_RESPONSES_MODEL = "env-responses-model"
  assert.equal(resolveResponsesModel({}), "env-responses-model")
  assert.equal(
    resolveResponsesModel({ responsesModel: "option-responses-model" }),
    "option-responses-model",
  )
  delete process.env.WEBSEARCH_RESPONSES_MODEL

  assert.equal(resolveResponsesEndpoint({}), RESPONSES_URL)
  assert.equal(
    resolveResponsesEndpoint({ responsesBaseUrl: "https:responses.example/v1/responses/" }),
    "https://responses.example/v1/responses",
  )
  assert.equal(
    resolveResponsesEndpoint({ responsesBaseUrl: "https://responses.example/responses//" }),
    "https://responses.example/responses",
  )
  process.env.WEBSEARCH_RESPONSES_BASE_URL = "https://env.example/responses"
  assert.equal(resolveResponsesEndpoint({}), "https://env.example/responses")
  delete process.env.WEBSEARCH_RESPONSES_BASE_URL

  for (const value of [
    "https://responses.example",
    "https://responses.example/",
    "https://responses.example/v1",
    "https://responses.example/responses/extra",
  ]) {
    assert.throws(
      () => resolveResponsesEndpoint({ responsesBaseUrl: value }),
      /ending in \/responses/,
    )
  }

  assert.throws(
    () => resolveResponsesEndpoint({ provider: "anthropic" }),
    /requires the deepseek provider or the responsesBaseUrl/,
  )
  assert.throws(
    () =>
      resolveResponsesEndpoint({
        provider: "deepseek",
        responsesBaseUrl: "https://api.anthropic.com/v1/responses",
      }),
    /cannot use api\.anthropic\.com/,
  )
  assert.throws(
    () => resolveResponsesEndpoint({ responsesBaseUrl: "ftp://x/responses" }),
    /Invalid responsesBaseUrl/,
  )
  assert.throws(
    () => resolveResponsesEndpoint({ responsesBaseUrl: "https://x/responses?q=1" }),
    /query and fragment/,
  )

  assert.equal(supportsResponses({}), true)
  assert.equal(supportsResponses({ provider: "anthropic" }), false)
  assert.equal(
    supportsResponses({ provider: "anthropic", responsesBaseUrl: "https://x/responses" }),
    true,
  )
})

test("buildResponsesRequestBody sends the v4-pro web_search request", () => {
  assert.deepEqual(buildResponsesRequestBody("query", { model: "deepseek-v4-pro" }), {
    model: "deepseek-v4-pro",
    max_output_tokens: 32768,
    input: "query",
    tools: [{ type: "web_search" }],
    reasoning: { effort: "none" },
  })
  assert.equal(
    buildResponsesRequestBody("q", { model: "m", maxOutputTokens: 1234 }).max_output_tokens,
    1234,
  )
})

test("extractResponsesAnswerAndSources reads sources, open pages, and annotations", () => {
  const published = Date.parse("2026-06-01T00:00:00+00:00")
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "web_search_call",
        status: "completed",
        action: {
          type: "search",
          sources: [
            {
              type: "url",
              url: "https://a.example/x",
              title: "A",
              snippet: "S",
              site_name: "Site A",
              site_icon: "https://cdn.example/a.png",
              published_at: "2026-06-01T00:00:00+00:00",
            },
          ],
        },
      },
      {
        type: "web_search_call",
        status: "completed",
        action: {
          type: "open_page",
          url: "https://b.example/y#ws_call_id=call_1",
          page: {
            url: "https://b.example/y#ws_call_id=call_1",
            title: "B",
            published_at: "2026-05-01",
          },
        },
      },
      {
        type: "message",
        phase: "commentary",
        content: [{ type: "output_text", text: "Let me search." }],
      },
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text: "The answer.",
            annotations: [
              { type: "url_citation", url: "https://c.example/z", title: "C" },
              {
                type: "url_citation",
                url_citation: { url: "https://d.example/w", title: "D" },
              },
            ],
          },
        ],
      },
    ],
  })
  assert.equal(result.answer, "The answer.")
  assert.deepEqual(result.sources, [
    {
      url: "https://a.example/x",
      title: "A",
      content: "S",
      siteName: "Site A",
      siteIcon: "https://cdn.example/a.png",
      published,
    },
    { url: "https://b.example/y", title: "B", published: Date.parse("2026-05-01") },
    { url: "https://c.example/z", title: "C" },
    { url: "https://d.example/w", title: "D" },
  ])
})

test("extractResponsesAnswerAndSources falls back to links in the answer", () => {
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text: "See [Official site](https://python.org/), https://docs.python.org/3/., and **https://www.python.org/**.",
            annotations: [],
          },
        ],
      },
    ],
  })
  assert.equal(
    result.answer,
    "See [Official site](https://python.org/), https://docs.python.org/3/., and **https://www.python.org/**.",
  )
  assert.deepEqual(result.sources, [
    { url: "https://python.org/", title: "Official site" },
    { url: "https://docs.python.org/3/" },
    { url: "https://www.python.org/" },
  ])
})

test("fallback links keep balanced parentheses, underscores, and uppercase schemes", () => {
  const text =
    "See [Python](https://en.wikipedia.org/wiki/Python_(programming_language)) and " +
    "https://example.com/foo_ plus https://example.com/tilde~ and HTTP://Example.COM/Path_(x)."
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [{ type: "output_text", text, annotations: [] }],
      },
    ],
  })
  assert.deepEqual(result.sources, [
    {
      url: "https://en.wikipedia.org/wiki/Python_(programming_language)",
      title: "Python",
    },
    { url: "https://example.com/foo_" },
    { url: "https://example.com/tilde~" },
    { url: "http://example.com/Path_(x)" },
  ])

  const rows = toResults(result.answer, result.sources)
  assert.equal(rows[0].url, "https://en.wikipedia.org/wiki/Python_(programming_language)")
})

test("fallback links trim only sentence punctuation and unbalanced closers", () => {
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text:
              "Visit (https://example.com/a). Also https://example.com/b_(c)). " +
              "And https://example.com/d]. Finally https://example.com/e}.",
            annotations: [],
          },
        ],
      },
    ],
  })
  assert.deepEqual(result.sources, [
    { url: "https://example.com/a" },
    { url: "https://example.com/b_(c)" },
    { url: "https://example.com/d" },
    { url: "https://example.com/e" },
  ])
})

test("fallback extraction stays linear for pathological input", () => {
  const started = performance.now()
  const closers = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text: `https://example.com/${")".repeat(32_000)}`,
            annotations: [],
          },
        ],
      },
    ],
  })
  assert.deepEqual(closers.sources, [])

  const openers = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text: "[x](".repeat(32_000),
            annotations: [],
          },
        ],
      },
    ],
  })
  assert.deepEqual(openers.sources, [])

  const millionClosers = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text: `https://example.com/${")".repeat(1_000_000)}`,
            annotations: [],
          },
        ],
      },
    ],
  })
  assert.deepEqual(millionClosers.sources, [])

  const eightMiB = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text: `https://example.com/${")".repeat(8 * 1024 * 1024)}`,
            annotations: [],
          },
        ],
      },
    ],
  })
  assert.deepEqual(eightMiB.sources, [])

  const elapsed = performance.now() - started
  assert.ok(elapsed < 200, `fallback extraction took ${elapsed}ms`)
})

test("fallback strips Unicode punctuation and rejects unsafe inferred URLs", () => {
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text:
              "Bad https:///example.com/a, https://\\example.com/b, http://127.0.0.1/c; " +
              "good https://example.com/foo。 https://example.com/bar） " +
              "[x](<https://example.com/a b>)",
            annotations: [],
          },
        ],
      },
    ],
  })
  assert.deepEqual(result.sources, [
    { url: "https://example.com/a%20b", title: "x" },
    { url: "https://example.com/foo" },
    { url: "https://example.com/bar" },
  ])
})

test("fallback links ignore prose that is not a URL", () => {
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text: "This is prose, not a link: [see here](not a url).",
            annotations: [],
          },
        ],
      },
    ],
  })
  assert.equal(result.answer, "This is prose, not a link: [see here](not a url).")
  assert.deepEqual(result.sources, [])
})

test("fallback sources are capped at 10", () => {
  const links = Array.from({ length: 15 }, (_, index) => `https://example.com/${index}`)
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "final_answer",
        content: [{ type: "output_text", text: links.join(" "), annotations: [] }],
      },
    ],
  })
  assert.equal(result.sources.length, 10)
  assert.equal(result.sources[0].url, "https://example.com/0")
  assert.equal(result.sources[9].url, "https://example.com/9")
})

test("fallback sources are skipped when structured sources exist", () => {
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "web_search_call",
        status: "completed",
        action: {
          type: "search",
          sources: [{ type: "url", url: "https://structured.example/x", title: "S" }],
        },
      },
      {
        type: "message",
        phase: "final_answer",
        content: [
          {
            type: "output_text",
            text: "The answer also mentions https://prose.example/y.",
            annotations: [],
          },
        ],
      },
    ],
  })
  assert.deepEqual(result.sources, [{ url: "https://structured.example/x", title: "S" }])
})

test("output_text-only responses run fallback link extraction", () => {
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output_text: "See [A](https://example.com/a) and https://example.com/b_.",
  })
  assert.equal(result.answer, "See [A](https://example.com/a) and https://example.com/b_.")
  assert.deepEqual(result.sources, [
    { url: "https://example.com/a", title: "A" },
    { url: "https://example.com/b_" },
  ])
  assert.equal(toResults(result.answer, result.sources)[0].url, "https://example.com/a")
})

test("incomplete responses throw with the incomplete reason", () => {
  assert.throws(
    () =>
      extractResponsesAnswerAndSources({
        status: "incomplete",
        incomplete_details: { reason: "max_output_tokens" },
        output: [
          {
            type: "message",
            phase: "final_answer",
            content: [{ type: "output_text", text: "Partial answer", annotations: [] }],
          },
        ],
      }),
    /response incomplete \(max_output_tokens\)/,
  )
  assert.throws(
    () => extractResponsesAnswerAndSources({ status: "incomplete", output: [] }),
    /response incomplete \(incomplete\)/,
  )
})

test("only final_answer or an absent phase contributes answer text", () => {
  const result = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "commentary",
        content: [{ type: "output_text", text: "Working...", annotations: [] }],
      },
      {
        type: "message",
        phase: "analysis",
        content: [{ type: "output_text", text: "Thinking...", annotations: [] }],
      },
      {
        type: "message",
        phase: "final_answer",
        content: [{ type: "output_text", text: "Final answer.", annotations: [] }],
      },
      {
        type: "message",
        content: [{ type: "output_text", text: " No phase." }],
      },
    ],
  })
  assert.equal(result.answer, "Final answer.\n\n No phase.")

  const commentaryOnly = extractResponsesAnswerAndSources({
    status: "completed",
    output: [
      {
        type: "message",
        phase: "commentary",
        content: [{ type: "output_text", text: "Only commentary.", annotations: [] }],
      },
    ],
  })
  assert.equal(commentaryOnly.answer, "")
  assert.deepEqual(commentaryOnly.sources, [])
})

test("extractResponsesAnswerAndSources surfaces failed and invalid responses", () => {
  assert.throws(
    () =>
      extractResponsesAnswerAndSources({
        status: "failed",
        error: { code: "server_error", message: "generation failed" },
      }),
    /Web search API error: generation failed/,
  )
  assert.throws(() => extractResponsesAnswerAndSources({ status: "completed" }), /invalid response/)
  assert.throws(
    () => extractResponsesAnswerAndSources({ error: { message: "bad endpoint" } }),
    /bad endpoint/,
  )
  assert.throws(
    () => extractResponsesAnswerAndSources({ status: "completed", output: null }),
    /invalid response/,
  )
  assert.deepEqual(extractResponsesAnswerAndSources({ status: "completed", output: [] }), {
    answer: "",
    sources: [],
  })
  assert.throws(
    () =>
      extractResponsesAnswerAndSources({
        status: "completed",
        output: [
          {
            type: "web_search_call",
            status: "failed",
            error: { code: "unavailable" },
            action: { type: "search", sources: [] },
          },
        ],
      }),
    /unavailable/,
  )
})

test("setup registers the responses backend without an OpenCode model lookup", async () => {
  let captured
  let modelCalls = 0
  await plugin.setup({
    options: { searchApi: "responses", apiKey: "k" },
    model: {
      async default() {
        modelCalls++
        throw new Error("must not be called")
      },
    },
    websearch: {
      async transform(callback) {
        callback({
          add(provider) {
            captured = provider
          },
          default: { set() {} },
        })
      },
    },
  })
  assert.equal(modelCalls, 0)
  assert.ok(captured)
})

test("responses backend sends the body, Bearer auth, and maps answer plus sources", async () => {
  const provider = await registerWith({ searchApi: "responses", apiKey: "responses-key" })
  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({
        status: "completed",
        output: [
          {
            type: "web_search_call",
            status: "completed",
            action: {
              type: "search",
              sources: [
                {
                  type: "url",
                  url: "https://a.example/x",
                  title: "A",
                  snippet: "S",
                  site_name: "Site",
                  published_at: "2026-06-01T00:00:00+00:00",
                },
              ],
            },
          },
          {
            type: "message",
            phase: "final_answer",
            content: [
              {
                type: "output_text",
                text: "The answer.",
                annotations: [{ type: "url_citation", url: "https://b.example/y", title: "B" }],
              },
            ],
          },
        ],
      }),
    }
  }

  const results = await provider.execute({ query: "  hi  " }, {})
  assert.equal(seen.url, RESPONSES_URL)
  assert.equal(seen.init.headers.authorization, "Bearer responses-key")
  assert.equal(seen.init.headers["x-api-key"], undefined)
  assert.equal(seen.init.headers["anthropic-version"], undefined)
  assert.deepEqual(JSON.parse(seen.init.body), {
    model: "deepseek-v4-pro",
    max_output_tokens: 32768,
    input: "hi",
    tools: [{ type: "web_search" }],
    reasoning: { effort: "none" },
  })
  assert.equal(results.length, 3)
  assert.equal(results[0].content, "The answer.")
  assert.equal(results[0].url, "https://a.example/x")
  assert.deepEqual(results[1].time, { published: Date.parse("2026-06-01T00:00:00+00:00") })
  assert.equal(results[1].title, "A")
  assert.equal(results[2].url, "https://b.example/y")
})

test("responses backend honours env model and base URL overrides", async () => {
  process.env.WEBSEARCH_RESPONSES_MODEL = "env-responses-model"
  process.env.WEBSEARCH_RESPONSES_BASE_URL = "https://env-responses.example/v1/responses"
  const provider = await registerWith({ searchApi: "responses", apiKey: "k" })
  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ status: "completed", output: [] }),
    }
  }
  const results = await provider.execute({ query: "hi" }, {})
  assert.equal(seen.url, "https://env-responses.example/v1/responses")
  assert.equal(JSON.parse(seen.init.body).model, "env-responses-model")
  assert.equal(results[0].content, "The search returned no results.")

  const option = await registerWith({
    searchApi: "responses",
    apiKey: "k",
    responsesModel: "option-model",
    responsesBaseUrl: "https://option.example/responses",
  })
  await option.execute({ query: "hi" }, {})
  assert.equal(seen.url, "https://option.example/responses")
  assert.equal(JSON.parse(seen.init.body).model, "option-model")
})

test("responses key separation protects a native proxy credential", async () => {
  const base = {
    searchApi: "responses",
    searchBaseUrl: "https://native-proxy.example",
    apiKey: "proxy-key",
  }
  await assert.rejects(() => registerWith(base), /Responses search would send/)

  const withDeepKey = await registerWith({ ...base, deepApiKey: "deep-key" })
  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ status: "completed", output: [] }),
    }
  }
  await withDeepKey.execute({ query: "hi" }, {})
  assert.equal(seen.init.headers.authorization, "Bearer deep-key")

  const sameOrigin = await registerWith({
    ...base,
    responsesBaseUrl: "https://native-proxy.example/responses",
  })
  await sameOrigin.execute({ query: "hi" }, {})
  assert.equal(seen.url, "https://native-proxy.example/responses")
  assert.equal(seen.init.headers.authorization, "Bearer proxy-key")

  process.env.WEBSEARCH_SEARCH_BASE_URL = "https://env-proxy.example"
  await assert.rejects(
    () => registerWith({ searchApi: "responses", apiKey: "k" }),
    /Responses search would send/,
  )
  delete process.env.WEBSEARCH_SEARCH_BASE_URL
})

test("responses backend surfaces API errors and abort", async () => {
  const provider = await registerWith({ searchApi: "responses", apiKey: "k" })

  globalThis.fetch = async () => ({
    ok: false,
    status: 503,
    text: async () => JSON.stringify({ error: { message: "overloaded" } }),
    json: async () => ({}),
  })
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /error 503: overloaded/)

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ status: "failed", error: { code: "server_error" } }),
  })
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /server_error/)

  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => "",
    json: async () => ({ status: "completed" }),
  })
  await assert.rejects(() => provider.execute({ query: "hi" }, {}), /invalid response/)

  let calls = 0
  globalThis.fetch = async () => {
    calls++
    throw new Error("must not be called")
  }
  const pre = new AbortController()
  pre.abort(new Error("responses-pre-abort"))
  await assert.rejects(
    () => provider.execute({ query: "hi" }, { signal: pre.signal }),
    /responses-pre-abort/,
  )
  assert.equal(calls, 0)

  const mid = new AbortController()
  globalThis.fetch = () => new Promise(() => {})
  const call = provider.execute({ query: "hi" }, { signal: mid.signal })
  setTimeout(() => mid.abort(new Error("responses-mid-abort")), 10)
  await assert.rejects(() => call, /responses-mid-abort/)
})

test("responses mode is explicit and gated to the deepseek provider by default", async () => {
  assert.equal(resolveSearchApi({ searchApi: "responses" }), "responses")
  assert.equal(resolveSearchApi({ searchApi: " RESPONSES " }), "responses")
  assert.equal(
    resolveSearchApi({ provider: "anthropic", responsesBaseUrl: "https://x/responses" }),
    "messages",
  )
  assert.equal(resolveSearchApi({}), "native")

  await assert.rejects(
    () =>
      plugin.setup({
        options: { searchApi: "responses", provider: "anthropic", apiKey: "k" },
        websearch: {
          async transform() {
            throw new Error("must not be reached")
          },
        },
      }),
    /requires the deepseek provider or the responsesBaseUrl/,
  )

  const custom = await registerWith({
    searchApi: "responses",
    provider: "anthropic",
    apiKey: "k",
    responsesBaseUrl: "https://responses.example/v1/responses",
  })
  let seen
  globalThis.fetch = async (url) => {
    seen = url
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({ status: "completed", output: [] }),
    }
  }
  await custom.execute({ query: "hi" }, {})
  assert.equal(seen, "https://responses.example/v1/responses")
})

test("Code Mode search uses responses and enforces the 8192 schema cap", async () => {
  const tools = await registerTools({ searchApi: "responses", apiKey: "k" })
  assert.equal(tools.search.input.properties.query.maxLength, 8192)
  assert.match(tools.search.description, /Responses API/)
  assert.ok(tools.deep_search)
  assert.ok(tools.read_url)
  assert.ok(tools.image_search)

  let seen
  globalThis.fetch = async (url, init) => {
    seen = { url, init }
    return {
      ok: true,
      status: 200,
      text: async () => "",
      json: async () => ({
        status: "completed",
        output: [
          {
            type: "message",
            phase: "final_answer",
            content: [{ type: "output_text", text: "Code Mode answer", annotations: [] }],
          },
        ],
      }),
    }
  }
  const result = await tools.search.execute({ query: "hi" }, {})
  assert.equal(seen.url, RESPONSES_URL)
  assert.deepEqual(JSON.parse(seen.init.body).tools, [{ type: "web_search" }])
  assert.equal(result.output.answer, "Code Mode answer")
  assert.deepEqual(result.output.sources, [])
  assert.match(result.content, /Code Mode answer/)
})
