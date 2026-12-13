# magpie-dot-bridge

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
