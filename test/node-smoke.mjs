import assert from "node:assert/strict"
import plugin, { imageSearch, readUrlPage, resolveLocalization } from "../dist/index.js"

assert.equal(resolveLocalization({ localization: "2001:db8::1" }), "2001:db8::1")
assert.equal(resolveLocalization({ localization: "203.0.113.5" }), "203.0.113.5")
assert.throws(() => resolveLocalization({ localization: "not-an-ip" }), /IPv4 or IPv6/)

async function setupProvider(options = { apiKey: "smoke-key" }) {
  let provider
  await plugin.setup({
    options,
    websearch: {
      async transform(callback) {
        callback({
          add(value) {
            provider = value
          },
          default: { set() {} },
        })
      },
    },
  })
  assert.equal(typeof provider?.execute, "function", "setup must register a provider")
  return provider
}

const provider = await setupProvider({ searchApi: "messages", apiKey: "smoke-key" })

globalThis.fetch = async (_url, init) => {
  assert.equal(init.redirect, "error")
  return new Response(
    JSON.stringify({
      content: [
        {
          type: "web_search_tool_result",
          content: [{ type: "web_search_result", url: "https://a.example/x", title: "A" }],
        },
        {
          type: "text",
          text: "ANSWER",
          citations: [{ url: "https://a.example/x", cited_text: "quote" }],
        },
      ],
    }),
    { status: 200 },
  )
}
let results = await provider.execute({ query: "hi" }, {})
assert.equal(results[0].content, "ANSWER")
assert.equal(results[1].url, "https://a.example/x")

globalThis.fetch = async () =>
  new Response(
    JSON.stringify({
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
    { status: 200 },
  )
await assert.rejects(() => provider.execute({ query: "hi" }, {}), /max_uses_exceeded/)

globalThis.fetch = async () =>
  new Response(
    JSON.stringify({
      content: [
        {
          type: "web_search_tool_result",
          content: { type: "web_search_tool_result_error", error_code: "max_uses_exceeded" },
        },
        {
          type: "web_search_tool_result",
          content: [{ type: "web_search_result", url: "https://a.example/x", title: "A" }],
        },
        { type: "text", text: "PARTIAL" },
      ],
    }),
    { status: 200 },
  )
results = await provider.execute({ query: "hi" }, {})
assert.equal(results[0].content, "PARTIAL")
assert.equal(results[1].url, "https://a.example/x")

let errorPulls = 0
const errorStream = new ReadableStream({
  pull(controller) {
    errorPulls++
    if (errorPulls > 100) {
      controller.close()
      return
    }
    controller.enqueue(new TextEncoder().encode("E".repeat(1024)))
  },
})
globalThis.fetch = async () => new Response(errorStream, { status: 500 })
await assert.rejects(
  () => provider.execute({ query: "hi" }, {}),
  (error) => error instanceof Error && error.message.length <= 330 && /E{10}/.test(error.message),
)
assert.ok(errorPulls >= 64 && errorPulls <= 66, `errorPulls=${errorPulls}`)

const native = await setupProvider({ searchApi: "native", apiKey: "smoke-key", count: 1 })
globalThis.fetch = async () =>
  new Response(
    JSON.stringify({
      results: [
        {
          url: "https://native.example/x",
          title: "N",
          summary: "S",
          site_name: "Native Site",
          authority: 3,
          date: "2026-06-01T00:00:00+00:00",
        },
      ],
    }),
    { status: 200 },
  )
const nativeResults = await native.execute({ query: "hi" }, {})
assert.equal(nativeResults[0].url, "https://native.example/x")
assert.equal(nativeResults[0].content, "S")
assert.deepEqual(nativeResults[0].time, {
  published: Date.parse("2026-06-01T00:00:00+00:00"),
})

const deep = await setupProvider({ searchApi: "deep", apiKey: "smoke-key" })
let deepBody
globalThis.fetch = async (url, init) => {
  assert.equal(url, "https://api.deepseek.com/anthropic/v1/messages")
  assert.equal(init.redirect, "error")
  deepBody = JSON.parse(init.body)
  return new Response(
    JSON.stringify({
      content: [
        {
          type: "web_search_tool_result",
          content: [
            {
              type: "web_search_result",
              url: "https://deep.example/x",
              title: "D",
              snippet: "deep snippet",
            },
          ],
        },
        {
          type: "web_fetch_tool_result",
          content: {
            type: "web_fetch_result",
            url: "https://deep.example/y",
            content: { title: "E", source: { data: "" } },
          },
        },
        {
          type: "text",
          text: "DEEP",
          citations: [{ url: "https://deep.example/y", cited_text: "deep quote" }],
        },
      ],
    }),
    { status: 200 },
  )
}
const deepResults = await deep.execute({ query: "hi" }, {})
assert.equal(deepBody.model, "deepseek-flash")
assert.deepEqual(deepBody.thinking, { type: "enabled" })
assert.deepEqual(deepBody.tools, [{ type: "deepseek_web_search", name: "deepseek_web_search" }])
assert.equal("max_uses" in deepBody.tools[0], false)
assert.equal(deepResults[0].content, "DEEP")
assert.equal(deepResults[1].url, "https://deep.example/x")
assert.equal(deepResults[1].content, "deep snippet")
assert.equal(deepResults[2].url, "https://deep.example/y")
assert.equal(deepResults[2].content, "")

const responses = await setupProvider({ searchApi: "responses", apiKey: "smoke-key" })
let responsesBody
globalThis.fetch = async (url, init) => {
  assert.equal(url, "https://api.deepseek.com/responses")
  assert.equal(init.headers.authorization, "Bearer smoke-key")
  responsesBody = JSON.parse(init.body)
  return new Response(
    JSON.stringify({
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
                url: "https://responses.example/x",
                title: "R",
                snippet: "RS",
                site_name: "Responses Site",
                published_at: "2026-06-01T00:00:00+00:00",
              },
            ],
          },
        },
        {
          type: "message",
          phase: "final_answer",
          content: [{ type: "output_text", text: "RESP", annotations: [] }],
        },
      ],
    }),
    { status: 200 },
  )
}
const responsesResults = await responses.execute({ query: "hi" }, {})
assert.equal(responsesBody.model, "deepseek-v4-pro")
assert.deepEqual(responsesBody.tools, [{ type: "web_search" }])
assert.equal(responsesResults[0].content, "RESP")
assert.equal(responsesResults[1].url, "https://responses.example/x")
assert.deepEqual(responsesResults[1].time, {
  published: Date.parse("2026-06-01T00:00:00+00:00"),
})

