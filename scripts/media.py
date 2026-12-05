#!/usr/bin/env python3
"""Prepare local video frames and video covers for the publishing workflow."""

import argparse
import json
import math
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

from media_identity import file_lock, file_sha256, require_sha256


TIMESTAMP = r"(?:\d+:)?\d{1,2}:\d{2}[,.]\d{3}"
CUE_RANGE = re.compile(rf"^[ \t]*{TIMESTAMP}[ \t]*-->[ \t]*({TIMESTAMP})", re.MULTILINE)
SUBTITLE_FORMATS = {".srt", ".vtt", ".txt", ".ass", ".ssa"}


def existing_file(value):
    path = Path(value).expanduser().resolve()
    if not path.is_file():
        raise ValueError(f"找不到文件：{path}")
    return path


def tool_command(argv):
    if shutil.which(argv[0]) is None:
        raise ValueError(f"当前环境找不到 {argv[0]}。")
    return subprocess.run(argv, check=True, capture_output=True, encoding="utf-8", errors="replace")


def valid_duration(*values):
    for value in values:
        try:
            duration = float(value)
        except (TypeError, ValueError):
            continue
        if math.isfinite(duration) and duration > 0:
            return duration
    raise ValueError("没有读到有效的视频时长。")


def video_info(video):
    data = json.loads(tool_command([
        "ffprobe", "-v", "error", "-select_streams", "V:0", "-show_streams",
        "-show_format", "-of", "json", str(video),
    ]).stdout)
    if not data.get("streams"):
        raise ValueError("文件里没有可读取的视频画面。")
    stream = data["streams"][0]
    width, height = stream.get("width", 0), stream.get("height", 0)
    if not width or not height:
        raise ValueError("没有读到视频画面的分辨率。")
    rotation = next((side["rotation"] for side in stream.get("side_data_list", []) if "rotation" in side), None)
    if rotation is None:
        rotation = stream.get("tags", {}).get("rotate", 0)
    rotation = int(round(float(rotation)))
    if rotation % 180 == 90:
        width, height = height, width
    duration = valid_duration(stream.get("duration"), data.get("format", {}).get("duration"))
    audio = tool_command([
        "ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
        "stream=index", "-of", "csv=p=0", str(video),
    ]).stdout.strip()
    return {
        "video_path": str(video),
        "duration_seconds": round(duration, 3),
        "width": width,
        "height": height,
        "rotation_degrees": rotation,
        "video_codec": stream.get("codec_name"),
        "has_audio": bool(audio),
    }


def subtitle_seconds(timestamp):
    seconds = 0.0
    for part in timestamp.replace(",", ".").split(":"):
        seconds = seconds * 60 + float(part)
    return seconds


def read_subtitle(path):
    raw = path.read_bytes()
    if raw.startswith((b"\xff\xfe", b"\xfe\xff")):
        return raw.decode("utf-16")
    try:
        return raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return raw.decode("gb18030")


def subtitle_info(video, explicit_path, duration):
    adjacent = sorted(
        path for path in video.parent.iterdir()
        if path.is_file() and path.suffix.lower() in SUBTITLE_FORMATS
        and (path.stem == video.stem or path.stem.startswith(f"{video.stem}."))
    )
    if not adjacent:
        adjacent = sorted(
            path for path in video.parent.iterdir()
            if path.is_file() and path.suffix.lower() in {".srt", ".vtt", ".ass", ".ssa"}
        )
    info = {
        "status": "candidates" if adjacent else "missing",
        "path": None,
        "detected_paths": [str(path.resolve()) for path in adjacent],
        "end_seconds": None,
        "length_difference_seconds": None,
        "warnings": [],
    }
    if explicit_path is None:
        if adjacent:
            info["warnings"].append("发现旁边的字幕文件。确认配对后，可通过 --subtitle 指定检查。")
        return info
    info["path"] = str(explicit_path)
    try:
        text = read_subtitle(explicit_path)
    except UnicodeDecodeError:
        info["status"] = "unreadable"
        info["warnings"].append("字幕文字无法解码。请另存为 UTF-8 后再检查。")
        return info
    ends = [subtitle_seconds(match) for match in CUE_RANGE.findall(text)]
    if not ends:
        info["status"] = "no_timestamps"
        info["warnings"].append("已找到指定文件，未识别到 SRT 或 VTT 时间码。请人工核对字幕与成片。")
        return info
    last_end = max(ends)
    difference = round(last_end - duration, 3)
    tolerance = min(5.0, max(1.0, 0.05 * duration))
    info["end_seconds"] = round(last_end, 3)
    info["length_difference_seconds"] = difference
    info["status"] = "check_timing" if abs(difference) > tolerance else "timing_close"
    if info["status"] == "check_timing":
        direction = "晚于" if difference > 0 else "早于"
        info["warnings"].append(f"字幕结束比成片{direction} {abs(difference):.2f} 秒。请核对版本和字幕起止范围。")
    else:
        info["warnings"].append("字幕结尾接近成片时长。仍需抽查字幕内容和画面是否对应。")
    return info


