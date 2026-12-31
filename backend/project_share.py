"""Portable project share packages (.torpack).

A share package is a ZIP archive containing tor-share.json, project.json and the
project's changed files under files/. Export never includes game files outside
the project; import validates every path and checksum before creating a new
project and never touches the installed game.
"""

import hashlib
import io
import json
import os
import re
import shutil
import struct
import zipfile
import zlib
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from uuid import uuid4

from . import project_merge

FORMAT = "tor-editor-project-share"
VERSION = 1
MANIFEST_NAME = "tor-share.json"
PROJECT_FILE = "project.json"
README_NAME = "README.txt"
MAX_PACKAGE_BYTES = 256 * 1024 * 1024
MAX_UNCOMPRESSED_BYTES = 512 * 1024 * 1024
MAX_FILE_BYTES = 128 * 1024 * 1024
MAX_META_BYTES = 16 * 1024 * 1024
MAX_MANIFEST_BYTES = 1024 * 1024
MAX_ENTRIES = 2000
MAX_DESCRIPTION = 4000
PROJECT_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9 _\-().']{0,59}")
HASH = re.compile(r"[0-9a-f]{40}")


def _sha1(data):
    return hashlib.sha1(data).hexdigest()


def _sha256(data):
    return hashlib.sha256(data).hexdigest()


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _text(value, limit, label, *, required=False):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ValueError(f"{label}必须是文本。")
    value = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    if len(value) > limit:
        raise ValueError(f"{label}不能超过 {limit} 个字符。")
    if any(ord(char) < 32 and char not in ("\n", "\t") for char in value):
        raise ValueError(f"{label}包含无效的控制字符。")
    if required and not value:
        raise ValueError(f"{label}不能为空。")
    return value


def _safe_rel(rel):
    if not isinstance(rel, str) or not rel or len(rel) > 240:
        raise ValueError("分享包包含无效的项目文件路径。")
    if "\\" in rel or "\x00" in rel or rel.startswith("/") or re.match(r"^[A-Za-z]:", rel):
        raise ValueError(f"分享包包含不安全的文件路径：{rel!r}")
    if any(ord(char) < 32 for char in rel):
        raise ValueError(f"分享包包含无效的文件路径：{rel!r}")
    parts = rel.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise ValueError(f"分享包包含不安全的文件路径：{rel!r}")
    if PurePosixPath(rel).suffix.lower() not in (".dat", ".bin"):
        raise ValueError(f"项目文件必须是 .dat 或 .bin：{rel}")
    if rel.casefold() == "filetable.bin":
        raise ValueError("FileTable.bin 不应出现在项目文件中。")
    return rel


def _safe_zip_name(name):
    if not isinstance(name, str) or not name or len(name) > 320:
        raise ValueError("分享包包含无效的压缩包路径。")
    if "\\" in name or "\x00" in name or name.startswith("/") or re.match(r"^[A-Za-z]:", name):
        raise ValueError(f"分享包包含不安全的压缩包路径：{name!r}")
    if any(ord(char) < 32 for char in name):
        raise ValueError(f"分享包包含无效的压缩包路径：{name!r}")
    parts = name.split("/")
    if any(part in ("", ".", "..") for part in parts):
        raise ValueError(f"分享包包含不安全的压缩包路径：{name!r}")
    return name


def _unique_project_name(config, preferred):
    text = str(preferred or "").strip()
    cleaned = re.sub(r"[^A-Za-z0-9 _\-().']+", " ", text)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" .-_")
    cleaned = cleaned.lstrip(".")
    if not cleaned or not re.match(r"^[A-Za-z0-9]", cleaned):
        cleaned = "Shared Project"
    base = cleaned[:60].strip() or "Shared Project"
    existing = set()
    if config.project_root.is_dir():
        existing = {path.name.casefold() for path in config.project_root.iterdir()}
    name = base
    number = 2
    while name.casefold() in existing:
        suffix = f" ({number})"
        name = base[: 60 - len(suffix)].rstrip() + suffix
        number += 1
    if not PROJECT_NAME.fullmatch(name):
        name = "Shared Project"
        number = 2
        while name.casefold() in existing:
            name = f"Shared Project ({number})"
            number += 1
    return name


