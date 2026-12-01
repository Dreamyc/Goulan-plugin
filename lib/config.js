import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { SongError } from './music.js';

const configPath = resolve('data/goulan-plugin/config.json');
const previousConfigPath = resolve('data/linglan-song/config.json');
const defaults = { apiKey: '', quality: '128k', maxFileMB: 48 };
export const qualities = ['128k', '320k', 'flac'];
let pendingSave = Promise.resolve();

export async function loadSettings() {
  let config = {};
  try {
    const raw = await readFile(configPath, 'utf8').catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return readFile(previousConfigPath, 'utf8');
    });
    config = JSON.parse(raw);
  } catch (error) {
    if (error.code !== 'ENOENT') throw new SongError('勾栏插件的 config.json 无法读取。');
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) {
    throw new SongError('勾栏插件的 config.json 格式错误。');
  }
  return {
    ...config,
    apiKey: config.apiKey ?? defaults.apiKey,
    quality: config.quality ?? defaults.quality,
    maxFileMB: config.maxFileMB ?? defaults.maxFileMB,
  };
}

function validateMediaSettings({ quality, maxFileMB }) {
  if (!qualities.includes(quality)) throw new SongError('音质可设为 128k、320k 或 flac。');
  if (!Number.isInteger(maxFileMB) || maxFileMB < 1 || maxFileMB > 100) {
    throw new SongError('maxFileMB 必须是 1 到 100 之间的整数。');
  }
}

export async function readConfig() {
  const settings = await loadSettings();
  const configuredKey = process.env.LINGLAN_API_KEY || settings.apiKey;
  const apiKey = typeof configuredKey === 'string' ? configuredKey.trim() : '';
  if (!apiKey) throw new SongError('请在锅巴或 data/goulan-plugin/config.json 中配置聆澜音源密钥。');
  const { quality, maxFileMB } = settings;
  validateMediaSettings(settings);
  return { apiKey, quality, maxFileMB };
}

export function saveSettings({ apiKey, quality, maxFileMB }) {
  const save = pendingSave.then(async () => {
    if (apiKey != null && typeof apiKey !== 'string') throw new SongError('音源密钥必须是文本。');
    const previous = await loadSettings();
    const settings = {
      ...previous,
      apiKey: apiKey?.trim() || previous.apiKey,
      quality: quality ?? previous.quality,
      maxFileMB: maxFileMB ?? previous.maxFileMB,
    };
    validateMediaSettings(settings);
    await mkdir(dirname(configPath), { recursive: true });
    const temporary = `${configPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
      await rename(temporary, configPath);
    } finally {
      await rm(temporary, { force: true });
    }
  });
  pendingSave = save.catch(() => {});
  return save;
}
