# PhotoAlbum 相片工作台

双击 `dist/index.html` 即可在浏览器使用。也可以把该文件上传到任意静态站点的发布目录。网页、示例照片和处理程序均包含在这一个 HTML 文件中。

## 使用

1. 通过按钮或拖放导入一张或多张照片。预览区可切换原图，照片队列中的复选框可选定批处理范围。
2. 在「相框」选择纯色、景深虚化或画内相框。环绕模式会在上下左右加入边框，再单独加入底部留白。四边等距以原图短边计算，按比例则分别以原图宽度和高度计算左右及上下边距。画内相框保持原图画布尺寸。虚化用照片铺满背景，可叠加所选相框色调。照片缩放围绕中心调整主体画面，环绕模式也可缩小主体。
3. 在「水印」选择居中相机款、左右铭牌款或画内浮印。设备、拍摄参数、日期时间和坐标分别控制，可在同一位置叠为多行。关闭某一项即可在导出照片上隐藏该项。如果底部留白不足，水印会自动按可用空间缩小，无底框时则自动放入画内。
4. 在「拍摄信息」查看当前照片自动读取的内容。手动填写后可应用到当前、已勾选或全部照片。默认只补全缺失值，勾选覆盖可替换已有字段。手动改动只作用于水印，原文件保持原样。日期可输入 `2026-12-05 16:44:51`，EXIF 坐标会直接显示经纬度。
5. 选择 JPG、PNG 或 WebP 导出成品。清晰度默认为标准（成品长边最大 2048 px），也可选择高清（成品长边最大 4096 px）或原图。标准和高清不会放大小图。原图保留原始像素尺寸，外框会扩大画布。批量导出每次最多 64 张，可选择 ZIP 压缩包或独立图片文件。选择独立图片文件后，可以批量下载或逐张下载。支持文件分享的浏览器可打开系统分享菜单，在菜单提供「存储图像」或「保存到相册」时将照片保存到相册。输出文件中的拍摄信息来自绘制的水印，编码过程不复制原始 EXIF。

## 开发与部署

使用 Node.js 运行 `node build.mjs`，生成 `dist/index.html`。将 `dist/` 作为站点发布目录即可。也可在该目录运行 `python -m http.server 8000` 并访问 `http://localhost:8000`。

项目没有第三方依赖。相片、相框及文字通过浏览器 Canvas 合成。预览使用缩小的图片，虚化背景与外发光使用低分辨率中间画布。导出在支持 OffscreenCanvas 的浏览器中使用后台 Worker，其他环境走普通 Canvas。ZIP 逐张编码、流式计算校验值，采用无压缩封装，避免重复压缩已编码的照片。

建议使用新版 Chrome、Edge 或 Firefox。JPEG、PNG、WebP 的标准 EXIF 由应用读取。HEIC、RAW、TIFF 等格式取决于浏览器原生解码能力，导入失败时可先转换成 JPG、PNG 或 WebP。标准 ZIP 的单包上限为 4 GB，超出时可减少批次内照片数量。示例为生成的照片，拍摄信息用于展示排版。

## 品牌标志

「水印」的「品牌标志」会根据拍摄信息匹配 Apple iPhone、华为、佳能、索尼、尼康、富士、大疆、哈苏和徕卡。未匹配到标志时显示原始品牌文字。标志随字体大小缩放。默认保留原有颜色和不透明度，可单独设置投影、外发光或描边。打开「跟随文字样式」后，标志的可见区域统一使用文字颜色，保留原有的透明轮廓，并共用文字的不透明度和投影设置。

标志随网页打包。素材来源：[Apple](https://commons.wikimedia.org/wiki/File:Apple_logo_black.svg)、[华为](https://www.huawei.com/en/)、[佳能](https://commons.wikimedia.org/wiki/File:Canon_logo.svg)、[索尼](https://commons.wikimedia.org/wiki/File:Sony_logo.svg)、[尼康](https://commons.wikimedia.org/wiki/File:Nikon_Logo.svg)、[富士](https://commons.wikimedia.org/wiki/File:Fujifilm_logo.svg)、[大疆](https://commons.wikimedia.org/wiki/File:DJI_Innovations_logo.svg)、[哈苏](https://commons.wikimedia.org/wiki/File:Hasselblad_logo.svg)、[徕卡](https://commons.wikimedia.org/wiki/File:Leica_Camera.svg)。