def _check_assets(meta, files):
    if not isinstance(meta, dict):
        raise ValueError("分享包的 project.json 格式无效。")
    check = json.loads(json.dumps(meta))
    editor = check.get("editor")
    if editor is None:
        editor = {}
    elif not isinstance(editor, dict):
        raise ValueError("分享包的项目设置格式无效。")
    if "customCharacters" not in editor and isinstance(check.get("customCharacters"), list):
        editor["customCharacters"] = check["customCharacters"]
    check["editor"] = editor
    try:
        project_merge.validate_assets(check, files)
    except (ValueError, KeyError, TypeError, IndexError, struct.error) as exc:
        raise ValueError(f"分享包内容校验失败：{exc}") from exc


def export_package(config, body):
    """Build a .torpack for a saved project. Returns (zip bytes, suggested filename)."""
    if not isinstance(body, dict):
        raise ValueError("无效的分享包导出请求。")
    name = body.get("project")
    if not isinstance(name, str) or not name.strip():
        raise ValueError("请先打开要导出的项目。")
    name = name.strip()
    title = _text(body.get("title", name), 120, "分享包名称") or name
    author = _text(body.get("author", ""), 80, "作者")
    description = _text(body.get("description", ""), MAX_DESCRIPTION, "说明")
    with config.write_lock:
        try:
            meta, files = project_merge.load_project(config, name)
        except FileNotFoundError as exc:
            raise ValueError(f'找不到项目“{name}”。') from exc
        if len(files) > MAX_ENTRIES:
            raise ValueError(f"项目包含的文件过多（上限 {MAX_ENTRIES} 个）。")
        total_uncompressed = 0
        for rel, (_, data) in files.items():
            if len(data) > MAX_FILE_BYTES:
                raise ValueError(f"项目文件过大，无法打包：{rel}")
            total_uncompressed += len(data)
            if total_uncompressed > MAX_UNCOMPRESSED_BYTES:
                raise ValueError("项目总大小超过分享包上限，无法打包。")
        _check_assets(meta, files)
        project = json.loads(json.dumps(meta, ensure_ascii=False))
        project.setdefault("name", name)
        project.setdefault("files", {})
        project_bytes = json.dumps(project, indent=1, ensure_ascii=False).encode("utf-8")
        manifest = {
            "format": FORMAT,
            "version": VERSION,
            "packageId": uuid4().hex,
            "title": title,
            "author": author,
            "description": description,
            "created": _now_iso(),
            "sourceProject": name,
            "fileCount": len(files),
            "totalSize": total_uncompressed,
            "projectJsonSha256": _sha256(project_bytes),
            "files": [{"path": rel, "size": len(data), "sha1": _sha1(data)} for rel, (_, data) in sorted(files.items())],
        }
        manifest_bytes = json.dumps(manifest, indent=2, ensure_ascii=False).encode("utf-8")
        readme = (
            "TO:R Editor 分享包\n"
            "================\n\n"
            "在接收者的 TO:R Editor 中打开：文件 → 导入分享包…，选择本 .torpack 文件。\n"
            "导入后可在“文件 → 将项目应用到游戏…”中预览并安装到游戏；原文件会自动备份。\n"
            "本分享包只包含项目修改的文件与项目设置，不包含游戏本体文件。\n"
        ).encode("utf-8")
        out = io.BytesIO()
        try:
            with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
                archive.writestr(MANIFEST_NAME, manifest_bytes)
                archive.writestr(PROJECT_FILE, project_bytes)
                archive.writestr(README_NAME, readme)
                for rel, (_, data) in sorted(files.items()):
                    archive.writestr("files/" + rel, data)
        except (OSError, ValueError) as exc:
            raise ValueError(f"生成分享包失败：{exc}") from exc
        data = out.getvalue()
        if len(data) > MAX_PACKAGE_BYTES:
            raise ValueError("项目过大，生成的分享包超过 256 MB 上限。")
    safe_title = re.sub(r"[\\/:*?\"<>|\x00-\x1f]+", "_", title).strip(" .") or "project-share"
    return data, safe_title + ".torpack"


def _read_entry(archive, info, limit):
    try:
        with archive.open(info) as handle:
            data = handle.read(limit + 1)
    except (zipfile.BadZipFile, zlib.error, RuntimeError, OSError) as exc:
        raise ValueError("分享包数据损坏或无法解压。") from exc
    if len(data) > limit:
        raise ValueError(f"分享包内文件过大：{info.filename}")
    return data


