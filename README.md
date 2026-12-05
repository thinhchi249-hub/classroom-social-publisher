# 作品双平台自动发布 Skill

**#大冰的小屋**

这是给 Codex 使用的 `classroom-social-publisher` Skill。从本地成片抽帧，制作封面，准备抖音和小红书的标题、简介和话题。内置课堂弹唱版式和「琥珀民谣」版式，也支持自定义封面设置。

## 安装

下载仓库 ZIP，解压后把包含 `SKILL.md` 的文件夹命名为 `classroom-social-publisher`，放到 Codex 个人技能目录 `~/.codex/skills/`，然后重新打开一个聊天。

## 使用

- 预览封面时，说「用 `$classroom-social-publisher` 给这条视频做封面，做到封面就停」。
- 准备发布材料时，说「把这条视频准备到抖音和小红书，先给我确认」。
- 想填到网页时，说「自动填到发布页，停在发布前」。两站的发布包都会把 `#大冰的小屋` 排在第一位。

本地出图依赖 Python、Pillow 和 FFmpeg。网页填表还需要 Chrome 和 Node.js。使用细节和配套样片见[学生使用卡](references/start.md)，流程入口见 [SKILL.md](SKILL.md)。
