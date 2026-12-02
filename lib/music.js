import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rename, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const SEARCH_URL = 'https://c.y.qq.com/soso/fcgi-bin/search_for_qq_cp';
const SOURCE_URL = 'https://source.shiqianjiang.cn/api/music/url';
const MEDIA_DOMAINS = ['qq.com', 'gtimg.cn', 'gtimg.com', 'source.shiqianjiang.cn'];
const SEARCH_LIMIT = 6;
const MIB = 1024 * 1024;

export class SongError extends Error {}

function formatDuration(seconds) {
  if (!Number.isSafeInteger(seconds) || seconds <= 0) return '';
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export async function searchSongs(query, { request = fetch } = {}) {
  const url = new URL(SEARCH_URL);
  url.search = new URLSearchParams({ format: 'json', p: '1', n: String(SEARCH_LIMIT), w: query });
  const response = await request(url, {
    headers: { Accept: 'application/json', Referer: 'https://y.qq.com/' },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new SongError(`QQ 音乐搜索暂不可用（HTTP ${response.status}）。`);
  const result = await response.json();
  if (Number(result.code) !== 0) throw new SongError('QQ 音乐暂时无法搜索。');
  const list = result.data?.song?.list;
  if (!Array.isArray(list)) return [];

  const unique = new Map();
  for (const song of list) {
    if (!/^[A-Za-z0-9]{8,32}$/.test(song?.songmid ?? '') || !song.songname?.trim()) continue;
    if (unique.has(song.songmid)) continue;
    unique.set(song.songmid, {
      id: song.songmid,
      title: song.songname.trim(),
      artist: song.singer?.map(artist => artist?.name).filter(Boolean).join(' / ') || '未知歌手',
      album: song.albumname?.trim() || '',
      duration: formatDuration(song.interval),
      cover: /^[A-Za-z0-9]{8,32}$/.test(song.albummid ?? '')
        ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${song.albummid}.jpg`
        : '',
    });
  }
  return [...unique.values()].slice(0, SEARCH_LIMIT);
}

function mediaAddress(value) {
  const parsed = URL.parse(value);
  if (parsed?.protocol !== 'https:' || parsed.username || parsed.password || parsed.port ||
    !MEDIA_DOMAINS.some(domain => parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`))) {
    throw new SongError('音频地址或封面地址不在支持的 HTTPS 音源范围内。');
  }
  return parsed;
}

async function getMedia(url, request, signal, accept) {
  let current = mediaAddress(url);
  for (let redirect = 0; redirect <= 3; redirect += 1) {
    const response = await request(current, { redirect: 'manual', signal, headers: { Accept: accept } });
    if (response.status === 200 && response.body) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (![301, 302, 303, 307, 308].includes(response.status) || !location) {
      throw new SongError(`音源文件暂时无法读取（HTTP ${response.status}）。`);
    }
    current = mediaAddress(new URL(location, current));
  }
  throw new SongError('音源文件的跳转次数过多。');
}

export async function loadCover(cover, { request = fetch } = {}) {
  if (!cover) return '';
  try {
    const response = await getMedia(cover, request, AbortSignal.timeout(6_000), 'image/jpeg,image/png,image/webp');
    const type = response.headers.get('content-type')?.split(';')[0].trim();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) {
      await response.body.cancel();
      return '';
    }
    const chunks = [];
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      if (length > 2 * MIB) return '';
      chunks.push(chunk);
    }
    return length ? `data:${type};base64,${Buffer.concat(chunks).toString('base64')}` : '';
  } catch {
    return '';
  }
}

async function resolveAudio(song, config, request, signal) {
  const url = new URL(SOURCE_URL);
  url.search = new URLSearchParams({ source: 'tx', songId: song.id, quality: config.quality });
  const response = await request(url, {
    redirect: 'error',
    signal,
    headers: {
      Accept: 'application/json',
      'X-API-Key': config.apiKey,
      'X-Request-ID': randomUUID(),
      'User-Agent': 'Goulan-plugin/1.0',
    },
  });
  const result = await response.json().catch(() => null);
  const code = Number(result?.code);
  if ([401, 403].includes(response.status) || [401, 403].includes(code)) {
    throw new SongError('聆澜音源拒绝了当前密钥或音质。');
  }
  if (response.status === 429 || code === 429) throw new SongError('聆澜音源请求过于频繁，请稍后再试。');
  if (!response.ok || ![0, 200].includes(code) || typeof result?.url !== 'string' || !result.url) {
    throw new SongError('聆澜音源暂未提供这首歌的所选音质。');
  }
  return mediaAddress(result.url);
}

function audioFormat(header) {
  if (header.toString('ascii', 0, 4) === 'fLaC') return { ext: 'flac', mime: 'audio/flac' };
  if (header.toString('ascii', 4, 8) === 'ftyp') return { ext: 'm4a', mime: 'audio/mp4' };
  const mpegFrame = header[0] === 0xff && (header[1] & 0xe0) === 0xe0 && (header[1] & 0x06) !== 0;
  if (header.toString('ascii', 0, 3) === 'ID3' || mpegFrame) return { ext: 'mp3', mime: 'audio/mpeg' };
  throw new SongError('音源返回的文件不是支持的音频格式。');
}

function attachmentName(song, ext) {
  const stem = [...`${song.title} - ${song.artist}`.normalize('NFKC')
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, '_')].slice(0, 72).join('').replace(/[ .]+$/g, '');
  return `${stem || '点歌'}.${ext}`;
}

export async function downloadSong(song, config, { request = fetch } = {}) {
  const url = await resolveAudio(song, config, request, AbortSignal.timeout(15_000));
  const signal = AbortSignal.timeout(75_000);
  const limit = config.maxFileMB * MIB;
  const response = await getMedia(url, request, signal, 'audio/*,application/octet-stream');
  const tooLarge = () => new SongError(`歌曲文件超过 ${config.maxFileMB} MiB 上限，请使用较低音质。`);
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel();
    throw tooLarge();
  }

  const directory = await mkdtemp(join(tmpdir(), 'goulan-plugin-'));
  const staging = join(directory, 'audio.part');
  let filePath = staging;
  const dispose = async () => {
    await rm(filePath, { force: true });
    await rmdir(directory);
  };
  try {
    const header = Buffer.alloc(12);
    let received = 0;
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        if (received < header.length) chunk.copy(header, received, 0, header.length - received);
        received += chunk.length;
        callback(received > limit ? tooLarge() : null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(response.body), meter, createWriteStream(staging, { flags: 'wx', mode: 0o600 }), { signal });
    const { ext, mime } = audioFormat(header.subarray(0, received));
    const name = attachmentName(song, ext);
    await rename(staging, join(directory, name));
    filePath = join(directory, name);
    return { path: filePath, name, mime, size: received, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