def import_package(config, raw, now):
    """Validate and import a .torpack into a new project without touching the game."""
    if not isinstance(raw, (bytes, bytearray)) or not raw:
        raise ValueError("分享包文件为空。")
    if len(raw) > MAX_PACKAGE_BYTES:
        raise ValueError("分享包文件过大（上限 256 MB）。")
    try:
        archive = zipfile.ZipFile(io.BytesIO(raw), "r")
    except zipfile.BadZipFile as exc:
        raise ValueError("不是有效的分享包：需要由编辑器导出的 .torpack 文件。") from exc
    with archive:
        infos = archive.infolist()
        if not infos or len(infos) > MAX_ENTRIES + 16:
            raise ValueError("分享包文件数量异常。")
        entries = {}
        total_declared = 0
        for info in infos:
            name = info.filename
            if name.endswith("/"):
                continue
            if info.flag_bits & 0x1:
                raise ValueError("分享包包含加密文件，无法导入。")
            name = _safe_zip_name(name)
            key = name.casefold()
            if key in entries:
                raise ValueError(f"分享包包含重复路径：{name}")
            if info.file_size > MAX_FILE_BYTES:
                raise ValueError(f"分享包内文件过大：{name}")
            total_declared += info.file_size
            if total_declared > MAX_UNCOMPRESSED_BYTES:
                raise ValueError("分享包解压后体积超过上限。")
            entries[key] = (name, info)
        for required in (MANIFEST_NAME, PROJECT_FILE):
            if required.casefold() not in entries:
                raise ValueError(f"分享包缺少必要文件：{required}")
        for name, _ in entries.values():
            if name in (MANIFEST_NAME, PROJECT_FILE, README_NAME):
                continue
            if not name.startswith("files/"):
                raise ValueError(f"分享包包含未识别的文件：{name}")
        manifest_info = entries[MANIFEST_NAME.casefold()][1]
        project_info = entries[PROJECT_FILE.casefold()][1]
        manifest_bytes = _read_entry(archive, manifest_info, MAX_MANIFEST_BYTES)
        project_bytes = _read_entry(archive, project_info, MAX_META_BYTES)
        try:
            manifest = json.loads(manifest_bytes.decode("utf-8"))
            project_json = json.loads(project_bytes.decode("utf-8"))
        except (UnicodeError, ValueError) as exc:
            raise ValueError("分享包内的 JSON 文件损坏。") from exc
        if not isinstance(manifest, dict):
            raise ValueError("分享包清单格式无效。")
        if manifest.get("format") != FORMAT:
            raise ValueError("不是 TO:R Editor 项目分享包（tor-share.json 格式不匹配）。")
        if manifest.get("version") != VERSION:
            raise ValueError("分享包版本不受支持；请使用匹配版本的编辑器。")
        if manifest.get("projectJsonSha256") != _sha256(project_bytes):
            raise ValueError("分享包的 project.json 校验失败，文件可能已损坏。")
        title = _text(manifest.get("title", ""), 120, "分享包名称") or "未命名分享包"
        author = _text(manifest.get("author", ""), 80, "作者")
        description = _text(manifest.get("description", ""), MAX_DESCRIPTION, "说明")
        if not isinstance(project_json, dict):
            raise ValueError("分享包的 project.json 格式无效。")
        meta = project_json
        if not isinstance(meta.get("editor", {}), dict):
            raise ValueError("分享包的项目设置格式无效。")
        project_name = meta.get("name")
        if not isinstance(project_name, str) or len(project_name) > 200:
            project_name = title
        raw_files = meta.get("files")
        if not isinstance(raw_files, dict):
            raise ValueError("分享包的 project.json 缺少文件清单。")
        files_data = {}
        listed_zips = set()
        seen = set()
        total_files_bytes = 0
        for rel, entry in raw_files.items():
            rel = _safe_rel(rel)
            folded = rel.casefold()
            if folded in seen:
                raise ValueError(f"分享包包含重复的项目文件路径：{rel}")
            seen.add(folded)
            if not isinstance(entry, dict):
                raise ValueError(f"分享包的文件信息无效：{rel}")
            size = entry.get("size")
            sha1 = entry.get("sha1")
            base = entry.get("base")
            if isinstance(size, bool) or not isinstance(size, int) or size < 0 or size > MAX_FILE_BYTES:
                raise ValueError(f"分享包的文件大小无效：{rel}")
            if not isinstance(sha1, str) or not HASH.fullmatch(sha1):
                raise ValueError(f"分享包的文件校验值无效：{rel}")
            if base is not None and (not isinstance(base, str) or not HASH.fullmatch(base)):
                raise ValueError(f"分享包的原始文件校验值无效：{rel}")
            zip_name = "files/" + rel
            found = entries.get(zip_name.casefold())
            if not found or found[0] != zip_name:
                raise ValueError(f"分享包缺少项目文件：{rel}")
            data = _read_entry(archive, found[1], MAX_FILE_BYTES)
            if len(data) != size or _sha1(data) != sha1:
                raise ValueError(f"分享包的文件校验失败：{rel}")
            total_files_bytes += len(data)
            if total_files_bytes > MAX_UNCOMPRESSED_BYTES:
                raise ValueError("分享包解压后体积超过上限。")
            files_data[rel] = (base, data)
            listed_zips.add(zip_name.casefold())
        for zip_name, (name, info) in entries.items():
            if name.startswith("files/") and zip_name not in listed_zips:
                raise ValueError(f"分享包包含未登记的项目文件：{name}")
        manifest_files = manifest.get("files")
        if manifest_files is not None:
            if not isinstance(manifest_files, list) or len(manifest_files) != len(files_data):
                raise ValueError("分享包清单与实际文件不一致。")
            manifest_map = {}
            for row in manifest_files:
                if not isinstance(row, dict) or not isinstance(row.get("path"), str):
                    raise ValueError("分享包清单的文件列表无效。")
                manifest_map[row["path"]] = row
            for rel, (_, data) in files_data.items():
                row = manifest_map.get(rel)
                if not row or row.get("size") != len(data) or row.get("sha1") != _sha1(data):
                    raise ValueError(f"分享包清单与文件不一致：{rel}")
        if manifest.get("fileCount") not in (None, len(files_data)):
            raise ValueError("分享包清单的文件数量与实际不一致。")
        _check_assets(meta, files_data)
        # Compatibility check against the receiving game's current files.
        same = compatible = 0
        conflicts, missing_base = [], []
        for rel, (base, data) in files_data.items():
            path = config.resolve(rel)
            if config.rel(path) != rel:
                raise ValueError(f"分享包包含不安全的文件路径：{rel}")
            try:
                current = _sha1(path.read_bytes()) if path.is_file() else None
            except OSError:
                current = None
            desired = _sha1(data)
            if current == desired:
                same += 1
            elif current == base:
                compatible += 1
            elif current is None and base is not None:
                missing_base.append(rel)
            else:
                conflicts.append(rel)
        with config.write_lock:
            target_name = _unique_project_name(config, project_name)
            config.project_root.mkdir(parents=True, exist_ok=True)
            stage = config.project_root / (".share-stage-" + uuid4().hex)
            stage.mkdir()
            try:
                draft = stage / target_name
                (draft / "files").mkdir(parents=True)
                for rel, (_, data) in files_data.items():
                    copy = draft / "files" / rel
                    copy.parent.mkdir(parents=True, exist_ok=True)
                    copy.write_bytes(data)
                meta = json.loads(json.dumps(meta, ensure_ascii=False))
                meta["name"] = target_name
                meta["saved"] = now()
                if not isinstance(meta.get("created"), str) or not meta.get("created"):
                    meta["created"] = meta["saved"]
                (draft / PROJECT_FILE).write_text(json.dumps(meta, indent=1, ensure_ascii=False), encoding="utf-8")
                target = config.project_dir(target_name)
                if target.exists() or target.is_symlink():
                    raise FileExistsError(f'项目“{target_name}”已存在，请重试导入。')
                os.rename(draft, target)
            except Exception:
                shutil.rmtree(stage, ignore_errors=True)
                raise
            else:
                shutil.rmtree(stage, ignore_errors=True)
    return {
        "ok": True,
        "project": target_name,
        "sourceProject": project_name,
        "title": title,
        "author": author,
        "description": description,
        "created": manifest.get("created") if isinstance(manifest.get("created"), str) else None,
        "fileCount": len(files_data),
        "totalSize": total_files_bytes,
        "files": [{"path": rel, "size": len(data)} for rel, (_, data) in sorted(files_data.items())],
        "compatibility": {
            "same": same,
            "compatible": compatible,
            "conflictCount": len(conflicts),
            "conflicts": conflicts[:50],
            "missingBaseCount": len(missing_base),
            "missingBase": missing_base[:50],
        },
    }
