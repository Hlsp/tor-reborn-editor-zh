"""Local AI agent settings and an OpenAI-compatible Chat Completions proxy.

The editor keeps the API key on this machine and only exposes a masked config to
the browser. The browser owns the agent loop and executes editor tools itself, so
every edit goes through the same modules and save flow as manual editing.
"""

import http.client
import json
import os
import random
import re
import time
from pathlib import Path
from urllib import error as urlerror
from urllib import request as urlrequest
from uuid import uuid4

HERE = Path(__file__).resolve().parents[1]
CONFIG_PATH = Path(os.environ.get("TOR_AGENT_CONFIG") or (HERE / "agent-config.json"))

DEFAULTS = {
    "baseUrl": "https://api.openai.com/v1",
    "apiPath": "/chat/completions",
    "model": "",
    "temperature": 0.2,
    "headers": {},
    "reasoningEffort": "",
    "contextSize": 1_000_000,
    "maxTokens": 131_072,
    "maxTokensField": "max_tokens",
    "extraBody": {},
    "customPrompt": "",
}
MIN_CONTEXT = 1024
MAX_CONTEXT = 2_000_000
MAX_OUTPUT = 200_000
MAX_RESPONSE_BYTES = 32 * 1024 * 1024
MAX_MESSAGE_CHARS = 12 * 1024 * 1024
MAX_MESSAGES = 600
REQUEST_TIMEOUT = 900
TEST_TIMEOUT = 90
HEADER_NAME = re.compile(r"^[A-Za-z0-9!#$%&'*+.^_`|~-]+$")


class AgentError(Exception):
    """An upstream API or configuration error that can be shown to the user."""


class AgentNetworkError(AgentError):
    """The upstream connection ended before a usable response arrived."""

    def __init__(self, message, *, retries=0, elapsed=0.0, kind="connection"):
        super().__init__(message)
        self.retries = retries
        self.elapsed = elapsed
        self.kind = kind


def _read():
    try:
        data = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    if not isinstance(data, dict):
        data = {}
    result = {**DEFAULTS, **{key: data[key] for key in DEFAULTS if key in data}}
    if not isinstance(result.get("headers"), dict):
        result["headers"] = {}
    if not isinstance(result.get("extraBody"), dict):
        result["extraBody"] = {}
    if not isinstance(result.get("customPrompt"), str):
        result["customPrompt"] = ""
    if isinstance(data.get("apiKey"), str) and data["apiKey"]:
        result["apiKey"] = data["apiKey"]
    return result


