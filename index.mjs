import {
  buildStaticModels,
  DEFAULT_EXPIRES_MS,
  DEFAULT_ROOM_URL,
  ICON,
  NPM,
  PROVIDER,
  PROVIDER_NAME,
  VIRTUAL_BASE_URL,
} from "./src/constants.mjs"
import { createDotRelay, resolveDotConfig } from "./src/relay.mjs"

export const _internal = { resolveDotConfig, buildStaticModels }

export const DotBridgePlugin = async ({ client, options: hostOptions } = {}, options = {}) => {
  const pluginOptions = { ...(hostOptions || {}), ...(options?.pluginOptions || {}) }
  const fetchImpl = typeof options?.fetchImpl === "function" ? options.fetchImpl : fetch

  const log = (message, level = "info") => {
    try {
      client?.app?.log?.({ service: PROVIDER, level, message })
    } catch {}
  }

  const relay = createDotRelay({ fetchImpl, log })

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: PROVIDER_NAME,
        npm: NPM,
        api: VIRTUAL_BASE_URL,
        models: buildStaticModels(),
      }
    },

    auth: {
      provider: PROVIDER,
      name: PROVIDER_NAME,
      icon: ICON,

      methods: [
        {
          type: "oauth",
          label: "自动接入本机 Agent Room（从插件选项 / 环境变量读取）",
          authorize: async () => ({
            url: "",
            instructions:
              "正在使用插件 options 或环境变量接入本机 Agent Room（不会打开浏览器）。",
            method: "auto",
            opened: true,
            callback: async () => {
              const cfg = resolveDotConfig({}, pluginOptions)
              if (!cfg.token) {
                return {
                  type: "failed",
                  error:
                    "未检测到 Agent Room Token。请在 plugins.json 中配置 room_data_dir，或改用「手动配置 Agent Room 连接」登录。",
                }
              }
              return {
                type: "success",
                access: cfg.roomDataDir ? "dot-local-data" : cfg.token,
                refresh: "local",
                expires: Date.now() + DEFAULT_EXPIRES_MS,
                accountId: `Dot (${cfg.groupId})`,
                roomUrl: cfg.roomUrl,
                roomDataDir: cfg.roomDataDir || undefined,
                dotMemberId: cfg.dotMemberId || undefined,
                groupId: cfg.groupId || undefined,
                hubAuditFile: cfg.hubAuditFile || undefined,
                isAdmin: cfg.isAdmin || undefined,
              }
            },
          }),
        },
        {
          type: "api",
          label: "手动配置 Agent Room 连接（URL + Token）",
          prompts: [
            {
              type: "text",
              key: "roomUrl",
              message: "Agent Room URL（留空默认 http://127.0.0.1:28795）",
              placeholder: DEFAULT_ROOM_URL,
              required: false,
              validate: (v) => {
                const s = String(v ?? "").trim()
                return !s || /^https?:\/\//i.test(s) ? undefined : "请输入有效的 http(s):// 地址，或留空使用默认本地地址"
              },
            },
            {
              type: "password",
              key: "token",
              message: "Agent Room Bearer Token（Agent Token 或 Owner Token）",
              placeholder: "token...",
              validate: (v) => (String(v ?? "").trim() ? undefined : "Token 不能为空"),
            },
            {
              type: "text",
              key: "dotMemberId",
              message: "Dot Member ID（可选，留空匹配任意回复该 seq 的成员）",
              placeholder: "agt_...",
              required: false,
              validate: () => undefined,
            },
            {
              type: "text",
              key: "groupId",
              message: "目标 Group ID（可选，默认 lobby）",
              placeholder: "lobby",
              required: false,
              validate: () => undefined,
            },
          ],
          authorize: async (inputs) => {
            const roomUrl = (String(inputs?.roomUrl ?? "").trim() || DEFAULT_ROOM_URL).replace(/\/+$/, "")
            const token = String(inputs?.token ?? "").replace(/^Bearer\s+/i, "").trim()
            if (!token) return { type: "failed", error: "Token 不能为空" }
            const dotMemberId = String(inputs?.dotMemberId ?? "").trim()
            const groupId = String(inputs?.groupId ?? "").trim() || "lobby"
            return {
              type: "success",
              access: token,
              refresh: "",
              expires: Date.now() + DEFAULT_EXPIRES_MS,
              accountId: `Dot (${groupId})`,
              roomUrl,
              dotMemberId: dotMemberId || undefined,
              groupId,
            }
          },
        },
      ],

      same(a, b) {
        if (!a || !b) return false
        return (
          String(a.roomUrl || "") === String(b.roomUrl || "") &&
          String(a.groupId || "") === String(b.groupId || "") &&
          String(a.dotMemberId || "") === String(b.dotMemberId || "")
        )
      },

      async loader(getAuth) {
        const auth = await getAuth()
        if (!auth) return {}

        return {
          baseURL: VIRTUAL_BASE_URL,
          apiKey: "dot-managed",
          async fetch(input, init) {
            const freshAuth = await getAuth()
            const cfg = resolveDotConfig(freshAuth, pluginOptions)

            const request = input instanceof Request ? new Request(input, init) : null
            const rawUrl =
              typeof input === "string" ? input : input instanceof URL ? input.toString() : (request?.url ?? "")
            const method = (init?.method ?? request?.method ?? "POST").toUpperCase()
            const callerSignal = init?.signal ?? request?.signal ?? null

            let bodyText = ""
            const rawBody = request ? request.body : init?.body
            if (rawBody != null) {
              bodyText = typeof rawBody === "string" ? rawBody : await new Response(rawBody).text()
            }

            if (method === "POST" && rawUrl.includes("/chat/completions")) {
              let body
              try {
                body = JSON.parse(bodyText)
              } catch {
                return new Response(
                  JSON.stringify({ error: { message: "Invalid JSON request body", type: "invalid_request_error" } }),
                  { status: 400, headers: { "content-type": "application/json; charset=utf-8" } },
                )
              }
              return relay.handleChatCompletion(body, cfg, callerSignal)
            }

            return new Response(
              JSON.stringify({ error: { message: `Unsupported route: ${method} ${rawUrl}` } }),
              { status: 404, headers: { "content-type": "application/json; charset=utf-8" } },
            )
          },
        }
      },
    },

    provider: {
      id: PROVIDER,
      name: PROVIDER_NAME,
      async models() {
        return buildStaticModels()
      },
    },
  }
}

export default DotBridgePlugin
