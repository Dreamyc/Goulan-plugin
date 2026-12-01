import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createReadStream } from 'node:fs';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { SongError } from './music.js';

export async function sendSongFile(e, audio) {
  if (e.bot?.version?.app_name !== 'SnowLuma' || typeof e.bot.sendApi !== 'function') {
    throw new SongError('发送歌曲文件需要已连接的 SnowLuma OneBot v11。');
  }
  const filePath = `/${randomUUID()}${audio.name.slice(audio.name.lastIndexOf('.'))}`;
  const server = createServer((request, response) => {
    if (request.url !== filePath || !['GET', 'HEAD'].includes(request.method)) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      'Content-Type': audio.mime,
      'Content-Length': audio.size,
      'Cache-Control': 'no-store',
    });
    if (request.method === 'HEAD') {
      response.end();
      return;
    }
    pipeline(createReadStream(audio.path), response).catch(() => response.destroy());
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const file = `http://127.0.0.1:${server.address().port}${filePath}`;
    const target = e.isGroup ? { group_id: e.group_id } : { user_id: e.user_id };
    const action = e.isGroup ? 'upload_group_file' : 'upload_private_file';
    const receipt = await e.bot.sendApi(action, { ...target, file, name: audio.name });
    if (!receipt?.file_id) throw new SongError('SnowLuma 未返回文件发送回执。');
    return receipt;
  } finally {
    await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections();
    });
  }
}
