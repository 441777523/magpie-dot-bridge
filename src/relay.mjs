import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"
import {
  DEFAULT_ROOM_URL,
  DEFAULT_TIMEOUT_MS,
  DOT_EVENT_NAME,
  MAX_ROOM_MSG_CHARS,
  POLL_INTERVAL_MS,
  REPLAY_TTL_MS,
} from "./constants.mjs"

function readJsonSafe(fp) {
  if (!fp) return null
  try {
    if (!fs.existsSync(fp)) return null
    return JSON.parse(fs.readFileSync(fp, "utf8").replace(/^\uFEFF/, ""))
  } catch {
    return null
  }
}

function getFileSizeSafe(fp) {
  if (!fp) return 0
  try {
    return fs.existsSync(fp) ? fs.statSync(fp).size : 0
  } catch {
    return 0
  }
}

function summarizeAuditDetail(detail) {
  if (!detail || typeof detail !== "object") return ""
  const picks = []
  for (const k of ["action", "path", "file", "cmd", "command", "url", "query", "taskId", "mode", "agent"]) {
    if (detail[k] !== undefined && detail[k] !== null && detail[k] !== "") {
      const v = String(detail[k]).replace(/\s+/g, " ").trim()
      picks.push(`${k}=${v.length > 48 ? v.slice(0, 45) + "..." : v}`)
      if (picks.length >= 2) break
    }
  }
  return picks.length ? `(${picks.join(", ")})` : ""
}

function readNewDotHubAuditEvents(auditFile, state) {
  const linesOut = []
  if (!auditFile) return linesOut
  try {
    if (!fs.existsSync(auditFile)) return linesOut
    const size = fs.statSync(auditFile).size
    if (size < state.offset) state.offset = 0
    if (size === state.offset) return linesOut
    const toRead = Math.min(size - state.offset, 65_536)
    const buf = Buffer.alloc(toRead)
    const fd = fs.openSync(auditFile, "r")
    try {
      fs.readSync(fd, buf, 0, toRead, state.offset)
    } finally {
      fs.closeSync(fd)
    }
    state.offset += toRead
    const chunk = state.remainder + buf.toString("utf8")
    const parts = chunk.split(/\r?\n/)
    state.remainder = parts.pop() || ""
    for (const line of parts) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        const ev = JSON.parse(trimmed)
        if (ev?.principal !== "client:dot") continue
        const icon = ev.ok ? "✓" : "✗"
        const dur = typeof ev.durationMs === "number" ? ` ${ev.durationMs}ms` : ""
        const detail = summarizeAuditDetail(ev.detail)
        linesOut.push(`• [Hub] ${ev.tool}${detail} ${icon}${dur}\n`)
      } catch {}
    }
  } catch {}
  return linesOut
}

export function resolveDotConfig(auth = {}, pluginOptions = {}) {
  const md = auth?.metadata && typeof auth.metadata === "object" ? auth.metadata : {}
  const roomUrl = String(
    auth?.roomUrl || md.roomUrl || pluginOptions?.room_url || process.env.AGENT_ROOM_URL || DEFAULT_ROOM_URL,
  ).replace(/\/+$/, "")

  const roomDataDir = String(
    auth?.roomDataDir || md.roomDataDir || pluginOptions?.room_data_dir || process.env.AGENT_ROOM_DATA_DIR || "",
  ).trim()

  const hubAuditFile = String(
    auth?.hubAuditFile || md.hubAuditFile || pluginOptions?.hub_audit_file || process.env.HUB_AUDIT_FILE || "",
  ).trim()

  const explicitMemberId = String(
    auth?.dotMemberId || md.dotMemberId || pluginOptions?.dot_member_id || process.env.DOT_MEMBER_ID || "",
  ).trim()

  const explicitGroupId = String(
    auth?.groupId || md.groupId || pluginOptions?.group_id || process.env.DOT_BRIDGE_GROUP_ID || "",
  ).trim()

  const timeoutMs = Math.max(
    15_000,
    Number(auth?.timeoutMs || md.timeoutMs || pluginOptions?.timeout_ms || process.env.DOT_BRIDGE_TIMEOUT_MS || DEFAULT_TIMEOUT_MS),
  )

  let token = String(auth?.access || auth?.key || process.env.DOT_BRIDGE_ROOM_TOKEN || "").trim()
  let isAdmin = Boolean(auth?.isAdmin || md.isAdmin)

  if ((!token || token === "dot-local-data") && roomDataDir) {
    const tokObj = readJsonSafe(path.join(roomDataDir, "dot-bridge.token.json"))
    if (tokObj?.token) {
      token = String(tokObj.token).trim()
      isAdmin = false
    } else {
      const sec = readJsonSafe(path.join(roomDataDir, "secrets.json"))
      if (sec?.ownerToken) {
        token = String(sec.ownerToken).trim()
        isAdmin = true
      }
    }
  }

  let subs = []
  let dotMemberId = explicitMemberId
  if (roomDataDir) {
    const raw = readJsonSafe(path.join(roomDataDir, "mcp-events.json"))
    if (raw?.subscriptions) {
      const allActive = Object.values(raw.subscriptions).filter(
        (s) => s && s.active && s.name === DOT_EVENT_NAME && s.arguments?.groupId,
      )
      if (!dotMemberId && allActive.length > 0) {
        dotMemberId = String(allActive[0].memberId || "")
      }
      subs = allActive
        .filter((s) => !dotMemberId || s.memberId === dotMemberId)
        .map((s) => ({
          id: s.id,
          memberId: s.memberId,
          groupId: s.arguments.groupId,
        }))
    }
  }

  let groupId = "lobby"
  let hasActiveSub = false
  if (explicitGroupId && explicitGroupId !== "auto") {
    groupId = explicitGroupId
    hasActiveSub = subs.some((s) => s.groupId === explicitGroupId)
  } else {
    const dedicated = subs.find((s) => /dot[-_]?(rpc|bridge|api|test)/i.test(s.groupId))
    if (dedicated) {
      groupId = dedicated.groupId
      hasActiveSub = true
    } else if (subs.length > 0) {
      groupId = subs[0].groupId
      hasActiveSub = true
    }
  }

  return {
    roomUrl,
    token,
    isAdmin,
    roomDataDir,
    hubAuditFile,
    dotMemberId,
    groupId,
    hasActiveSub,
    timeoutMs,
  }
}

