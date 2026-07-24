import test from "node:test"
import assert from "node:assert/strict"
import { RateLimiter } from "../src/rate-limiter.mjs"
import { createAccessServer } from "../src/server.mjs"

test("RateLimiter: sliding window logs and restricts basic IP requests", async () => {
  const limiter = new RateLimiter({ windowMs: 1000, ipMax: 2 })
  const mockReq = {
    url: "/v1/policy",
    headers: { host: "localhost" },
    socket: { remoteAddress: "192.168.1.1" }
  }

  // First request
  const check1 = limiter.check(mockReq)
  assert.equal(check1.allowed, true)
  assert.equal(check1.limit, 2)
  assert.equal(check1.remaining, 1)

  // Second request
  const check2 = limiter.check(mockReq)
  assert.equal(check2.allowed, true)
  assert.equal(check2.limit, 2)
  assert.equal(check2.remaining, 0)

  // Third request (should be blocked)
  const check3 = limiter.check(mockReq)
  assert.equal(check3.allowed, false)
  assert.equal(check3.limit, 2)
  assert.equal(check3.remaining, 0)
  assert.ok(check3.reset >= Math.ceil(Date.now() / 1000))

  limiter.close()
})

test("RateLimiter: applies stricter limits for auth routes", async () => {
  const limiter = new RateLimiter({ windowMs: 1000, authMax: 1, ipMax: 5 })
  const mockReq = {
    url: "/v1/auth/signin",
    headers: { host: "localhost" },
    socket: { remoteAddress: "192.168.1.2" }
  }

  // First request (allowed)
  const check1 = limiter.check(mockReq)
  assert.equal(check1.allowed, true)
  assert.equal(check1.limit, 1)
  assert.equal(check1.remaining, 0)

  // Second request (blocked due to auth limit = 1)
  const check2 = limiter.check(mockReq)
  assert.equal(check2.allowed, false)

  limiter.close()
})

test("RateLimiter: identifies and limits by API key for API routes", async () => {
  const limiter = new RateLimiter({ windowMs: 1000, apiMax: 2, ipMax: 5 })
  const mockReq = {
    url: "/v1/credits",
    headers: { host: "localhost" },
    socket: { remoteAddress: "192.168.1.3" }
  }

  const apiKey = "mka_test_key"

  // First request
  const check1 = limiter.check(mockReq, apiKey)
  assert.equal(check1.allowed, true)
  assert.equal(check1.limit, 2)
  assert.equal(check1.remaining, 1)

  // Second request
  const check2 = limiter.check(mockReq, apiKey)
  assert.equal(check2.allowed, true)
  assert.equal(check2.limit, 2)
  assert.equal(check2.remaining, 0)

  // Third request (blocked)
  const check3 = limiter.check(mockReq, apiKey)
  assert.equal(check3.allowed, false)

  limiter.close()
})

test("RateLimiter HTTP Integration: returns 429 and headers on limit breach", async () => {
  const limiter = new RateLimiter({ windowMs: 1000, ipMax: 2 })
  const mockService = {
    policy: async () => ({ status: "mocked" })
  }

  const server = createAccessServer(mockService, { rateLimiter: limiter })
  const { origin, close } = await listen(server)

  try {
    // Request 1
    const res1 = await fetch(`${origin}/v1/policy`)
    assert.equal(res1.status, 200)
    assert.equal(res1.headers.get("x-ratelimit-limit"), "2")
    assert.equal(res1.headers.get("x-ratelimit-remaining"), "1")
    assert.ok(res1.headers.get("x-ratelimit-reset"))

    // Request 2
    const res2 = await fetch(`${origin}/v1/policy`)
    assert.equal(res2.status, 200)
    assert.equal(res2.headers.get("x-ratelimit-limit"), "2")
    assert.equal(res2.headers.get("x-ratelimit-remaining"), "0")

    // Request 3 (exceeded)
    const res3 = await fetch(`${origin}/v1/policy`)
    assert.equal(res3.status, 429)
    assert.equal(res3.headers.get("x-ratelimit-limit"), "2")
    assert.equal(res3.headers.get("x-ratelimit-remaining"), "0")

    const body = await res3.json()
    assert.equal(body.error.code, "rate_limit_exceeded")
    assert.match(body.error.message, /Too many requests/)
  } finally {
    await close()
    limiter.close()
  }
})

// Helper to start the server dynamically
function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const address = server.address()
      resolve({
        origin: `http://127.0.0.1:${address.port}`,
        close: () => new Promise((closeResolve, closeReject) => {
          server.close((error) => error ? closeReject(error) : closeResolve())
        })
      })
    })
  })
}

test("RateLimiter: logs allowed requests and rate-limit violations", async () => {
  const infoLogs = []
  const warnLogs = []

  const originalInfo = console.info
  const originalWarn = console.warn

  // Intercept console logs
  console.info = (msg) => infoLogs.push(msg)
  console.warn = (msg) => warnLogs.push(msg)

  try {
    const limiter = new RateLimiter({ windowMs: 1000, ipMax: 1 })
    const mockReq = {
      url: "/v1/policy",
      headers: { host: "localhost" },
      socket: { remoteAddress: "127.0.0.1" }
    }

    // First request - Allowed
    limiter.check(mockReq)
    assert.equal(infoLogs.length, 1)
    assert.match(infoLogs[0], /Request allowed/)

    // Second request - Exceeded (Blocked)
    limiter.check(mockReq)
    assert.equal(warnLogs.length, 1)
    assert.match(warnLogs[0], /Rate limit exceeded/)

    limiter.close()
  } finally {
    // Restore original console methods
    console.info = originalInfo
    console.warn = originalWarn
  }
})