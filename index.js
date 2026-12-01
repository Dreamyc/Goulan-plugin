import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendSongFile } from './lib/delivery.js';
import { downloadSong, loadCover, searchSongs, SongError } from './lib/music.js';

const ORDER = /^#(?:勾栏|聆澜)?点歌/;
const SEARCH = /^#(?:勾栏|聆澜)?搜歌/;
const SELECT = /^#(?:勾栏|聆澜)?选歌/;
const template = fileURLToPath(new URL('./resources/song-card.html', import.meta.url));
const configPath = resolve('data/goulan-plugin/config.json');
const previousConfigPath = resolve('data/linglan-song/config.json');
const active = new Set();
const choices = new Map();
const choiceTtl = 120_000;

async function readConfig() {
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
  const configuredKey = process.env.LINGLAN_API_KEY || config.apiKey;
  const apiKey = typeof configuredKey === 'string' ? configuredKey.trim() : '';
  if (!apiKey) throw new SongError('请先在 data/goulan-plugin/config.json 中配置聆澜音源密钥。');
  const quality = config.quality ?? '128k';
  const maxFileMB = config.maxFileMB ?? 48;
  if (!['128k', '320k', 'flac'].includes(quality)) throw new SongError('音质可设为 128k、320k 或 flac。');
  if (!Number.isInteger(maxFileMB) || maxFileMB < 1 || maxFileMB > 100) {
    throw new SongError('maxFileMB 必须是 1 到 100 之间的整数。');
  }
  return { apiKey, quality, maxFileMB };
}

function requestText(e, command) {
  return String(e.msg ?? '').replace(command, '').trim().replace(/^[+＋]\s*/, '').trim();
}

function searchTerm(e, command, example) {
  const term = requestText(e, command);
  if (!term) throw new SongError(`用法：${example}`);
  if (term.length > 100) throw new SongError('搜索关键词请控制在 100 个字符以内。');
  return term;
}

function chatKey(e) {
  return JSON.stringify([e.self_id, e.isGroup ? e.group_id : null, e.user_id]);
}

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

function bestMatch(songs, term) {
  const query = normalize(term);
  return songs.find(song => {
    const title = normalize(song.title);
    const artist = normalize(song.artist);
    return `${title}${artist}` === query || `${artist}${title}` === query;
  }) ?? songs.find(song => normalize(song.title) === query) ?? songs[0];
}

async function lookup(term) {
  const songs = await searchSongs(term);
  if (!songs.length) throw new SongError('没有搜到歌曲。可以加上歌手名再试一次。');
  return songs;
}

async function replyCard(e, song) {
  const cover = await loadCover(song.cover);
  try {
    const { default: renderer } = await import('../../lib/puppeteer/puppeteer.js');
    const image = await renderer.screenshot('Goulan-plugin/card', {
      tplFile: template,
      saveId: 'song-card',
      imgType: 'jpeg',
      quality: 92,
      pageGotoParams: { waitUntil: 'load', timeout: 15_000 },
      ...song,
      cover,
    });
    if (image) {
      const receipt = await e.reply(image);
      if (receipt !== false && !receipt?.error) return;
    }
  } catch {
    globalThis.logger?.warn('[勾栏插件] 歌曲卡片渲染或发送失败');
  }
  await e.reply(`${song.title} · ${song.artist}`);
}

async function play(e, song) {
  const config = await readConfig();
  await replyCard(e, song);
  const audio = await downloadSong(song, config);
  try {
    await sendSongFile(e, audio);
  } finally {
    await audio.dispose();
  }
}

async function handle(e, task) {
  const key = chatKey(e);
  if (active.has(key) || active.size >= 3) {
    await e.reply('点歌正在处理，请稍后再试。');
    return true;
  }
  active.add(key);
  try {
    await task(key);
  } catch (error) {
    if (!(error instanceof SongError)) globalThis.logger?.warn(`[勾栏插件] 请求失败 (${error?.name || 'Error'})`);
    const message = error instanceof SongError ? error.message
      : error?.timeout ? '歌曲文件发送等待超时，请稍后查看聊天中的文件。'
        : '点歌暂未完成，请稍后再试。';
    await e.reply(message);
  } finally {
    active.delete(key);
  }
  return true;
}

class GoulanPlugin extends globalThis.plugin {
  constructor() {
    super({
      name: '勾栏插件',
      dsc: '搜索歌曲、绘制封面卡片并通过 SnowLuma 发送音频文件',
      event: 'message',
      priority: 110,
      rule: [
        { reg: ORDER.source, fnc: 'order' },
        { reg: SEARCH.source, fnc: 'search' },
        { reg: SELECT.source, fnc: 'select' },
      ],
    });
  }

  order(e = this.e) {
    return handle(e, async () => {
      const term = searchTerm(e, ORDER, '#点歌 歌名 歌手');
      const songs = await lookup(term);
      await play(e, bestMatch(songs, term));
    });
  }

  search(e = this.e) {
    return handle(e, async key => {
      const term = searchTerm(e, SEARCH, '#搜歌 歌名 歌手');
      const songs = await lookup(term);
      if (!choices.has(key) && choices.size >= 128) choices.delete(choices.keys().next().value);
      choices.set(key, { songs, expires: Date.now() + choiceTtl });
      const lines = songs.map((song, i) => `${i + 1}. ${song.title} · ${song.artist}`);
      await e.reply(`${lines.join('\n')}\n\n两分钟内发送 #选歌 序号，例如 #选歌 2`);
    });
  }

  select(e = this.e) {
    return handle(e, async key => {
      const requested = requestText(e, SELECT);
      const recent = choices.get(key);
      if (!recent || recent.expires <= Date.now()) {
        choices.delete(key);
        throw new SongError('请先发送 #搜歌 歌名。');
      }
      const song = /^\d+$/.test(requested) && recent.songs[Number(requested) - 1];
      if (!song) throw new SongError(`请输入 1 到 ${recent.songs.length} 之间的序号。`);
      await play(e, song);
      choices.delete(key);
    });
  }
}

export const apps = { GoulanPlugin };
