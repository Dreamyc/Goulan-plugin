# 勾栏插件 · Goulan-plugin

作者 [@Dreamyc](https://github.com/Dreamyc)

适用于 TRSS-Yunzai 和 SnowLuma OneBot v11。插件在 QQ 音乐搜索歌名、歌手和专辑封面，向你配置的聆澜音源请求音频，用 TRSS-Yunzai 自带的渲染器生成歌曲卡片，再通过 SnowLuma 将音频作为私聊或群文件发送。

卡片上的「今日无事,勾栏听曲」、歌名和歌曲信息均采用内置的思源黑体。背景色取自专辑封面。字体随包附带 [SIL 开源字体许可证](resources/fonts/OFL-Source-Han-Sans.txt)。[思源黑体官方项目](https://github.com/adobe-fonts/source-han-sans)

## 安装与配置

把整个 `Goulan-plugin` 目录放在 TRSS-Yunzai 的 `plugins` 下。你的容器内安装目录为 `/root/TRSS_AllBot/TRSS-Yunzai/plugins/Goulan-plugin`。插件使用 Node.js 内置模块，无额外依赖。

### 通过锅巴配置

安装后重启 Yunzai，打开锅巴面板的「插件」→「勾栏插件」→「配置」。可填写音源密钥、选择下载音质、设置音频文件上限。密钥框留空时保留已保存的密钥。保存后的设置会在下次点歌时读取。

### 手动配置

在 Yunzai 根目录执行以下命令，创建配置文件。

```bash
mkdir -p data/goulan-plugin
cp -n plugins/Goulan-plugin/config.example.json data/goulan-plugin/config.json
```

| 配置 | 说明 |
| --- | --- |
| `apiKey` | 填写聆澜脚本链接中 `key=` 后面的完整值。也可以用 `LINGLAN_API_KEY` 环境变量，优先级高于文件配置。 |
| `quality` | 默认 `128k`。密钥有相应权限时，也可使用 `320k` 或 `flac`。 |
| `maxFileMB` | 音频下载上限，单位为 MiB。默认 48，可设为 1 到 100。 |

安装后重启 Yunzai。卡片复用 Yunzai 的 Chromium 渲染器。发送音频时，插件临时在 `127.0.0.1` 开启一个随机端口，SnowLuma 通过它读取音频。两个容器需共享主机网络，当前部署的 `network_mode: host` 符合这个条件。

## 指令

| 指令 | 行为 |
| --- | --- |
| `#点歌 晴天 周杰伦` | 自动选取匹配结果，发送封面卡片和歌曲文件。 |
| `#点歌+晴天` | 支持紧凑输入，也可直接输入 `#点歌晴天`。 |
| `#搜歌 晴天` | 列出最多六首候选。 |
| `#选歌 2` | 选择当前聊天中自己最近一次搜索的第 2 首。候选保留两分钟。 |

如果有其他插件使用同名指令，可用 `#勾栏点歌`、`#勾栏搜歌` 和 `#勾栏选歌`。封面缺失时，卡片显示唱片图案。

## 验证

在插件目录运行 `node --test`，验证 QQ 搜索映射、聆澜下载协议、TRSS 指令注册及 SnowLuma 的私聊和群文件请求。

搜索与音频获取按歌曲 ID 解耦，参考了 [Any Listen](https://github.com/any-listen/any-listen) 和它的 [LX 音源加载器](https://github.com/any-listen/any-listen-extension-lx-api-source-loader)。聆澜的脚本用于确认接口，本插件直接调用该接口。
