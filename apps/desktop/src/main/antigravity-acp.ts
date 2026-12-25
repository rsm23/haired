import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import readline from 'node:readline'
import type {
  AnalysisMode,
  AntigravityAccountMode,
  CliReasoningSetting,
  ReasoningEffort
} from '@haired/contracts'
import { reasoningEffortSchema } from '@haired/contracts'
import { cliEnvironment, resolveAntigravityExecutable } from './cli-path'

export interface AntigravityRpcMessage {
  jsonrpc?: string
  id?: number | string
  method?: string
  params?: any
  result?: any
  error?: { code?: number; message?: string }
}

export interface AntigravitySessionMetadata {
  models: string[]
  modelLabels: Record<string, string>
  defaultModel: string
  reasoningEfforts: ReasoningEffort[]
  defaultReasoningEffort?: ReasoningEffort
  tierName?: string
}

export interface AntigravitySpawnOptions {
  binaryPath: string
  geminiDir: string
  forceFileTokenStorage: boolean
  interactiveLogin?: boolean
  disableCustomizations?: boolean
  signal?: AbortSignal
  onSafeDetail?: (value: unknown, fallback: string) => string
}

export const ANTIGRAVITY_SYSTEM_PROMPT_APPEND =
  'You are Haired, a privacy-conscious screen assistant. Analyze only the provided screenshot and prompt, and answer directly without invoking tools, modifying files, or running commands.'

const EFFORT_FALLBACKS: Record<ReasoningEffort, ReasoningEffort[]> = {
  low: ['low', 'medium', 'high', 'xhigh'],
  medium: ['medium', 'low', 'high', 'xhigh'],
  high: ['high', 'medium', 'xhigh', 'low'],
  xhigh: ['xhigh', 'high', 'medium', 'low'],
  max: ['xhigh', 'high', 'medium', 'low'],
  ultra: ['xhigh', 'high', 'medium', 'low']
}

function defaultSafeDetail(value: unknown, fallback: string): string {
  const text = typeof value === 'string' ? value.trim() : ''
  return (text || fallback)
    .replace(/sk-[A-Za-z0-9_-]+/g, '[redacted key]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted email]')
    .slice(0, 320)
}

function createAbortError(): Error {
  const error = new Error('Analysis canceled')
  error.name = 'AbortError'
  return error
}

export function antigravityRuntimePaths(
  providersDataDir: string,
  accountMode: AntigravityAccountMode,
  profileId: string
): {
  baseDir: string
  geminiDir: string
  workspaceDir: string
  forceFileTokenStorage: boolean
} {
  const baseDir = path.join(providersDataDir, 'antigravity')
  const safeProfile = profileId.replace(/[^a-z0-9_-]/gi, '-') || 'default'
  const geminiDir =
    accountMode === 'isolated'
      ? path.join(baseDir, 'profiles', safeProfile)
      : path.join(baseDir, 'system-runtime')
  return {
    baseDir,
    geminiDir,
    workspaceDir: path.join(baseDir, 'workspace'),
    forceFileTokenStorage: accountMode === 'isolated'
  }
}

export function buildAntigravityEnvironment(options: {
  baseEnv?: NodeJS.ProcessEnv
  forceFileTokenStorage: boolean
  interactiveLogin?: boolean
}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...cliEnvironment(options.baseEnv),
    AGY_ACP_FORCE_FILE_STORAGE: '1',
    AGY_CLI_DISABLE_AUTO_UPDATE: '1'
  }
  if (options.forceFileTokenStorage) {
    env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE = '1'
  } else {
    delete env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE
  }
  if (options.interactiveLogin) {
    delete env.SSH_CONNECTION
    delete env.SSH_TTY
    delete env.SSH_CLIENT
    delete env.NO_BROWSER
    delete env.BROWSER
  } else {
    // Prevent background status probes or analysis calls from unexpectedly launching a browser window.
    env.SSH_CONNECTION = env.SSH_CONNECTION || '1'
    env.NO_BROWSER = '1'
  }
  return env
}

export function antigravityAcpArgs(options: {
  geminiDir: string
  disableCustomizations?: boolean
}): string[] {
  return [
    'acp',
    '--stdio',
    '--gemini-dir',
    options.geminiDir,
    '--app-data-dir',
    'antigravity-acp',
    '--disable-telemetry',
    ...(options.disableCustomizations === false
      ? []
      : ['--include-default-customizations=false'])
  ]
}