const readCtx = { websearch: { transform() {} } }
let readSeen
globalThis.fetch = async (url, init) => {
  readSeen = { url, init }
  return new Response(
    JSON.stringify({
      content: [
        {
          type: "web_fetch_tool_result",
          content: {
            type: "web_fetch_result",
            url: "https://example.com",
            content: { type: "document", title: "Example Domain" },
            published_at: "2026-01-01",
          },
          kind: "read_link",
        },
        { type: "text", text: "READ" },
      ],
    }),
    { status: 200 },
  )
}
const read = await readUrlPage(readCtx, { apiKey: "smoke-key" }, "https://example.com", "q")
assert.equal(readSeen.url, "https://api.deepseek.com/anthropic/v1/messages")
assert.equal(read.answer, "READ")
assert.equal(read.sources[0].title, "Example Domain")

let imageBody
globalThis.fetch = async (_url, init) => {
  imageBody = JSON.parse(init.body)
  return new Response(
    JSON.stringify({
      content: [
        {
          type: "web_search_tool_result",
          content: [
            {
              type: "web_search_result",
              url: "https://image.example/x",
              title: "I",
              snippet: "IS",
              image_url: "https://img.example/i.png",
            },
          ],
        },
        { type: "text", text: "IMAGE" },
      ],
    }),
    { status: 200 },
  )
}
const image = await imageSearch(readCtx, { apiKey: "smoke-key" }, "data:image/png;base64,AAAA", "")
assert.deepEqual(imageBody.messages[0].content[1], {
  type: "image",
  source: { type: "base64", media_type: "image/png", data: "AAAA" },
})
assert.equal(image.answer, "IMAGE")
assert.equal(image.sources[0].imageUrl, "https://img.example/i.png")

const controller = new AbortController()
globalThis.fetch = () => new Promise(() => {})
const call = provider.execute({ query: "hi" }, { signal: controller.signal })
setTimeout(() => controller.abort(new Error("smoke-abort")), 10)
await assert.rejects(
  () => call,
  (error) => error instanceof Error && /smoke-abort/.test(error.message),
)

console.log("node smoke ok")