def sample_frames(video, duration, staging, frames_dir, extra_times):
    frames = []
    if any(not math.isfinite(value) or not 0 <= value < duration for value in extra_times):
        raise ValueError("指定的抽帧秒数要落在成片范围内。")
    early = min(0.20, duration / 16)
    regular = [duration * index / 8 for index in range(1, 8)]
    sample_times = sorted({round(value, 3) for value in [early, *regular, *extra_times]})
    if 0.0 not in sample_times:
        sample_times.append(None)
    for position in sample_times:
        if position is None:
            if frames:
                break
            position = 0.0
        frame_id = len(frames) + 1
        name = f"候选帧-{frame_id:02d}.jpg"
        rendered = staging / name
        tool_command([
            "ffmpeg", "-nostdin", "-v", "error", "-ss", str(position), "-i", str(video),
            "-map", "0:V:0", "-frames:v", "1", "-q:v", "2", "-update", "1", str(rendered),
        ])
        if rendered.is_file() and rendered.stat().st_size:
            frames.append({
                "id": frame_id,
                "seconds": position,
                "path": str(frames_dir / name),
                "sha256": file_sha256(rendered),
            })
    if not frames:
        raise ValueError("无法从视频读到候选画面。")
    return frames


def inspect(args):
    video = existing_file(args.video)
    subtitle = existing_file(args.subtitle) if args.subtitle else None
    output = Path(args.out).expanduser().resolve()
    report_path = output / "素材检查.json"
    with file_lock(output / ".发布准备.lock"), tempfile.TemporaryDirectory(dir=output) as scratch:
        staging = Path(scratch)
        video_hash = file_sha256(video)
        report = video_info(video)
        report["video_sha256"] = video_hash
        duration = report["duration_seconds"]
        report["subtitle"] = subtitle_info(video, subtitle, duration)
        frames_dir = output / "候选帧"
        report["frames"] = sample_frames(video, duration, staging, frames_dir, args.at or [])
        report["warnings"] = list(report["subtitle"]["warnings"])
        if len(report["frames"]) < 6:
            report["warnings"].append("成片较短或部分取样位置无帧，请检查有限的候选。")
        require_sha256(video, video_hash, "成片在抽帧期间发生了变化，请等导出完成后重新抽帧。")
        staged_report = staging / report_path.name
        staged_report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        frames_dir.mkdir(exist_ok=True)
        for frame in report["frames"]:
            target = Path(frame["path"])
            (staging / target.name).replace(target)
        staged_report.replace(report_path)
    print(report_path)


def make_mp4(args):
    video = existing_file(args.video)
    output = Path(args.out).expanduser().resolve()
    if output == video or output.suffix.lower() != ".mp4":
        raise ValueError("请指定另一个 .mp4 输出路径，保留原成片。")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as scratch:
        converted = Path(scratch) / output.name
        tool_command([
            "ffmpeg", "-nostdin", "-v", "error", "-i", str(video), "-map", "0:V:0", "-map", "0:a:0?",
            "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", "-c:v", "libx264", "-preset", "fast", "-crf", "18",
            "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(converted),
        ])
        converted.replace(output)
    print(output)


def listen(args):
    video = existing_file(args.video)
    output = Path(args.out).expanduser().resolve()
    if output == video or output.suffix.lower() != ".m4a":
        raise ValueError("试听请使用另一个 .m4a 输出路径。")
    if not math.isfinite(args.at) or args.at < 0 or not math.isfinite(args.seconds) or not 0 < args.seconds <= 30:
        raise ValueError("试听起点须不小于 0 秒，长度须在 0 到 30 秒之间。")
    video_hash = file_sha256(video)
    report = video_info(video)
    if not report["has_audio"]:
        raise ValueError("成片没有音轨，可以根据画面和已经确认的事实写简介。")
    if args.at >= report["duration_seconds"]:
        raise ValueError("试听起点超过视频结尾。")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as scratch:
        clip = Path(scratch) / output.name
        tool_command([
            "ffmpeg", "-nostdin", "-v", "error", "-ss", str(args.at), "-i", str(video),
            "-t", str(args.seconds), "-map", "0:a:0", "-vn", "-c:a", "aac", "-b:a", "128k", str(clip),
        ])
        require_sha256(video, video_hash, "生成试听时成片发生了变化，请等导出完成后重试。")
        clip.replace(output)
    print(output)


