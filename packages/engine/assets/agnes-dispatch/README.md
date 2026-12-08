# Built-in Agnes dispatch hook

PixelSky ships this component as an application resource, not a store extension. When an Agnes dispatch mode is enabled, PixelSky registers the bundled local marketplace and installs this hook through the native Codex CLI in the selected local profile. Nothing is downloaded. Outside a PixelSky dispatch session the hook is inert. Removing or disabling trust is respected; PixelSky never writes the trust state.

Use Codex's `/hooks` to review and approve **Agnes is evaluating the delegated task**, then reopen the PixelSky session. The hook uses Node.js 20+ (including PixelSky's private Node when available). The primary routing input is the dispatch brief in the native agent call. For the model-based evaluator, PixelSky adds bounded excerpts from the current conversation and the scoped AGENTS.md files, plus the latest TODO, cited memory notes, and native public reasoning summaries from the current turn when available. Tool outputs, attachments, and private reasoning are excluded. Enforcement blocks intercepted dispatches that cannot use an override or do not yield a configured model.

[Codex Hooks](https://learn.chatgpt.com/docs/hooks)