export function parseAntigravitySessionMetadata(
  sessionResult: any,
  overrideConfigOptions?: any[]
): AntigravitySessionMetadata {
  const configOptions: any[] = Array.isArray(overrideConfigOptions)
    ? overrideConfigOptions
    : Array.isArray(sessionResult?.configOptions)
      ? sessionResult.configOptions
      : []

  const modelOption = configOptions.find(
    (option) => option?.id === 'model' || option?.category === 'model'
  )
  const modelLabels: Record<string, string> = {}
  const models: string[] = []
  if (Array.isArray(modelOption?.options)) {
    for (const item of modelOption.options) {
      if (typeof item?.value !== 'string' || !item.value.trim()) continue
      const id = item.value.trim()
      if (!models.includes(id)) models.push(id)
      if (typeof item?.name === 'string' && item.name.trim()) {
        modelLabels[id] = item.name.trim()
      }
    }
  } else if (Array.isArray(sessionResult?.models?.availableModels)) {
    for (const item of sessionResult.models.availableModels) {
      const id = typeof item?.modelId === 'string' ? item.modelId.trim() : ''
      if (!id) continue
      if (!models.includes(id)) models.push(id)
      if (typeof item?.name === 'string' && item.name.trim()) {
        modelLabels[id] = item.name.trim()
      }
    }
  }

  const defaultModel =
    (typeof modelOption?.currentValue === 'string' && modelOption.currentValue.trim()) ||
    (typeof sessionResult?.models?.currentModelId === 'string' &&
      sessionResult.models.currentModelId.trim()) ||
    models[0] ||
    ''

  const thoughtOption = configOptions.find(
    (option) => option?.id === 'thought_level' || option?.category === 'thought_level'
  )
  const reasoningEfforts: ReasoningEffort[] = []
  if (Array.isArray(thoughtOption?.options)) {
    for (const item of thoughtOption.options) {
      const parsed = reasoningEffortSchema.safeParse(item?.value)
      if (parsed.success && !reasoningEfforts.includes(parsed.data)) {
        reasoningEfforts.push(parsed.data)
      }
    }
  }
  const defaultThought = reasoningEffortSchema.safeParse(thoughtOption?.currentValue)
  const tierName =
    typeof sessionResult?._meta?.antigravity?.tier?.name === 'string'
      ? sessionResult._meta.antigravity.tier.name.trim()
      : undefined

  return {
    models,
    modelLabels,
    defaultModel,
    reasoningEfforts,
    ...(defaultThought.success ? { defaultReasoningEffort: defaultThought.data } : {}),
    ...(tierName ? { tierName } : {})
  }
}

export function selectAntigravityThoughtLevel(
  setting: CliReasoningSetting,
  mode: AnalysisMode,
  supportedEfforts: ReasoningEffort[]
): ReasoningEffort | null {
  if (supportedEfforts.length === 0) return null
  const desired: ReasoningEffort =
    setting !== 'auto' ? setting : mode === 'deep' ? 'high' : 'low'
  if (supportedEfforts.includes(desired)) return desired
  for (const candidate of EFFORT_FALLBACKS[desired]) {
    if (supportedEfforts.includes(candidate)) return candidate
  }
  return supportedEfforts[0] ?? null
}

export function isAntigravityAuthRequiredError(message: string): boolean {
  return /authentication required|no browser is available|not signed in|unauthenticated|sign in|login|oauth/i.test(
    message
  )
}

export function antigravityInstallCommand(
  platform: NodeJS.Platform = process.platform
): { command: string; args: string[] } {
  if (platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        'irm https://antigravity.google/cli/install.ps1 | iex'
      ]
    }
  }
  return {
    command: 'bash',
    args: ['-lc', 'curl -fsSL https://antigravity.google/cli/install.sh | bash']
  }
}

export function antigravityProfileIdFromLabel(label: string, existingIds: string[]): string {
  const existing = new Set(existingIds.map((id) => id.toLowerCase()))
  const base =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'account'
  if (!existing.has(base)) return base
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = `${base.slice(0, 44)}-${suffix}`
    if (!existing.has(candidate)) return candidate
  }
  return `${base.slice(0, 40)}-${Date.now()}`
}

export async function ensureAntigravityDirectories(
  geminiDir: string,
  workspaceDir: string
): Promise<void> {
  await mkdir(geminiDir, { recursive: true, mode: 0o700 })
  await mkdir(workspaceDir, { recursive: true, mode: 0o700 })
}

export async function clearAntigravityProfileDirectory(
  providersDataDir: string,
  profileId: string
): Promise<void> {
  const { geminiDir } = antigravityRuntimePaths(providersDataDir, 'isolated', profileId)
  await rm(geminiDir, { recursive: true, force: true })
}

