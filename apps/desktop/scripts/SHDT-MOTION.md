# SHDT：像素星空动效与前端验收

本地测试使用真实 PixelSky Electron 入口、会话 UI 和 IPC。Codex app-server 换成仓库内的可重放测试流：不请求在线模型，不打开原有会话，不需要登录，也不修改已安装客户端。每次新建测试配置目录并单独保留证据。

## 运行

在仓库根目录用 Node.js 24 和已安装的 pnpm 依赖运行。需要一个可聚焦的 Electron 窗口；没有窗口的环境可以跑独立盲测。

~~~powershell
pnpm --filter @pixelsky/desktop exec electron-vite build
node apps/desktop/scripts/shdt-motion.mjs --out 'C:/jtmp/pixelsky-motion-new'

$shdt = 'D:/SH-Dev-Tools/target/debug/sh-render-profiler.exe'
& $shdt motion --events 'C:/jtmp/pixelsky-motion-new/motion.jsonl' --fps 60 --gate complete --out 'C:/jtmp/pixelsky-motion-new/report.md' --json-out 'C:/jtmp/pixelsky-motion-new/report.json'
node apps/desktop/scripts/shdt-motion-blind.mjs $shdt 'C:/jtmp/pixelsky-blind-new'
~~~

输出目录应为新目录。目标档位 60 或 240 是报告预算，不是测得的 FPS。窗口刷新率与系统缩放另记在 receipt.json。Windows 150% 时，870 CSS px 测试窗口截图的实际像素宽度是 1,305。

## 覆盖与证据

- 正常打开、收起中途反向、Esc 关闭与焦点复位：检查真实信息栏透明度、关闭过程不可交互及开合最终状态。
- 持续流期间从 A 切 B 再切回：B 不继承信息栏或输出，A 可见淡入并继续同一轮输出。
- 模拟操作系统减少动效：状态切换仍生效；可以瞬间进入终态，不应出现中间透明度。
- 窄窗主「停止」按钮有可访问名称、未遮挡且中心可命中；真实网页键盘事件触发同一原生线程和轮次的中断，界面退出运行态。
- motion.jsonl 为 SHDT v1 计划、观察与断言；receipt.json 保存环境及结果。浅色全宽与深色窄窗各一张实际 Electron 截图，供人工审阅。
- 盲测单独用合成输入测试正常运动、单次 80 ms 卡顿、同等间隔的静止画面、回调持续但目标停住、采集缺口及缺失结束；断采和未结束必须被严格门禁拒绝。

采样时钟是渲染器的 requestAnimationFrame，进度来自目标元素的计算透明度。在减少动效场景中，进度取透明度距最近终态的距离，区分状态直切和过渡动画。回调间隔不是实际显示帧或 GPU 耗时。渲染器采样开销、长期运行和压力阈值应按同硬件、同工作负载另建基线，不从这六条用例推断全库质量。
