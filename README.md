# ConvertKit

🔄 在线文件格式转换工具 - 快速、安全、免费

## 特性

- ✅ **纯前端处理** - 所有转换在浏览器本地完成，文件不上传服务器
- 🚀 **即时转换** - 选好格式即可开始，所需时间取决于文件大小和数量
- 🎯 **简单易用** - 拖拽上传或点击选择，一键转换
- 💰 **完全免费** - 无需注册，无限次使用
- 📱 **响应式设计** - 支持桌面和移动设备
- 📦 **批量处理** - 多个文件可分别转换并打包下载，也可按顺序合并

## 支持的格式

### 当前支持的转换

| 源格式 | 目标格式 |
|--------|----------|
| PDF (.pdf) | PDF（合并或提取页面），Word (.docx，提取文字)，逐页转 PNG |
| Word (.docx) | Markdown, TXT |
| Markdown (.md/.markdown) | HTML, TXT, EPUB |
| HTML (.html/.htm) | Markdown, TXT, EPUB |
| TXT (.txt) | HTML, Markdown, EPUB |
| 图片 (.jpg/.jpeg/.png/.webp) | JPG、PNG、WebP、ICO、PDF、长图和九宫格 |

PDF 转 Word 会提取文字。扫描件转 Word 前需要先做 OCR 文字识别，扫描件的 PDF 合并和提取页面可直接使用。

选择单份 PDF 和「逐页转 PNG」，可保留原页面排版，包括扫描件。页码留空时导出全部页面，也可填入 3, 1-2。单页直接下载 PNG，多页按填写顺序打包为 ZIP。图片长边最多 3200 像素，图片总量超过 192 MB 时请分段导出。

## 快速开始

### 直接打开

用浏览器打开项目中的 `index.html` 即可开始。首次使用 Word、PDF、EPUB 或批量 ZIP 功能时需联网加载转换库，文件由浏览器本地处理。

### 通过本地 HTTP 服务运行

```bash
# 克隆仓库
git clone https://github.com/dandan1232/ConvertKit.git
cd ConvertKit

npm install
npm run serve
```

在浏览器中打开 `http://localhost:8080`。若已安装 Python，也可以在项目目录运行 `python -m http.server 8080`。

## 使用方法

1. **选择文件**。将文件拖入选择区，或点击选择文件。漏选时可点「继续添加」，也可把新文件拖到已选文件区域。新文件会排在现有文件之后。
2. **多文件时选择处理方式**。逐个转换需要文件有共同的目标格式。合并要求源格式相同，会按列表顺序生成一个目标文件。
3. **选择目标格式**。从下拉菜单中选择所需格式。
4. **开始转换并下载**。点击「开始转换」，浏览器会在转换完成后下载结果。

合并 PDF 时，先选择多份 PDF，再选「合并后转换成一个文件」和「合并 PDF」。在列表中拖动或使用「上移」「下移」调整顺序。提取页面时，选择一份 PDF 和「提取页面（PDF）」，填入类似 `1-3, 7` 的页码。

逐个转换时，结果清单会列出每个文件的状态。全部成功时会自动下载 ZIP。部分失败时，可以下载成功的文件，或在失败项旁点「重试」。

图片支持混选 JPG、JPEG、PNG 和 WebP。选择「合成 PDF」会按顺序将每张图等比居中放在一页 A4 上。选择「长图分页 PDF」会按固定高度切分长截图，可能切到文字。

导出 JPG、PNG、WebP 时可以限制宽度和添加右下角水印。JPG 和 WebP 支持填写目标 KB 数，必要时会缩小尺寸。多图逐张转换后打包下载。ICO 包含 16 至 256 像素的六种尺寸。

多张图可按顺序纵向拼成长图，或将 2 至 9 张图居中裁成正方形组成九宫格。两种拼图都导出一张 PNG。

Word 导出 Markdown 会保留标题、段落、粗体和斜体。选择纯文本时会保留文字和段落。多份 `.docx` 可逐个处理，图片和复杂版式不参与文本导出。

## 技术栈

- **HTML5 / CSS3** - 现代响应式界面
- **Vanilla JavaScript** - 无框架依赖
- **PDF.js / docx** - 提取 PDF 文字并生成 Word 文件
- **PDF-LIB** - 合并 PDF、提取页面和将图片合成 PDF
- **Mammoth** - 读取 DOCX 中的文字和基础格式
- **JSZip** - 生成 EPUB 和批量下载的 ZIP 文件

## 测试

安装 Node.js 22.13 或更高版本，以及 Chrome、Chromium 或 Edge。然后在项目目录运行以下命令。

```bash
npm install
npm test
```

测试使用本机浏览器，覆盖触摸下载、批量结果与重试，以及 PDF、图片、Word 和 EPUB 的导出。依赖安装完成后可离线运行。若浏览器安装在自定义位置，请将环境变量 `CHROMIUM_PATH` 设为浏览器可执行文件的绝对路径，再运行 `npm test`。

## 路线图

- [x] PDF 文本提取并生成 Word (PDF → DOCX)
- [x] Word 文本导出 (DOCX → Markdown / TXT)
- [x] 批量转换与同类文件合并
- [ ] 转换历史记录
- [ ] 自定义 EPUB 元数据
- [ ] 更强大的 Markdown 解析

## 贡献

欢迎提交 Issue 和 Pull Request！

## 许可证

MIT License

## 作者

Created by dandan1232
