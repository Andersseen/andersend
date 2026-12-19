## ADDED Requirements

### Requirement: Bounded, cancellable requests

Every SDK request SHALL be bounded by `timeoutMs` (default 30 s) and `client.send()` SHALL accept
`{ signal }`. Timeouts and network failures SHALL surface as retryable `AndersendProviderError`
(`timeout`/`network_error`) whose message states the message may have been processed; the SDK SHALL
NOT retry automatically.

#### Scenario: Timeout

- **WHEN** the API does not answer within `timeoutMs`
- **THEN** `AndersendProviderError` with `code: "timeout"` is thrown, even if `fetch` ignores abort

### Requirement: Retry-After fidelity

`AndersendRateLimitError.retryAfterSeconds` SHALL be `undefined` when the header is absent or invalid,
never `0`; HTTP-date values SHALL be converted to seconds.

#### Scenario: Header missing

- **WHEN** a 429 has no `Retry-After`
- **THEN** `retryAfterSeconds` is `undefined`

### Requirement: Validated configuration

`createAndersendClient` SHALL throw `AndersendConfigError` (never echoing values) for an empty or
whitespace-containing key, a non-absolute or non-`https` `baseUrl` (except localhost), URL credentials,
or an out-of-range `timeoutMs`.

#### Scenario: Plain http to a remote host

- **WHEN** `baseUrl` is `http://api.example.com`
- **THEN** `AndersendConfigError` is thrown and its message does not contain the key or the URL

### Requirement: Policy-preserving structural sender

`EmailSender` SHALL include optional `from`, `replyTo`, `idempotencyKey`, `sensitive` and
`expiresInSeconds`, and `AndersendClient` SHALL remain assignable to it.

#### Scenario: Adapter forwards policy

- **WHEN** a consumer-owned `EmailSender` is satisfied by the client and called with `sensitive`,
  `expiresInSeconds` and `idempotencyKey`
- **THEN** the request body and `Idempotency-Key` header carry all three

### Requirement: Safe resource errors

Resource calls SHALL throw `AndersendApiError`/`AndersendProviderError` only: server messages bounded
to 200 characters, control characters removed, API key redacted; malformed responses SHALL NOT surface
a `ZodError`.

#### Scenario: Server echoes the key

- **WHEN** an error body's message contains the API key
- **THEN** the thrown error's message shows `[redacted]` instead