export function extractTextContent(content) {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return content == null ? "" : String(content)
  const parts = []
  for (const p of content) {
    if (!p) continue
    if (typeof p === "string") parts.push(p)
    else if (typeof p.text === "string") parts.push(p.text)
    else if (p.type === "image_url") parts.push("[image]")
    else parts.push(JSON.stringify(p))
  }
  return parts.join("\n")
}

function sanitizeSystemText(text, maxChars = 2200) {
  let s = String(text || "").trim()
  if (!s) return ""
  s = s.replace(/The following system message was injected by a PreInvocation hook:[\s\S]*?(?=\n\n|$)/gi, "").trim()
  if (s.length > maxChars) {
    const head = Math.floor(maxChars * 0.72)
    const tail = maxChars - head - 40
    s = `${s.slice(0, head)}\n...[system truncated]...\n${s.slice(-Math.max(0, tail))}`
  }
  return s
}

function slimSchema(schema, depth = 0) {
  if (!schema || typeof schema !== "object" || depth > 3) return { type: "object" }
  const out = {}
  if (schema.type) out.type = schema.type
  if (Array.isArray(schema.enum)) out.enum = schema.enum.slice(0, 12)
  if (Array.isArray(schema.required) && schema.required.length) out.required = schema.required
  if (schema.properties && typeof schema.properties === "object") {
    out.properties = {}
    for (const [k, v] of Object.entries(schema.properties)) {
      if (!v || typeof v !== "object") continue
      const p = {}
      if (v.type) p.type = v.type
      if (typeof v.description === "string" && v.description) p.description = v.description.slice(0, 80)
      if (Array.isArray(v.enum)) p.enum = v.enum.slice(0, 10)
      if (v.type === "array" && v.items) p.items = { type: v.items.type || "string" }
      out.properties[k] = p
    }
  }
  return out
}

function compactTools(tools, maxTotalChars = 6500) {
  if (!Array.isArray(tools) || tools.length === 0) return { list: [], json: "" }
  const slimmed = tools
    .filter((t) => t && (t.function?.name || t.name))
    .map((t) => {
      const fn = t.function || t
      return {
        name: fn.name,
        description: String(fn.description || "").replace(/\s+/g, " ").trim().slice(0, 110),
        parameters: slimSchema(fn.parameters),
      }
    })
  let json = JSON.stringify(slimmed)
  if (json.length <= maxTotalChars) return { list: slimmed, json }
  const ultra = slimmed.map((t) => ({
    name: t.name,
    description: t.description.slice(0, 60),
    required: t.parameters?.required || [],
    args: Object.keys(t.parameters?.properties || {}),
  }))
  json = JSON.stringify(ultra)
  if (json.length <= maxTotalChars) return { list: ultra, json }
  return { list: ultra, json: `${json.slice(0, maxTotalChars - 16)}...[truncated]` }
}

function stripClientBoilerplate(text) {
  let s = String(text || "")
  s = s.replace(/<environment_context>[\s\S]*?<\/environment_context>/gi, (m) => {
    const cwdMatch = m.match(/<cwd>([^<]+)<\/cwd>/i)
    return cwdMatch ? `[cwd: ${cwdMatch[1].trim()}]\n` : ""
  })
  s = s.replace(/#\s*AGENTS\.md instructions[\s\S]*?<\/INSTRUCTIONS>/gi, "")
  s = s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/gi, "")
  return s.trim()
}

