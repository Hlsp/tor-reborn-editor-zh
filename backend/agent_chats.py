"""Persistent local conversation history for the built-in Agent.

Chats are stored in editor/agent-chats.json (or TOR_AGENT_CHATS). The file is
local to this editor folder and never sent anywhere except as part of the
normal Agent conversation API calls the user explicitly starts.
"""

import json
import os
import re
import threading
import time
from pathlib import Path
from uuid import uuid4

HERE = Path(__file__).resolve().parents[1]
CHATS_PATH = Path(os.environ.get("TOR_AGENT_CHATS") or (HERE / "agent-chats.json"))
MAX_CHATS = 60
MAX_MESSAGES = 240
MAX_CHAT_BYTES = 12 * 1024 * 1024
MAX_USER_CONTENT = 600_000
MAX_ASSISTANT_CONTENT = 600_000
MAX_TOOL_CONTENT = 50_000
MAX_REASONING = 100_000
MAX_TITLE = 80
ID_PATTERN = re.compile(r"[A-Za-z0-9_-]{8,64}")
_LOCK = threading.Lock()


def _now():
    return time.strftime("%Y-%m-%d %H:%M:%S")


def _empty():
    return {"version": 1, "chats": []}


def _read():
    try:
        data = json.loads(CHATS_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return _empty()
    if not isinstance(data, dict) or not isinstance(data.get("chats"), list):
        return _empty()
    chats = []
    for row in data["chats"]:
        if not isinstance(row, dict):
            continue
        chat_id = row.get("id")
        messages = row.get("messages")
        if not isinstance(chat_id, str) or not ID_PATTERN.fullmatch(chat_id) or not isinstance(messages, list) or not messages:
            continue
        title = _clean_title(row.get("title")) or _derive_title(messages) or "新对话"
        created = row.get("createdAt") if isinstance(row.get("createdAt"), str) else _now()
        updated = row.get("updatedAt") if isinstance(row.get("updatedAt"), str) else created
        chats.append({"id": chat_id, "title": title, "createdAt": created, "updatedAt": updated, "messages": messages})
    return {"version": 1, "chats": chats}


def _write(data):
    CHATS_PATH.parent.mkdir(parents=True, exist_ok=True)
    temp = CHATS_PATH.with_suffix(CHATS_PATH.suffix + ".tmp")
    temp.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
    os.replace(temp, CHATS_PATH)


def _summary(chat):
    return {
        "id": chat["id"],
        "title": chat["title"],
        "createdAt": chat["createdAt"],
        "updatedAt": chat["updatedAt"],
        "messageCount": len(chat["messages"]),
    }


def _clean_title(value):
    if not isinstance(value, str):
        return ""
    cleaned = re.sub(r"[\x00-\x1f\x7f]+", " ", value)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:MAX_TITLE]


def _derive_title(messages):
    for message in messages:
        if message.get("role") != "user":
            continue
        text = message.get("content")
        if not isinstance(text, str):
            continue
        text = re.sub(r"\s+", " ", text).strip()
        if text:
            return text if len(text) <= 36 else text[:36].rstrip() + "…"
    return ""


def _clean_usage(value):
    if not isinstance(value, dict):
        return None
    out = {}
    for key in ("prompt_tokens", "completion_tokens", "total_tokens", "input_tokens", "output_tokens"):
        number = value.get(key)
        if isinstance(number, (int, float)) and not isinstance(number, bool):
            out[key] = number
    return out or None


