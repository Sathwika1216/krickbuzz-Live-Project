# AI Usage and Logging

## Features and data sent

| Feature | Provider input | Fallback |
|---|---|---|
| Ball commentary | Runs, wicket state, over/ball position, and applicable extras/wicket type for one delivery. Player and team names are omitted. | Deterministic one-line commentary is persisted and emitted; configured providers are retried asynchronously. |
| Ask the Match | The question plus a context built from the current persisted match, scorecard, and up to 10 over summaries. Unsupported topics are refused before the provider call. | Deterministic database answers handle common statistics; missing/invalid provider answers return an unavailable response. Numeric claims absent from the supplied facts are rejected. |
| Chat moderation | The chat message text is sent as untrusted text for moderation when a provider is configured. | A deterministic normalized-language check runs first and handles provider failures. It is not a substitute for human moderation. |

AI providers are optional. Configure `AI_PROVIDER` and the matching backend-only
`GEMINI_API_KEY` or `GROQ_API_KEY`; never put provider keys in frontend environment
variables. `AI_TIMEOUT_MS`, `GEMINI_MODEL`, and `GROQ_MODEL` are also configured in
`backend/.env.example`.

## Operational usage records

Each AI generation attempt emits a structured `AI usage` line to backend stdout with:

- Provider and feature (`commentary`, `ask`, or `moderation).
- Outcome (`success`, `empty_response`, `provider_error`, or `unconfigured`).
- Duration in milliseconds and generated character count.

Provider HTTP errors include provider, feature, status, and attempt number. Commentary
fallback logs include the match/ball identifiers and whether the configured provider key is
present; they do not log the key. Prompts, chat text, questions, and generated responses are
not stored in the usage record. Token counts, provider cost, and a durable per-user usage
history are not currently recorded. In deployment, these lines are available only as long
as the hosting platform retains service logs.

When a delivery is marked `fallback`, inspect the corresponding Render logs for:

1. `AI usage` with `outcome=unconfigured` (the selected key is absent).
2. `AI provider returned non-OK status` (provider rejection, including rate limits).
3. `AI provider request failed` (network/timeout/response parsing failure).
4. `AI commentary fallback used` (fallback selected after no usable model text).

The application cannot diagnose a historical production fallback without the relevant
provider configuration and retained Render logs. Do not paste API keys or private prompts
into issue reports.
