import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, realpath, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { verifyAsset } from './asset.mjs';

const WINDOWS = process.platform === 'win32';
const HOME_DIRECTORY = homedir();
const DEFAULT_WINDOWS_DATA = path.join(HOME_DIRECTORY, 'AppData', 'Local');
const WINDOWS_DATA = process.env.LOCALAPPDATA || DEFAULT_WINDOWS_DATA;
const MAC_APP_SUPPORT = path.join(HOME_DIRECTORY, 'Library', 'Application Support');
const PROFILE_MARKER = '.classroom-social-publisher-profile';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const BROWSER_SOCKET = /^\/devtools\/browser\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const CREATOR_HOME = { douyin: '/creator-micro/home', xiaohongshu: '/' };
export const DEFAULT_PROFILE = path.join(WINDOWS ? WINDOWS_DATA : MAC_APP_SUPPORT, 'ClassroomSocialPublisher', 'Chrome');
export const OFFICIAL_START = {
  douyin: 'https://creator.douyin.com/creator-micro/content/upload',
  xiaohongshu: 'https://creator.xiaohongshu.com/publish/publish?from=menu&target=video',
};

export function isOfficialEditor(platform, address) {
  try {
    const url = new URL(address);
    if (url.username || url.password) return false;
    const pathname = url.pathname.replace(/\/$/, '');
    if (platform === 'douyin') {
      return url.origin === 'https://creator.douyin.com' && [
        '/creator-micro/content/upload', '/creator-micro/content/publish', '/creator-micro/content/post/video',
      ].includes(pathname);
    }
    return platform === 'xiaohongshu' && url.origin === 'https://creator.xiaohongshu.com'
      && pathname === '/publish/publish' && [null, 'video'].includes(url.searchParams.get('target'));
  } catch {
    return false;
  }
}

function ensureSupportedHost() {
  if (!WINDOWS && process.platform !== 'darwin') {
    throw new Error('自动填表支持 macOS 和 Windows 的 Google Chrome。其他系统仍可使用封面和文案自行填表。');
  }
}

async function chromeExecutable() {
  const macRelative = path.join('Google Chrome.app', 'Contents', 'MacOS', 'Google Chrome');
  const windowsRelative = path.join('Google', 'Chrome', 'Application', 'chrome.exe');
  const windowsInstalls = [process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)'], WINDOWS_DATA];
  const candidates = WINDOWS
    ? windowsInstalls.filter(location => location && path.isAbsolute(location)).map(location => path.join(location, windowsRelative))
    : [path.join('/Applications', macRelative), path.join(HOME_DIRECTORY, 'Applications', macRelative)];
  for (const candidate of new Set(candidates)) {
    if ((await stat(candidate).catch(() => null))?.isFile()) return candidate;
  }
  throw new Error('本机未找到 Google Chrome，请先安装到常用位置后再试。');
}

function profileKey(directory) {
  // Windows can return the extended-length spelling of the same local drive path.
  return path.normalize(WINDOWS ? directory.replace(/^\\\\\?\\(?=[a-z]:)/iu, '') : directory).toLowerCase();
}

function rejectRegularProfile(profile) {
  const macProfiles = ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Dev', 'Google/Chrome Canary',
    'Chromium', 'Microsoft Edge', 'Microsoft Edge Beta', 'Microsoft Edge Dev', 'Microsoft Edge Canary',
    'ZhaojiLocalSocialPublisher'];
  const windowsProfiles = ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Dev', 'Google/Chrome SxS',
    'Chromium', 'Microsoft/Edge', 'Microsoft/Edge Beta', 'Microsoft/Edge Dev', 'Microsoft/Edge SxS'];
  const ordinaryProfiles = WINDOWS
    ? [WINDOWS_DATA, DEFAULT_WINDOWS_DATA].flatMap(location => windowsProfiles.map(name => path.join(location, name)))
    : macProfiles.map(name => path.join(MAC_APP_SUPPORT, name));
  const check = profileKey(profile);
  const insideRegular = ordinaryProfiles.some(directory => {
    const ordinary = profileKey(directory);
    return check === ordinary || check.startsWith(`${ordinary}${path.sep}`);
  });
  if (insideRegular) throw new Error('请单独设置发布助手资料目录。日常使用的 Chrome 或 Edge 目录不能用于这个会话。');
}

async function profileId(profile) {
  const markerPath = path.join(profile, PROFILE_MARKER);
  const details = await stat(markerPath);
  if (!details.isFile() || details.size > 100) throw new Error('发布助手专用资料标记无效。');
  const marker = (await readFile(markerPath, 'utf8')).trim();
  if (!UUID.test(marker)) throw new Error('发布助手专用资料标记无效。');
  return marker;
}