def _clean_tool_calls(value):
    if not isinstance(value, list):
        return []
    out = []
    for index, row in enumerate(value[:30]):
        if not isinstance(row, dict):
            continue
        function = row.get("function") if isinstance(row.get("function"), dict) else {}
        name = function.get("name")
        if not isinstance(name, str) or not name.strip():
            continue
        arguments = function.get("arguments", "")
        if isinstance(arguments, (dict, list)):
            try:
                arguments = json.dumps(arguments, ensure_ascii=False)
            except (TypeError, ValueError):
                arguments = ""
        elif not isinstance(arguments, str):
            arguments = "" if arguments is None else str(arguments)
        call_id = row.get("id")
        if not isinstance(call_id, str) or not call_id.strip():
            call_id = f"call_{uuid4().hex[:12]}_{index + 1}"
        out.append({
            "id": call_id[:200],
            "type": "function",
            "function": {"name": name.strip()[:200], "arguments": arguments[:300000]},
        })
    return out


def _clean_messages(value):
    if not isinstance(value, list) or not value:
        raise ValueError("对话内容为空。")
    out = []
    for row in value:
        if not isinstance(row, dict):
            continue
        role = row.get("role")
        if role not in ("user", "assistant", "tool"):
            continue
        content = row.get("content")
        if content is None:
            content = ""
        elif not isinstance(content, str):
            try:
                content = json.dumps(content, ensure_ascii=False)
            except (TypeError, ValueError):
                content = str(content)
        if role == "user":
            text = content[:MAX_USER_CONTENT]
            if not text:
                continue
            out.append({"role": "user", "content": text})
        elif role == "assistant":
            clean = {"role": "assistant", "content": content[:MAX_ASSISTANT_CONTENT]}
            reasoning = row.get("reasoning")
            if isinstance(reasoning, str) and reasoning.strip():
                clean["reasoning"] = reasoning[:MAX_REASONING]
            calls = _clean_tool_calls(row.get("tool_calls"))
            if calls:
                clean["tool_calls"] = calls
            usage = _clean_usage(row.get("usage"))
            if usage:
                clean["usage"] = usage
            finish = row.get("finishReason")
            if isinstance(finish, str) and finish.strip():
                clean["finishReason"] = finish.strip()[:40]
            if not clean["content"] and "tool_calls" not in clean and "reasoning" not in clean:
                continue
            out.append(clean)
        else:
            call_id = row.get("tool_call_id")
            if not isinstance(call_id, str) or not call_id.strip():
                continue
            out.append({"role": "tool", "tool_call_id": call_id[:200], "content": content[:MAX_TOOL_CONTENT]})
    if not out:
        raise ValueError("对话内容为空或格式无效。")
    return _cap_messages(out)


def _cap_messages(messages):
    if len(messages) <= MAX_MESSAGES:
        return messages
    groups = []
    for message in messages:
        if message["role"] == "user" or not groups:
            groups.append([message])
        else:
            groups[-1].append(message)
    kept = []
    count = 0
    for group in reversed(groups):
        if kept and count + len(group) > MAX_MESSAGES:
            break
        if not kept and len(group) > MAX_MESSAGES:
            group = group[-MAX_MESSAGES:]
        kept.insert(0, group)
        count += len(group)
    return [message for group in kept for message in group]


def _chat_size(chat):
    return len(json.dumps(chat, ensure_ascii=False).encode("utf-8"))


