"""Explicit media inspection. Only the existing public-URL reader performs downloads."""

from io import BytesIO
import base64
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import subprocess
from urllib.parse import urlsplit
from PIL import Image, ImageOps
from network import request, require_ok, WebError
from extract import lines

ROOT = Path(__file__).resolve().parent


def helper(command, data):
    try:
        result = subprocess.run(
            command,
            input=data,
            capture_output=True,
            timeout=18,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    except subprocess.TimeoutExpired as e:
        raise WebError("本地媒体解析超时") from e
    if result.returncode:
        raise WebError(
            "本地媒体解析失败 " + result.stderr.decode("utf8", "replace").strip().split("\n")[-1][:220]
        )
    return result.stdout


def ocr(image):
    if os.name != "nt":
        return "", "本机未配置 Windows 文字识别"
    shell = str(Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe")
    try:
        raw = helper([shell, "-NoProfile", "-NonInteractive", "-File", str(ROOT / "ocr.ps1")], image)
        text = raw.decode("utf8", "replace").strip()
        return re.sub(r"(?<=[\u3400-\u9fff]) +(?=[\u3400-\u9fff])", "", text), ""
    except (OSError, WebError) as err:
        return "", str(err)


def inspect_media(url, second=0, preview=False):
    r = require_ok(request(url))
    mime = r.headers.get("content-type", "").split(";")[0].lower().strip()
    data = r.data
    title = urlsplit(r.url).hostname
    when = ""
    if mime == "video/mp4" or data[4:8] == b"ftyp":
        python = os.environ.get("PI_WEB_VIDEO_PYTHON")
        if not python:
            raise WebError("视频取帧需要配置含 PyAV 和 Pillow 的解释器")
        output = helper([python, "-I", "-B", "-X", "utf8", str(ROOT / "frame.py"), str(second)], data)
        stamp, _, data = output.partition(b"\n")
        when = " 视频帧 " + stamp.decode("ascii") + " 秒"
        mime = "video/mp4"
    elif second:
        raise WebError("仅 MP4 可指定时间点")
    try:
        with Image.open(BytesIO(data), formats=["JPEG", "PNG", "GIF", "WEBP"]) as im:
            if im.width * im.height > 18_000_000:
                raise WebError("图片超过 1800 万像素")
            if not when:
                mime = Image.MIME.get(im.format, "image/unknown")
            im.thumbnail((1600, 1600))
            sample = ImageOps.exif_transpose(im).convert("RGBA")
            canvas = Image.new("RGB", sample.size, "white")
            canvas.paste(sample, mask=sample.getchannel("A"))
    except (Image.DecompressionBombError, OSError) as exc:
        raise WebError("图片格式或尺寸不受支持，限 PNG、JPEG、GIF 首帧、WebP 和 MP4") from exc
    payload = BytesIO()
    canvas.save(payload, "PNG")
    text, error = ocr(payload.getvalue())
    result = dict(
        url=r.url,
        title=title + when,
        mime=mime,
        rendered=False,
        scoped=True,
        links=[],
        lines=list(lines(text[:32000])) or ["未识别出可读文字"],
        truncated=len(text) > 32000,
        retrieved=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        warning="媒体 OCR 可能有误。"
        + (error or "")
        + ("" if preview else "当前只返回文字，不能凭此判断图中颜色、物体或数量。"),
    )
    if preview:
        jpg = BytesIO()
        canvas.save(jpg, "JPEG", quality=84)
        result["preview"] = base64.b64encode(jpg.getvalue()).decode("ascii")
    return result
