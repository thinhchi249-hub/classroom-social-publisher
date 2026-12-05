#!/usr/bin/env node
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { checkedAsset } from './asset.mjs';
import { ChromeConnection, ChromeTab, DEFAULT_PROFILE, existingChrome, isOfficialEditor, OFFICIAL_START, startChrome } from './chrome.mjs';
import { fillPlatform, pageStatusExpression } from './platforms.mjs';

const PLATFORMS = Object.keys(OFFICIAL_START);
const FIELDS = ['video', 'cover', 'title', 'description', 'topics'];
const STATE_KIND = 'classroom-social-publisher chrome session';
const COURSE_TOPICS = new URL('../assets/required-topics.json', import.meta.url);
const HELP = `
打开两个官方视频发布页
node browser.mjs start [--profile DIR] [--state FILE]

查看两页是否就绪
node browser.mjs check --state FILE

从登录后打开的创作者首页回到发布页
node browser.mjs resume --state FILE --platform douyin|xiaohongshu

明确选择自动填写，最后由本人检查并发布
node browser.mjs fill --state FILE --bundle FILE [--platform douyin|xiaohongshu|all]

在本次小红书页面补填主封面
node browser.mjs fill --state FILE --bundle FILE --platform xiaohongshu --retry-cover
`;

function output(value) { process.stdout.write(`${JSON.stringify(value, null, 2)}\n`); }

async function readJson(filename) {
  const info = await stat(filename);
  if (!info.isFile() || info.size > 1024 * 1024) throw new Error('请选择有效的本地 JSON 文件。');
  return JSON.parse(await readFile(filename, 'utf8'));
}

function isState(state) {
  return state?.kind === STATE_KIND && state.version === 1 && PLATFORMS.every(platform =>
    typeof state.tabs?.[platform] === 'string' && /^[\da-f]{32}$/i.test(state.tabs[platform]))
    && state.tabs.douyin !== state.tabs.xiaohongshu;
}

async function loadState(filename) {
  const state = await readJson(filename);
  if (!isState(state)) throw new Error('请使用本工具刚创建的浏览器会话文件。');
  return state;
}