def _fit_chat(chat):
    """Trim oldest complete turns (and then oversized fields) to keep storage bounded."""
    if _chat_size(chat) <= MAX_CHAT_BYTES:
        return chat
    messages = chat["messages"]
    groups = []
    for message in messages:
        if message["role"] == "user" or not groups:
            groups.append([message])
        else:
            groups[-1].append(message)
    kept = []
    for group in reversed(groups):
        candidate = [message for kept_group in [group, *kept] for message in kept_group]
        trial = {**chat, "messages": candidate}
        if kept and _chat_size(trial) > MAX_CHAT_BYTES:
            break
        kept.insert(0, group)
    messages = [message for group in kept for message in group]
    chat = {**chat, "messages": messages}
    if _chat_size(chat) <= MAX_CHAT_BYTES:
        return chat
    # A single enormous turn: shorten tool results, reasoning, then long text.
    for limit in (4000, 1000):
        trimmed = []
        for message in chat["messages"]:
            message = dict(message)
            if message["role"] == "tool":
                message["content"] = str(message.get("content", ""))[:limit]
            elif message["role"] == "assistant":
                if "reasoning" in message:
                    message["reasoning"] = str(message["reasoning"])[:max(2000, limit * 2)]
                if "tool_calls" in message:
                    calls = []
                    for call in message["tool_calls"]:
                        call = {**call, "function": {**call.get("function", {}), "arguments": str(call.get("function", {}).get("arguments", ""))[:max(2000, limit * 2)]}}
                        calls.append(call)
                    message["tool_calls"] = calls
            trimmed.append(message)
        chat = {**chat, "messages": trimmed}
        if _chat_size(chat) <= MAX_CHAT_BYTES:
            return chat
    # Final safety net: keep the newest messages with bounded text.
    trimmed = []
    for message in reversed(chat["messages"]):
        message = dict(message)
        message["content"] = str(message.get("content", ""))[:200000]
        message.pop("reasoning", None)
        candidate = [message, *trimmed]
        trial = {**chat, "messages": candidate}
        if trimmed and _chat_size(trial) > MAX_CHAT_BYTES:
            break
        trimmed = candidate
        chat = trial
    return chat


def list_chats():
    with _LOCK:
        data = _read()
    chats = sorted(data["chats"], key=lambda row: (row.get("updatedAt", ""), row.get("createdAt", ""), row.get("id", "")), reverse=True)
    return {"chats": [_summary(chat) for chat in chats]}


def get_chat(chat_id):
    if not isinstance(chat_id, str) or not ID_PATTERN.fullmatch(chat_id):
        raise FileNotFoundError("对话记录不存在。")
    with _LOCK:
        data = _read()
        chat = next((row for row in data["chats"] if row["id"] == chat_id), None)
    if chat is None:
        raise FileNotFoundError("对话记录不存在。")
    return {"chat": chat}


def save_chat(body):
    if not isinstance(body, dict):
        raise ValueError("无效的对话记录请求。")
    chat_id = body.get("id")
    if chat_id is None or (isinstance(chat_id, str) and not chat_id.strip()):
        chat_id = uuid4().hex
    elif not isinstance(chat_id, str) or not ID_PATTERN.fullmatch(chat_id):
        raise ValueError("无效的对话 ID。")
    messages = _clean_messages(body.get("messages"))
    title = _clean_title(body.get("title")) or _derive_title(messages) or "新对话"
    now = _now()
    with _LOCK:
        data = _read()
        chats = data["chats"]
        existing = next((row for row in chats if row["id"] == chat_id), None)
        created = existing["createdAt"] if existing else now
        if isinstance(body.get("createdAt"), str) and body["createdAt"].strip() and not existing:
            created = body["createdAt"].strip()[:40]
        chat = {"id": chat_id, "title": title, "createdAt": created, "updatedAt": now, "messages": messages}
        chat = _fit_chat(chat)
        if existing is None:
            chats.append(chat)
        else:
            chats[chats.index(existing)] = chat
        chats.sort(key=lambda row: (row.get("updatedAt", ""), row.get("createdAt", ""), row.get("id", "")), reverse=True)
        if len(chats) > MAX_CHATS:
            del chats[MAX_CHATS:]
        _write({"version": 1, "chats": chats})
    return {"chat": _summary(chat)}


def delete_chat(body):
    if not isinstance(body, dict) or not isinstance(body.get("id"), str) or not ID_PATTERN.fullmatch(body["id"]):
        raise ValueError("无效的对话 ID。")
    chat_id = body["id"]
    with _LOCK:
        data = _read()
        chats = data["chats"]
        kept = [row for row in chats if row["id"] != chat_id]
        deleted = len(kept) != len(chats)
        if deleted:
            _write({"version": 1, "chats": kept})
    return {"ok": True, "deleted": deleted}
