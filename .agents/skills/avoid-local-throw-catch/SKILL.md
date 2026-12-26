---
name: avoid-local-throw-catch
description: Apply when writing, reviewing, or refactoring JavaScript or TypeScript control flow or error handling. Avoid explicitly throwing an error only to catch it locally for an expected outcome; preserve genuine exception boundaries, cleanup, security checks, and error contracts.
---

# Avoid locally caught throws

## Rule

Do not use `throw` as a substitute for a normal branch, early return, or explicit result when the same function immediately catches the exception and converts it to an expected outcome.

This includes a `throw` inside a `try` whose own `catch` exists primarily to transform that intentional throw into a return value, status, diagnostic, fallback, or retry decision. Prefer ordinary control flow for expected conditions such as invalid input, denied preconditions, empty results, budget exhaustion when represented as a result, and unsupported alternatives.

## Approach

- Inspect the complete control flow and identify the actual exception boundary before editing.
- Express expected local outcomes directly with an early return, conditional, or discriminated union/result. Reuse the project's existing result type and error codes.
- Keep `try/catch` narrowly around operations that can genuinely fail unexpectedly, such as network, filesystem, parsing, or third-party calls. Preserve error causes, structured diagnostics, and genuine failures propagated to a caller.
- Keep `finally` and cleanup guarantees intact. Returning from a `try` still executes its `finally` block.
- Preserve fail-closed behavior: rejection must not trigger an unauthorized action, fallback, dispatch, success status, extra retry, or partial write. Never swallow errors just to remove a lint or IDE warning.
- Do not mass-refactor unrelated code. If the caller or framework requires an exception, preserve the public contract and throw at the appropriate boundary rather than catching it immediately.

## Example

Avoid:

```ts
function validateRequest(request: Request): Result {
  try {
    if (!isAllowed(request)) {
      throw new Error('Request is not allowed');
    }
    return { ok: true, value: request };
  } catch (error) {
    return { ok: false, reason: String(error) };
  }
}
```

Prefer (when `isAllowed` is a total predicate and this is an expected rejection):

```ts
function validateRequest(request: Request): Result {
  if (!isAllowed(request)) {
    return { ok: false, reason: 'Request is not allowed' };
  }
  return { ok: true, value: request };
}
```

Keep a real exception boundary when needed:

```ts
try {
  const response = await fetchApprovedResource();
  return { ok: true, value: response };
} catch (error) {
  return { ok: false, reason: 'Resource request failed', cause: error };
}
```

## Completion checks

- Expected rejection follows an explicit branch and preserves the existing result contract.
- Genuine failures still reach their intended error boundary.
- Cleanup, cancellation, retries, permission checks, accounting, and observable behavior are unchanged.
- Tests cover success, expected rejection, and genuine exceptional failure when relevant.
- Run the applicable tests and static checks; report any behavior that could not be verified.
