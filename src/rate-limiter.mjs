export class RateLimiter {
  constructor(options = {}) {
    this.windowMs = Number(options.windowMs || process.env.MEMACT_RATE_LIMIT_WINDOW_MS || 60000)
    this.ipMax = Number(options.ipMax || process.env.MEMACT_RATE_LIMIT_IP_MAX || 60)
    this.authMax = Number(options.authMax || process.env.MEMACT_RATE_LIMIT_AUTH_MAX || 10)
    this.apiMax = Number(options.apiMax || process.env.MEMACT_RATE_LIMIT_API_MAX || 100)

    // Key -> Array of timestamps (ms)
    this.store = new Map()
    this.pruneInterval = setInterval(() => this.prune(), 5 * 60 * 1000)
    // Prevent the interval from keeping the process alive in tests
    if (this.pruneInterval.unref) {
      this.pruneInterval.unref()
    }
  }

  // Clear expired entries to prevent memory leaks
  prune() {
    const now = Date.now()
    const expiry = now - this.windowMs
    for (const [key, timestamps] of this.store.entries()) {
      const valid = timestamps.filter((t) => t > expiry)
      if (valid.length === 0) {
        this.store.delete(key)
      } else {
        this.store.set(key, valid)
      }
    }
  }

  // Shutdown background timers (for clean tests/exit)
  close() {
    if (this.pruneInterval) {
      clearInterval(this.pruneInterval)
    }
  }

  // Get client IP address respecting reverse proxies
  getClientIp(request) {
    const forwarded = request.headers["x-forwarded-for"]
    if (forwarded) {
      return forwarded.split(",")[0].trim()
    }
    return request.socket?.remoteAddress || "127.0.0.1"
  }

  // Determine rate limits based on path and API key presence
  check(request, apiKey = "") {
    const path = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`).pathname
    const now = Date.now()
    const expiry = now - this.windowMs

    let limitKey = ""
    let max = this.ipMax

    const isAuthRoute = path === "/v1/auth/signup" || path === "/v1/auth/signin"
    const isApiRoute = path === "/v1/access/verify" || path === "/v1/cap/request" || path === "/v1/contributions/propose" || path === "/v1/credits"

    if (isApiRoute && apiKey) {
      limitKey = `api:${apiKey}`
      max = this.apiMax
    } else if (isAuthRoute) {
      limitKey = `auth:${this.getClientIp(request)}`
      max = this.authMax
    } else {
      limitKey = `ip:${this.getClientIp(request)}`
      max = this.ipMax
    }

    let timestamps = this.store.get(limitKey) || []
    timestamps = timestamps.filter((t) => t > expiry)

    const resetTime = timestamps.length > 0 
      ? Math.ceil((timestamps[0] + this.windowMs) / 1000) 
      : Math.ceil((now + this.windowMs) / 1000)

    if (timestamps.length >= max) {
      console.warn(`[RateLimiter] Rate limit exceeded for key "${limitKey}" on path "${path}". Max: ${max}, Hits: ${timestamps.length}`)
      return {
        allowed: false,
        limit: max,
        remaining: 0,
        reset: resetTime
      }
    }

    timestamps.push(now)
    this.store.set(limitKey, timestamps)

    const remaining = max - timestamps.length

    console.info(`[RateLimiter] Request allowed for key "${limitKey}" on path "${path}". Remaining: ${remaining}/${max}`)
    
    return {
      allowed: true,
      limit: max,
      remaining: remaining,
      reset: resetTime
    }
  }
}
