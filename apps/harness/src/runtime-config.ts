export interface RuntimeConfig {
  dbUrl?: string
  openRouterApiKey?: string
  tavilyApiKey?: string
  allowedOrigin?: string
}

const config: RuntimeConfig = {}

export function setRuntimeConfig(next: RuntimeConfig): void {
  Object.assign(config, next)
}

export function getRuntimeConfig(): RuntimeConfig {
  return { ...config }
}
