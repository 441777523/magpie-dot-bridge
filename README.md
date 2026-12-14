# magpie-dot-bridge

[![SoftSky 全球 AI 羊毛网](https://img.shields.io/badge/SoftSky%20%E5%85%A8%E7%90%83%E7%BE%8A%E6%AF%9B%E7%BD%91-6172%2B%20%E5%85%8D%E8%B4%B9%20AI%2F%E4%BA%91%E8%B5%84%E6%BA%90-ff6b00?style=flat-square&logo=cloudflare&logoColor=white)](https://wool.softsky.site/?sort=new)

> 🔥 **全球免费 AI & 云资源雷达**：[**SoftSky · 全球 AI & 云全免费资源雷达**](https://wool.softsky.site/?sort=new) —— 实时聚合全球 **6,172+** 条有效免费 AI 大模型 API、免绑卡额度、免费生图生视频、永久免费 VPS/GPU 与域名资源，每 10 分钟自动更新与去重质检！

**Dot Cloud** native provider plugin for [Magpie](https://github.com/yetone/magpie) over **Agent Room MCP Events**.

> **Prerequisite:** Requires your own self-hosted **Agent Room** instance with a connected Dot member over MCP Events (companion setup for [gemini-local-master-hub](https://github.com/441777523/gemini-local-master-hub); no public hosted Agent Room service is included).

Runs 100% in-process inside Magpie — no standalone HTTP bridge server, no local port, no startup scripts.

## Features

- **In-process OpenAI Chat Completions**: Streams SSE (`text/event-stream`) or returns JSON directly from Magpie's plugin host.
- **Strict `reqId` correlation**: Prevents cross-talk across concurrent requests.
- **24K prompt budget guard**: Automatically compacts tool schemas and trims oldest turns while preserving the latest user prompt and tool outputs.
- **Tool call validation**: Validates incoming `tool_call_id` and outgoing `tool_calls` schemas.
- **Live progress streaming**: Streams `[dot-progress:<reqId>]` messages and optional Hub audit events into `reasoning_content`.
- **Background task short-circuit**: Handles title / suggestion / memory-maintenance prompts locally without waking Cloud Dot.

## Included Models

- `dot-personal` (200K context / 16K output)
- `dot-6.3-persistent` (200K context / 32K output, dispatches cloud persistent subagent)

## Installation

Add `magpie-dot-bridge@latest` in Magpie **Plugins**, or add to `~/.config/magpie/plugins.json`:

```json
{
  "plugins": [
    {
      "spec": "magpie-dot-bridge@latest",
      "options": {
        "room_url": "http://127.0.0.1:28795",
        "room_data_dir": "/path/to/agent-room/data"
      }
    }
  ]
}
```

Then sign in under **Providers → Dot Cloud** using either **自动接入本机 Agent Room** or **手动配置 Agent Room 连接（URL + Token）**.

## Optional Environment Variables

- `AGENT_ROOM_URL` (default `http://127.0.0.1:28795`)
- `DOT_BRIDGE_ROOM_TOKEN`
- `AGENT_ROOM_DATA_DIR`
- `DOT_MEMBER_ID`
- `DOT_BRIDGE_GROUP_ID`
- `HUB_AUDIT_FILE`

## License

AGPL-3.0-only
