"""Read one frame from in-memory MP4 bytes. Never pass a URL or filename to FFmpeg."""

from io import BytesIO
import sys
import av


def decode(raw, seconds):
    if not 0 <= seconds <= 86400 or raw[4:8] != b"ftyp":
        raise ValueError("只支持普通 MP4 文件和 0 至 86400 秒内的时间点")
    with av.open(
        BytesIO(raw),
        mode="r",
        format="mov",
        options={
            "enable_drefs": "0",
            "use_absolute_path": "0",
            "protocol_whitelist": "pipe",
        },
    ) as video:
        if not video.streams.video:
            raise ValueError("文件没有视频轨道")
        stream = video.streams.video[0]
        if stream.codec_context.name not in ("h264", "hevc", "mpeg4", "av1", "vp9"):
            raise ValueError("未支持的视频编码")
        if not 0 < stream.width * stream.height <= 10_000_000:
            raise ValueError("视频帧尺寸超限")
        start = stream.start_time or 0
        if seconds:
            video.seek(start + int(seconds / stream.time_base), stream=stream, backward=True)
        for i, frame in enumerate(video.decode(stream)):
            if i > 360:
                break
            if frame.pts is None:
                continue
            when = float((frame.pts - start) * stream.time_base)
            if when + 0.0001 < seconds:
                continue
            if frame.width * frame.height > 10_000_000:
                raise ValueError("视频帧尺寸超限")
            image = frame.to_image()
            image.thumbnail((1600, 1600))
            return when, image
    raise ValueError("指定时间附近未找到可解码帧")


if __name__ == "__main__":
    t, image = decode(sys.stdin.buffer.read(), float(sys.argv[1]))
    sys.stdout.buffer.write((f"{t:.3f}\n").encode("ascii"))
    image.save(sys.stdout.buffer, "PNG")
