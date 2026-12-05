import { createHash } from 'node:crypto';
import { open, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

const SHA256 = /^[a-f0-9]{64}$/u;

function sameFile(first, second) {
  return ['dev', 'ino', 'size', 'mtimeNs', 'ctimeNs'].every(key => first[key] === second[key]);
}

export async function checkedAsset(filename, sha256, label, extensions) {
  if (typeof filename !== 'string' || !path.isAbsolute(filename) || !extensions.test(path.extname(filename))) {
    throw new Error(label === '成片'
      ? '自动填表使用 MP4。请用 prepare --for-auto-fill 重新生成发布包，已有原视频会保留。'
      : `请为${label}提供正确格式的本地文件。`);
  }
  if (typeof sha256 !== 'string' || !SHA256.test(sha256)) {
    throw new Error(`${label}没有版本记录，请用新版 Skill 重新生成发布包。`);
  }
  const file = await realpath(filename).catch(() => null);
  if (!file || !extensions.test(path.extname(file))) throw new Error(`${label}文件不存在或格式不匹配。`);
  const asset = { path: file, sha256, label };
  return { ...asset, size: await verifyAsset(asset) };
}

export async function verifyAsset(asset) {
  const changed = () => new Error(`${asset.label}和发布包记录的版本不一致。请停在原页面，重新检查素材和发布包。`);
  const currentPath = await realpath(asset.path).catch(() => null);
  if (currentPath !== asset.path) throw changed();
  const file = await open(asset.path, 'r').catch(() => null);
  if (!file) throw changed();
  try {
    const before = await file.stat({ bigint: true });
    if (!before.isFile() || before.size === 0n) throw changed();
    const digest = createHash('sha256');
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const { bytesRead } = await file.read(buffer);
      if (!bytesRead) break;
      digest.update(buffer.subarray(0, bytesRead));
    }
    const after = await file.stat({ bigint: true });
    const current = await stat(asset.path, { bigint: true }).catch(() => null);
    if (!current || !sameFile(before, after) || !sameFile(after, current) ||
        digest.digest('hex') !== asset.sha256) throw changed();
    return Number(before.size);
  } finally {
    await file.close();
  }
}
