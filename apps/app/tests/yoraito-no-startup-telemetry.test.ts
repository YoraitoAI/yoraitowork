import { GlobalRegistrator } from "@happy-dom/global-registrator"
import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test"

const ownedDom = typeof window === "undefined"
if (ownedDom) GlobalRegistrator.register({ url: "http://localhost/" })
afterAll(async () => {
  if (ownedDom) await GlobalRegistrator.unregister()
})

type Flavor = "public" | "yoraito" | "enterprise"

function distribution(flavor: Flavor, requireActivation = false) {
  return {
    flavor,
    appName: flavor === "yoraito" ? "YoraitoWork" : "OpenWork",
    appIdentifier: "test.app",
    protocolScheme: flavor === "yoraito" ? "yoraitowork" : "openwork",
    requireSignin: false,
    requireActivation,
  }
}

// Den requests on desktop go through the main process (`__fetch` IPC), which the renderer network policy cannot see.
const mainFetches: string[] = []

function setFlavor(flavor: Flavor) {
  mainFetches.length = 0
  Reflect.set(window, "__OPENWORK_ELECTRON__", {
    meta: { distribution: distribution(flavor) },
    invokeDesktop: async (command: string, url: string) => {
      if (command === "__fetch") mainFetches.push(url)
      return { status: 404, statusText: "Not Found", headers: {}, body: "{}" }
    },
  })
}

const bootstrap = { requireActivation: undefined, enterpriseActivation: undefined }
const previousBridge = Reflect.get(window, "__OPENWORK_ELECTRON__")
afterEach(() => {
  Reflect.set(window, "__OPENWORK_ELECTRON__", previousBridge)
})

let analytics: typeof import("../src/app/lib/analytics")
let den: typeof import("../src/app/lib/den")
let activation: typeof import("../src/app/lib/enterprise-activation")
beforeAll(async () => {
  analytics = await import("../src/app/lib/analytics")
  den = await import("../src/app/lib/den")
  activation = await import("../src/app/lib/enterprise-activation")
})

function urlOf(input: unknown): string {
  if (typeof input === "string") return input
  if (input instanceof URL) return input.href
  if (input instanceof Request) return input.url
  return ""
}

test("yoraito: analytics never initialises, queues or calls PostHog", async () => {
  setFlavor("yoraito")
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}"))
  const intervalSpy = spyOn(globalThis, "setInterval")
  try {
    analytics.initAnalytics()
    for (let i = 0; i < 120; i += 1) analytics.captureAnalyticsEvent("app_opened", {})
    await analytics.flushAnalytics()
    expect(intervalSpy).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(analytics.isAnalyticsEnabled()).toBe(false)
  } finally {
    fetchSpy.mockRestore()
    intervalSpy.mockRestore()
  }
})

test("yoraito: no outbound egress and no hosted runtime-config probe", async () => {
  setFlavor("yoraito")
  expect(activation.outboundEgressAllowed(distribution("yoraito"), bootstrap)).toBe(false)

  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}"))
  try {
    await den.resolveDenBaseUrlsForDestination({ baseUrl: "https://app.openworklabs.com" })
    expect(fetchSpy).not.toHaveBeenCalled()
    expect(mainFetches).toEqual([])
  } finally {
    fetchSpy.mockRestore()
  }
})

test("other builds: egress is still allowed", () => {
  expect(activation.outboundEgressAllowed(distribution("public"), bootstrap)).toBe(true)
  expect(activation.outboundEgressAllowed(distribution("enterprise"), bootstrap)).toBe(true)
  expect(activation.outboundEgressAllowed(distribution("enterprise", true), bootstrap)).toBe(false)
})

test("public: the runtime-config probe still runs", async () => {
  setFlavor("public")
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}"))
  try {
    await den.resolveDenBaseUrlsForDestination({ baseUrl: "https://app.openworklabs.com" })
    expect(mainFetches).toEqual(["https://app.openworklabs.com/api/runtime-config"])
  } finally {
    fetchSpy.mockRestore()
  }
})

test("public: analytics still initialises and posts to PostHog", async () => {
  setFlavor("public")
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async () => new Response("{}"))
  const intervalSpy = spyOn(globalThis, "setInterval")
  try {
    analytics.initAnalytics()
    expect(intervalSpy).toHaveBeenCalledTimes(1)
    analytics.captureAnalyticsEvent("app_opened", {})
    await analytics.flushAnalytics()
    const urls = fetchSpy.mock.calls.map((call) => urlOf(call[0]))
    expect(urls).toEqual(["https://us.i.posthog.com/batch/"])
  } finally {
    fetchSpy.mockRestore()
    intervalSpy.mockRestore()
  }
})

test("YoraitoWork refuses every hosted Den request before it reaches the main process", async () => {
  setFlavor("yoraito")
  const client = den.createDenClient({ baseUrl: "https://app.openworklabs.com" })
  await expect(client.getDeploymentFeatures()).rejects.toThrow("not available in YoraitoWork")
  await expect(client.getDeploymentFeatures({ cache: "no-store" })).rejects.toThrow("not available in YoraitoWork")
  expect(mainFetches).toEqual([])
})

test("other builds still make the same request, so the refusal is specific to YoraitoWork", async () => {
  setFlavor("public")
  const client = den.createDenClient({ baseUrl: "https://app.openworklabs.com" })
  await client.getDeploymentFeatures().catch(() => undefined)
  expect(mainFetches.some((url) => url.endsWith("/v1/features"))).toBe(true)
})
