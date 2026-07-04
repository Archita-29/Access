import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { AccessService, matchContributions} from "../src/service.mjs"
import { JsonFileStore, MemoryStore } from "../src/store.mjs"

test("signup hashes password and returns a session token", async () => {
  const service = new AccessService(new MemoryStore())
  const result = await service.signup({ email: "USER@example.com", password: "correct horse" })
  assert.equal(result.user.email, "user@example.com")
  assert.ok(result.session.token.startsWith("mss_"))
  const data = await service.store.read()
  assert.equal(data.users.length, 1)
  assert.notEqual(data.users[0].password_hash, "correct horse")
})

test("signin works for a locally created account after restart", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "memact-access-"))
  const storePath = path.join(tempDir, "access.json")
  const password = "correct horse battery"
  try {
    const firstService = new AccessService(new JsonFileStore(storePath))
    await firstService.signup({ email: "local@example.com", password })

    const restartedService = new AccessService(new JsonFileStore(storePath))
    const result = await restartedService.signin({ email: "LOCAL@example.com", password })

    assert.equal(result.user.email, "local@example.com")
    assert.ok(result.session.token.startsWith("mss_"))
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true })
  }
})

test("API keys are one-time raw secrets and stored as hashes", async () => {
  const service = new AccessService(new MemoryStore())
  const signup = await service.signup({ email: "builder@example.com", password: "long password" })
  const app = await service.registerApp(signup.user.id, { name: "Builder App" })
  const key = await service.createApiKey(signup.user.id, {
    app_id: app.app.id,
    scopes: ["capture:webpage", "schema:write", "graph:write"]
  })
  assert.ok(key.key.startsWith("mka_"))
  const data = await service.store.read()
  assert.equal(data.api_keys[0].key_hash.length, 64)
  assert.equal(data.api_keys[0].key_hash.includes(key.key), false)
})

test("API access requires both key scopes and user consent", async () => {
  const service = new AccessService(new MemoryStore())
  const signup = await service.signup({ email: "consent@example.com", password: "long password" })
  const app = await service.registerApp(signup.user.id, { name: "Capture App" })
  const key = await service.createApiKey(signup.user.id, {
    app_id: app.app.id,
    scopes: ["capture:webpage", "schema:write", "graph:write", "memory:read_summary"]
  })

  await assert.rejects(
    () => service.verifyApiAccess(key.key, ["capture:webpage"]),
    /User consent is required/
  )

  await service.grantConsent(signup.user.id, {
    app_id: app.app.id,
    scopes: ["capture:webpage", "schema:write", "graph:write"]
  })

  const allowed = await service.verifyApiAccess(key.key, ["capture:webpage", "graph:write"])
  assert.equal(allowed.allowed, true)
  assert.equal(allowed.policy.graph_read_allowed, false)

  await assert.rejects(
    () => service.verifyApiAccess(key.key, ["memory:read_summary"]),
    /required scopes/
  )
})


test("API access is limited by activity categories", async () => {
  const service = new AccessService(new MemoryStore())
  const signup = await service.signup({ email: "category@example.com", password: "long password" })
  const app = await service.registerApp(signup.user.id, {
    name: "News Tool",
    categories: ["web:news"]
  })
  const key = await service.createApiKey(signup.user.id, {
    app_id: app.app.id,
    scopes: ["capture:webpage", "schema:write"],
    categories: ["ai:assistant"]
  })
  await service.grantConsent(signup.user.id, {
    app_id: app.app.id,
    scopes: ["capture:webpage", "schema:write"],
    categories: ["web:news"]
  })

  const allowed = await service.verifyApiAccess(key.key, ["capture:webpage"], ["web:news"])
  assert.equal(allowed.allowed, true)
  assert.deepEqual(allowed.categories, ["web:news"])
  assert.equal(Object.hasOwn(key.api_key, "categories"), false)
  assert.equal(allowed.understanding_strategy.product, "memact")
  assert.equal(allowed.understanding_strategy.tagline, "Personalization made better")
  assert.equal(allowed.compiled_policy.product, "memact")
  assert.equal(allowed.compiled_policy.strategy.id, allowed.understanding_strategy.id)
  assert.ok(allowed.understanding_strategy.capture_plan.allowed_inputs.includes("headline"))
  assert.ok(allowed.understanding_strategy.understanding_plan.outputs.includes("reading purpose"))

  await assert.rejects(
    () => service.verifyApiAccess(key.key, ["capture:webpage"], ["ai:assistant"]),
    /activity categories/
  )
})

test("app cannot submit context to an ungranted category", async () => {
  const service = new AccessService(new MemoryStore())

  const signup = await service.signup({
    email: "submit@example.com",
    password: "long password"
  })

  const app = await service.registerApp(signup.user.id, {
    name: "News App",
    categories: ["web:news"]
  })

  const key = await service.createApiKey(signup.user.id, {
    app_id: app.app.id,
    scopes: ["context:write"]
  })

  await service.grantConsent(signup.user.id, {
    app_id: app.app.id,
    scopes: ["context:write"],
    categories: ["web:news"]
  })

  await assert.rejects(
    () =>
      service.proposeWikiContext(key.key, {
        category: "ai:assistant",
        title: "Test Context",
        context: { value: "hello" }
      }),
    /activity categories/
  )
})
test("connect flow grants a user-specific connection id", async () => {
  const service = new AccessService(new MemoryStore())
  const developer = await service.signup({ email: "developer@example.com", password: "long password" })
  const user = await service.signup({ email: "user@example.com", password: "long password" })
  const app = await service.registerApp(developer.user.id, {
    name: "StudyFlow",
    categories: ["web:research", "ai:assistant"]
  })
  const key = await service.createApiKey(developer.user.id, {
    app_id: app.app.id,
    scopes: ["memory:read_summary"]
  })

  const preview = await service.getConnectApp(user.user.id, {
    app_id: app.app.id,
    scopes: ["memory:read_summary"],
    categories: ["web:research"]
  })
  assert.equal(preview.app.name, "StudyFlow")
  assert.deepEqual(preview.requested_categories, ["web:research"])

  const connected = await service.connectApp(user.user.id, {
    app_id: app.app.id,
    scopes: ["memory:read_summary"],
    categories: ["web:research"]
  })
  const allowed = await service.verifyApiAccess(key.key, ["memory:read_summary"], ["web:research"], connected.consent.id)

  assert.equal(allowed.allowed, true)
  assert.equal(allowed.user_id, user.user.id)
  assert.equal(allowed.connection_id, connected.consent.id)
})

