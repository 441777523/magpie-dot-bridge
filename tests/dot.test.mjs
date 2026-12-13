import test from "node:test"
import assert from "node:assert/strict"
import { DotBridgePlugin } from "../index.mjs"
import { classifyRequestKind, tryParseToolCalls, validateIncomingToolResults } from "../src/relay.mjs"

test("classifyRequestKind short-circuits background tasks locally", () => {
  assert.equal(
    classifyRequestKind([{ role: "user", content: "Generate a short title for this conversation" }], []),
    "bg_title",
  )
  assert.equal(
    classifyRequestKind([{ role: "user", content: "Hello Dot" }], []),
    "chat",
  )
})

test("tryParseToolCalls extracts tool_calls and strips reqId tag", () => {
  const res = tryParseToolCalls(
    '[dot-api:req1] {"tool_calls":[{"id":"c1","name":"read_file","arguments":{"path":"a.txt"}}]}',
    "req1",
    true,
  )
  assert.equal(res.content, null)
  assert.equal(res.toolCalls?.length, 1)
  assert.equal(res.toolCalls[0].function.name, "read_file")
})

test("validateIncomingToolResults rejects mismatched tool_call_id", () => {
  const res = validateIncomingToolResults([{ role: "tool", tool_call_id: "unknown_1", content: "hi" }])
  assert.equal(res.ok, false)
})

test("DotBridgePlugin end-to-end non-stream & SSE relay via mocked Agent Room", async () => {
  let seq = 100
  const posted = new Map()
  const fakeFetch = async (url, init) => {
    if (init?.method === "POST" && url.includes("/messages")) {
      const body = JSON.parse(init.body)
      const m = body.text.match(/\[dot-api:([^\]]+)\]/)
      const curSeq = seq
      seq += 2
      posted.set(curSeq, m?.[1])
      return new Response(JSON.stringify({ message: { seq: curSeq } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    }
    if (init?.method === "GET" && url.includes("/messages?after=")) {
      const after = Number(new URL(url).searchParams.get("after"))
      const reqId = posted.get(after)
      return new Response(
        JSON.stringify({
          messages: reqId
            ? [{ seq: after + 1, senderId: "agt_dot_test", replyToSeq: after, text: `[dot-api:${reqId}] Hello from Cloud Dot!` }]
            : [],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )
    }
    return new Response("not found", { status: 404 })
  }

  const plugin = await DotBridgePlugin({}, { fetchImpl: fakeFetch })
  const models = await plugin.provider.models()
  assert.ok(models["dot-personal"])
  assert.ok(models["dot-6.3-persistent"])

  const authRes = await plugin.auth.methods[1].authorize({
    roomUrl: "http://127.0.0.1:28795",
    token: "tok_room_test",
    dotMemberId: "agt_dot_test",
    groupId: "lobby",
  })
  assert.equal(authRes.type, "success")

  const loaded = await plugin.auth.loader(async () => authRes)
  const resp = await loaded.fetch("https://dot-cloud.invalid/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({
      model: "dot-personal",
      stream: false,
      messages: [{ role: "user", content: "Say hello" }],
    }),
  })
  assert.equal(resp.status, 200)
  const data = await resp.json()
  assert.equal(data.choices[0].message.content, "Hello from Cloud Dot!")
  assert.equal(data.choices[0].finish_reason, "stop")

  const sseResp = await loaded.fetch("https://dot-cloud.invalid/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({
      model: "dot-personal",
      stream: true,
      messages: [{ role: "user", content: "Say hello stream" }],
    }),
  })
  assert.equal(sseResp.status, 200)
  const sseText = await sseResp.text()
  assert.match(sseText, /Hello from Cloud Dot!/)
  assert.match(sseText, /data: \[DONE\]/)
})