async function openProfile(directory) {
  const requested = path.resolve(directory);
  rejectRegularProfile(requested);
  let ancestor = requested;
  for (;;) {
    try {
      rejectRegularProfile(path.join(await realpath(ancestor), path.relative(ancestor, requested)));
      break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      ancestor = path.dirname(ancestor);
    }
  }
  await mkdir(requested, { recursive: true, mode: 0o700 });
  const profile = await realpath(requested);
  rejectRegularProfile(profile);
  const contents = await readdir(profile);
  if (!contents.includes(PROFILE_MARKER)) {
    if (contents.length) throw new Error('请选择空目录，或之前由发布助手创建的资料目录。');
    try {
      await writeFile(path.join(profile, PROFILE_MARKER), `${randomUUID()}\n`, { flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
  return { profile, profileId: await profileId(profile) };
}

async function readEndpoint(profile) {
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    if ((await stat(portFile)).size > 200) return null;
    const [portText, browserPath] = (await readFile(portFile, 'utf8')).trim().split(/\r?\n/);
    const port = Number(portText);
    if (!/^\d{1,5}$/.test(portText) || port < 1024 || port > 65535 || !BROWSER_SOCKET.test(browserPath)) return null;
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(1500), redirect: 'error', cache: 'no-store',
    });
    if (!response.ok) return null;
    const { webSocketDebuggerUrl, Browser } = await response.json();
    if (typeof Browser !== 'string' || !Browser.startsWith('Chrome/')) return null;
    const socket = new URL(webSocketDebuggerUrl);
    if (socket.protocol !== 'ws:' || !['127.0.0.1', 'localhost'].includes(socket.hostname) || Number(socket.port) !== port ||
        socket.pathname !== browserPath || socket.username || socket.password || socket.search || socket.hash) return null;
    return { port, browserPath, address: `ws://127.0.0.1:${port}${browserPath}` };
  } catch {
    return null;
  }
}

export async function startChrome(directory = DEFAULT_PROFILE) {
  ensureSupportedHost();
  const local = await openProfile(directory);
  let endpoint = await readEndpoint(local.profile);
  if (!endpoint) {
    const executable = await chromeExecutable();
    const args = [`--user-data-dir=${local.profile}`, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--no-first-run', '--no-default-browser-check', '--no-startup-window'];
    const child = spawn(executable, args, { detached: true, stdio: 'ignore' });
    let launchError;
    child.on('error', error => { launchError = error; });
    child.on('exit', (code, signal) => {
      if (signal || code) launchError = new Error(`Chrome 退出（${signal || code}）。`);
    });
    child.unref();
    const deadline = Date.now() + 15000;
    do {
      if (launchError) throw new Error(`无法启动发布助手的 Chrome 专用会话。${launchError.message}`, { cause: launchError });
      await pause(250);
      endpoint = await readEndpoint(local.profile);
    } while (!endpoint && Date.now() < deadline);
  }
  if (!endpoint) throw new Error('Chrome 专用会话未就绪。请在这个专用窗口退出 Chrome，然后再启动发布助手。');
  return { ...local, ...endpoint };
}

export async function existingChrome(state) {
  ensureSupportedHost();
  if (!state || typeof state.profile !== 'string' || !path.isAbsolute(state.profile) || !UUID.test(state.profileId) ||
      !BROWSER_SOCKET.test(state.browserPath) || !Number.isInteger(state.port)) throw new Error('浏览器会话文件无效。');
  const profile = await realpath(state.profile).catch(() => null);
  if (profile !== state.profile) throw new Error('Chrome 专用资料目录已移动或不可用。');
  rejectRegularProfile(profile);
  if (state.profileId !== await profileId(profile).catch(() => null)) throw new Error('会话与发布助手的 Chrome 资料目录不一致。');
  const endpoint = await readEndpoint(profile);
  if (!endpoint || endpoint.port !== state.port || endpoint.browserPath !== state.browserPath) {
    throw new Error('本次 Chrome 会话已结束或已更换，请重新打开发布页。');
  }
  return endpoint;
}

export class ChromeConnection {
  #socket;
  #pending = new Map();
  #serial = 0;

  constructor(socket) {
    this.#socket = socket;
    socket.addEventListener('message', ({ data }) => {
      let message;
      try { message = JSON.parse(data); } catch { return; }
      const pending = this.#pending.get(message.id);
      if (!pending) return;
      this.#pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(message.error.message || 'Chrome 拒绝了当前操作。'));
      else pending.resolve(message.result);
    });
    socket.addEventListener('close', () => {
      for (const pending of this.#pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Chrome 会话连接已关闭。'));
      }
      this.#pending.clear();
    });
  }

  static async open(address) {
    if (!/^ws:\/\/127\.0\.0\.1:\d{1,5}\/devtools\/browser\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(address)) {
      throw new Error('Chrome 会话只允许本机连接。');
    }
    const socket = new WebSocket(address);
    const connection = new ChromeConnection(socket);
    try {
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('连接专用 Chrome 超时。')), 5000);
        socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
        socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('无法连接专用 Chrome。')); }, { once: true });
      });
      return connection;
    } catch (error) {
      socket.close();
      throw error;
    }
  }

  async request(method, params = {}, { sessionId, timeout = 10000 } = {}) {
    if (this.#socket.readyState !== WebSocket.OPEN) throw new Error('Chrome 会话连接已关闭。');
    const id = ++this.#serial;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`Chrome 等待超时（${method}）。`));
      }, timeout);
      this.#pending.set(id, { resolve, reject, timer });
      try {
        this.#socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(error);
      }
    });
  }

  close() { this.#socket.close(); }
}

