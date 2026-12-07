"""把一个目录发布成作品（给 CI 用，docs/m5-contract.md §7）。四种语言行为一样：

- 跳过 `.` 开头的文件和目录（还有符号链接）；路径用 `/`，按路径排；
- 按扩展名分：html、css、js、json、svg、md……按 UTF-8 文本发（content），别的按 base64 发（content_base64）；
  扩展名像文本、内容不是 UTF-8 的也按二进制发；
- 单个文件超过 max_file_size（默认 100 MB，和服务器的 OAA_MAX_UPLOAD_MB 默认值一样）时，不发请求，抛 FileTooLargeError；
- 不给 artifact_id 就新建（可以给 type、title、parent_id、workspace、label、capabilities）；
  给了就带 base_version 发新版本（mode 默认 replace：目录就是作品的全部），中间有人发过新版本时抛 ConflictError，
  `e.details["live_version"]` 是最新版本号；
- 返回发布后的作品（ArtifactView）。

```python
art = oad.publish_dir(client, "dist", title="周报")
art = oad.publish_dir(client, "dist", artifact_id=art.id, base_version=art.live_version, label=os.environ["GIT_SHA"])
```
"""
from __future__ import annotations

import base64
import os
from typing import Any, Dict, List, Mapping, Optional, Union

from ._errors import OADError
from ._generated.models import ArtifactView

__all__ = ["publish_dir", "publish_dir_async", "read_artifact_dir", "FileTooLargeError", "TEXT_EXTENSIONS", "DEFAULT_MAX_FILE_SIZE"]

#: 按 UTF-8 文本发的扩展名（别的按 base64 发）
TEXT_EXTENSIONS = frozenset(
    "html htm css js mjs cjs jsx ts tsx json map webmanifest txt md csv tsv svg xml yaml yml toml".split()
)
#: 单个文件默认最多多大（字节）：100 MB，和服务器的 OAA_MAX_UPLOAD_MB 默认值一样
DEFAULT_MAX_FILE_SIZE = 100 * 1024 * 1024


class FileTooLargeError(OADError):
    """publish_dir 时有个文件太大（没发请求）。path 是目录里的相对路径，size、limit 是字节。"""

    def __init__(self, path: str, size: int, limit: int) -> None:
        super().__init__(f"{path} 有 {size / 1048576:.1f} MB，超过了单个文件的上限 {limit / 1048576:.1f} MB（max_file_size）")
        self.path = path
        self.size = size
        self.limit = limit


def read_artifact_dir(path: Union[str, "os.PathLike[str]"], max_file_size: int = DEFAULT_MAX_FILE_SIZE) -> List[Dict[str, str]]:
    """目录里要发的文件：[{path, content} 或 {path, content_base64}]，按路径排。"""
    root = os.fspath(path)
    out: List[Dict[str, str]] = []

    def walk(abs_dir: str, rel: str) -> None:
        # 按名字排着走：几个文件都超大时报哪个不随文件系统变（Go、JS 的遍历本来就是这个顺序）
        with os.scandir(abs_dir) as it:
            entries = sorted(it, key=lambda e: e.name)
        for e in entries:
            if e.name.startswith("."):
                continue
            r = f"{rel}/{e.name}" if rel else e.name
            if e.is_symlink():
                continue
            if e.is_dir():
                walk(e.path, r)
            elif e.is_file():
                size = e.stat().st_size
                if size > max_file_size:
                    raise FileTooLargeError(r, size, max_file_size)
                with open(e.path, "rb") as f:
                    data = f.read()
                ext = e.name.rsplit(".", 1)[-1].lower() if "." in e.name else ""
                text: Optional[str] = None
                if ext in TEXT_EXTENSIONS:
                    try:
                        text = data.decode("utf-8")
                    except UnicodeDecodeError:
                        text = None  # 扩展名像文本、内容不是 UTF-8：按二进制发
                if text is not None:
                    out.append({"path": r, "content": text})
                else:
                    out.append({"path": r, "content_base64": base64.b64encode(data).decode("ascii")})

    walk(root, "")
    out.sort(key=lambda f: f["path"])
    return out


def _args(
    files: List[Dict[str, str]],
    path: str,
    *,
    type: Optional[str],
    title: Optional[str],
    parent_id: Optional[str],
    label: Optional[str],
    capabilities: Optional[Mapping[str, Any]],
) -> Dict[str, Any]:
    if not files:
        raise OADError(f"{path} 里没有要发布的文件（. 开头的不算）")
    kw: Dict[str, Any] = {"files": files}
    for k, v in (("type", type), ("title", title), ("parent_id", parent_id), ("label", label), ("capabilities", capabilities)):
        if v is not None:
            kw[k] = v
    return kw


def publish_dir(
    client: Any,
    path: Union[str, "os.PathLike[str]"],
    *,
    artifact_id: Optional[str] = None,
    base_version: Optional[int] = None,
    workspace: Optional[str] = None,
    type: Optional[str] = None,
    title: Optional[str] = None,
    parent_id: Optional[str] = None,
    label: Optional[str] = None,
    capabilities: Optional[Mapping[str, Any]] = None,
    mode: str = "replace",
    max_file_size: int = DEFAULT_MAX_FILE_SIZE,
) -> ArtifactView:
    """把目录 path 发布成作品：不给 artifact_id 新建，给了带 base_version 发新版本。返回发布后的作品。"""
    files = read_artifact_dir(path, max_file_size)
    if artifact_id is None:
        kw = _args(files, os.fspath(path), type=type, title=title, parent_id=parent_id, label=label, capabilities=capabilities)
        return client.artifacts.create(workspace or client.default_workspace(), **kw)
    if base_version is None:
        raise OADError("publish_dir 发新版本要给 base_version（作品现在的 live_version）")
    kw = _args(files, os.fspath(path), type=None, title=None, parent_id=None, label=label, capabilities=capabilities)
    client.artifacts.publish(artifact_id, base_version=base_version, mode=mode, **kw)
    return client.artifacts.get(artifact_id)


async def publish_dir_async(
    client: Any,
    path: Union[str, "os.PathLike[str]"],
    *,
    artifact_id: Optional[str] = None,
    base_version: Optional[int] = None,
    workspace: Optional[str] = None,
    type: Optional[str] = None,
    title: Optional[str] = None,
    parent_id: Optional[str] = None,
    label: Optional[str] = None,
    capabilities: Optional[Mapping[str, Any]] = None,
    mode: str = "replace",
    max_file_size: int = DEFAULT_MAX_FILE_SIZE,
) -> ArtifactView:
    """publish_dir 的异步版（AsyncClient）。读目录是同步的。"""
    files = read_artifact_dir(path, max_file_size)
    if artifact_id is None:
        kw = _args(files, os.fspath(path), type=type, title=title, parent_id=parent_id, label=label, capabilities=capabilities)
        return await client.artifacts.create(workspace or await client.default_workspace(), **kw)
    if base_version is None:
        raise OADError("publish_dir 发新版本要给 base_version（作品现在的 live_version）")
    kw = _args(files, os.fspath(path), type=None, title=None, parent_id=None, label=label, capabilities=capabilities)
    await client.artifacts.publish(artifact_id, base_version=base_version, mode=mode, **kw)
    return await client.artifacts.get(artifact_id)
