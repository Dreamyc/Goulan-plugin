import { loadSettings, qualities, saveSettings } from './lib/config.js';
import { SongError } from './lib/music.js';

export function supportGuoba() {
  return {
    pluginInfo: {
      name: 'goulan-plugin',
      title: '勾栏插件',
      description: '勾栏听曲，搜索歌曲并通过 SnowLuma 发送音频文件',
      author: '@Dreamyc',
      authorLink: 'https://github.com/Dreamyc',
      link: 'https://github.com/Dreamyc/Goulan-plugin',
      isV2: false,
      isV3: true,
      showInMenu: 'auto',
      icon: 'mdi:music-note',
    },
    configInfo: {
      schemas: [
        {
          field: 'apiKey',
          label: '聆澜音源密钥',
          component: 'InputPassword',
          bottomHelpMessage: '填写脚本链接中 key= 后的值。留空保留原密钥。环境变量 LINGLAN_API_KEY 优先。',
        },
        {
          field: 'quality',
          label: '下载音质',
          component: 'Select',
          componentProps: { options: qualities.map(value => ({ label: value, value })) },
          bottomHelpMessage: '请选用当前音源密钥支持的音质。',
        },
        {
          field: 'maxFileMB',
          label: '音频文件上限（MiB）',
          component: 'InputNumber',
          componentProps: { min: 1, max: 100, precision: 0 },
        },
      ],
      async getConfigData() {
        const { quality, maxFileMB } = await loadSettings();
        return { apiKey: '', quality, maxFileMB };
      },
      async setConfigData(data, { Result }) {
        try {
          await saveSettings(data);
          return Result.ok({}, '勾栏插件配置已保存');
        } catch (error) {
          return Result.error(error instanceof SongError ? error.message : '勾栏插件配置无法保存。');
        }
      },
    },
  };
}
