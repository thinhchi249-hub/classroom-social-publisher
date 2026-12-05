#!/usr/bin/env python3
"""Inspect local video, render release cards, and open official creator pages."""

import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unicodedata
import webbrowser
from pathlib import Path

from media_identity import file_lock, file_sha256, require_sha256


HERE = Path(__file__).resolve().parent
COURSE_TOPICS = HERE.parent / "assets" / "required-topics.json"
PLATFORMS = {
    "douyin": ("抖音", "https://creator.douyin.com/creator-micro/content/upload"),
    "xiaohongshu": ("小红书", "https://creator.xiaohongshu.com/publish/publish?from=menu&target=video"),
}
CONFIG = Path.home() / ".config" / "classroom-social-publisher" / "settings.json"


def read_json(path):
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise ValueError(f"需要一个 JSON 对象：{path}")
    return value


def json_text(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + "\n"


def save_settings(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(json_text(data))
            stream.close()
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def topics_from(values):
    if not isinstance(values, list) or any(not isinstance(tag, str) for tag in values):
        raise ValueError("话题需要用字符串列表，每个元素填写一个话题。")
    tags = []
    seen = set()
    for value in values:
        tag = value.strip().strip("#＃").strip()
        if not tag:
            continue
        if "\n" in tag or "\r" in tag or "#" in tag or "＃" in tag:
            raise ValueError(f"每项只填一个话题：{tag}")
        key = unicodedata.normalize("NFKC", tag).casefold()
        if key not in seen:
            seen.add(key)
            tags.append(tag)
    return tags


def topic_values(data):
    values = data.get("required_topics", {})
    if not isinstance(values, dict):
        raise ValueError("配置中的 required_topics 必须按平台保存。")
    return {platform: topics_from(values.get(platform, [])) for platform in PLATFORMS}


def include_course_topics(values):
    fixed = topics_from(read_json(COURSE_TOPICS).get("topics"))
    if not fixed:
        raise ValueError("学生版缺少课程必带话题，请重新安装完整 Skill。")
    return {platform: topics_from(fixed + values[platform]) for platform in PLATFORMS}


def required_topics(config):
    return include_course_topics(topic_values(read_json(config) if config.is_file() else {}))


def change_topics(args):
    config = args.config.expanduser().resolve()
    if args.platform:
        if args.topic is None and not args.clear:
            raise ValueError("请提供 --topic；要清空指定平台时使用 --clear。")
        replacement = [] if args.clear else topics_from(args.topic)
        with file_lock(config.with_name(f".{config.name}.lock")):
            settings = read_json(config) if config.is_file() else {}
            values = topic_values(settings)
            values[args.platform] = replacement
            settings["required_topics"] = values
            save_settings(config, settings)
        values = include_course_topics(values)
    elif args.topic or args.clear:
        raise ValueError("保存话题时请指定 --platform。")
    else:
        values = required_topics(config)
    print(json_text({"config": str(args.config), "required_topics": values}), end="")


def run_media(*args, quiet=False):
    subprocess.run([sys.executable, "-B", str(HERE / "media.py"), *map(str, args)], check=True,
                   stdout=subprocess.DEVNULL if quiet else None)


def inspect(args):
    argv = ["inspect", "--video", args.video.resolve(), "--out", args.out.resolve()]
    if args.subtitle:
        argv.extend(["--subtitle", args.subtitle.resolve()])
    for position in args.at or []:
        argv.extend(["--at", position])
    run_media(*argv)


def listen(args):
    run_media("listen", "--video", args.video.resolve(), "--out", args.out.resolve(),
              "--at", args.at, "--seconds", args.seconds)


def get_text(data, key):
    value = data.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"发布计划缺少 {key}。")
    value = value.strip()
    if key == "cover_text":
        lines = [line.strip() for line in value.splitlines()]
        if len(lines) > 2 or not all(lines) or sum(map(len, lines)) > 32:
            raise ValueError("cover_text 请填 1 到 2 行，总计最多 32 个字符。")
        return "\n".join(lines)
    if key == "title" and len(value.splitlines()) != 1:
        raise ValueError(f"{key} 需要写成一行。")
    return value


def select_frame(directory, plan, draft, report):
    if "image" in draft:
        frame = Path(draft["image"]).expanduser().resolve(strict=True)
        if not frame.is_file():
            raise ValueError("指定封面底图必须是本地文件。")
        return frame, file_sha256(frame)
    selected = draft.get("frame_id", plan.get("frame_id"))
    for frame in report["frames"]:
        if str(frame["id"]) != str(selected):
            continue
        image = Path(frame["path"])
        if not image.is_absolute():
            image = directory / image
        image = image.resolve(strict=True)
        if directory not in image.parents or not image.is_file():
            raise ValueError("候选帧需要来自这次抽帧的输出目录。")
        return image, frame.get("sha256")
    raise ValueError(f"找不到候选帧 {selected}。请查看素材检查.json。")


def resolve_style(args, plan):
    setting = args.style if args.style is not None else plan.get("cover_style")
    if not setting:
        return None
    if str(setting) == "amber-folk":
        return HERE.parent / "assets" / "amber-folk.json"
    base = Path.cwd() if args.style is not None else args.plan.resolve().parent
    return (base / Path(setting).expanduser()).resolve(strict=True)


def publish_files(staging, directory, names, protected):
    backup = staging / "原发布包"
    backup.mkdir()
    for name in names:
        target = directory / name
        if target.resolve() in protected or target.is_symlink() or (target.exists() and not target.is_file()):
            raise ValueError(f"不能覆盖 {name}，请换一个输出目录。")
        if target.is_file():
            try:
                os.link(target, backup / name)
            except OSError:
                shutil.copy2(target, backup / name)

    replaced = []
    try:
        for name in names:
            (staging / name).replace(directory / name)
            replaced.append(name)
    except OSError:
        for name in reversed(replaced):
            previous = backup / name
            if previous.is_file():
                previous.replace(directory / name)
            else:
                (directory / name).unlink(missing_ok=True)
        raise


def prepare_locked(args, video, directory, plan, input_platforms, staging):
    stored = required_topics(args.config.expanduser())
    style = resolve_style(args, plan)
    video_hash = file_sha256(video)
    report = None
    if any("image" not in draft for draft in input_platforms.values()):
        report_path = directory / "素材检查.json"
        if not report_path.is_file():
            raise ValueError("缺少素材检查，请重新对成片抽帧。")
        report = read_json(report_path)
        if ("video_path" not in report or Path(report["video_path"]).resolve() != video
                or report.get("video_sha256") != video_hash):
            raise ValueError("抽帧记录来自不同版本或旧版工具，请用当前成片重新抽帧。")
    bundle = {
        "video": str(video), "video_sha256": video_hash,
        "source_video": str(video), "source_video_sha256": video_hash, "platforms": {},
    }
    names = []
    protected = {video}
    if args.for_auto_fill and video.suffix.lower() != ".mp4":
        converted = f"发布用成片-{video_hash[:16]}.mp4"
        run_media("make-mp4", "--video", video, "--out", staging / converted, quiet=True)
        bundle["video"] = str(directory / converted)
        bundle["video_sha256"] = file_sha256(staging / converted)
        names.append(converted)

    checked_frames = []
    for platform, (label, _) in PLATFORMS.items():
        draft = input_platforms[platform]
        cover_text = get_text(draft, "cover_text")
        title = get_text(draft, "title")
        description = get_text(draft, "description")
        tags = topics_from(stored[platform] + topics_from(draft.get("topics", [])))
        frame, frame_hash = select_frame(directory, plan, draft, report)
        require_sha256(frame, frame_hash, "选中的候选帧已变化或取自旧版报告，请重新抽帧选图。")
        local_frame = staging / f"{platform}-底图{frame.suffix}"
        shutil.copyfile(frame, local_frame)
        require_sha256(local_frame, frame_hash, "复制封面底图时文件发生变化，请重新抽帧选图。")
        checked_frames.append((frame, frame_hash))
        protected.add(frame)
        cover_name = f"{label}封面.jpg"
        cover_args = ["cover", "--image", local_frame, "--text", cover_text, "--platform", platform,
                      "--out", staging / cover_name]
        if "cover_subtitle" in draft:
            if not isinstance(draft["cover_subtitle"], str):
                raise ValueError("封面小字需要使用字符串。")
            cover_args.append(f'--subtitle={draft["cover_subtitle"]}')
        if "position" in draft:
            cover_args.extend(["--position", draft["position"]])
        if "fit" in draft:
            cover_args.extend(["--fit", draft["fit"]])
        for field, length in [("focus", 2), ("subject", 4)]:
            if field in draft:
                values = draft[field]
                if not isinstance(values, list) or len(values) != length:
                    raise ValueError(f"{field} 需要由 {length} 个数字组成。")
                cover_args.extend([f"--{field}", *values])
        if "zoom" in draft:
            cover_args.extend(["--zoom", draft["zoom"]])
        if style:
            cover_args.extend(["--style", style])
        run_media(*cover_args, quiet=True)
        copy_name = f"{label}文案.txt"
        text = [title, description, " ".join(f"#{tag}" for tag in tags)]
        (staging / copy_name).write_text("\n\n".join(part for part in text if part) + "\n", encoding="utf-8")
        bundle["platforms"][platform] = {
            "cover": str(directory / cover_name), "cover_sha256": file_sha256(staging / cover_name),
            "copy": str(directory / copy_name), "source_frame": str(frame), "source_frame_sha256": frame_hash,
            "cover_text": cover_text, "title": title, "description": description, "topics": tags,
            "required_topics": stored[platform], "style": str(style) if style else "课堂默认",
        }
        names.extend([cover_name, copy_name])

    require_sha256(video, video_hash, "生成发布包时成片发生了变化，请重新抽帧。")
    for frame, frame_hash in checked_frames:
        require_sha256(frame, frame_hash, "生成发布包时封面底图发生了变化，请重新抽帧选图。")
    (staging / "发布包.json").write_text(json_text(bundle), encoding="utf-8")
    publish_files(staging, directory, [*names, "发布包.json"], protected)
    return bundle


def prepare(args):
    video = args.video.expanduser().resolve(strict=True)
    if not video.is_file():
        raise ValueError("请指定一条本地视频文件。")
    directory = args.out.expanduser().resolve()
    plan = read_json(args.plan)
    input_platforms = plan.get("platforms")
    if not isinstance(input_platforms, dict) or set(input_platforms) != set(PLATFORMS):
        raise ValueError("发布计划需要分别提供 douyin 和 xiaohongshu。")
    if any(not isinstance(draft, dict) for draft in input_platforms.values()):
        raise ValueError("请分别提供抖音和小红书的发布计划。")
    with file_lock(directory / ".发布准备.lock"), tempfile.TemporaryDirectory(prefix=".发布准备-", dir=directory) as scratch:
        bundle = prepare_locked(args, video, directory, plan, input_platforms, Path(scratch))

    print(json_text({"bundle": str(directory / "发布包.json"), **bundle}), end="", flush=True)
    if not args.no_open:
        open_pages()


def open_pages():
    chrome = "/Applications/Google Chrome.app"
    failed = []
    for label, url in PLATFORMS.values():
        if sys.platform == "darwin" and Path(chrome).is_dir():
            opened = subprocess.run(["/usr/bin/open", "-a", chrome, url], capture_output=True).returncode == 0
        else:
            opened = webbrowser.open_new_tab(url)
        if not opened:
            failed.append(label)
    if failed:
        raise OSError(f"没有打开{'、'.join(failed)}发布页。可用浏览器访问对应官网。")


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    inspect_cmd = commands.add_parser("inspect", help="本地抽帧与字幕检查")
    inspect_cmd.add_argument("--video", type=Path, required=True)
    inspect_cmd.add_argument("--out", type=Path, required=True)
    inspect_cmd.add_argument("--subtitle", type=Path)
    inspect_cmd.add_argument("--at", action="append", type=float)
    inspect_cmd.set_defaults(action=inspect)

    listen_cmd = commands.add_parser("listen", help="保存不超过 30 秒的本地试听")
    listen_cmd.add_argument("--video", type=Path, required=True)
    listen_cmd.add_argument("--out", type=Path, required=True)
    listen_cmd.add_argument("--at", type=float, default=0)
    listen_cmd.add_argument("--seconds", type=float, default=12)
    listen_cmd.set_defaults(action=listen)

    prepare_cmd = commands.add_parser("prepare", help="生成发布包并打开两站官网")
    prepare_cmd.add_argument("--video", type=Path, required=True)
    prepare_cmd.add_argument("--out", type=Path, required=True)
    prepare_cmd.add_argument("--plan", type=Path, required=True)
    prepare_cmd.add_argument("--config", type=Path, default=CONFIG)
    prepare_cmd.add_argument("--style", help="内置风格名 amber-folk 或个人封面设置文件")
    prepare_cmd.add_argument("--for-auto-fill", action="store_true",
                             help="为自动填写生成兼容的 MP4；保留非 MP4 原片")
    prepare_cmd.add_argument("--no-open", action="store_true")
    prepare_cmd.set_defaults(action=prepare)

    topics_cmd = commands.add_parser("topics", help="读取或保存两站各自的必带话题")
    topics_cmd.add_argument("--config", type=Path, default=CONFIG)
    topics_cmd.add_argument("--platform", choices=PLATFORMS)
    operation = topics_cmd.add_mutually_exclusive_group()
    operation.add_argument("--topic", action="append")
    operation.add_argument("--clear", action="store_true")
    topics_cmd.set_defaults(action=change_topics)

    open_cmd = commands.add_parser("open", help="只打开两站官方视频发布页")
    open_cmd.set_defaults(action=lambda _args: open_pages())
    args = parser.parse_args()
    try:
        args.action(args)
    except (OSError, ValueError, TypeError, KeyError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
