# 学生使用卡

## 第一次怎么用

1. 解压老师发的压缩包。把里面的 `classroom-social-publisher` 文件夹完整放进 Codex 的个人 Skill 目录。Mac 是 `~/.codex/skills/`，Windows 是用户目录里的 `.codex\skills\`。放好后重新开一个聊天。也可以先把整个文件夹交给 Codex，请它帮你安装。
2. 准备自己的视频。知道歌名、演唱形式或现场细节，可以一起告诉 AI。有配套字幕也可以附上。手机 MOV 等格式可用来抽帧；选择自动填表时，会在本地做一份 MP4 上传副本。
3. 对 AI 说「把这条视频准备到抖音和小红书，停在发布前」。默认拿到两张封面、两份可复制文案，并打开官网。说「只做本地小样」就只出文件。
4. 两站自动带上 `#大冰的小屋`。有额外的必带话题，告诉 AI 哪些给抖音、哪些给小红书。只有你说「自动填到发布页」，才会尝试上传和填表。扫码、验证和最后发布由你自己操作。

## 首次配置

本地出图用 Python 3.9 或以上、FFmpeg（含 FFprobe）和 Pillow 10 或以上。FFmpeg 与 Python 免费。Pillow 安装命令是 `python -m pip install "Pillow>=10"`，在 Mac 上常用 `python3`，在 Windows 上也可用 `py -3`，以后用同一个 Python 跑脚本。首次安装使用官方公开依赖。毛笔字体、版式和写作模板都已经放在包里。自动填表另需 Chrome 和 Node.js 22 或以上。 [Python](https://www.python.org/downloads/) · [FFmpeg](https://ffmpeg.org/download.html) · [Pillow](https://pillow.readthedocs.io/en/stable/installation/basic-installation.html) · [Node.js](https://nodejs.org/zh-cn/download)

如果系统要求用虚拟环境，请让 AI 在自己的作品目录用 `python -m venv .venv` 创建，再用该环境里的 Python 安装 Pillow、运行脚本。留在自己的电脑即可。

Windows 首次使用时让 AI 检查 `py -3 --version`（或 `python --version`）、`ffmpeg -version`、`ffprobe -version`。如果要自动填表，再检查 `node --version`。本地出图只读当前电脑的素材。

包内的 [封面练习片](../examples/封面练习.mp4) 是虚构舞台画面，无音轨，配有 [练习计划](../examples/练习发布计划.json)。可对 AI 说「拿包里的练习片试一次，只做本地小样」。《董小姐》在这里是版式演示的大字。

## 做自己的版式和写法

> 这是我找的三张封面参考。用我自己的成片抽帧，先做两张同一主题的小样，给我看手机缩略图。我选定后，把风格存成我的封面配置。

> 这是我喜欢的三篇同类帖子和一篇我不喜欢的。拆出标题、简介和话题为什么这样写，把我认可的写法存成我的文案规则。以后按这份给两站各写一版。

把两份个人文件留在自己的作品目录。下一次说「沿用我的封面设置和文案规则」。 [版式怎么定](cover.md) · [两站文案手册](copy.md)