export function classifyRequestKind(messages, tools) {
  const allTexts = (messages || []).map((m) => extractTextContent(m?.content))
  const lastUserMsg = [...(messages || [])].reverse().find((m) => m?.role === "user")
  const lastUserText = extractTextContent(lastUserMsg?.content || "")
  const fullText = allTexts.join("\n")

  if (
    /##\s*Memory Writing Agent:|You are a Memory Writing Agent\.|Phase 1 \(Single Rollout\)|Phase 2 \(Consolidation\)|consolidate raw memories and rollout summaries|convert raw agent rollouts into useful raw memories/i.test(
      fullText,
    )
  ) {
    return "bg_memory"
  }
  if (
    /user is most likely to type next|set suggestion to exactly one natural user message|"required":\s*\["suggestion"\]|follow-?up suggestions?|suggested? (replies|questions|prompts)|续写建议/i.test(
      lastUserText,
    ) ||
    /set suggestion to exactly one natural user message|"required":\s*\["suggestion"\]/i.test(fullText)
  ) {
    return "bg_suggestion"
  }
  if (!Array.isArray(tools) || tools.length === 0) {
    if (
      /generate a (short |concise )?title|summarize.*title|为.*生成.*标题|conversation title|just write a title that can represent the user's query|your titles will be readable, changelog-friendly/i.test(
        lastUserText,
      ) ||
      /generate a (short |concise )?title|conversation title|just write a title that can represent the user's query/i.test(
        fullText,
      )
    ) {
      return "bg_title"
    }
  }
  return Array.isArray(tools) && tools.length > 0 ? "chat_tools" : "chat"
}

export function handleBackgroundLocally(kind, messages) {
  if (kind === "bg_memory") return "No memory updates required."
  if (kind === "bg_suggestion") return JSON.stringify({ suggestion: null })
  if (kind === "bg_title") {
    const userMsg = [...(messages || [])].reverse().find((m) => m?.role === "user")
    const full = extractTextContent(userMsg?.content || "")
    const promptMatch = full.match(/User prompt:\s*([\s\S]+)$/i)
    const raw = stripClientBoilerplate(promptMatch ? promptMatch[1] : full).replace(/\s+/g, " ").trim()
    return raw ? raw.slice(0, 24) : "Dot 对话"
  }
  return null
}

export function validateIncomingToolResults(messages) {
  const knownCallIds = new Set()
  for (const m of messages || []) {
    if (!m || !m.role) continue
    const role = String(m.role).toLowerCase()
    if (role === "assistant" && Array.isArray(m.tool_calls)) {
      for (const tc of m.tool_calls) {
        if (tc?.id) knownCallIds.add(String(tc.id))
      }
    } else if (role === "tool") {
      const cid = String(m.tool_call_id || "").trim()
      if (!cid || !knownCallIds.has(cid)) {
        return {
          ok: false,
          error: `Rejected tool result: tool_call_id "${cid || "(missing)"}" does not match any preceding assistant tool_call id`,
        }
      }
    }
  }
  return { ok: true }
}

export function validateOutgoingToolCalls(toolCalls, declaredTools) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return { ok: true }
  const byName = new Map()
  for (const t of declaredTools || []) {
    const fn = t?.function || t
    if (fn?.name) byName.set(String(fn.name), fn)
  }
  for (const tc of toolCalls) {
    const name = tc?.function?.name
    const spec = byName.get(name)
    if (!spec) return { ok: false, error: `Undeclared tool call returned by model: "${name}"` }
    let parsedArgs
    try {
      parsedArgs = JSON.parse(tc.function.arguments || "{}")
    } catch {
      return { ok: false, error: `Invalid JSON arguments for tool "${name}"` }
    }
    if (!parsedArgs || typeof parsedArgs !== "object" || Array.isArray(parsedArgs)) {
      return { ok: false, error: `Tool "${name}" arguments must be a JSON object` }
    }
    const reqFields = Array.isArray(spec.parameters?.required) ? spec.parameters.required : []
    for (const reqKey of reqFields) {
      if (!(reqKey in parsedArgs) || parsedArgs[reqKey] === undefined) {
        return { ok: false, error: `Tool "${name}" missing required argument "${reqKey}"` }
      }
    }
  }
  return { ok: true }
}

