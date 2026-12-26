# Native AI provider adapters

These adapters translate FDO requests into each provider's official SDK API.
The shared application boundary is [AiProviderClient](aiProviderClient.js).

## Where versions belong

**SDK versions are configured in [package.json](../../../../package.json), under
`dependencies`.** [package-lock.json](../../../../package-lock.json) records the
resolved dependency tree. Change versions there when upgrading; adapter comments
and this README are compatibility documentation, not runtime configuration.

| Provider | Dependency | Adapter API |
| --- | --- | --- |
| OpenAI | `openai` | Responses; Chat Completions for the explicit/legacy route |
| Anthropic | `@anthropic-ai/sdk` | Messages |
| Gemini | `@google/genai` | Interactions |
| Cloudflare | `cloudflare` | Workers AI |
| Ollama | `ollama` / `openai` | Native `/api/chat` or OpenAI-compatible `/v1/chat/completions`; local or remote, optional bearer token (HTTPS or localhost only), chat and coding |
| Amazon Bedrock | `@aws-sdk/client-bedrock`, `@aws-sdk/client-bedrock-runtime`, `@aws-sdk/credential-provider-ini` | Converse / ConverseStream |

Amazon Bedrock uses the AWS SDK credential chain by default, or an optional
named AWS profile, and a per-assistant region. FDO does not store AWS keys.
Model discovery uses the Bedrock control plane for text foundation models and
inference profiles; inference uses `Converse` or `ConverseStream` with explicit
output token limits. The selected model's catalog metadata controls streaming,
image input, tool use, and structured-output behavior. Uploaded JPEG, PNG, GIF,
WEBP, and PDF data can be sent as native Converse content; remote attachment URLs
are not fetched by the Bedrock adapter. AWS usage tokens are recorded, but FDO
does not guess costs because Bedrock pricing varies by region and profile.
Discovery requires `bedrock:ListFoundationModels`; cross-region profile discovery
also uses `bedrock:ListInferenceProfiles`. Inference requires
`bedrock:InvokeModel` and, for streaming-capable models,
`bedrock:InvokeModelWithResponseStream`.

API versions are separate from SDK releases. For example, Cloudflare's `/client/v4`
URL and Gemini's `apiVersion: 'v1beta'` select remote API contracts. They belong
with the corresponding client configuration and should change only when that
integration is migrated. Model IDs are selected separately in assistant Settings.

New Ollama assistants default to **Use OpenAI-compatible API**. Uncheck it for
the native Ollama API; existing assistants without the setting retain their
previous URL-based mode (`/v1` means OpenAI-compatible). Either mode accepts a
server URL with or without a trailing `/v1`. Native mode uses `/api/tags` and
`/api/show` for model capabilities and can adjust the configured context window
and supported thinking modes.
OpenAI-compatible mode uses `/v1/models`; context length is managed on the server
and FDO does not send native thinking controls. Image support is unknown unless the catalog advertises it. Screenshot coding
requests require verified vision metadata; choose native mode when the
compatibility catalog does not expose it.

## Cloudflare model-path compatibility

With the installed Cloudflare SDK **7.1.0**, the generated `ai.run` method passes
the model ID through a path-template helper that encodes `/` as `%2F`. Workers AI
model IDs contain path segments, such as `@cf/qwen/qwen3.8-27b`; encoding those
separators caused the reported “No route for that URI” failure.

[cloudflare.js](cloudflare.js) therefore uses the same SDK's public `client.post`
method with the path produced by
[cloudflareRunPath](cloudflareProvider.cjs). That helper validates the account
and model path before joining them. Authentication, cancellation, HTTP error
handling and retry configuration remain with the native SDK. There is no runtime
version check or requirement to stay on that particular SDK release.

When upgrading the SDK, check its generated path handling before replacing this
call with `ai.run`. The native request tests assert the actual URL, including
unescaped model-path separators.

## Verification

`npm run test:ai:safety` includes native provider contract and structured-output
tests. They use installed SDKs with simulated HTTP responses, without paid API
calls.