export class ChromeTab {
  #connection;
  #sessionId;
  #allowedFiles;
  #platform;
  #targetId;

  constructor(connection, targetId, sessionId, platform, files) {
    this.#connection = connection;
    this.#targetId = targetId;
    this.#sessionId = sessionId;
    this.#platform = platform;
    this.#allowedFiles = new Map(files.filter(Boolean).map(file => [file.path, file]));
  }

  static async attach(connection, targetId, platform, files = []) {
    const { targetInfo } = await connection.request('Target.getTargetInfo', { targetId });
    if (targetInfo?.type !== 'page' || targetInfo.targetId !== targetId) throw new Error('本次发布页已经关闭。');
    const { sessionId } = await connection.request('Target.attachToTarget', { targetId, flatten: true });
    return new ChromeTab(connection, targetId, sessionId, platform, files);
  }

  async url() {
    const { targetInfo } = await this.#connection.request('Target.getTargetInfo', { targetId: this.#targetId });
    return targetInfo.url;
  }

  focus() { return this.#connection.request('Target.activateTarget', { targetId: this.#targetId }); }

  async returnFromCreatorHome() {
    const destination = new URL(OFFICIAL_START[this.#platform]);
    const current = new URL(await this.url());
    const pathname = current.pathname.replace(/\/$/, '') || '/';
    if (current.origin !== destination.origin || current.username || current.password ||
        pathname !== CREATOR_HOME[this.#platform]) return false;
    const result = await this.#send('Page.navigate', { url: destination.href });
    if (result.errorText) throw new Error('未能打开官方发布页，请检查当前标签。');
    return true;
  }

  async #ensureEditor() {
    if (!isOfficialEditor(this.#platform, await this.url())) throw new Error('当前标签页已离开本次平台的视频发布入口。');
  }

  #send(method, params, timeout) {
    return this.#connection.request(method, params, { sessionId: this.#sessionId, timeout });
  }

  async request(method, params = {}, timeout) {
    const hover = method === 'Input.dispatchMouseEvent' && params.type === 'mouseMoved'
      && Number.isFinite(params.x) && Number.isFinite(params.y);
    if (!hover && !['Input.insertText', 'DOM.describeNode', 'DOM.getAttributes'].includes(method)) {
      throw new Error('该操作超出当前发布页可使用的范围。');
    }
    await this.#ensureEditor();
    return this.#send(method, hover ? { type: 'mouseMoved', x: params.x, y: params.y } : params, timeout);
  }

  async evaluate(expression, { returnByValue = true, awaitPromise = true, timeout = 10000 } = {}) {
    await this.#ensureEditor();
    const { result, exceptionDetails } = await this.#send('Runtime.evaluate', {
      expression, returnByValue, awaitPromise, timeout,
      objectGroup: 'publisher-form',
    }, timeout + 1000);
    if (exceptionDetails) throw new Error('读取网页或填写栏目时，当前页面未接受这次操作。');
    return returnByValue ? result.value : result;
  }

  async useFileElement(expression, absolutePath) {
    const asset = this.#allowedFiles.get(absolutePath);
    if (!asset) throw new Error('只可选择本次发布包里确认的本地文件。');
    if (asset.source) await verifyAsset(asset.source);
    await verifyAsset(asset);
    const element = await this.evaluate(expression, { returnByValue: false });
    if (element?.subtype !== 'node' || !element.objectId) {
      if (element?.objectId) await this.#send('Runtime.releaseObject', { objectId: element.objectId }).catch(() => {});
      throw new Error('发布页已改变，请检查当前页面的登录、平台验证或上传栏。');
    }
    try {
      await this.#ensureEditor();
      const { result, exceptionDetails } = await this.#send('Runtime.callFunctionOn', {
        objectId: element.objectId, returnByValue: true,
        functionDeclaration: `function() {
          const current = (${expression});
          return current === this && this instanceof HTMLInputElement && this.ownerDocument === document &&
            this.isConnected && this.type === 'file' && !this.disabled && !this.files.length;
        }`,
      });
      if (exceptionDetails || result.value !== true) throw new Error('上传栏或平台验证状态已变化，请由本人查看原页面。');
      await this.#send('DOM.setFileInputFiles', { objectId: element.objectId, files: [absolutePath] });
    } finally {
      await this.#send('Runtime.releaseObject', { objectId: element.objectId }).catch(() => {});
    }
  }

  async close() {
    await this.#connection.request('Target.detachFromTarget', { sessionId: this.#sessionId }).catch(() => {});
  }
}