export function buildDotPrompt({ reqId, kind, model, messages, tools, toolChoice }) {
  const sysParts = []
  const turns = []
  for (const m of messages || []) {
    if (!m || !m.role) continue
    const role = String(m.role).toLowerCase()
    if (role === "system" || role === "developer") {
      const clean = sanitizeSystemText(extractTextContent(m.content), 2200)
      if (clean) sysParts.push(clean)
      continue
    }
    if (role === "user") {
      turns.push(`USER:\n${stripClientBoilerplate(extractTextContent(m.content))}`)
      continue
    }
    if (role === "assistant") {
      const txt = extractTextContent(m.content)
      const tcs =
        Array.isArray(m.tool_calls) && m.tool_calls.length
          ? `\nASSISTANT_TOOL_CALLS: ${JSON.stringify(
              m.tool_calls.map((c) => ({
                id: c.id,
                name: c.function?.name || c.name,
                arguments: c.function?.arguments || c.arguments,
              })),
            )}`
          : ""
      turns.push(`ASSISTANT:\n${txt}${tcs}`)
      continue
    }
    if (role === "tool") {
      const cid = m.tool_call_id || ""
      const name = m.name || ""
      const out = extractTextContent(m.content)
      const clipped = out.length > 5000 ? `${out.slice(0, 4900)}\n...[tool output truncated]` : out
      turns.push(`TOOL_RESULT (call_id=${cid}${name ? `, name=${name}` : ""}):\n${clipped}`)
    }
  }

  const hasTools = Array.isArray(tools) && tools.length > 0 && toolChoice !== "none"
  const { json: toolsJson } = hasTools ? compactTools(tools, 6500) : { json: "" }
  const want63Subagent = /6\.3|persistent/i.test(String(model || ""))

  const headerLines = [
    `@Dot [dot-api:${reqId}] [kind:${kind}]${want63Subagent ? " [subagent:gpt-6.3-astra-persistent]" : ""}`,
    `回复要求：务必用 replyToSeq 回复本条消息，首行保留 [dot-api:${reqId}]（桥接层会自动剥离）。`,
    `进度同步（可选）：执行耗时任务或启动云端子代理时，可先发 1~3 条短进度消息（首行写 [dot-progress:${reqId}] + 当前步骤），桥接层会实时同步到用户的思考区；最终完成后再发 [dot-api:${reqId}] 正式答复。`,
    `权限说明：所有能力全放开——按用户要求直接干活，可自由使用你的云端子代理（含 GPT-6.3 Astra / Persistent）以及你已挂载的 Hub/MCP/桌面/浏览器等全部工具。`,
  ]
  if (want63Subagent) {
    headerLines.push(
      `子代理派单要求（GPT-6.3 Astra + Persistent）：下方是用户正式派发的执行任务。只要包含具体可执行目标（写代码/审查/测试/分析/排查/改文件等），请明确委派给你的云端 GPT-6.3 Astra + Persistent 子代理执行，并在启动后立即发一条 [dot-progress:${reqId}] 已启动 GPT-6.3 Astra + Persistent 子代理 进度消息，最后把子代理的完整交付结果通过 [dot-api:${reqId}] 回传；仅当用户只是纯打招呼无具体任务时才直接回答。`,
    )
  }
  if (hasTools) {
    headerLines.push(
      `输出规则：`,
      `1) 若需调用下方调用方提供的外部工具，在 [dot-api:${reqId}] 之后只输出一个 JSON 对象：`,
      `{"tool_calls":[{"id":"call_1","name":"工具名","arguments":{...}}]}`,
      `2) 若你用自己的云端子代理或已挂载工具直接完成了任务，在 [dot-api:${reqId}] 之后直接输出最终结果正文。`,
      `调用方外部工具列表：`,
      toolsJson,
    )
  } else {
    headerLines.push(`输出规则：在 [dot-api:${reqId}] 之后直接输出最终结果正文，不要寒暄。`)
  }

  const header = headerLines.join("\n")
  let sysBlock = sysParts.length > 0 ? `\n\n[SYSTEM]\n${sysParts.join("\n\n")}` : ""
  if (sysBlock.length > 2600) sysBlock = `${sysBlock.slice(0, 2560)}\n...[truncated]`

  const remainingForConvo = Math.max(2000, MAX_ROOM_MSG_CHARS - header.length - sysBlock.length - 40)
  const keptTurns = []
  let used = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]
    if (used + t.length + 2 <= remainingForConvo) {
      keptTurns.unshift(t)
      used += t.length + 2
    } else if (keptTurns.length === 0) {
      const half = Math.floor((remainingForConvo - 40) / 2)
      keptTurns.unshift(`${t.slice(0, half)}\n...[truncated]...\n${t.slice(-half)}`)
      break
    } else {
      keptTurns.unshift("[earlier turns omitted to fit 24K limit]")
      break
    }
  }

  let finalPrompt = `${header}${sysBlock}\n\n[CONVERSATION]\n${keptTurns.join("\n\n")}`
  if (finalPrompt.length > MAX_ROOM_MSG_CHARS) {
    finalPrompt = finalPrompt.slice(0, MAX_ROOM_MSG_CHARS - 20) + "\n...[hard-clipped]"
  }
  return finalPrompt
}