test("policy suggests selected default permissions from activity categories", async () => {
  const service = new AccessService(new MemoryStore())
  const policy = await service.policy()

  assert.ok(policy.permission_suggestion.scopes.includes("capture:webpage"))
  assert.ok(policy.permission_suggestion.scopes.includes("capture:event_write"))
  assert.equal(policy.default_app_scopes.includes("feature:run"), false)
  assert.ok(Object.hasOwn(policy.scopes, "feature:run"))
  assert.ok(policy.permission_suggestions["media:video"].scopes.includes("capture:media"))
  assert.ok(policy.permission_suggestions["web:social"].scopes.includes("memory:read_evidence"))
  assert.ok(policy.preset_suggestions.length >= 2)
})

test("unknown scopes are rejected instead of silently accepted", async () => {
  const service = new AccessService(new MemoryStore())
  const signup = await service.signup({ email: "scope@example.com", password: "long password" })
  const app = await service.registerApp(signup.user.id, { name: "Scope App" })
  await assert.rejects(
    () => service.createApiKey(signup.user.id, { app_id: app.app.id, scopes: ["capture:everything"] }),
    /Unknown scopes/
  )
})

test("app names must be unique per user after normalization", async () => {
  const service = new AccessService(new MemoryStore())
  const signup = await service.signup({ email: "apps@example.com", password: "long password" })

  await service.registerApp(signup.user.id, { name: "Research Capture v2" })

  await assert.rejects(
    () => service.registerApp(signup.user.id, { name: "research/capture_v2" }),
    /already have an app/
  )
})

test("deleting an app hides it and revokes related keys and permissions", async () => {
  const service = new AccessService(new MemoryStore())
  const signup = await service.signup({ email: "delete@example.com", password: "long password" })
  const app = await service.registerApp(signup.user.id, { name: "Delete Me" })
  const key = await service.createApiKey(signup.user.id, {
    app_id: app.app.id,
    scopes: ["capture:webpage"]
  })
  await service.grantConsent(signup.user.id, {
    app_id: app.app.id,
    scopes: ["capture:webpage"]
  })

  await service.deleteApp(signup.user.id, app.app.id)

  const apps = await service.listApps(signup.user.id)
  assert.equal(apps.apps.length, 0)
  await assert.rejects(
    () => service.verifyApiAccess(key.key, ["capture:webpage"]),
    /invalid or revoked|missing or revoked/
  )
  await service.registerApp(signup.user.id, { name: "delete-me" })
  const recreated = await service.listApps(signup.user.id)
  assert.equal(recreated.apps.length, 1)
})

test("matchContributions - filters contributions strictly based on dynamic visibility scopes", () => {
  const sampleData = [
    { id: 1, content: "Public background insight", visibility: "public", status: "approved" },
    { id: 2, content: "Top secret profile info", visibility: "private", status: "approved" },
    { id: 3, content: "App summarization data", visibility: "apps", status: "approved" },
    { id: 4, content: "Agent autonomous prompt", visibility: "agents", status: "approved" },
    { id: 5, content: "Unapproved random data", visibility: "public", status: "pending" }
  ]

  // Scenario 1: Requesting with zero permission scopes (Should only see authorized public assets)
  const publicOnly = matchContributions(sampleData, "", [], [])
  assert.equal(publicOnly.length, 1)
  assert.equal(publicOnly[0].visibility, "public")
  assert.equal(publicOnly[0].id, 1)

  // Scenario 2: Requesting with memory:read_private scope
  const privateAccess = matchContributions(sampleData, "", [], ["memory:read_private"])
  assert.equal(privateAccess.length, 2) // public + private
  assert.ok(privateAccess.some(c => c.visibility === "private"))
  assert.ok(privateAccess.some(c => c.visibility === "public"))

  // Scenario 3: Requesting with memory:read_summary scope
  const appsAccess = matchContributions(sampleData, "", [], ["memory:read_summary"])
  assert.equal(appsAccess.length, 2) // public + apps
  assert.ok(appsAccess.some(c => c.visibility === "apps"))

  // Scenario 4: Requesting with memory:read_agents scope
  const agentsAccess = matchContributions(sampleData, "", [], ["memory:read_agents"])
  assert.equal(agentsAccess.length, 2) // public + agents
  assert.ok(agentsAccess.some(c => c.visibility === "agents"))

  // Scenario 5: Saturated complete scope access matching
  const completeAccess = matchContributions(sampleData, "", [], ["memory:read_private", "memory:read_summary", "memory:read_agents"])
  assert.equal(completeAccess.length, 4) // all approved records visible
})