export class AntigravityAcpClient {
  private readonly child: ChildProcessWithoutNullStreams
  private readonly pending = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void }
  >()
  private readonly listeners = new Set<(message: AntigravityRpcMessage) => void>()
  private readonly safeDetail: (value: unknown, fallback: string) => string
  private nextId = 1
  private stderr = ''
  private closed = false

  constructor(options: AntigravitySpawnOptions) {
    this.safeDetail = options.onSafeDetail ?? defaultSafeDetail
    const env = buildAntigravityEnvironment({
      forceFileTokenStorage: options.forceFileTokenStorage,
      ...(options.interactiveLogin !== undefined
        ? { interactiveLogin: options.interactiveLogin }
        : {})
    })
    const executable = resolveAntigravityExecutable(options.binaryPath, env)
    const args = antigravityAcpArgs({
      geminiDir: options.geminiDir,
      ...(options.disableCustomizations !== undefined
        ? { disableCustomizations: options.disableCustomizations }
        : {})
    })
    const useCmdWrapper = process.platform === 'win32' && /\.(cmd|bat)$/i.test(executable)
    this.child = spawn(
      useCmdWrapper ? (env.ComSpec || 'cmd.exe') : executable,
      useCmdWrapper ? ['/d', '/s', '/c', executable, ...args] : args,
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env
      }
    )

    readline.createInterface({ input: this.child.stdout }).on('line', (line) => {
      let message: AntigravityRpcMessage
      try {
        message = JSON.parse(line) as AntigravityRpcMessage
      } catch {
        return
      }
      if (
        typeof message.id === 'number' &&
        !message.method &&
        this.pending.has(message.id)
      ) {
        const pending = this.pending.get(message.id)!
        this.pending.delete(message.id)
        if (message.error) {
          pending.reject(
            new Error(this.safeDetail(message.error.message, 'Antigravity request failed'))
          )
        } else {
          pending.resolve(message.result)
        }
        return
      }
      if (message.method && message.id !== undefined) {
        this.handleIncomingRequest(message)
        return
      }
      for (const listener of this.listeners) listener(message)
    })

    this.child.stderr.on('data', (chunk) => {
      if (this.stderr.length < 20_000) this.stderr += String(chunk)
    })
    this.child.once('error', (error) => this.rejectAll(error))
    this.child.once('close', (code) => {
      this.closed = true
      this.rejectAll(
        new Error(
          this.safeDetail(
            this.stderr,
            `Antigravity ACP server exited${code === null ? '' : ` (${code})`}`
          )
        )
      )
    })
    options.signal?.addEventListener('abort', () => this.close(createAbortError()), {
      once: true
    })
  }

  private handleIncomingRequest(message: AntigravityRpcMessage): void {
    if (this.closed || !this.child.stdin.writable) return
    if (message.method === 'session/request_permission') {
      // Haired analyzes screenshots only and must never allow tool execution or file edits.
      this.writeJson({
        jsonrpc: '2.0',
        id: message.id,
        result: { outcome: { outcome: 'cancelled' } }
      })
      return
    }
    this.writeJson({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: `Method not supported: ${message.method}` }
    })
  }

  private writeJson(payload: unknown): void {
    if (this.closed || !this.child.stdin.writable) return
    try {
      this.child.stdin.write(`${JSON.stringify(payload)}\n`)
    } catch {
      // Ignore writes after the child process exits.
    }
  }

  onNotification(listener: (message: AntigravityRpcMessage) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  notify(method: string, params: unknown = {}): void {
    this.writeJson({ jsonrpc: '2.0', method, params })
  }

  request(method: string, params: unknown = {}, timeoutMs = 30_000): Promise<any> {
    const id = this.nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error(`Antigravity ${method} timed out`))
      }, timeoutMs)
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (error) => {
          clearTimeout(timer)
          reject(error)
        }
      })
      this.writeJson({ jsonrpc: '2.0', id, method, params })
    })
  }

  async initialize(): Promise<any> {
    return this.request('initialize', {
      protocolVersion: 1,
      clientInfo: { name: 'haired', title: 'Haired', version: '0.1.5' },
      clientCapabilities: {}
    })
  }

  async authenticate(methodId = 'oauth-personal', timeoutMs = 20_000): Promise<any> {
    return this.request('authenticate', { methodId }, timeoutMs)
  }

  async logout(): Promise<void> {
    await this.request('auth/logout', {}, 15_000)
  }

  async newSession(cwd: string, systemPromptAppend?: string): Promise<any> {
    return this.request(
      'session/new',
      {
        cwd,
        mcpServers: [],
        ...(systemPromptAppend
          ? { _meta: { antigravity: { systemPrompt: { append: systemPromptAppend } } } }
          : {})
      },
      30_000
    )
  }

  async setConfigOption(sessionId: string, configId: string, value: string): Promise<any> {
    return this.request('session/set_config_option', { sessionId, configId, value }, 20_000)
  }

  async prompt(
    sessionId: string,
    prompt: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; mimeType: string; data: string }
    >,
    timeoutMs = 180_000
  ): Promise<any> {
    return this.request('session/prompt', { sessionId, prompt }, timeoutMs)
  }

  cancelSession(sessionId: string): void {
    this.notify('session/cancel', { sessionId })
  }

  async closeSession(sessionId: string): Promise<void> {
    try {
      await this.request('session/close', { sessionId }, 3_000)
    } catch {
      // Best-effort cleanup before terminating the subprocess.
    }
  }

  close(cause = new Error('Antigravity ACP server closed')): void {
    if (this.closed) return
    this.closed = true
    this.child.kill()
    this.rejectAll(cause)
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) pending.reject(error)
    this.pending.clear()
  }
}

export function defaultProvidersDataDir(): string {
  return path.join(os.tmpdir(), 'haired-providers')
}