def cover(args):
    image = existing_file(args.image)
    output = Path(args.out).expanduser().resolve()
    if output.suffix.lower() not in {".jpg", ".jpeg"}:
        raise ValueError("封面输出路径请用 .jpg 或 .jpeg 后缀。")
    if output == image:
        raise ValueError("封面输出路径不能与输入图片相同。")
    text = args.text.strip()
    lines = [line.strip() for line in text.splitlines()]
    if not 1 <= len(lines) <= 2 or not all(lines) or sum(map(len, lines)) > 32:
        raise ValueError("封面字最多两行、共 32 个字符。")
    try:
        from cover_layout import render
    except ModuleNotFoundError as error:
        if error.name != "PIL":
            raise
        raise ValueError("缺少 Pillow，请用当前 Python 执行 python -m pip install Pillow。") from error
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as staging:
        rendered = Path(staging) / output.name
        render(image, "\n".join(lines), rendered,
               style_path=existing_file(args.style) if args.style else None, position=args.position,
               focus=args.focus, zoom=args.zoom, fit=args.fit, subject=args.subject, subtitle=args.subtitle)
        rendered.replace(output)
    print(output)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    inspect_parser = commands.add_parser("inspect", help="检查本地成片、抽候选帧和核对字幕时间")
    inspect_parser.add_argument("--video", required=True)
    inspect_parser.add_argument("--out", required=True, help="候选帧和说明的输出目录")
    inspect_parser.add_argument("--subtitle", help="已由本人确认配对的 SRT 或 VTT 文件")
    inspect_parser.add_argument("--at", action="append", type=float, help="追加抽帧秒数，可重复指定")
    inspect_parser.set_defaults(run=inspect)
    mp4_parser = commands.add_parser("make-mp4", help="在本机转换兼容的 MP4，保留原成片")
    mp4_parser.add_argument("--video", required=True)
    mp4_parser.add_argument("--out", required=True)
    mp4_parser.set_defaults(run=make_mp4)
    listen_parser = commands.add_parser("listen", help="在本机截取不超过 30 秒的试听")
    listen_parser.add_argument("--video", required=True)
    listen_parser.add_argument("--out", required=True)
    listen_parser.add_argument("--at", type=float, default=0)
    listen_parser.add_argument("--seconds", type=float, default=12)
    listen_parser.set_defaults(run=listen)
    cover_parser = commands.add_parser("cover", help="把已挑选的画面做成 1080×1440 中文封面")
    cover_parser.add_argument("--image", required=True)
    cover_parser.add_argument("--text", required=True)
    cover_parser.add_argument("--subtitle", help="本条封面小字，传空字符串可隐藏")
    cover_parser.add_argument("--platform", choices=("douyin", "xiaohongshu"), required=True)
    cover_parser.add_argument("--position", choices=("top", "middle", "bottom"))
    cover_parser.add_argument("--style", help="个人封面设置文件，省略用课堂默认")
    cover_parser.add_argument("--focus", nargs=2, type=float, default=(0.5, 0.5), metavar=("X", "Y"))
    cover_parser.add_argument("--zoom", type=float, default=1.0, help="裁切放大 1 到 1.6 倍")
    cover_parser.add_argument("--fit", choices=("crop", "contain"), default="crop")
    cover_parser.add_argument("--subject", nargs=4, type=float, metavar=("LEFT", "TOP", "RIGHT", "BOTTOM"))
    cover_parser.add_argument("--out", required=True, help="JPG 输出路径")
    cover_parser.set_defaults(run=cover)
    args = parser.parse_args()
    try:
        args.run(args)
    except subprocess.CalledProcessError as error:
        command = error.cmd[0]
        detail = (error.stderr or "").strip()
        parser.exit(2, f"{command} 执行失败：{detail or error.returncode}\n")
    except (ValueError, OSError, TypeError) as error:
        parser.exit(2, f"{error}\n")


if __name__ == "__main__":
    main()
