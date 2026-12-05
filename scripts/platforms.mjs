import { basename, isAbsolute } from "node:path";
import { randomUUID } from "node:crypto";

// Serialized to the one Chrome tab opened for this run. It only inspects and
// edits the normal website form. File paths are sent separately to Chrome.
function browserStep({ platform, action, ...args }) {
  const route = (host, path) => (url) =>
    url.protocol === "https:" && url.hostname === host && !url.port && !url.username && !url.password &&
    path.test(url.pathname);
  const xiaohongshuRoute = route("creator.xiaohongshu.com", /^\/publish\/publish\/?$/);
  const config = {
    douyin: {
      origin: "https://creator.douyin.com",
      route: route("creator.douyin.com", /^\/creator-micro\/content\/(upload|publish|post\/video)\/?$/),
      title: ["填写作品标题", "填写作品标题,为作品获得更多流量", "填写作品标题，为作品获得更多流量", "作品标题", "请输入作品标题"],
      body: ["添加作品简介", "作品简介", "输入简介", "请输入作品简介"],
      bodySelector: '.zone-container[contenteditable="true"]',
      videoInput: 'input.upload-btn-input[type="file"]',
      videoPreview: ".long-card video[src], [class^='long-card'] video[src]",
      coverCard: "[class*='coverControl']",
      coverLabel: /竖(?:版)?封面\s*3[:：]4/,
      coverAction: ["设置竖封面", "选择竖封面", "编辑竖封面"],
      coverTrigger: "[class^='cover-'], [class^='filter']",
      coverDialog: ".dy-creator-content-modal-content, .dy-creator-content-modal",
      coverDialogTitle: /^(?:设置|选择|编辑|修改)?(?:竖(?:版)?)?封面(?:\s*3[:：]4)?$/,
      coverInput: ".upload-ZOJTUA input[type='file'].semi-upload-hidden-input, .semi-upload:has(.semi-upload-drag-area-main-text) input[type='file'].semi-upload-hidden-input",
      coverPreview: "[style*='data:image'], [style*='blob:'], img[src^='data:'], img[src^='blob:'], [class^='bg-']",
      coverApply: ["完成"],
    },
    xiaohongshu: {
      origin: "https://creator.xiaohongshu.com",
      route: (url) => xiaohongshuRoute(url) && [null, "video"].includes(url.searchParams.get("target")),
      title: ["填写标题", "填写标题会有更多赞哦", "标题会有更多赞", "请输入标题"],
      body: ["输入正文描述", "输入正文描述，真诚有价值的分享予人温暖", "正文描述", "真诚有价值的分享予人温暖", "添加正文", "请输入正文"],
      bodySelector: '.tiptap.ProseMirror[contenteditable="true"], .ql-editor[contenteditable="true"]',
      videoInput: 'div[class^="upload-content"] input.upload-input[type="file"]',
      videoPreview: ".video-preview video[src], .video-player video[src], .video-preview video source[src], .preview-new video",
      coverCard: ".cover-plugin-preview .operator.default.column.center",
      coverAction: ["设置封面", "修改封面", "编辑封面", "更换封面"],
      coverTrigger: ".operator",
      coverDialog: ".cover-modal, .d-modal, .cover-editor",
      coverDialogTitle: /^(?:(?:设置|编辑|更换|修改)?(?:视频)?封面|封面设置|封面编辑)$/,
      coverInput: ".upload-wrapper input[type='file'], div.upload-cover input[type='file']",
      coverPreview: ".preview img, img.cover, img[src^='blob:'], img[src^='data:'], [style*='blob:'], [style*='data:image']",
      coverApply: ["完成", "确定"],
    },
  };
  const textFields = 'input:not([type]), input[type="text"], textarea, [contenteditable="true"]';
  const editorField = '[contenteditable="true"]';
  const fileField = 'input[type="file"]';
  const uploadErrors = ["上传失败", "视频上传失败", "视频处理失败", "上传出错"];
  const loginActions = /^(?:(?:扫码|手机(?:号)?|短信|验证码|账号密码|密码)登录(?:抖音|小红书)?|二维码(?:已)?失效|(?:请(?:先|重新)?登录|登录后发布|登录已过期|登[录陆]状态已失效))$/u;
  const verificationActions = /^(?:(?:请(?:先)?\s*)?(?:完成|进行|通过|继续)?\s*(?:平台|账号)?(?:安全|身份|短信|手机|图形|人机|滑块|拼图|验证码)?验证(?:(?:后再?|以)继续(?:操作)?)?|(?:请)?验证(?:您|你)的身份|(?:请)?(?:向右)?(?:拖动|拖拽|滑动|移动)(?:下方|验证)?滑块(?:完成(?:拼图|验证)|至(?:最右|指定位置))?|(?:verify you(?:'re| are) human|captcha|security verification))[。！!：: ]*$/iu;
  const challengeFrame = "iframe[id*='captcha' i], iframe[title*='captcha' i], iframe[src*='captcha' i], iframe[src*='verifycenter' i], iframe[title*='security challenge' i], iframe[title*='安全验证'], iframe[title*='滑块验证'], #captcha_verify_container, #captcha-verify-container, .secsdk-captcha-wrapper";
  const modalOrMessage = "dialog[open], [role='dialog'], [role='alertdialog'], [role='alert'], [aria-modal='true'], [class*='modal' i], [class*='popup' i], [class*='captcha' i]";
  const releaseActions = /^(?:发布|立即发布|确认发布|发布作品|发表|确认发表|投稿|确认投稿|提交|确认提交)$/u;
  const uploadActivity = ["正在上传", "上传中", "视频上传中", "视频处理中", "转码中", "正在转码"];
  const replacementActions = ["重新上传", "重新上传视频", "更换视频", "替换视频"];

  const visible = (node) =>
    node?.isConnected && node.getClientRects().length > 0 &&
    !node.closest("[hidden], [inert], [aria-hidden='true']") &&
    getComputedStyle(node).visibility !== "hidden";
  const active = (node) => visible(node) && !node.disabled && !node.readOnly &&
    node.getAttribute("aria-disabled") !== "true";
  const query = (selector, parent = document) => Array.from(parent.querySelectorAll(selector));
  const only = (items) => items.length === 1 ? items[0] : null;
  const clean = (value) => String(value ?? "").replace(/[\u200b\ufeff]/g, "").replace(/\s+/gu, " ").trim();
  const compact = (value) => clean(value).replace(/\s+/gu, "");
  const fieldValue = (node) => node?.value ?? node?.innerText ?? node?.textContent ?? "";
  const labels = (node) => [
    node.getAttribute("placeholder"),
    node.getAttribute("aria-label"),
    node.getAttribute("aria-placeholder"),
    node.getAttribute("data-placeholder"),
  ].map(clean).filter(Boolean);

  function exactText(words, parent = document, selector = "button, [role='button'], [role='alert'], span, p, h1, h2, h3, h6, div") {
    return query(selector, parent).filter((node) =>
      visible(node) && words.includes(clean(node.textContent)) &&
      !Array.from(node.children).some((child) => clean(child.textContent) === clean(node.textContent)));
  }

  function exactAction(words, parent = document, selector = "button, [role='button']") {
    const matches = query(selector, parent).filter((node) =>
      canUseCoverControl(node) && words.includes(clean(node.getAttribute("aria-label") || node.textContent)));
    return only(matches.filter((node) => !matches.some((other) => node !== other && other.contains(node))));
  }

  function safeControl(node) {
    if (!active(node) || node.closest("a[href], input[type='submit'], [formaction]")) return false;
    const button = node.closest("button");
    return !(button?.type === "submit" && button.form) &&
      ![node, button].filter(Boolean).some((element) => releaseActions.test(clean(element.getAttribute("aria-label") || element.textContent)));
  }

  function canUseCoverControl(node) {
    return safeControl(node) && !/发布|投稿|提交/.test(clean(node.textContent));
  }

  function formInterruption() {
    if (query(challengeFrame).some(visible)) return "verification";
    const notices = query("h1, h2, h3, h4, h6, button, [role='heading'], [role='button'], [role='alert'], [role='alertdialog'], [aria-label], span, p, div")
      .filter((node) => visible(node) && !node.closest("[contenteditable='true']"));
    for (const node of notices) {
      const hint = clean(node.getAttribute("aria-label") || node.textContent);
      if (!hint || hint.length > 80) continue;
      if (verificationActions.test(hint) || (node.closest(modalOrMessage) &&
          /(?:滑块|图形|图片|拼图|人机|安全|异常|身份|短信|验证码)验证|(?:拖动|拖拽|滑动|移动).{0,10}滑块|滑块.{0,10}(?:拖动|拖拽|滑动|移动)|访问异常|操作过于频繁/u.test(hint))) {
        return "verification";
      }
      if (loginActions.test(hint)) return "login";
    }
    return null;
  }

  function findTextField(names, extra = "") {
    const named = query(textFields).filter((node) => {
      if (!visible(node)) return false;
      if (labels(node).some((name) => names.includes(name.replace(/[.…]+$/u, "")))) return true;
      if (!node.matches(editorField)) return false;
      return query("[data-placeholder][class], [aria-placeholder]", node).some((child) =>
        names.includes(clean(child.getAttribute("data-placeholder") || child.getAttribute("aria-placeholder")).replace(/[.…]+$/u, "")));
    });
    return named.length ? only(named) : extra ? only(query(extra).filter(visible)) : null;
  }

  function fieldsOnPage(site) {
    return { title: findTextField(site.title), body: findTextField(site.body, site.bodySelector) };
  }

  function acceptsMedia(input, kind) {
    const types = input.getAttribute("accept")?.toLowerCase().split(/[\s,]+/u) ?? [];
    const image = types.some((type) => type.startsWith("image/") || /\.(png|jpe?g|webp)$/u.test(type));
    const video = types.some((type) => type.startsWith("video/") || /\.(mp4|mov|webm|m4v)$/u.test(type));
    return kind === "image" ? image && !video : video && !image;
  }

  function videoInput(site) {
    const candidates = query(fileField).filter((input) =>
      !input.disabled && !input.closest("[inert], [aria-hidden='true']"));
    const recognized = candidates.filter((input) => acceptsMedia(input, "video"));
    if (recognized.length) return only(recognized);
    if (!exactText(["上传视频", "点击上传视频"]).length) return null;
    return only(candidates.filter((input) => input.matches(site.videoInput) && !acceptsMedia(input, "image")));
  }

  function attachedVideo(site) {
    return query(site.videoPreview).some(visible) || exactText(replacementActions).length > 0;
  }

  function coverDialog(site) {
    const hasCoverTitle = (node) =>
      query("h1, h2, h3, h6, [role='heading'], [class*='modal-title'], [class*='modal-header']", node)
        .some((heading) => visible(heading) && site.coverDialogTitle.test(clean(heading.textContent))) ||
      exactText(["设置封面", "编辑封面", "封面编辑", "封面设置"], node).length === 1;
    const known = query(site.coverDialog).filter((node) => {
      if (!visible(node) || String(node.className).includes("animate-hide")) return false;
      const hasImageInput = query(fileField, node).some((input) => acceptsMedia(input, "image"));
      const isSpecificCoverLayer = node.matches(".cover-modal, .cover-editor, .dy-creator-content-modal-content, .dy-creator-content-modal");
      return hasCoverTitle(node) || (isSpecificCoverLayer &&
        (hasImageInput || Boolean(exactAction(site.coverApply, node) && exactText(["上传", "上传封面"], node).length)));
    });
    if (known.length) return only(known.filter((node) =>
      !known.some((other) => node !== other && node.contains(other))));
    const semantic = only(query('[role="dialog"], dialog[open]').filter((node) =>
      visible(node) && hasCoverTitle(node)));
    if (semantic || site !== config.xiaohongshu) return semantic;

    // The current Xiaohongshu cover panel announces an h6 and two exact actions
    // but is not required to expose role=dialog.
    const heading = only(exactText(["设置封面"], document, "h6"));
    let panel = heading?.parentElement;
    for (let i = 0; panel && i < 7; i++, panel = panel.parentElement) {
      if (panel.matches("html, body, main") || query(site.coverCard, panel).length) return null;
      if (exactAction(["上传"], panel) && exactAction(["完成"], panel)) return panel;
    }
    return null;
  }

  function primaryXiaohongshuCover() {
    return only(query(".cover-plugin-preview > .cover.cover--ai-layout.cover--column").filter(visible));
  }

  function coverCard(site) {
    const candidates = query(site.coverCard).filter((node) =>
      visible(node) && (!site.coverLabel || site.coverLabel.test(clean(node.textContent))));
    const known = only(candidates.filter((node) => !candidates.some((other) => node !== other && node.contains(other))));
    if (known || !site.coverLabel) return known;
    const marker = only(query("span, div, p").filter((node) => visible(node) && site.coverLabel.test(clean(node.textContent)) &&
      clean(node.textContent).length <= 14 && !Array.from(node.children).some((child) => site.coverLabel.test(clean(child.textContent)))));
    let group = marker?.parentElement;
    for (let i = 0; i < 4 && group; i++, group = group.parentElement) {
      if (/横(?:版)?封面\s*4[:：]3/.test(clean(group.textContent))) return null;
      if (exactText(["选择封面", "编辑封面"], group).length === 1) return group;
    }
    return null;
  }

  function coverTrigger(site) {
    const primary = site === config.xiaohongshu && primaryXiaohongshuCover();
    const card = primary
      ? only(query(".operator.default.column.center", primary).filter(visible))
      : coverCard(site);
    if (card) {
      if (site === config.xiaohongshu) {
        const edit = only(exactText(["编辑封面"], card).filter(canUseCoverControl));
        return edit || (canUseCoverControl(card) ? card : null);
      }
      const trigger = only(query(site.coverTrigger, card).filter(canUseCoverControl));
      if (trigger) return trigger;
      const scoped = only(exactText(["选择封面", "编辑封面", "修改封面"], card).filter(canUseCoverControl));
      if (scoped) return scoped;
      if (card.matches("button, [role='button']") && canUseCoverControl(card)) return card;
    }
    if (site === config.xiaohongshu) return null;
    return exactAction(site.coverAction);
  }

  function coverHoverArea(site) {
    const primary = site === config.xiaohongshu && primaryXiaohongshuCover();
    if (primary) {
      const operator = only(query(".operator.default.column.center", primary));
      const thumbnail = operator?.parentElement;
      return thumbnail && thumbnail !== primary && visible(thumbnail) ? thumbnail : null;
    }
    const entry = only(query(site.coverCard));
    const thumbnail = entry?.closest(".cover") || entry?.parentElement;
    return thumbnail && (entry === thumbnail || thumbnail.contains(entry)) && visible(thumbnail)
      && query(site.coverCard, thumbnail).length === 1 ? thumbnail : coverTrigger(site);
  }

  function imageSignature(parent, selector = "img, [style*='background-image']", includeDecorativeImage = false) {
    if (!parent) return "";
    const candidates = parent.matches(selector) ? [parent, ...query(selector, parent)] : query(selector, parent);
    // The visible Douyin thumbnail image is marked aria-hidden for the editor's
    // accessibility tree. It is pixel evidence, not an operable page control.
    const shown = (node) => visible(node) || (includeDecorativeImage && node.matches("img") &&
      node.isConnected && node.getClientRects().length > 0 && !node.closest("[hidden], [inert]") &&
      getComputedStyle(node).visibility !== "hidden");
    return [...new Set(candidates.filter(shown).map((node) => {
      const source = node.currentSrc || node.getAttribute("src");
      if (source) return source;
      const background = getComputedStyle(node).backgroundImage || node.style?.backgroundImage || "";
      return background.startsWith("url(") ? background : "";
    }).filter(Boolean))].join("\n");
  }

  function coverNotice(name, parent) {
    return exactText([name], parent).length > 0 || query("[aria-label], [title], [alt]", parent).some((node) =>
      visible(node) && ["aria-label", "title", "alt"].some((attribute) => clean(node.getAttribute(attribute)) === name));
  }

  function confirmedTopics(body, topics, site, chosenTopics = []) {
    const topicName = (node) => clean(node.textContent).replace(/^[#＃]|(?:\[话题\])?[#＃]$/gu, "").trim();
    if (site === config.xiaohongshu) {
      const names = query('a.tiptap-topic[data-topic][contenteditable="false"]', body)
        .filter((node) => visible(node) && clean(node.getAttribute("data-topic"))).map(topicName);
      return topics.every((topic) => names.includes(topic));
    }
    const names = query('[data-topic-id]:not([data-topic-id=""]), [data-hashtag-id]:not([data-hashtag-id=""]), a[href*="/topic/"], a[href*="/hashtag/"]', body)
      .filter(visible).map(topicName);
    // Douyin's editor may expose the selected atom without a public topic URL.
    // Its exact native structure counts only after choosing the matching official option.
    const selected = query('span[data-leaf] > span[data-rect-container] > span[data-fake-text][contenteditable="false"]', body)
      .filter(visible).map(topicName);
    return topics.every((topic) => names.includes(topic) || (chosenTopics.includes(topic) && selected.includes(topic)));
  }

  function mainCoverThumbnail(site) {
    if (site !== config.xiaohongshu) return coverCard(site);
    const primary = primaryXiaohongshuCover();
    if (primary) return only(query(":scope > .default--ai-cover-layout", primary).filter(visible));
    const entry = only(query(site.coverCard));
    return entry?.parentElement;
  }

  function pkGuides() {
    return query('div[role="dialog"][aria-label="PK封面新功能引导"]').filter(visible);
  }

  function videoPreviewCard(site) {
    const roots = query(site === config.xiaohongshu ? ".preview-new" : '[class^="long-card"]').filter(visible);
    return only(roots.filter((node) => !roots.some((other) => node !== other && node.contains(other))));
  }

  function visibleFilenames(preview) {
    if (!preview) return [];
    const values = String(preview.innerText || "").split(/\r?\n/u);
    for (const node of [preview, ...query("[title], [aria-label]", preview).filter(visible)]) {
      values.push(node.getAttribute("title"), node.getAttribute("aria-label"));
    }
    return [...new Set(values.map((value) => clean(value).replace(/^(?:文件名|视频名称)[：:]\s*/u, "").normalize("NFC"))
      .filter((value) => /\.(?:mp4|mov|webm|m4v|mkv|avi)$/iu.test(value)))];
  }

  function fileProofKey(token) {
    return typeof token === "string" && /^[\da-f-]{36}$/iu.test(token)
      ? `classroom-publisher-selection:${token}` : null;
  }

  function watchFileSelection(input, token, filename, size) {
    const key = fileProofKey(token);
    if (!input || !key || typeof filename !== "string") return false;
    function rememberSelection() {
      if (!input.files?.length) return;
      input.removeEventListener("input", rememberSelection, true);
      input.removeEventListener("change", rememberSelection, true);
      const file = input.files[0];
      const matched = input.files.length === 1 && file.name.normalize("NFC") === filename.normalize("NFC") &&
        (!Number.isSafeInteger(size) || file.size === size);
      try { sessionStorage.setItem(key, matched ? "matched" : "different"); } catch { /* proof stays unavailable */ }
    }
    input.addEventListener("input", rememberSelection, true);
    input.addEventListener("change", rememberSelection, true);
    return true;
  }

  function fileSelectionProof(token) {
    const key = fileProofKey(token);
    if (!key) return null;
    try { return sessionStorage.getItem(key); } catch { return null; }
  }

  function skipOptionalLandscape() {
    const heading = only(exactText(["设置横封面获更多流量"]));
    let panel = heading?.parentElement;
    for (let level = 0; panel && level < 5; level++, panel = panel.parentElement) {
      const decline = exactAction(["暂不设置"], panel);
      if (decline && exactAction(["设置横封面"], panel)) {
        decline.click();
        return true;
      }
    }
    return false;
  }

  function topicCandidate(editor, topic, site) {
    const name = clean(topic);
    const matches = (value) => {
      const normalized = clean(value);
      return normalized.replace(/^#\s*/u, "") === name ||
        normalized.replace(/^#\s*/u, "").replace(/\s+\d[\d.,]*(?:万|亿)?(?:人参与|次浏览)?$/u, "") === name;
    };
    if (site === config.xiaohongshu) {
      return only(query("#creator-editor-topic-container .item").filter((option) => safeControl(option) &&
        (matches(option.textContent) || query("span, div, p", option).some((part) => visible(part) && matches(part.textContent)))));
    }
    return only(query("div, span, [role='option']").filter((option) => {
      const text = clean(option.innerText ?? option.textContent);
      return !editor.contains(option) && safeControl(option) && /^#\s*[^#]+\s+\d[\d.,]*(?:万|亿)?$/u.test(text) &&
        matches(text) && !Array.from(option.children).some((child) => clean(child.innerText ?? child.textContent) === text);
    }));
  }

  function appendTopic(editor, topic) {
    if (!active(editor) || !editor.matches(editorField)) return false;
    editor.focus({ preventScroll: true });
    const selection = document.getSelection();
    if (!selection || document.activeElement !== editor) return false;
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand("insertText", false, ` #${topic}`);
  }

  function editPlainDouyinTopic(editor, topic, description, plainText) {
    if (!active(editor) || !editor.matches(editorField) || confirmedTopics(editor, [topic], config.douyin)) return false;
    const baseline = compact(editor.textContent);
    const descriptionEnd = compact(description).length;
    if (!baseline.startsWith(compact(description))) return false;
    const tag = plainText ?? `#${topic}`;
    const native = '[data-topic-id], [data-hashtag-id], [contenteditable="false"], a, span[class*="topic"]';
    const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    const matches = [];
    let before = "";
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const part = node.textContent;
      for (let start = part.indexOf(tag); start !== -1; start = part.indexOf(tag, start + tag.length)) {
        const end = start + tag.length;
        const left = (part.slice(0, start) || before).at(-1);
        const right = part.charAt(end);
        const prefixLength = compact(before + part.slice(0, start)).length;
        if ((prefixLength === descriptionEnd || !left || /[\s#]/u.test(left)) && (!right || /[\s#]/u.test(right)) &&
            prefixLength >= descriptionEnd &&
            !node.parentElement?.closest(native)) matches.push({ node, end });
      }
      before += part;
    }
    const match = only(matches);
    if (!match) return false;
    const last = Array.from(tag).at(-1);
    editor.focus({ preventScroll: true });
    const selection = document.getSelection();
    if (!selection || document.activeElement !== editor || !match.node.isConnected || compact(editor.textContent) !== baseline) return false;
    const range = document.createRange();
    range.setStart(match.node, match.end - (plainText ? tag.length : last.length));
    range.setEnd(match.node, match.end);
    selection.removeAllRanges();
    selection.addRange(range);
    // Only the one matched plain-text tag is eligible for changes.
    if (plainText) return document.execCommand("insertText", false, " ");
    return document.execCommand("insertText", false, last);
  }

  function writeText(field, value, existingValue = "") {
    if (!active(field) || clean(fieldValue(field)) !== existingValue) return false;
    if (field.maxLength >= 0 && value.length > field.maxLength) return false;
    field.focus({ preventScroll: true });
    if (clean(fieldValue(field)) !== existingValue) return false;

    if (!field.matches(editorField)) {
      const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value);
      field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: value }));
      field.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }

    const selection = document.getSelection();
    if (!selection || document.activeElement !== field || !document.queryCommandSupported?.("insertText")) return false;
    const range = document.createRange();
    range.selectNodeContents(field);
    selection.removeAllRanges();
    selection.addRange(range);
    return document.execCommand("insertText", false, value);
  }

  const site = config[platform];
  const url = new URL(location.href);
  if (!site.route(url)) {
    const loginRoute = url.origin === site.origin && /^\/(?:login|signin)(?:\/|$)/.test(url.pathname);
    return { guard: loginRoute ? "login" : "away" };
  }
  const interruption = formInterruption();
  if (interruption) return { guard: interruption };

  const { title, body } = fieldsOnPage(site);
  const hasVideo = attachedVideo(site);
  const fresh = !title && !body && !hasVideo;
  const initialRoute = platform === "douyin"
    ? url.pathname.replace(/\/$/, "") === "/creator-micro/content/upload"
    : url.searchParams.get("target") === "video";
  const input = fresh && initialRoute ? videoInput(site) : null;
  const activeCoverDialog = coverDialog(site);

  function unselectedVideoInput() {
    return input && !input.files?.length ? input : null;
  }

  function currentCoverInput() {
    if (!activeCoverDialog) return null;
    const inputs = query(fileField, activeCoverDialog).filter((field) => !field.disabled && !field.files?.length);
    const explicit = site.coverInput ? inputs.filter((field) => field.matches(site.coverInput) && !acceptsMedia(field, "video")) : [];
    return only(explicit) || only(inputs.filter((field) => acceptsMedia(field, "image")));
  }

  switch (action) {
    case "pageStatus":
      return unselectedVideoInput() || (title && body) ? { status: "publish" } : { status: "pending" };
    case "snapshot":
    case "coverRetrySnapshot": {
      const observedUpload = hasVideo || (platform === "xiaohongshu" &&
        query(".preview-new").some((node) => visible(node) && /上传成功|已上传|分辨率|高清视频/.test(clean(node.textContent))));
      const snapshot = {
        fresh,
        canUpload: Boolean(unselectedVideoInput()),
        uploadError: Boolean(exactText(uploadErrors).length),
        processing: Boolean(exactText(uploadActivity).length || query("[aria-busy='true'][role='progressbar']").some(visible)),
        ready: Boolean(title && body && observedUpload),
        title: fieldValue(title),
        description: fieldValue(body),
      };
      if (action === "snapshot" && !args.filename) return snapshot;
      const preview = videoPreviewCard(site);
      const filenames = visibleFilenames(preview);
      const filename = clean(args.filename).normalize("NFC");
      const filenameMatches = filenames.length === 1 && filenames[0] === filename;
      const selection = fileSelectionProof(args.proof);
      const douyinDraft = platform === "douyin" && !initialRoute && preview &&
        (query(site.videoPreview).some(visible) || exactText(replacementActions, preview).length > 0);
      const conflictingFile = selection === "different" || (filenames.length > 0 && !filenameMatches);
      const uploadConfirmed = !conflictingFile && Boolean(filenameMatches || (selection === "matched" && douyinDraft));
      if (action === "snapshot") return { ...snapshot, conflictingFile, uploadConfirmed };
      return {
        ...snapshot,
        filenameMatches,
        linked: body ? args.topics.filter((topic) => confirmedTopics(body, [topic], site)) : [],
      };
    }
    case "watchFile":
      return watchFileSelection(args.kind === "cover" ? currentCoverInput() : unselectedVideoInput(),
        args.proof, args.filename, args.bytes);
    case "clearFileProof": {
      const key = fileProofKey(args.proof);
      if (key) try { sessionStorage.removeItem(key); } catch { /* nothing to clear */ }
      return null;
    }
    case "videoInput":
      return unselectedVideoInput();
    case "title":
      return Boolean(title && writeText(title, args.text, clean(args.existing)));
    case "description":
      return Boolean(body && writeText(body, args.text));
    case "appendTopic":
      return Boolean(body && confirmedTopics(body, [args.topic], site)) ||
        Boolean(body && appendTopic(body, args.topic));
    case "reactivateTopic":
      return platform === "douyin" && Boolean(body && editPlainDouyinTopic(body, args.topic, args.description));
    case "removePlainTopic":
      return platform === "douyin" && Boolean(body && args.plainText &&
        `#${args.topic}`.endsWith(args.plainText) && editPlainDouyinTopic(body, args.topic, args.description, args.plainText));
    case "probeTopic":
      return {
        linked: Boolean(body && confirmedTopics(body, [args.topic], site, args.chosenTopics)),
        candidate: Boolean(body && topicCandidate(body, args.topic, site)),
      };
    case "topicReadback":
      return {
        description: fieldValue(body),
        linked: body ? args.topics.filter((topic) => confirmedTopics(body, [topic], site, args.chosenTopics)) : [],
      };
    case "chooseTopic": {
      const option = body && topicCandidate(body, args.topic, site);
      if (!option) return false;
      option.click();
      return true;
    }
    case "coverHover": {
      if (activeCoverDialog) return null;
      const trigger = coverHoverArea(site);
      if (!trigger) return null;
      trigger.scrollIntoView({ block: "center", inline: "nearest" });
      const rect = trigger.getBoundingClientRect();
      const x = rect.left + rect.width / 2 + (args.nudge ? Math.min(10, rect.width / 5) : 0);
      const y = rect.top + rect.height / 2;
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
      const target = document.elementFromPoint(x, y);
      return target && (trigger.contains(target) || trigger === target) ? { x, y } : null;
    }
    case "closePkGuide": {
      if (platform !== "xiaohongshu") return false;
      const guide = only(pkGuides());
      if (!guide) return false;
      const close = only(query('.pk-cover-guide-close[aria-label="关闭PK封面新功能引导"]', guide).filter(canUseCoverControl));
      if (!close) return false;
      close.click();
      return true;
    }
    case "hasPkGuide":
      return platform === "xiaohongshu" && pkGuides().length > 0;
    case "canOpenCover":
      return !activeCoverDialog && Boolean(coverTrigger(site));
    case "openCover": {
      if (activeCoverDialog) return false;
      const trigger = coverTrigger(site);
      if (!trigger) return false;
      trigger.click();
      return true;
    }
    case "coverState": {
      const thumbnail = mainCoverThumbnail(site);
      return {
        open: Boolean(activeCoverDialog),
        canUpload: Boolean(currentCoverInput()),
        identified: Boolean(thumbnail),
        card: imageSignature(thumbnail, "img, [style*='background-image']", platform === "douyin"),
        dialogPreview: imageSignature(activeCoverDialog, site.coverPreview),
        uploadedPreview: Boolean(activeCoverDialog && coverNotice("清除已上传封面", activeCoverDialog) &&
          !coverNotice("封面上传中", activeCoverDialog)),
      };
    }
    case "uploadCoverTab": {
      if (!activeCoverDialog) return false;
      const tab = exactAction(["上传封面", "上传"], activeCoverDialog, "[role='tab'], [class*='tab']");
      if (!tab) return false;
      tab.click();
      return true;
    }
    case "coverInput":
      return currentCoverInput();
    case "applyCover": {
      if (!activeCoverDialog) return false;
      if (fileSelectionProof(args.proof) !== "matched") return false;
      const current = imageSignature(activeCoverDialog, site.coverPreview);
      const busy = coverNotice("封面上传中", activeCoverDialog);
      const uploadedPreview = coverNotice("清除已上传封面", activeCoverDialog);
      if (busy || (!(current && current !== args.initialPreview) && !(uploadedPreview && !args.initialUploaded))) return false;
      const selected = exactAction(site.coverApply, activeCoverDialog);
      if (!selected) return false;
      selected.click();
      return true;
    }
    case "skipLandscape":
      return platform === "douyin" && skipOptionalLandscape();
    default:
      return null;
  }
}

const fieldNames = ["video", "cover", "title", "description", "topics"];
const descriptionText = (value) => String(value ?? "").replace(/[\u200b\ufeff]/g, "").replace(/\s+/gu, "");
const readableText = (value) => String(value ?? "").replace(/[\u200b\ufeff]/g, "").replace(/\s+/gu, " ").trim();
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function descriptionMatches(actual, original, topics, retainedTopics = []) {
  const expected = descriptionText(original);
  const read = descriptionText(actual);
  if (!read.startsWith(expected)) return false;
  const variants = topics.flatMap((topic) => {
    const tag = `#${descriptionText(topic)}`;
    return [{ token: `${tag}[话题]#`, topic }, { token: tag, topic }];
  }).sort((left, right) => right.token.length - left.token.length);
  const readTopics = new Set();
  let remainder = read.slice(expected.length);
  while (remainder) {
    const match = variants.find(({ token }) => remainder.startsWith(token));
    if (!match) return false;
    const { token, topic } = match;
    readTopics.add(topic);
    remainder = remainder.slice(token.length);
    if (!token.endsWith("[话题]#") && (remainder === "#" || remainder.startsWith("##"))) remainder = remainder.slice(1);
  }
  return retainedTopics.every((topic) => readTopics.has(topic));
}

class PageStopped extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

function expression(platform, action, args = {}) {
  return `(${browserStep.toString()})(${JSON.stringify({ platform, action, ...args })})`;
}

export function pageStatusExpression(platform) {
  return expression(platform, "pageStatus");
}

function assertPage(result, sentVideo) {
  if (result?.guard === "login") {
    throw new PageStopped("请在这张官方网页亲自登录，再从空白发布页开始。", sentVideo ? "manual" : "login");
  }
  if (result?.guard === "verification") throw new PageStopped("平台要求身份或安全验证，请在官方网页自行处理。", "manual");
  if (result?.guard === "away") throw new PageStopped("页面已离开允许的官方视频发布地址，请在浏览器核对。", "manual");
  return result;
}

function topicsFor(entry) {
  const tags = Array.isArray(entry.topics) ? entry.topics : [];
  return [...new Set(tags.filter((topic) => typeof topic === "string")
    .map((topic) => topic.trim().replace(/^[#＃]+|[#＃]+$/gu, "").trim())
    .filter(Boolean))];
}

export async function fillPlatform(tab, platform, entry, options = {}) {
  if (platform === "xhs") platform = "xiaohongshu";
  const fields = Object.fromEntries(fieldNames.map((name) => [name, { status: "skipped", message: "尚未处理" }]));
  const result = (status, message) => ({ status, fields, message });
  const set = (name, status, message) => {
    fields[name] = { status, message };
    options.onProgress?.({ platform, name, status, message });
  };

  if (!["douyin", "xiaohongshu"].includes(platform)) return result("error", "请选择抖音或小红书。");
  if (typeof entry?.video !== "string" || !isAbsolute(entry.video) ||
      (entry.cover && (typeof entry.cover !== "string" || !isAbsolute(entry.cover)))) {
    return result("error", "视频和封面须使用本次选定的本地文件。");
  }
  const targetTitle = typeof entry.title === "string" ? entry.title.trim() : "";
  const targetBody = typeof entry.description === "string" ? entry.description.trim() : "";
  if (!targetTitle || !targetBody) return result("error", "先准备好标题和简介。");

  let currentField = "video";
  let sentVideo = false;
  const videoProof = randomUUID();
  const coverProof = randomUUID();
  const page = async (action, args) => {
    try {
      return assertPage(await tab.evaluate(expression(platform, action, args)), sentVideo);
    } catch (error) {
      if (!String(error.message).includes("当前标签页已离开本次平台的视频发布入口")) throw error;
      const actual = await tab.url().catch(() => "");
      if (actual === "about:blank" && sentVideo) throw new Error("Execution context is changing");
      const host = platform === "douyin" ? "https://creator.douyin.com" : "https://creator.xiaohongshu.com";
      const isLoginRoute = actual.startsWith(host + "/") &&
        /^\/(?:$|login(?:\/|$)|signin(?:\/|$)|creator-micro\/home\/?$)/u.test(new URL(actual).pathname);
      return assertPage({ guard: isLoginRoute ? "login" : "away" }, sentVideo);
    }
  };
  const wait = async (check, ms) => {
    const deadline = Date.now() + Math.min(ms, options.maxWaitMs ?? ms);
    do {
      try {
        const value = await check();
        if (value) return value;
      } catch (error) {
        // The expected upload-to-editor navigation may replace the execution context.
        if (error instanceof PageStopped || !/execution context|cannot find context|inspected target navigated/i.test(error.message)) {
          throw error;
        }
      }
      await delay(options.pollMs ?? 350);
    } while (Date.now() < deadline);
    return null;
  };

  const setCover = async () => {
    currentField = "cover";
    if (entry.cover) {
      try {
        if (platform === "xiaohongshu" && await page("hasPkGuide")) {
          if (!await page("closePkGuide") || !await wait(async () => !await page("hasPkGuide"), 4000)) {
            throw new Error("请先关闭小红书的 PK 封面功能介绍，再检查主封面。");
          }
        }
        const initialCover = await page("coverState");
        if (initialCover.open) throw new Error("当前已打开封面编辑窗口，请人工检查。");
        if (!initialCover.identified) throw new Error("未能识别主封面，已交给本人确认。");
        if (platform === "xiaohongshu") {
          let nudge = false;
          await wait(async () => {
            if (await page("canOpenCover")) return true;
            const at = await page("coverHover", { nudge });
            nudge = !nudge;
            if (at) await tab.request("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
            return false;
          }, 3500);
        }
        if (!await page("openCover")) throw new Error("没找到明确的封面按钮，请手动设置。");
        const opened = await wait(async () => {
          const state = await page("coverState");
          return state.open ? state : null;
        }, 8500);
        if (!opened) throw new Error("封面编辑窗口未出现，请手动设置。");
        if (!opened.canUpload) await page("uploadCoverTab");
        const upload = await wait(async () => {
          const state = await page("coverState");
          return state.open && state.canUpload ? state : null;
        }, 8000);
        if (!upload) throw new Error("请在封面编辑窗口选择自定义图片。");

        if (!await page("watchFile", { kind: "cover", proof: coverProof, filename: basename(entry.cover), bytes: entry.coverSize })) {
          throw new Error("封面文件栏发生变化，请在原页面确认。");
        }
        await tab.useFileElement(expression(platform, "coverInput"), entry.cover);
        const applied = await wait(() => page("applyCover", {
          initialPreview: upload.dialogPreview, initialUploaded: upload.uploadedPreview, proof: coverProof,
        }), 15000);
        if (!applied) throw new Error("请在封面窗口核对图片并手动确认。");
        const confirmed = await wait(async () => {
          if (platform === "douyin" && await page("skipLandscape")) return null;
          const state = await page("coverState");
          return !state.open && state.card && state.card !== initialCover.card;
        }, 15000);
        if (!confirmed) throw new Error("请核对页面上显示的封面是否已更新。");
        set("cover", "filled", "官方页面的封面预览已更新。");
      } catch (error) {
        if (error instanceof PageStopped) throw error;
        set("cover", "manual", error.message);
      }
    } else set("cover", "skipped", "没有提供封面文件。");

  };

  try {
    if (options.coverOnly) {
      if (!entry.cover) return result("error", "本次发布包没有封面文件。");
      const topics = topicsFor(entry);
      const live = await page("coverRetrySnapshot", {
        filename: basename(entry.video), topics, description: targetBody,
      });
      if (!live.ready || live.processing || !live.filenameMatches) {
        set("video", "blocked", "未能在编辑页确认本次视频的完整文件名和上传完成状态。");
        return result("manual", fields.video.message);
      }
      set("video", "filled", "已在原页面核对本次视频文件名和上传状态，沿用当前视频。");
      if (readableText(live.title) !== readableText(targetTitle)) {
        set("title", "blocked", "当前标题与发布包不一致，已保留原样。");
        return result("manual", fields.title.message);
      }
      set("title", "filled", "已核对原页面的标题。");
      if (!readableText(live.description).startsWith(readableText(targetBody)) ||
          !descriptionMatches(live.description, targetBody, topics, topics)) {
        set("description", "blocked", "当前简介或话题文字与发布包不一致，已保留原样。");
        return result("manual", fields.description.message);
      }
      set("description", "filled", "已核对原页面的简介。");
      const verified = new Set(live.linked);
      const pending = topics.filter((topic) => !verified.has(topic));
      if (pending.length) {
        set("topics", "manual", `当前页面尚未确认原生话题：${pending.join("、")}`);
        return result("manual", fields.topics.message);
      }
      set("topics", topics.length ? "filled" : "skipped",
        topics.length ? "已核对原页面的原生话题。" : "发布包没有话题。");
      await tab.focus();
      await setCover();
      return result(fields.cover.status === "filled" ? "review" : "manual", fields.cover.message);
    }
    const initial = await wait(async () => {
      const state = await page("snapshot");
      return state.canUpload || !state.fresh ? state : null;
    }, 25000);
    if (!initial?.fresh || !initial.canUpload) {
      const hasDraft = initial && !initial.fresh;
      const message = hasDraft ? "页面已有视频或编辑稿，已保留原内容。" : "没找到唯一的空白视频上传框，请在官方页面检查。";
      set("video", hasDraft ? "blocked" : "manual", message);
      return result("manual", message);
    }
    await tab.focus();
    const sourceName = basename(entry.video);
    try {
      if (!await page("watchFile", { kind: "video", proof: videoProof, filename: sourceName, bytes: entry.videoSize })) {
        throw new PageStopped("视频上传栏发生变化，请在原页面确认。", "manual");
      }
      // This expression rechecks empty-page identity immediately before Chrome picks the chosen file.
      await tab.useFileElement(expression(platform, "videoInput"), entry.video);
      sentVideo = true;
    } catch (error) {
      if (!/execution context|inspected target navigated/i.test(error.message)) throw error;
      // The file action alone may immediately replace the page. Verify only, never send twice.
      sentVideo = true;
    }
    let unconfirmedDraftAt = 0;
    const form = await wait(async () => {
      const state = await page("snapshot", { filename: sourceName, proof: videoProof });
      if (state.uploadError) throw new PageStopped("平台提示视频上传失败，请在原页面检查。", "manual");
      if (state.conflictingFile) throw new PageStopped("页面显示的视频与发布包不符，请本人核对。", "manual");
      if (!state.ready || state.processing) return null;
      if (state.uploadConfirmed) return state;
      unconfirmedDraftAt ||= Date.now();
      if (Date.now() - unconfirmedDraftAt > 8000) {
        throw new PageStopped("未能核对本次视频，已停在原页面。请本人确认后再填写。", "manual");
      }
      return null;
    }, 240000);
    if (!form) {
      set("video", "manual", "尚未看到平台的视频处理完成，请留在原页面核对。");
      return result("manual", fields.video.message);
    }
    set("video", "filled", "已核对页面显示的是本次视频。");

    const oldTitle = readableText(form.title);
    const acceptedTitles = ["", readableText(sourceName), readableText(sourceName.replace(/\.[^.]+$/u, ""))];
    if (!acceptedTitles.includes(oldTitle) || readableText(form.description)) {
      const message = "表单已有文字，已保留。请在原页面核对。";
      set("title", "blocked", message);
      set("description", "blocked", message);
      return result("manual", message);
    }

    currentField = "title";
    const titleWritten = await page("title", { text: targetTitle, existing: oldTitle });
    const titleConfirmed = titleWritten && await wait(async () =>
      readableText((await page("snapshot")).title) === readableText(targetTitle), 2500);
    set("title", titleConfirmed ? "filled" : "manual",
      titleConfirmed ? "页面标题回读一致。" : "未确认标题写入，请人工检查。");

    const topics = topicsFor(entry);
    currentField = "description";
    const synopsis = platform === "douyin" && topics.length
      ? `${targetBody}\n${topics.map((topic) => `#${topic}`).join(" ")}` : targetBody;
    const descriptionWritten = await page("description", { text: synopsis });
    const descriptionConfirmed = descriptionWritten && await wait(async () =>
      descriptionText((await page("snapshot")).description) === descriptionText(synopsis), 2500);
    set("description", descriptionConfirmed ? "filled" : "manual",
      descriptionConfirmed ? "页面简介回读一致。" : "未确认简介写入，请人工检查。");

    currentField = "topics";
    let pending = new Set(topics);
    if (descriptionConfirmed && topics.length) {
      const chosenTopics = [];
      const isDouyin = platform === "douyin";
      const order = isDouyin ? [topics.at(-1), ...topics.slice(0, -1)] : topics;
      const probe = (topic) => page("probeTopic", { topic, chosenTopics });
      const readTopics = () => page("topicReadback", { topics, chosenTopics });
      const nativeBefore = new Set(isDouyin ? (await readTopics()).linked : []);
      const safeDouyinState = async () => {
        const readback = await readTopics();
        return descriptionMatches(readback.description, targetBody, topics, topics) &&
          [...nativeBefore].every((topic) => readback.linked.includes(topic));
      };
      for (const [index, topic] of order.entries()) {
        if (isDouyin && index) {
          if (!await safeDouyinState()) break;
          if ((await probe(topic)).linked) {
            nativeBefore.add(topic);
            continue;
          }
          if (!await page("reactivateTopic", { topic, description: targetBody })) continue;
          if (!await safeDouyinState()) break;
        }
        if (platform === "xiaohongshu" && !await page("appendTopic", { topic })) break;
        const found = await wait(async () => {
          const state = await probe(topic);
          return state.linked || state.candidate ? state : null;
        }, 6000);
        if (found?.linked) nativeBefore.add(topic);
        else if (found?.candidate && await page("chooseTopic", { topic })) {
          chosenTopics.push(topic);
          if (await wait(async () => (await probe(topic)).linked, 2200)) nativeBefore.add(topic);
        }
      }
      let readback = await readTopics();
      const linkedBeforeCleanup = readback.linked;
      if (isDouyin) {
        for (const topic of topics.filter((tag) => !linkedBeforeCleanup.includes(tag))) {
          if (!descriptionMatches(readback.description, targetBody, topics, linkedBeforeCleanup) ||
              !linkedBeforeCleanup.every((tag) => readback.linked.includes(tag))) break;
          // Some Douyin editor versions replace only the first character of a selected plain-text range.
          let plainText = `#${topic}`;
          while (plainText) {
            const before = descriptionText(readback.description);
            const start = before.indexOf(plainText, descriptionText(targetBody).length);
            if (start < 0 || !await page("removePlainTopic", { topic, description: targetBody, plainText })) break;
            readback = await readTopics();
            const after = descriptionText(readback.description);
            if (!linkedBeforeCleanup.every((tag) => readback.linked.includes(tag))) break;
            if (after === before.slice(0, start) + before.slice(start + plainText.length)) break;
            const first = String.fromCodePoint(plainText.codePointAt(0));
            if (after !== before.slice(0, start) + before.slice(start + first.length)) break;
            plainText = plainText.slice(first.length);
          }
        }
      }
      pending = new Set(topics.filter((topic) => !readback.linked.includes(topic)));
      const acceptableTopics = isDouyin ? readback.linked : topics;
      if (!descriptionMatches(readback.description, targetBody, acceptableTopics, linkedBeforeCleanup) ||
          !linkedBeforeCleanup.every((tag) => readback.linked.includes(tag))) {
        set("description", "manual", "添加话题后简介和原稿有差异，请人工核对。");
      }
    }
    if (!topics.length) set("topics", "skipped", "这条视频没有提供话题。");
    else if (!pending.size) set("topics", "filled", "在页面识别到了对应的原生话题。");
    else set("topics", "manual", `请手动确认这些原生话题：${[...pending].join("、")}`);

    await setCover();

    const manual = Object.values(fields).some((field) => field.status === "manual");
    return result(manual ? "manual" : "review",
      manual ? "请核对已填写的项目，补齐待确认项。作品尚未发布。" : "请在原页面核对。作品尚未发布。");
  } catch (error) {
    const message = error instanceof PageStopped ? error.message : "页面操作中断，请在已打开的发布页核对。";
    set(currentField, "blocked", message);
    return result(error instanceof PageStopped ? error.status : "manual", message);
  } finally {
    for (const proof of [videoProof, coverProof]) await page("clearFileProof", { proof }).catch(() => {});
  }
}

export function fillCoverOnly(tab, platform, entry, options = {}) {
  return fillPlatform(tab, platform, entry, { ...options, coverOnly: true });
}
