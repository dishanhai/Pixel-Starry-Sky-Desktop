# ChatGPT Desktop 接力（Windows）

在像素星空的命令面板搜索「ChatGPT 桌面版」，可打开 Microsoft Store 安装的官方 ChatGPT。Windows 会把启动请求交给该应用。像素星空不启动网页 Work，也不读取 ChatGPT 的登录凭据。

在 ChatGPT 桌面版选择「新聊天」，再选「聊天」或「工作」。需要 Work 操作电脑时，使用官方桌面端允许的本机工作环境，并在 ChatGPT 中按需批准文件夹或应用访问。

入口只负责打开官方应用；不会自动换模式、发送消息或同步 ChatGPT 历史。
参见 [ChatGPT Work 和 Codex](https://help.openai.com/zh-hans-cn/articles/20001275-chatgpt-work-and-codex)。

## 原生 Chat（预览）

从像素星空侧栏或命令面板打开「ChatGPT 聊天」。输入框、流式消息和停止按钮都由像素星空绘制，聊天只替换工作区中间内容，不加载 ChatGPT 网页，也不覆盖全局界面。首次需点「使用 ChatGPT 登录」，在系统浏览器确认 ChatGPT 套餐权限。连接与 Codex / Dot 分开，凭据由系统加密保存。

模型从该账户的 ChatGPT Plan Usage 模型目录读取。多轮文本对话保存在像素星空本地，不继承 ChatGPT 网站的旧对话或记忆。Work 本机操作仍使用官方 ChatGPT 桌面版。官方文档：https://developers.openai.com/siwc/token-sharing-open-source/models-and-inference