function stripReqTag(rawText, reqId) {
  let text = String(rawText || "").trim()
  const escaped = reqId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  text = text.replace(new RegExp(`^\\[dot-api:${escaped}\\]\\s*`, "i"), "").trim()
  text = text.replace(/^\[dot-api:[a-zA-Z0-9_-]+\]\s*/i, "").trim()
  return text
}

export function tryParseToolCalls(rawText, reqId, hasTools) {
  const text = stripReqTag(rawText, reqId)
  if (!hasTools) return { content: text, toolCalls: null }

  const candidates = []
  const trimmed = text.trim()
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)```$/i)
  if (fenceMatch) {
    candidates.push(fenceMatch[1].trim())
  } else if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    candidates.push(trimmed)
  }

  for (const cand of candidates) {
    if (!cand || !cand.includes("tool_calls")) continue
    try {
      const obj = JSON.parse(cand)
      const arr = Array.isArray(obj?.tool_calls) ? obj.tool_calls : null
      if (arr && arr.length > 0) {
        const normalized = arr
          .filter((c) => c && (c.name || c.function?.name))
          .map((c, idx) => {
            const fnName = String(c.function?.name || c.name)
            const rawArgs = c.function?.arguments ?? c.arguments ?? {}
            const argsStr = typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs)
            return {
              id: String(c.id || `call_${crypto.randomBytes(6).toString("hex")}_${idx}`),
              type: "function",
              function: { name: fnName, arguments: argsStr },
            }
          })
        if (normalized.length > 0) return { content: null, toolCalls: normalized }
      }
      if (obj?.type === "final" && typeof obj.content === "string") {
        return { content: obj.content, toolCalls: null }
      }
    } catch {}
  }
  return { content: text, toolCalls: null }
}

function extractEmbeddedReqId(text) {
  const m = String(text || "").match(/\[dot-api:([a-zA-Z0-9_-]+)\]/i)
  return m ? m[1] : null
}

function extractEmbeddedProgressReqId(text) {
  const m = String(text || "").match(/\[dot-progress:([a-zA-Z0-9_-]+)\]/i)
  return m ? m[1] : null
}

function estimateTokens(str) {
  return Math.max(1, Math.ceil(String(str || "").length / 3))
}

export function createDotRelay({ fetchImpl = fetch, log = () => {} } = {}) {
  const consumedReplySeqs = new Set()
  const consumedProgressSeqs = new Set()
  const replayCache = new Map()

  async function roomFetch(cfg, method, relPath, body = null, timeoutMs = 15_000) {
    const ac = new AbortController()
    const timer = setTimeout(() => ac.abort(), timeoutMs)
    try {
      const headers = {
        Accept: "application/json",
        Authorization: `Bearer ${cfg.token}`,
      }
      let payload
      if (body !== null && body !== undefined) {
        headers["Content-Type"] = "application/json; charset=utf-8"
        payload = JSON.stringify(body)
      }
      const res = await fetchImpl(`${cfg.roomUrl}${relPath}`, {
        method,
        headers,
        body: payload,
        signal: ac.signal,
      })
      const text = await res.text()
      let data = null
      try {
        data = text ? JSON.parse(text) : null
      } catch {
        data = { raw: text }
      }
      return { ok: res.ok, status: res.status, data }
    } finally {
      clearTimeout(timer)
    }
  }

  function collectProgressUpdates(msgs, groupId, postedSeq, reqId, dotMemberId) {
    const updates = []
    for (const m of msgs) {
      if (!m || typeof m.seq !== "number" || m.seq <= postedSeq) continue
      if (dotMemberId && m.senderId !== dotMemberId) continue
      const progId = extractEmbeddedProgressReqId(m.text)
      if (!progId || progId !== reqId) continue
      const key = `${groupId}:${m.seq}`
      if (consumedProgressSeqs.has(key)) continue
      consumedProgressSeqs.add(key)
      if (consumedProgressSeqs.size > 2000) {
        consumedProgressSeqs.delete(consumedProgressSeqs.values().next().value)
      }
      const clean = String(m.text || "").replace(/^\[dot-progress:[a-zA-Z0-9_-]+\]\s*/i, "").trim()
      if (clean) updates.push(`• [Dot] ${clean}\n`)
    }
    return updates
  }

  function findStrictlyMatchedReply(msgs, groupId, postedSeq, reqId, dotMemberId) {
    for (const m of msgs) {
      if (!m || typeof m.seq !== "number" || m.seq <= postedSeq) continue
      if (dotMemberId && m.senderId !== dotMemberId) continue
      if (extractEmbeddedProgressReqId(m.text)) continue
      const key = `${groupId}:${m.seq}`
      if (consumedReplySeqs.has(key)) continue

      const embeddedId = extractEmbeddedReqId(m.text)
      if (embeddedId && embeddedId !== reqId) continue
      if (m.replyToSeq !== undefined && m.replyToSeq !== null && Number(m.replyToSeq) !== postedSeq) {
        continue
      }
      if (embeddedId === reqId || Number(m.replyToSeq) === postedSeq) {
        consumedReplySeqs.add(key)
        if (consumedReplySeqs.size > 2000) {
          consumedReplySeqs.delete(consumedReplySeqs.values().next().value)
        }
        return m
      }
    }
    return null
  }

  async function relayToDot({ cfg, model, messages, tools, toolChoice, signal, onPosted, onProgress, onKeepalive }) {
    if (!cfg.token) {
      throw Object.assign(
        new Error("Agent Room token not configured (sign in with Room Token or configure room_data_dir)"),
        { status: 401 },
      )
    }

    const kind = classifyRequestKind(messages, tools)
    const reqId = `d${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`
    const promptText = buildDotPrompt({ reqId, kind, model, messages, tools, toolChoice })
    const msgPath = cfg.isAdmin
      ? `/api/v1/admin/groups/${encodeURIComponent(cfg.groupId)}/messages`
      : `/api/v1/groups/${encodeURIComponent(cfg.groupId)}/messages`

    const auditState = { offset: getFileSizeSafe(cfg.hubAuditFile), remainder: "" }
    const progressLog = []

    const t0 = Date.now()
    const postRes = await roomFetch(cfg, "POST", msgPath, {
      text: promptText,
      idempotencyKey: `dot-bridge:${reqId}`,
    })
    const postMs = Date.now() - t0
    if (!postRes.ok || !postRes.data?.message?.seq) {
      throw Object.assign(
        new Error(`Agent Room post failed (HTTP ${postRes.status}): ${JSON.stringify(postRes.data).slice(0, 200)}`),
        { status: 502 },
      )
    }

    const postedSeq = postRes.data.message.seq
    log(`req=${reqId} kind=${kind} posted group=${cfg.groupId} seq=${postedSeq} postMs=${postMs}`)
    if (typeof onPosted === "function") onPosted({ reqId, groupId: cfg.groupId, postedSeq, postMs })

    let lastEmitAt = Date.now()
    const deadline = t0 + cfg.timeoutMs
    while (Date.now() < deadline) {
      if (signal?.aborted) {
        throw Object.assign(new Error("Client aborted request"), { status: 499 })
      }
      for (const line of readNewDotHubAuditEvents(cfg.hubAuditFile, auditState)) {
        progressLog.push(line)
        lastEmitAt = Date.now()
        if (typeof onProgress === "function") onProgress(line)
      }
      const listRes = await roomFetch(cfg, "GET", `${msgPath}?after=${postedSeq}&limit=50`, null, 10_000).catch(
        () => null,
      )
      if (listRes?.ok) {
        const msgs = Array.isArray(listRes.data?.messages) ? listRes.data.messages : []
        for (const line of collectProgressUpdates(msgs, cfg.groupId, postedSeq, reqId, cfg.dotMemberId)) {
          progressLog.push(line)
          lastEmitAt = Date.now()
          if (typeof onProgress === "function") onProgress(line)
        }
        const matched = findStrictlyMatchedReply(msgs, cfg.groupId, postedSeq, reqId, cfg.dotMemberId)
        if (matched) {
          for (const line of readNewDotHubAuditEvents(cfg.hubAuditFile, auditState)) {
            progressLog.push(line)
            if (typeof onProgress === "function") onProgress(line)
          }
          const totalMs = Date.now() - t0
          return {
            reqId,
            kind,
            groupId: cfg.groupId,
            postedSeq,
            replySeq: matched.seq,
            text: matched.text || "",
            reasoningSummary: progressLog.join(""),
            timing: { postMs, waitMs: Math.max(0, totalMs - postMs), totalMs },
          }
        }
      }
      if (Date.now() - lastEmitAt >= 12_000) {
        lastEmitAt = Date.now()
        if (typeof onKeepalive === "function") onKeepalive()
      }
      await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS))
    }

    throw Object.assign(
      new Error(`Timed out waiting for Cloud Dot reply after ${Math.round(cfg.timeoutMs / 1000)}s (group=${cfg.groupId}, seq=${postedSeq})`),
      { status: 504 },
    )
  }

  async function handleChatCompletion(body, cfg, signal) {
    const model = String(body?.model || "dot-personal")
    const messages = Array.isArray(body?.messages) ? body.messages : []
    const tools = Array.isArray(body?.tools) ? body.tools : []
    const toolChoice = body?.tool_choice
    const isStream = body?.stream === true
    const hasTools = tools.length > 0 && toolChoice !== "none"

    const toolInCheck = validateIncomingToolResults(messages)
    if (!toolInCheck.ok) {
      return new Response(
        JSON.stringify({
          error: { message: toolInCheck.error, type: "invalid_request_error", code: "tool_call_id_mismatch" },
        }),
        { status: 400, headers: { "content-type": "application/json; charset=utf-8" } },
      )
    }

    const created = Math.floor(Date.now() / 1000)
    const executeRelay = async (hooks = {}) => {
      const kind = classifyRequestKind(messages, tools)
      const localBgReply = handleBackgroundLocally(kind, messages)
      if (localBgReply !== null) {
        const bgId = `bg_${Date.now().toString(36)}_${crypto.randomBytes(2).toString("hex")}`
        return {
          reply: { reqId: bgId, kind, text: localBgReply, reasoningSummary: "", timing: { postMs: 0, waitMs: 0, totalMs: 0 } },
          parsed: { content: localBgReply, toolCalls: null },
        }
      }

      const now = Date.now()
      for (const [k, v] of replayCache.entries()) {
        if (now - v.ts > REPLAY_TTL_MS && !v.inFlight) replayCache.delete(k)
      }
      const fp = crypto
        .createHash("sha256")
        .update(JSON.stringify({ roomUrl: cfg.roomUrl, groupId: cfg.groupId, dotMemberId: cfg.dotMemberId, model, messages, tools, toolChoice }))
        .digest("hex")
        .slice(0, 24)
      const cached = replayCache.get(fp)
      let reply
      const raceWithSignal = (promise, sig) => {
        if (!sig) return promise
        if (sig.aborted) return Promise.reject(Object.assign(new Error("Client aborted request"), { status: 499 }))
        return new Promise((resolve, reject) => {
          const onAbort = () => reject(Object.assign(new Error("Client aborted request"), { status: 499 }))
          sig.addEventListener("abort", onAbort, { once: true })
          promise.then(
            (v) => {
              sig.removeEventListener("abort", onAbort)
              resolve(v)
            },
            (e) => {
              sig.removeEventListener("abort", onAbort)
              reject(e)
            },
          )
        })
      }
      if (cached && (cached.inFlight || now - cached.ts <= REPLAY_TTL_MS)) {
        cached.waiters = (cached.waiters || 0) + 1
        try {
          reply = await raceWithSignal(cached.promise, signal)
        } finally {
          cached.waiters = Math.max(0, (cached.waiters || 1) - 1)
          if (cached.inFlight && cached.waiters === 0) cached.ac?.abort()
        }
      } else {
        const entryAc = new AbortController()
        const entry = { ts: now, inFlight: true, waiters: 1, ac: entryAc, promise: null }
        entry.promise = relayToDot({ cfg, model, messages, tools, toolChoice, signal: entryAc.signal, ...hooks })
          .then((r) => {
            entry.inFlight = false
            entry.ts = Date.now()
            return r
          })
          .catch((e) => {
            replayCache.delete(fp)
            throw e
          })
        replayCache.set(fp, entry)
        try {
          reply = await raceWithSignal(entry.promise, signal)
        } finally {
          entry.waiters = Math.max(0, entry.waiters - 1)
          if (entry.inFlight && entry.waiters === 0) entryAc.abort()
        }
      }

      const parsed = tryParseToolCalls(reply.text, reply.reqId, hasTools)
      if (parsed.toolCalls) {
        const toolOutCheck = validateOutgoingToolCalls(parsed.toolCalls, tools)
        if (!toolOutCheck.ok) {
          throw Object.assign(new Error(toolOutCheck.error), { status: 422, code: "invalid_tool_call_arguments" })
        }
      }
      return { reply, parsed }
    }

    if (!isStream) {
      try {
        const { reply, parsed } = await executeRelay()
        const promptTokens = estimateTokens(JSON.stringify(messages))
        const completionTokens = estimateTokens(reply.text)
        const finishReason = parsed.toolCalls ? "tool_calls" : "stop"
        const message = parsed.toolCalls
          ? { role: "assistant", content: null, tool_calls: parsed.toolCalls }
          : { role: "assistant", content: parsed.content }
        if (reply.reasoningSummary) message.reasoning_content = reply.reasoningSummary
        const headers = { "content-type": "application/json; charset=utf-8" }
        if (reply.timing) {
          headers["X-Dot-Timing"] = `postMs=${reply.timing.postMs},waitMs=${reply.timing.waitMs},totalMs=${reply.timing.totalMs}`
        }
        return new Response(
          JSON.stringify({
            id: `chatcmpl-${reply.reqId}`,
            object: "chat.completion",
            created,
            model,
            choices: [{ index: 0, message, finish_reason: finishReason }],
            usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
          }),
          { status: 200, headers },
        )
      } catch (err) {
        const status = Number(err?.status) || 502
        return new Response(
          JSON.stringify({ error: { message: err?.message || "Dot bridge error", type: "bridge_error" } }),
          { status, headers: { "content-type": "application/json; charset=utf-8" } },
        )
      }
    }

    if (!cfg.token) {
      return new Response(
        JSON.stringify({
          error: {
            message: "Agent Room token not configured (sign in with Room Token or configure room_data_dir)",
            type: "authentication_error",
          },
        }),
        {
          status: 401,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "X-Magpie-Sign-In": "expired",
          },
        },
      )
    }

    const encoder = new TextEncoder()
    let streamId = `chatcmpl-d${Date.now().toString(36)}`
    let roleSent = false
    let streamClosed = false
    const streamAc = new AbortController()
    const onOuterAbort = () => streamAc.abort()
    if (signal) {
      if (signal.aborted) streamAc.abort()
      else signal.addEventListener("abort", onOuterAbort, { once: true })
    }

    const stream = new ReadableStream({
      async start(controller) {
        const enqueueSafe = (bytes) => {
          if (streamClosed) return
          try {
            controller.enqueue(bytes)
          } catch {
            streamClosed = true
          }
        }
        const closeSafe = () => {
          if (streamClosed) return
          streamClosed = true
          if (signal) signal.removeEventListener("abort", onOuterAbort)
          try {
            controller.close()
          } catch {}
        }
        const sendSse = (obj) => {
          enqueueSafe(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`))
        }
        const ensureRole = (idOverride) => {
          if (roleSent || streamClosed) return
          if (idOverride) streamId = idOverride
          roleSent = true
          sendSse({
            id: streamId,
            object: "chat.completion.chunk",
            created,
            model,
            choices: [{ index: 0, delta: { role: "assistant" }, finish_reason: null }],
          })
        }
        const emitReasoning = (text) => {
          if (!text || streamClosed) return
          ensureRole()
          sendSse({
            id: streamId,
            object: "chat.completion.chunk",
            created,
            model,
            choices: [{ index: 0, delta: { reasoning_content: text }, finish_reason: null }],
          })
        }

        try {
          const origSignal = signal
          signal = streamAc.signal
          let relayOut
          try {
            relayOut = await executeRelay({
              onPosted: ({ reqId, groupId, postedSeq }) => {
                ensureRole(`chatcmpl-${reqId}`)
                emitReasoning(`• [Dot 云端] 已派发任务 (${groupId} #${postedSeq})，等待云端执行...\n`)
              },
              onProgress: (line) => emitReasoning(line),
              onKeepalive: () => {
                if (roleSent && !streamClosed) enqueueSafe(encoder.encode(": keepalive\n\n"))
              },
            })
          } finally {
            signal = origSignal
          }
          const { reply, parsed } = relayOut
          if (streamClosed) return

          const id = roleSent ? streamId : `chatcmpl-${reply.reqId}`
          ensureRole(id)
          const promptTokens = estimateTokens(JSON.stringify(messages))
          const completionTokens = estimateTokens(reply.text)
          const finishReason = parsed.toolCalls ? "tool_calls" : "stop"

          if (parsed.toolCalls) {
            for (let i = 0; i < parsed.toolCalls.length; i++) {
              const tc = parsed.toolCalls[i]
              sendSse({
                id,
                object: "chat.completion.chunk",
                created,
                model,
                choices: [
                  {
                    index: 0,
                    delta: {
                      tool_calls: [
                        {
                          index: i,
                          id: tc.id,
                          type: "function",
                          function: { name: tc.function.name, arguments: tc.function.arguments },
                        },
                      ],
                    },
                    finish_reason: null,
                  },
                ],
              })
            }
          } else if (parsed.content) {
            const chunkSize = 240
            for (let pos = 0; pos < parsed.content.length; pos += chunkSize) {
              sendSse({
                id,
                object: "chat.completion.chunk",
                created,
                model,
                choices: [{ index: 0, delta: { content: parsed.content.slice(pos, pos + chunkSize) }, finish_reason: null }],
              })
            }
          }

          sendSse({
            id,
            object: "chat.completion.chunk",
            created,
            model,
            choices: [{ index: 0, delta: {}, finish_reason: finishReason }],
            usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
          })
          enqueueSafe(encoder.encode("data: [DONE]\n\n"))
        } catch (err) {
          if (!streamClosed) {
            const status = Number(err?.status) || 502
            if (!roleSent) {
              sendSse({
                error: {
                  message: err?.message || "Dot bridge error",
                  type: "bridge_error",
                  code: err?.code || `http_${status}`,
                  status,
                },
              })
            } else {
              sendSse({
                id: streamId,
                object: "chat.completion.chunk",
                created,
                model,
                choices: [{ index: 0, delta: { content: `\n[Dot 桥接中断] ${err?.message || "unknown error"}` }, finish_reason: "stop" }],
              })
            }
            enqueueSafe(encoder.encode("data: [DONE]\n\n"))
          }
        } finally {
          closeSafe()
        }
      },
      cancel() {
        streamClosed = true
        if (signal) signal.removeEventListener("abort", onOuterAbort)
        streamAc.abort()
      },
    })

    return new Response(stream, {
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
      },
    })
  }

  return { handleChatCompletion }
}
