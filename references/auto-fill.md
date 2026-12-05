# 自动填表

这个流程仅在用户明确要求上传并自动填表时运行。先用 `prepare --for-auto-fill --no-open` 生成发布包。自动填表传 MP4；手机 MOV 等其他格式会在本地生成上传副本，原文件保留。使用用户明确允许传给抖音和小红书的那条视频。抽帧后改片需重新检查、重新出包。

1. 执行 `node scripts/browser.mjs start --state <本次目录>/browser-session.json`。脚本在独立的 Chrome 窗口打开两站官方发布页。第一次可能需要本人登录。调试连接只接受本机回环，沿用独立窗口已有的登录，不和日常 Chrome 的个人资料混用。
2. 执行 `node scripts/browser.mjs check --state <本次目录>/browser-session.json`。登录或安全验证时交给本人。登录后若跳到创作者首页，运行 `node scripts/browser.mjs resume --state <本次目录>/browser-session.json --platform douyin`，或指定 `xiaohongshu`，再运行 `check`。也可在原标签页手动打开对应入口。继续使用原来的会话文件。发布页已有其他稿件时停止填写，保留现有内容。 [抖音视频发布页](https://creator.douyin.com/creator-micro/content/upload) · [小红书视频发布页](https://creator.xiaohongshu.com/publish/publish?from=menu&target=video)
3. 执行 `node scripts/browser.mjs fill --bundle <本次目录>/发布包.json --state <本次目录>/browser-session.json`。分站操作可加 `--platform douyin` 或 `--platform xiaohongshu`。脚本只对第 1 步创建的标签页工作，保留页面供本人核对。同一条稿的小红书主封面需补一次时，用相同发布包和原会话文件加 `--platform xiaohongshu --retry-cover`，脚本核对同稿后只处理主封面。传输结果不确定时，先看原页面和回执。
4. 检查两站真实页面。核对视频上传结果、主封面及标题简介。先核对固定话题 `#大冰的小屋`，再逐一核对其余词。抖音选中同名候选后回读原生话题标记。找不到同名候选或只显示井号文字时，清理本次生成的普通话题文字，保留简介和已挂上的话题，再把待挂项列给本人。必带话题缺失时明确交代当前缺哪项。遇到滑块、验证码或账号异常，留在原页交给本人。最终发布由本人操作。

自动填表依赖 macOS 或 Windows、Chrome 和 Node.js 22 或以上。日常准备使用 FFmpeg 和 Pillow 本地排字，浏览器无需插件。遇到暂存、登录、安全验证、原创声明、AI 标注和定时由本人处理。平台页面改版或账号条件不同，字段以本次官方页面为准。最终发布由本人操作。
