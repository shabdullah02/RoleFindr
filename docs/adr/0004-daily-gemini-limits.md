# ADR 0004: Daily Gemini limits and dismissed applications

- Status: Superseded
- Date: 2026-11-30

The platform's daily Gemini quotas and LinkedIn search/description budgets have
been removed. The following quota details are retained as historical context;
they no longer describe current behavior.

## Application status

`Application.status="dismissed"` means the user declined an inbox job. A
declined job is not rejected as an application result and does not enter the
tailoring or apply pipeline.

## ApplicationEvent field names

The code model remains authoritative and uses these field names:

- `event_type`
- `from_status`
- `to_status`
- `metadata`
- `created_at`

No architecture-only names such as `payload` or `at` are aliases in the model.

## Per-user daily Gemini limits

Daily limits are:

| Kind | Default | Setting |
|---|---:|---|
| Embeddings | 200 | `DAILY_EMBEDDING_LIMIT` |
| LLM scores | 20 | `DAILY_LLM_SCORE_LIMIT` |
| Tailoring calls | 5 | `DAILY_TAILORING_LIMIT` |

The settings are configurable and the defaults apply when not configured.

Postgres stores usage in `PerUserDailyQuota(user, day, kind, used)`, with a
unique constraint on `(user, day, kind)`. Every Gemini embedding or LLM score
call reserves usage atomically with `transaction.atomic()` and
`select_for_update()`, before the provider call. Every retry reserves a new
unit, including retries for malformed provider output.

Cached embeddings and `JobMatch` cache hits are free: they do not call Gemini
and do not consume quota. Cached matches still promote to
`Application(status="inbox")` when the cached score meets the user's threshold.

Each Gemini call in tailoring, including the independent claims-check pass,
reserves one unit from this per-user limit using the same atomic quota
primitive before the provider call. If generation, verification, or quota
reservation fails, the TailoredResume is recorded with `passed=false` and the
Application remains `approved`.

When a quota is hit during an on-demand job search, the `JobSearch` becomes
`status="failed"` and `error` is a clear limit message such as
"daily embedding limit reached (200)" or "daily LLM score limit reached (20)".
