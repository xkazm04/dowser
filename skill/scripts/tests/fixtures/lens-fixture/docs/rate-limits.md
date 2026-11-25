# Rate limits

The storefront API answers up to 100 requests per minute from one address, with bursts of up to
20 requests in any one second. Above that it answers `429` with a `Retry-After` header (seconds).