async function saveState(filename, state) {
  try {
    if (!isState(await readJson(filename))) throw new Error('目标已有其他文件，请选择新的会话文件名。');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await mkdir(path.dirname(filename), { recursive: true });
  const draft = path.join(path.dirname(filename), `.${path.basename(filename)}-${randomUUID()}`);
  try {
    await writeFile(draft, `${JSON.stringify(state, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await rename(draft, filename);
  } finally {
    await rm(draft, { force: true });
  }
}

async function start({ profile = DEFAULT_PROFILE, state: filename }) {
  const local = await startChrome(profile);
  const connection = await ChromeConnection.open(local.address);
  const tabs = {};
  try {
    for (const [index, platform] of PLATFORMS.entries()) {
      const { targetId } = await connection.request('Target.createTarget', { url: OFFICIAL_START[platform], newWindow: index === 0 });
      tabs[platform] = targetId;
    }
    const state = {
      kind: STATE_KIND, version: 1, createdAt: new Date().toISOString(),
      profile: local.profile, profileId: local.profileId, port: local.port, browserPath: local.browserPath, tabs,
    };
    if (!isState(state)) throw new Error('没有取得本次两张发布标签页。');
    const stateFile = filename ? path.resolve(filename) : undefined;
    if (stateFile) await saveState(stateFile, state);
    return { ok: true, status: 'opened', ...state, ...(stateFile ? { stateFile } : {}) };
  } catch (error) {
    for (const targetId of Object.values(tabs)) {
      await connection.request('Target.closeTarget', { targetId }).catch(() => {});
    }
    throw error;
  } finally {
    connection.close();
  }
}

function publicAddress(address) {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' ? `${url.origin}${url.pathname}` : '';
  } catch { return ''; }
}

function outsideEditor(platform, address) {
  try {
    const { hostname, pathname, protocol } = new URL(address);
    if (protocol === 'about:') return { status: 'pending', message: '官方发布页正在加载。' };
    const platformHost = platform === 'douyin' ? 'douyin.com' : 'xiaohongshu.com';
    const platformDomain = hostname === platformHost || hostname.endsWith(`.${platformHost}`);
    if (protocol === 'https:' && platformDomain && (/login|passport|oauth|auth/i.test(pathname) || /^(sso|passport|accounts)\./i.test(hostname))) {
      return { status: 'login', message: '请在当前官方窗口手动登录，回到视频发布页。' };
    }
  } catch { /* No readable address. */ }
  return { status: 'manual', message: '请在本次打开的标签页回到该平台官方视频发布页。' };
}

async function inspect(connection, targetId, platform) {
  const tab = await ChromeTab.attach(connection, targetId, platform).catch(() => null);
  if (!tab) return { status: 'closed', message: '本次打开的发布标签页已关闭。' };
  try {
    const address = await tab.url();
    const url = publicAddress(address);
    if (!isOfficialEditor(platform, address)) return { ...outsideEditor(platform, address), url };
    const page = await tab.evaluate(pageStatusExpression(platform));
    const status = page.guard === 'away' ? 'pending' : page.guard || page.status;
    const messages = {
      login: '请在当前官方窗口手动登录。', verification: '请在当前官方窗口手动完成平台验证。',
      publish: '官方视频发布页已打开。', pending: '发布页尚未确认可填写，请在当前窗口查看。',
    };
    return { status, url, message: messages[status] || messages.pending };
  } catch {
    return { status: 'pending', message: '网页仍在切换，请稍后查看。' };
  } finally {
    await tab.close();
  }
}

function text(entry, field, limit) {
  const value = typeof entry[field] === 'string' ? entry[field].trim() : '';
  if (!value || value.length > limit) throw new Error('发布包的标题或简介为空，或超过可处理长度。');
  return value;
}

function topics(values) {
  if (!Array.isArray(values) || values.some(topic => typeof topic !== 'string')) throw new Error('请按发布包格式填写话题列表。');
  const names = [...new Set(values.map(topic => topic.trim().replace(/^[#＃]+|[#＃]+$/gu, '').trim()).filter(Boolean))];
  if (names.length > 20 || names.some(name => name.length > 100)) throw new Error('话题数量或长度超出可处理范围。');
  return names;
}

async function loadBundle(filename, selected) {
  const bundle = await readJson(filename);
  const fixedTopics = topics((await readJson(COURSE_TOPICS)).topics);
  if (!fixedTopics.length) throw new Error('学生版缺少课程必带话题，请重新安装完整 Skill。');
  const videoAsset = await checkedAsset(bundle?.video, bundle?.video_sha256, '成片', /^\.mp4$/i);
  if (bundle.source_video !== bundle.video || bundle.source_video_sha256 !== bundle.video_sha256) {
    videoAsset.source = await checkedAsset(bundle.source_video, bundle.source_video_sha256, '原视频', /^.*$/u);
  }
  const entries = {};
  for (const platform of selected) {
    const item = bundle?.platforms?.[platform];
    if (!item || typeof item !== 'object') throw new Error(`发布包缺少 ${platform} 的填写内容。`);
    const hashtags = topics(item.topics);
    const missing = fixedTopics.filter(tag => !hashtags.includes(tag));
    if (missing.length) throw new Error(`发布包缺少课程必带话题 ${missing.map(tag => '#' + tag).join('、')}。请用学生版重新生成。`);
    const label = platform === 'douyin' ? '抖音封面' : '小红书封面';
    const coverAsset = item.cover ? await checkedAsset(item.cover, item.cover_sha256, label, /^\.(?:jpe?g|png|webp)$/i) : null;
    entries[platform] = {
      video: videoAsset.path, cover: coverAsset?.path, videoAsset, coverAsset,
      videoSize: videoAsset.size, coverSize: coverAsset?.size,
      title: text(item, 'title', 300), description: text(item, 'description', 10000), topics: hashtags,
    };
  }
  return entries;
}

function handoff(status, message) {
  return { status, message, fields: Object.fromEntries(FIELDS.map(field => [field, { status: 'skipped', message: '未填写' }])) };
}

async function fillOne(connection, targetId, platform, entry, fillPlatform, { coverOnly = false } = {}) {
  const files = coverOnly ? [entry.coverAsset] : [entry.videoAsset, entry.coverAsset];
  const tab = await ChromeTab.attach(connection, targetId, platform, files).catch(() => null);
  if (!tab) return handoff('manual', '本次打开的发布标签页已经关闭。');
  try {
    const address = await tab.url();
    if (!isOfficialEditor(platform, address)) {
      const result = outsideEditor(platform, address);
      return handoff(result.status === 'login' ? 'login' : 'manual', result.message);
    }
    await tab.focus();
    return await fillPlatform(tab, platform, entry, { coverOnly });
  } catch (error) {
    return handoff('error', error.message || '填写中断，请检查原页面。');
  } finally {
    await tab.close();
  }
}

async function resume(connection, targetId, platform) {
  const tab = await ChromeTab.attach(connection, targetId, platform);
  try {
    const moved = await tab.returnFromCreatorHome();
    return moved ? { status: 'opened', message: '已回到官方视频发布入口。' }
      : { status: 'unchanged', message: '原标签不在创作者首页，请核对当前页面。' };
  } finally {
    await tab.close();
  }
}

async function main() {
  const [command, ...args] = process.argv.slice(2);
  if (!command || ['help', '--help', '-h'].includes(command) || (args.length === 1 && ['--help', '-h'].includes(args[0]))) {
    process.stdout.write(HELP);
    return;
  }
  if (Number(process.versions.node.split('.')[0]) < 22 || typeof WebSocket !== 'function') {
    throw new Error('浏览器填写需要 Node.js 22 或更新版本。');
  }
  const options = { state: { type: 'string' } };
  if (command === 'start') options.profile = { type: 'string' };
  else if (command === 'fill') Object.assign(options, { bundle: { type: 'string' }, platform: { type: 'string' }, 'retry-cover': { type: 'boolean' } });
  else if (command === 'resume') options.platform = { type: 'string' };
  else if (command !== 'check') throw new Error('命令只能是 start、check、resume、fill 或 help。');
  const { values } = parseArgs({ args, options });
  if (command === 'start') { output(await start(values)); return; }
  if (!values.state) throw new Error('请用 --state 指定本次打开发布页时保存的会话文件。');
  const state = await loadState(values.state);
  const selectedPlatform = values.platform === 'xhs' ? 'xiaohongshu' : values.platform;
  if (selectedPlatform && selectedPlatform !== 'all' && !PLATFORMS.includes(selectedPlatform)) {
    throw new Error('请选择 douyin、xiaohongshu 或 all。');
  }
  if (command === 'resume' && !PLATFORMS.includes(selectedPlatform)) throw new Error('请指定要回到发布页的一个平台。');
  const coverOnly = Boolean(values['retry-cover']);
  if (coverOnly && selectedPlatform !== 'xiaohongshu') throw new Error('补填封面需要明确指定小红书原标签页。');
  const selected = selectedPlatform && selectedPlatform !== 'all' ? [selectedPlatform] : PLATFORMS;
  if (command === 'fill' && !values.bundle) throw new Error('自动填写需要用 --bundle 明确指定本次发布包。');
  const entries = command === 'fill' ? await loadBundle(values.bundle, selected) : null;
  const endpoint = await existingChrome(state);
  const connection = await ChromeConnection.open(endpoint.address);
  try {
    const platforms = {};
    if (command === 'check') {
      for (const platform of selected) platforms[platform] = await inspect(connection, state.tabs[platform], platform);
      output({ ok: true, operation: 'check', platforms });
      return;
    }
    if (command === 'resume') {
      const result = await resume(connection, state.tabs[selectedPlatform], selectedPlatform);
      output({ ok: true, operation: 'resume', platform: selectedPlatform, ...result });
      return;
    }
    for (const platform of selected) {
      platforms[platform] = await fillOne(connection, state.tabs[platform], platform, entries[platform], fillPlatform, { coverOnly });
    }
    const status = Object.values(platforms).every(result => result.status === 'review') ? 'review' : 'manual';
    output({ ok: true, operation: 'fill', status, platforms });
  } finally {
    connection.close();
  }
}

main().catch(error => {
  output({ ok: false, status: 'error', message: error.message || '本次浏览器操作失败。' });
  process.exitCode = 1;
});
