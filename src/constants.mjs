export const PROVIDER = "dot"
export const PROVIDER_NAME = "Dot Cloud"
export const NPM = "@ai-sdk/openai-compatible"

export const VIRTUAL_BASE_URL = "https://dot-cloud.invalid/v1"
export const DEFAULT_ROOM_URL = "http://127.0.0.1:28795"
export const DOT_EVENT_NAME = "room.dot.mentioned"
export const MAX_ROOM_MSG_CHARS = 22_500
export const DEFAULT_TIMEOUT_MS = 300_000
export const POLL_INTERVAL_MS = 450
export const REPLAY_TTL_MS = 10_000
export const DEFAULT_EXPIRES_MS = 365 * 24 * 60 * 60 * 1000

export const ICON =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'%3E%3Cdefs%3E%3ClinearGradient id='g' x1='0' y1='0' x2='1' y2='1'%3E%3Cstop offset='0%25' stop-color='%237c3aed'/%3E%3Cstop offset='100%25' stop-color='%234c1d95'/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width='64' height='64' rx='16' fill='url(%23g)'/%3E%3Ccircle cx='32' cy='32' r='12' fill='white'/%3E%3C/svg%3E"

export const STATIC_MODELS = [
  {
    id: "dot-personal",
    name: "Dot Personal",
    context: 200_000,
    output: 16_384,
    reasoning: true,
    vision: false,
    toolCall: true,
  },
  {
    id: "dot-6.3-persistent",
    name: "Dot 6.3 Persistent",
    context: 200_000,
    output: 32_768,
    reasoning: true,
    vision: false,
    toolCall: true,
  },
]

export function buildStaticModels() {
  const out = {}
  for (const m of STATIC_MODELS) {
    out[m.id] = {
      id: m.id,
      name: m.name,
      api: {
        id: m.id,
        url: VIRTUAL_BASE_URL,
        npm: NPM,
      },
      status: "active",
      limit: {
        context: m.context,
        output: m.output,
      },
      capabilities: {
        temperature: true,
        reasoning: m.reasoning,
        attachment: m.vision,
        toolcall: m.toolCall,
        input: { text: true, image: m.vision, audio: false, video: false, pdf: false },
        output: { text: true, image: false, audio: false, video: false, pdf: false },
        interleaved: false,
      },
      variants: {},
      free: false,
    }
  }
  return out
}