def _write(config):
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp = CONFIG_PATH.with_suffix(CONFIG_PATH.suffix + ".tmp")
    temp.write_text(json.dumps(config, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(temp, CONFIG_PATH)


def public_config():
    config = _read()
    return {
        "baseUrl": config["baseUrl"],
        "apiPath": config["apiPath"],
        "model": config["model"],
        "temperature": config["temperature"],
        "headers": config["headers"],
        "reasoningEffort": config.get("reasoningEffort", ""),
        "contextSize": config.get("contextSize", DEFAULTS["contextSize"]),
        "maxTokens": config.get("maxTokens", DEFAULTS["maxTokens"]),
        "maxTokensField": config.get("maxTokensField", "max_tokens"),
        "extraBody": config.get("extraBody") or {},
        "customPrompt": config.get("customPrompt", ""),
        "hasKey": bool(config.get("apiKey")),
        "configured": bool(config["baseUrl"].strip() and config["model"].strip()),
    }


def _clean_headers(value):
    if not isinstance(value, dict):
        raise ValueError("额外 Headers 必须是 JSON 对象。")
    if len(value) > 40:
        raise ValueError("额外 Headers 最多 40 项。")
    out = {}
    blocked = {"host", "content-length", "connection", "transfer-encoding", "content-type"}
    for key, val in value.items():
        if not isinstance(key, str) or not isinstance(val, str):
            raise ValueError("Header 名称和值都必须是字符串。")
        name = key.strip()
        if not name or not HEADER_NAME.fullmatch(name) or "\r" in val or "\n" in val:
            raise ValueError(f"无效的 Header：{key!r}")
        if name.lower() in blocked:
            raise ValueError(f"Header {name} 由编辑器管理，不能覆盖。")
        out[name] = val.strip()
    return out


def _endpoint(config):
    base = str(config["baseUrl"]).strip().rstrip("/")
    if not base:
        raise AgentError("请先配置 API Base URL。")
    if not re.match(r"^https?://", base, re.I):
        raise AgentError("API Base URL 必须以 http:// 或 https:// 开头。")
    path = str(config.get("apiPath") or "").strip()
    if path:
        if re.match(r"^https?://", path, re.I):
            raise AgentError("Chat Path 必须是路径（例如 /chat/completions），不能填写完整 URL。")
        if not path.startswith("/"):
            path = "/" + path
        if not base.lower().endswith(path.lower()):
            base += path
    return base


def _validated_config(body, current):
    """Validate and merge a settings payload over an existing config."""
    if not isinstance(body, dict):
        raise ValueError("无效的 Agent 设置。")
    base = body.get("baseUrl", current["baseUrl"])
    path = body.get("apiPath", current["apiPath"])
    model = body.get("model", current["model"])
    temperature = body.get("temperature", current.get("temperature", DEFAULTS["temperature"]))
    headers = body.get("headers", current.get("headers", {}))
    reasoning = body.get("reasoningEffort", current.get("reasoningEffort", ""))
    context_size = body.get("contextSize", current.get("contextSize", DEFAULTS["contextSize"]))
    max_tokens = body.get("maxTokens", current.get("maxTokens", DEFAULTS["maxTokens"]))
    max_tokens_field = body.get("maxTokensField", current.get("maxTokensField", "max_tokens"))
    extra_body = body.get("extraBody", current.get("extraBody", {}))
    custom_prompt = body.get("customPrompt", current.get("customPrompt", ""))
    if not isinstance(base, str) or len(base) > 500:
        raise ValueError("无效的 API Base URL。")
    base = base.strip()
    if base and not re.match(r"^https?://[^\s/]+", base, re.I):
        raise ValueError("API Base URL 必须以 http:// 或 https:// 开头并包含主机名。")
    if not isinstance(path, str) or len(path) > 200 or "\n" in path or "\r" in path:
        raise ValueError("无效的 Chat Path。")
    path = path.strip()
    if path and not path.startswith("/"):
        path = "/" + path
    if not isinstance(model, str) or len(model) > 200:
        raise ValueError("无效的模型名称。")
    model = model.strip()
    if isinstance(temperature, bool) or not isinstance(temperature, (int, float)):
        raise ValueError("Temperature 必须是 0–2 之间的数字。")
    temperature = float(temperature)
    if not 0 <= temperature <= 2:
        raise ValueError("Temperature 必须是 0–2 之间的数字。")
    headers = _clean_headers(headers)
    if not isinstance(reasoning, str) or reasoning.strip().lower() not in ("", "minimal", "low", "medium", "high"):
        raise ValueError("思考等级必须是空、minimal、low、medium 或 high。")
    reasoning = reasoning.strip().lower()
    if isinstance(context_size, bool) or not isinstance(context_size, int) or not MIN_CONTEXT <= context_size <= MAX_CONTEXT:
        raise ValueError(f"上下文大小必须是 {MIN_CONTEXT}–{MAX_CONTEXT} 的整数（tokens）。")
    if isinstance(max_tokens, bool) or not isinstance(max_tokens, int) or not 0 <= max_tokens <= MAX_OUTPUT:
        raise ValueError(f"最大输出必须是 0–{MAX_OUTPUT} 的整数（0 表示不发送该参数）。")
    if max_tokens_field not in ("max_tokens", "max_completion_tokens"):
        raise ValueError("最大输出参数名必须是 max_tokens 或 max_completion_tokens。")
    if not isinstance(extra_body, dict):
        raise ValueError("额外请求体参数必须是 JSON 对象。")
    try:
        extra_size = len(json.dumps(extra_body, ensure_ascii=False).encode("utf-8"))
    except (TypeError, ValueError) as exc:
        raise ValueError("额外请求体参数不是有效的 JSON。") from exc
    if extra_size > 16384:
        raise ValueError("额外请求体参数过大（上限 16KB）。")
    if any(not isinstance(key, str) or not key or "\n" in key for key in extra_body):
        raise ValueError("额外请求体的键必须是字符串。")
    if extra_body.get("stream"):
        raise ValueError("当前 Agent 桥接暂不支持 stream=true 流式响应，请从额外请求体中移除 stream。")
    if not isinstance(custom_prompt, str) or len(custom_prompt) > 20000:
        raise ValueError("自定义系统提示词不能超过 20000 个字符。")
    config = {
        **current,
        "baseUrl": base,
        "apiPath": path,
        "model": model,
        "temperature": temperature,
        "headers": headers,
        "reasoningEffort": reasoning,
        "contextSize": context_size,
        "maxTokens": max_tokens,
        "maxTokensField": max_tokens_field,
        "extraBody": extra_body,
        "customPrompt": custom_prompt,
    }
    if body.get("clearKey") is True:
        config.pop("apiKey", None)
    elif isinstance(body.get("apiKey"), str) and body["apiKey"].strip():
        if len(body["apiKey"]) > 10000:
            raise ValueError("API Key 过长。")
        config["apiKey"] = body["apiKey"].strip()
    return config


def save_config(body):
    current = _read()
    config = _validated_config(body, current)
    _write(config)
    return public_config()


def _message_content(value):
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        parts = []
        for part in value:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                text = part.get("text")
                if not isinstance(text, str):
                    text = part.get("content") if isinstance(part.get("content"), str) else ""
                if text:
                    parts.append(text)
        return "".join(parts)
    if isinstance(value, dict):
        text = value.get("text")
        return text if isinstance(text, str) else json.dumps(value, ensure_ascii=False)
    return str(value)


def _message_parts(value):
    """Return (content text, reasoning text) from a provider message content field."""
    if value is None:
        return "", ""
    if isinstance(value, str):
        return value, ""
    if isinstance(value, list):
        content, reasoning = [], []
        for part in value:
            if isinstance(part, str):
                content.append(part)
                continue
            if not isinstance(part, dict):
                continue
            kind = str(part.get("type") or "").lower()
            if kind in ("thinking", "reasoning", "redacted_thinking"):
                text = part.get("thinking") or part.get("reasoning") or part.get("text") or ""
                if isinstance(text, str):
                    reasoning.append(text)
                continue
            think = part.get("thinking") or part.get("reasoning")
            if isinstance(think, str) and think:
                reasoning.append(think)
            text = part.get("text")
            if not isinstance(text, str):
                text = part.get("content") if isinstance(part.get("content"), str) else ""
            if text:
                content.append(text)
        return "".join(content), "".join(reasoning)
    return _message_content(value), ""


def _reasoning_text(message, content_reasoning=""):
    parts = [content_reasoning] if content_reasoning else []
    for key in ("reasoning_content", "reasoning"):
        value = message.get(key)
        if isinstance(value, str) and value.strip():
            parts.append(value)
        elif isinstance(value, dict):
            text = value.get("content") or value.get("text")
            if isinstance(text, str) and text.strip():
                parts.append(text)
    return "\n\n".join(parts).strip()


def _tool_calls(value):
    if not isinstance(value, list):
        return []
    out = []
    for index, row in enumerate(value):
        if not isinstance(row, dict):
            continue
        function = row.get("function") if isinstance(row.get("function"), dict) else row
        name = function.get("name")
        if not isinstance(name, str) or not name:
            continue
        arguments = function.get("arguments", "")
        if isinstance(arguments, (dict, list)):
            arguments = json.dumps(arguments, ensure_ascii=False)
        elif not isinstance(arguments, str):
            arguments = "" if arguments is None else str(arguments)
        call_id = row.get("id")
        if not isinstance(call_id, str) or not call_id:
            call_id = f"call_{uuid4().hex[:12]}_{index + 1}"
        out.append({
            "id": call_id,
            "type": "function",
            "function": {"name": name, "arguments": arguments},
        })
    seen = set()
    for row in out:
        if row["id"] in seen:
            row["id"] = f"call_{uuid4().hex[:12]}"
        seen.add(row["id"])
    return out


def _validate_messages(value):
    if not isinstance(value, list) or not value or len(value) > MAX_MESSAGES:
        raise ValueError(f"Agent 消息列表必须非空且不超过 {MAX_MESSAGES} 条。")
    total = 0
    cleaned = []
    for row in value:
        if not isinstance(row, dict):
            raise ValueError("无效的消息格式。")
        role = row.get("role")
        if role not in ("user", "assistant", "tool", "system"):
            raise ValueError("无效的消息角色。")
        content = row.get("content")
        if content is not None and not isinstance(content, (str, list)):
            raise ValueError("无效的消息内容。")
        clean = {"role": role}
        if content is not None:
            clean["content"] = content
        if isinstance(row.get("name"), str) and row["name"].strip():
            clean["name"] = row["name"].strip()[:100]
        if role == "assistant" and isinstance(row.get("tool_calls"), list):
            clean["tool_calls"] = row["tool_calls"]
        if role == "tool":
            if not isinstance(row.get("tool_call_id"), str):
                raise ValueError("工具消息缺少 tool_call_id。")
            clean["tool_call_id"] = row["tool_call_id"]
        cleaned.append(clean)
        if isinstance(content, str):
            total += len(content)
        elif content is not None:
            try:
                total += len(json.dumps(content, ensure_ascii=False))
            except (TypeError, ValueError):
                total += len(str(content))
        if isinstance(row.get("tool_calls"), list):
            total += len(json.dumps(row["tool_calls"], ensure_ascii=False))
        if total > MAX_MESSAGE_CHARS:
            raise ValueError("Agent 对话内容过大，超过本地桥接上限。")
    return cleaned


def _error_detail(exc):
    try:
        raw = exc.read(8000)
    except OSError:
        return ""
    text = raw.decode("utf-8", "replace").strip()
    if not text:
        return ""
    try:
        parsed = json.loads(text)
    except ValueError:
        return text[:2000]
    if isinstance(parsed, dict):
        err = parsed.get("error")
        if isinstance(err, dict):
            text = err.get("message") or json.dumps(err, ensure_ascii=False)
        elif isinstance(err, str) and err:
            text = err
        elif isinstance(parsed.get("message"), str):
            text = parsed["message"]
        elif isinstance(parsed.get("detail"), str):
            text = parsed["detail"]
        else:
            text = json.dumps(parsed, ensure_ascii=False)
    return str(text).strip()[:2000]


RETRY_DELAYS = (0.8, 1.8, 3.5)
RETRYABLE_HTTP = {429, 500, 502, 503, 504}
FALLBACK_MAX_TOKENS = 32768
MAX_NETWORK_RETRY_SECONDS = 20


def _retryable_network(exc):
    return isinstance(exc, (http.client.HTTPException, ConnectionError))


def _network_failure_message(exc, retries, elapsed=0.0):
    reason = str(exc) or exc.__class__.__name__
    retry_note = f"已自动重试 {retries} 次仍失败。" if retries else ""
    slow_note = f"最后一次等待约 {elapsed:.1f} 秒后连接被断开。" if elapsed >= 10 else ""
    if isinstance(exc, http.client.IncompleteRead):
        what = "Agent API 响应在传输中断开（IncompleteRead）"
    elif isinstance(exc, http.client.RemoteDisconnected) or "Remote end closed connection" in reason:
        what = "Agent API 上游在返回内容前断开了连接（Remote end closed connection without response）"
    else:
        what = f"读取 Agent API 响应失败（{reason}）"
    return (
        f"{what}，{retry_note}{slow_note}可能原因：上游网关超时或限流、连接被中途断开，"
        "或请求的上下文/最大输出超过模型或网关允许范围。请稍后重试；若反复出现，"
        "请在“API 设置”中降低“最大输出”（如 16384–32768）或“上下文大小”。"
    )


def _retry_delay(attempt, retry_after=None):
    if retry_after is not None:
        try:
            return min(5.0, max(0.4, float(retry_after)))
        except (TypeError, ValueError):
            pass
    base = RETRY_DELAYS[min(attempt, len(RETRY_DELAYS) - 1)]
    return round(base * random.uniform(0.85, 1.15), 2)


def _stream_reasoning_piece(delta):
    parts = []
    for key in ("reasoning_content", "reasoning"):
        value = delta.get(key)
        if isinstance(value, str) and value:
            parts.append(value)
        elif isinstance(value, dict):
            text = value.get("content") if isinstance(value.get("content"), str) else value.get("text")
            if isinstance(text, str) and text:
                parts.append(text)
    return "".join(parts)


def _sse_completion(lines, max_bytes):
    """Assemble OpenAI-compatible SSE deltas into the normal completion shape."""
    total = 0
    content_parts = []
    reasoning_parts = []
    calls = {}
    finish_reason = None
    usage = None
    got_event = False
    finished = False
    for raw in lines:
        total += len(raw)
        if total > max_bytes:
            raise AgentError("Agent API 响应过大。")
        line = raw.decode("utf-8", "replace").strip("\r\n")
        if not line or line.startswith(":"):
            continue
        if not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if not payload:
            continue
        if payload == "[DONE]":
            finished = True
            break
        try:
            event = json.loads(payload)
        except ValueError as exc:
            raise AgentError("Agent API 流式响应解析失败（无效 JSON）。") from exc
        if not isinstance(event, dict):
            continue
        got_event = True
        if event.get("error"):
            err = event["error"]
            if isinstance(err, dict):
                err = err.get("message") or json.dumps(err, ensure_ascii=False)
            raise AgentError(f"Agent API 返回错误：{err}")
        if isinstance(event.get("usage"), dict):
            usage = event["usage"]
        choices = event.get("choices")
        if not isinstance(choices, list) or not choices:
            continue
        choice = choices[0] if isinstance(choices[0], dict) else {}
        delta = choice.get("delta")
        if not isinstance(delta, dict):
            delta = choice.get("message") if isinstance(choice.get("message"), dict) else {}
        if choice.get("finish_reason") is not None:
            finish_reason = choice.get("finish_reason")
            finished = True
        content, content_reasoning = _message_parts(delta.get("content"))
        if content:
            content_parts.append(content)
        reasoning_piece = content_reasoning + _stream_reasoning_piece(delta)
        if reasoning_piece:
            reasoning_parts.append(reasoning_piece)
        raw_calls = delta.get("tool_calls")
        if not isinstance(raw_calls, list):
            continue
        for tc in raw_calls:
            if not isinstance(tc, dict):
                continue
            index = tc.get("index")
            if isinstance(index, bool) or not isinstance(index, int):
                tc_id = tc.get("id") if isinstance(tc.get("id"), str) else ""
                if tc_id:
                    found = next((key for key, value in calls.items() if value["id"] == tc_id), None)
                    index = found if found is not None else (max(calls) + 1 if calls else 0)
                else:
                    index = max(calls) if calls else 0
            entry = calls.get(index)
            if entry is None:
                entry = {"id": "", "type": "function", "function": {"name": "", "arguments": ""}}
                calls[index] = entry
            tc_id = tc.get("id")
            if isinstance(tc_id, str) and tc_id:
                entry["id"] = tc_id
            if isinstance(tc.get("type"), str) and tc["type"]:
                entry["type"] = tc["type"]
            fn = tc.get("function") if isinstance(tc.get("function"), dict) else {}
            name = fn.get("name")
            if isinstance(name, str) and name:
                existing = entry["function"]["name"]
                if not existing:
                    entry["function"]["name"] = name
                elif name != existing and not existing.endswith(name):
                    entry["function"]["name"] = existing + name
            arguments = fn.get("arguments")
            if isinstance(arguments, str):
                entry["function"]["arguments"] += arguments
            elif isinstance(arguments, (dict, list)):
                entry["function"]["arguments"] += json.dumps(arguments, ensure_ascii=False)
    if not got_event:
        raise http.client.IncompleteRead(b"empty streaming response")
    if not finished:
        raise http.client.IncompleteRead(b"stream ended before finish_reason or [DONE]")
    content_text = "".join(content_parts)
    reasoning_text = "".join(reasoning_parts)
    tool_calls = _tool_calls([calls[key] for key in sorted(calls)])
    if not content_text and not tool_calls and not reasoning_text.strip():
        raise AgentError("Agent API 返回了空的流式响应。")
    normalized = {"role": "assistant", "content": content_text}
    if reasoning_text.strip():
        normalized["reasoning"] = reasoning_text.strip()
    if tool_calls:
        normalized["tool_calls"] = tool_calls
    return {"message": normalized, "finish_reason": finish_reason, "usage": usage}


def _completion_from_json(decoded):
    if isinstance(decoded, dict) and decoded.get("error"):
        err = decoded["error"]
        if isinstance(err, dict):
            err = err.get("message") or json.dumps(err, ensure_ascii=False)
        raise AgentError(f"Agent API 返回错误：{err}")
    choices = decoded.get("choices") if isinstance(decoded, dict) else None
    if not isinstance(choices, list) or not choices:
        raise AgentError("Agent API 响应中没有 choices（请检查接口是否为 Chat Completions 格式）。")
    choice = choices[0] if isinstance(choices[0], dict) else {}
    message = choice.get("message") if isinstance(choice.get("message"), dict) else {}
    content, content_reasoning = _message_parts(message.get("content"))
    if not content and isinstance(choice.get("text"), str):
        content = choice["text"]
    tool_calls = _tool_calls(message.get("tool_calls"))
    if not content and not tool_calls and message.get("function_call"):
        tool_calls = _tool_calls([message["function_call"]])
    reasoning = _reasoning_text(message, content_reasoning)
    normalized = {"role": "assistant", "content": content}
    if reasoning:
        normalized["reasoning"] = reasoning
    if tool_calls:
        normalized["tool_calls"] = tool_calls
    return {
        "message": normalized,
        "finish_reason": choice.get("finish_reason"),
        "usage": decoded.get("usage") if isinstance(decoded, dict) else None,
    }


def _post_json(config, payload, timeout=REQUEST_TIMEOUT, max_bytes=MAX_RESPONSE_BYTES, retries=3, stream=False):
    endpoint = _endpoint(config)
    headers = {
        "Content-Type": "application/json",
        "Accept": "text/event-stream, application/json" if stream else "application/json",
        "User-Agent": "TO-REditor-Agent/2",
    }
    headers.update(config.get("headers") or {})
    if config.get("apiKey"):
        headers["Authorization"] = "Bearer " + config["apiKey"]
    request_payload = {**payload, "stream": True} if stream else payload
    data = json.dumps(request_payload, ensure_ascii=False).encode("utf-8")
    raw = None
    for attempt in range(retries + 1):
        attempt_started = time.monotonic()
        request = urlrequest.Request(endpoint, data=data, headers=headers, method="POST")
        try:
            with urlrequest.urlopen(request, timeout=timeout) as response:
                content_type = (response.headers.get("Content-Type") or "").lower()
                if stream and "text/event-stream" in content_type:
                    return _sse_completion(response, max_bytes)
                raw = response.read(max_bytes + 1)
            if stream and raw and "json" not in content_type and raw.lstrip().startswith(b"data:"):
                if len(raw) > max_bytes:
                    raise AgentError("Agent API 响应过大。")
                return _sse_completion(raw.splitlines(True), max_bytes)
            break
        except urlerror.HTTPError as exc:
            detail = _error_detail(exc)
            retry_after = None
            try:
                retry_after = exc.headers.get("Retry-After") if exc.headers else None
            except Exception:
                retry_after = None
            try:
                exc.close()
            except Exception:
                pass
            if exc.code in RETRYABLE_HTTP and attempt < retries:
                time.sleep(_retry_delay(attempt, retry_after))
                continue
            hints = {
                400: "请求参数被 API 拒绝",
                401: "API Key 无效或无权限",
                403: "API 拒绝访问",
                404: "接口地址或模型不存在",
                413: "请求或上下文过大",
                422: "请求参数无法处理",
                429: "请求过于频繁或额度不足",
                500: "API 服务内部错误",
                502: "API 网关错误",
                503: "API 服务暂时不可用",
                504: "API 网关超时",
            }
            label = hints.get(exc.code, "Agent API 请求失败")
            message = f"{label}（HTTP {exc.code}）" + (f"：{detail}" if detail else "")
            if exc.code in RETRYABLE_HTTP and attempt:
                message += f"（已尝试 {attempt + 1} 次）"
            if exc.code == 404:
                message += "。请检查 Base URL、Chat Path 和模型名称。"
            elif exc.code in (413, 400, 422):
                message += "。若请求过大或输出上限过高，请在“API 设置”中降低“最大输出”或“上下文大小”。"
            raise AgentError(message) from exc
        except urlerror.URLError as exc:
            reason = exc.reason
            elapsed = time.monotonic() - attempt_started
            if isinstance(reason, TimeoutError):
                if elapsed < min(30.0, timeout * 0.5):
                    if attempt < min(retries, 1):
                        time.sleep(_retry_delay(attempt))
                        continue
                    raise AgentNetworkError(
                        f"连接 Agent API 超时（约 {elapsed:.1f} 秒）：无法在预期时间内连接到上游。"
                        "上游可能不可达、网关限流或网络波动；请稍后重试，或检查 Base URL/网络。",
                        retries=attempt,
                        elapsed=elapsed,
                        kind="timeout",
                    ) from exc
                raise AgentError(
                    f"Agent API 请求超时（{timeout} 秒）。上游可能仍在生成或网关已断开；"
                    "请稍后重试，或在“API 设置”中降低“最大输出”/“上下文大小”。"
                ) from exc
            if _retryable_network(reason):
                if attempt < retries and elapsed < MAX_NETWORK_RETRY_SECONDS:
                    time.sleep(_retry_delay(attempt))
                    continue
                raise AgentNetworkError(
                    _network_failure_message(reason, attempt, elapsed), retries=attempt, elapsed=elapsed
                ) from exc
            raise AgentError(f"无法连接 Agent API：{reason}") from exc
        except TimeoutError as exc:
            elapsed = time.monotonic() - attempt_started
            if elapsed < min(30.0, timeout * 0.5):
                if attempt < min(retries, 1):
                    time.sleep(_retry_delay(attempt))
                    continue
                raise AgentNetworkError(
                    f"连接 Agent API 超时（约 {elapsed:.1f} 秒）：无法在预期时间内连接到上游。"
                    "上游可能不可达、网关限流或网络波动；请稍后重试，或检查 Base URL/网络。",
                    retries=attempt,
                    elapsed=elapsed,
                    kind="timeout",
                ) from exc
            raise AgentError(
                f"Agent API 请求超时（{timeout} 秒）。上游可能仍在生成或网关已断开；"
                "请稍后重试，或在“API 设置”中降低“最大输出”/“上下文大小”。"
            ) from exc
        except (http.client.HTTPException, ConnectionError) as exc:
            elapsed = time.monotonic() - attempt_started
            if attempt < retries and elapsed < MAX_NETWORK_RETRY_SECONDS:
                time.sleep(_retry_delay(attempt))
                continue
            raise AgentNetworkError(
                _network_failure_message(exc, attempt, elapsed), retries=attempt, elapsed=elapsed
            ) from exc
        except OSError as exc:
            raise AgentError(f"读取 Agent API 响应失败：{exc}") from exc
    if raw is None:
        raise AgentError("Agent API 未返回响应。")
    if len(raw) > max_bytes:
        raise AgentError("Agent API 响应过大。")
    try:
        decoded = json.loads(raw.decode("utf-8"))
    except (UnicodeError, ValueError) as exc:
        raise AgentError("Agent API 返回了无法解析的 JSON（请检查 Base URL / Chat Path 是否为 OpenAI 兼容接口）。") from exc
    return _completion_from_json(decoded)


def _max_tokens_fallback(payload):
    for key in ("max_tokens", "max_completion_tokens"):
        value = payload.get(key)
        if isinstance(value, int) and not isinstance(value, bool) and value > FALLBACK_MAX_TOKENS:
            return {**payload, key: FALLBACK_MAX_TOKENS}, key, value
    return None, None, None


def _complete_post(config, payload, retries=3):
    """Stream the upstream response so long thinking does not leave the socket idle."""
    try:
        return _post_json(config, payload, retries=retries, stream=True)
    except AgentNetworkError:
        raise
    except AgentError as exc:
        message = str(exc).lower()
        if "stream" in message and ("http 400" in message or "http 422" in message):
            return _post_json(config, payload, retries=retries, stream=False)
        raise


def complete(body):
    if not isinstance(body, dict):
        raise ValueError("无效的 Agent 请求。")
    config = _read()
    if not config["model"].strip():
        raise AgentError("请先配置模型名称和 API Base URL。")
    messages = _validate_messages(body.get("messages"))
    tools = body.get("tools")
    if tools is not None and (not isinstance(tools, list) or len(tools) > 80):
        raise ValueError("无效的工具定义列表。")
    payload = {"model": config["model"], "messages": messages}
    if tools:
        payload["tools"] = tools
        payload["tool_choice"] = "auto"
    temperature = body.get("temperature", config.get("temperature", DEFAULTS["temperature"]))
    if isinstance(temperature, (int, float)) and not isinstance(temperature, bool) and 0 <= temperature <= 2:
        payload["temperature"] = float(temperature)
    max_tokens = config.get("maxTokens", DEFAULTS["maxTokens"])
    if isinstance(max_tokens, int) and not isinstance(max_tokens, bool) and max_tokens > 0:
        field = config.get("maxTokensField", "max_tokens")
        payload[field if field in ("max_tokens", "max_completion_tokens") else "max_tokens"] = max_tokens
    reasoning = str(config.get("reasoningEffort") or "").strip().lower()
    if reasoning in ("minimal", "low", "medium", "high"):
        payload["reasoning_effort"] = reasoning
    extra_body = config.get("extraBody") or {}
    if isinstance(extra_body, dict) and extra_body:
        if extra_body.get("stream"):
            raise AgentError("当前 Agent 桥接暂不支持 stream=true 流式响应，请从额外请求体中移除 stream。")
        payload.update(extra_body)
        payload["model"] = config["model"]
        payload["messages"] = messages
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"
    try:
        return _complete_post(config, payload)
    except AgentNetworkError as exc:
        if getattr(exc, "kind", "connection") == "timeout":
            raise
        fallback_payload, fallback_field, original_limit = _max_tokens_fallback(payload)
        if fallback_payload is None:
            raise
        try:
            result = _complete_post(config, fallback_payload, retries=1)
        except AgentNetworkError as fallback_exc:
            last_error = str(fallback_exc).split("可能原因", 1)[0].strip().rstrip("，。")
            raise AgentNetworkError(
                f"Agent API 上游持续中断连接：首次已自动重试 {exc.retries} 次仍失败；"
                f"随后将最大输出从 {original_limit:,} 降到 {FALLBACK_MAX_TOKENS:,} tokens 再重试 {fallback_exc.retries} 次，"
                f"仍失败。最后一次错误：{last_error}。请稍后重试；若仍反复出现，"
                "请在“API 设置”中进一步降低“最大输出”/“上下文大小”，或更换模型。",
                retries=fallback_exc.retries,
                elapsed=fallback_exc.elapsed,
            ) from fallback_exc
        except AgentError as fallback_exc:
            raise AgentError(
                f"已尝试把最大输出从 {original_limit:,} 降到 {FALLBACK_MAX_TOKENS:,} tokens 重试，仍失败：{fallback_exc}"
            ) from fallback_exc
        result["fallback"] = {
            "reason": "upstream_connection_closed",
            "field": fallback_field,
            "originalMaxTokens": original_limit,
            "maxTokens": FALLBACK_MAX_TOKENS,
        }
        return result


def test_connection(body):
    """Send a tiny chat request using the pending settings without saving them."""
    current = _read()
    config = _validated_config(body or {}, current)
    if not config["model"].strip():
        raise AgentError("请先填写模型名称。")
    if not config["baseUrl"].strip():
        raise AgentError("请先填写 API Base URL。")
    field = config.get("maxTokensField", "max_tokens")
    field = field if field in ("max_tokens", "max_completion_tokens") else "max_tokens"
    payload = {
        "model": config["model"],
        "messages": [
            {"role": "system", "content": "You are a connection test. Reply with exactly: OK"},
            {"role": "user", "content": "ping"},
        ],
        "temperature": 0,
        field: 32,
    }
    result = _post_json(config, payload, timeout=TEST_TIMEOUT, max_bytes=2 * 1024 * 1024, retries=1)
    content, _ = _message_parts(result["message"].get("content"))
    return {
        "ok": True,
        "model": config["model"],
        "reply": content.strip()[:200],
        "finish_reason": result.get("finish_reason"),
        "usage": result.get("usage"),
    }
