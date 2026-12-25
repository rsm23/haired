import path from 'node:path'
import { randomBytes, randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import {
  app,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  systemPreferences,
  type BrowserWindow
} from 'electron'
import {
  appSettingsSchema,
  captureRegionSchema,
  codeResponseStyleSchema,
  providerIdSchema,
  type AnalysisMetadata,
  type AnalysisMode,
  type AppSettings,
  type CaptureRegion,
  type CodeResponseStyle,
  type StreamEvent
} from '@haired/contracts'
import {
  captureDisplayAtPointer,
  constrainedSize,
  cropCapture,
  type CapturedDisplay
} from './capture'
import { BrowserTabBridge, type TabCapture } from './browser-tab-bridge'
import { HistoryVault } from './history'
import { isTrustedRendererUrl } from './ipc-trust'
import {
  installClosedOutputGuards,
  sendToRenderer
} from './main-process-safety'
import {
  boundsForOverlayColumns,
  createOverlayLayout,
  moveOverlayBounds,
  overlayBoundsChanged,
  parseOverlayColumnCount,
  type OverlayLayout
} from './overlay-layout'
import {
  HeldOverlayMovementRepeater
} from './overlay-movement-repeat'
import { ProviderManager } from './provider-manager'
import { prepareRelaunchEnvironment } from './relaunch'
import { ProtectedFile } from './secure-storage'
import { SettingsStore } from './settings-store'
import { configureUpdates, setUpdateBusy } from './updater'
import { createProtectedWindow, loadRenderer } from './windows'
import { visibleAnswerMarkdown } from '../shared/code-response'
import {
  overlayMovementAccelerators,
  type OverlayMoveDirection
} from '../shared/shortcuts'

type CaptureMode = 'instant' | 'ask'
type ShortcutId = keyof AppSettings['shortcuts']
type ShortcutState = Record<ShortcutId, boolean>

installClosedOutputGuards()

interface CaptureSession {
  capture: CapturedDisplay
  mode: CaptureMode
  window: BrowserWindow
}

interface OverlaySession {
  id: string
  window: BrowserWindow
  image: Buffer
  mode: AnalysisMode
  codeResponseStyle: CodeResponseStyle
  interviewMode: boolean
  question: string
  answer: string
  pinned: boolean
  conversation: Array<{ role: 'user' | 'assistant'; content: string }>
  controller: AbortController | null
  provider?: string
  model?: string
  historyId: string | null
  interaction: CaptureMode
  layout: OverlayLayout
}

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) {
  app.quit()
}

let quitting = false
let settingsWindow: BrowserWindow | null = null
let captureSession: CaptureSession | null = null
let captureStarting = false
let captureFailureDialogOpen = false
let activeOverlayId: string | null = null
let busyOperations = 0
let settingsStore: SettingsStore
let historyVault: HistoryVault
let providerManager: ProviderManager
let browserTabBridge: BrowserTabBridge | null = null
let browserTabToken = ''
let browserTabConnectionError = ''
let tabSelectionWindow: BrowserWindow | null = null
let tabSelectionGeneration = 0
const overlays = new Map<string, OverlaySession>()
let shortcutState: ShortcutState = {
  instant: false,
  ask: false,
  browserTab: false,
  settings: false,
  moveOverlay: false
}
let movementShortcutBindings: ReturnType<typeof overlayMovementAccelerators> = []
const overlayMovementRepeater = new HeldOverlayMovementRepeater()

function preloadPath(): string {
  return path.join(__dirname, '../preload/index.cjs')
}

function applyLaunchAtLogin(openAtLogin: boolean): void {
  if (!app.isPackaged) return
  app.setLoginItemSettings({ openAtLogin })
}

function rendererFilePath(): string {
  return path.join(__dirname, '../renderer/index.html')
}

function assertTrustedSender(event: Electron.IpcMainInvokeEvent): void {
  let webContentsUrl = ''
  try {
    webContentsUrl = event.sender.getURL()
  } catch {
    // A destroyed sender cannot be trusted.
  }
  const senderUrls = [event.senderFrame?.url, webContentsUrl].filter(
    (value): value is string => Boolean(value)
  )
  const trusted = senderUrls.some((senderUrl) =>
    isTrustedRendererUrl(
      senderUrl,
      rendererFilePath(),
      process.env.ELECTRON_RENDERER_URL
    )
  )
  if (!trusted) {
    throw new Error('Untrusted renderer request')
  }
}

function handle(
  channel: string,
  listener: (event: Electron.IpcMainInvokeEvent, ...args: any[]) => Promise<unknown> | unknown
): void {
  ipcMain.handle(channel, async (event, ...args) => {
    assertTrustedSender(event)
    try {
      return { ok: true, data: await listener(event, ...args) }
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message.slice(0, 500) : 'Unexpected error'
      }
    }
  })
}

function markBusy(): () => void {
  busyOperations += 1
  setUpdateBusy(true)
  return () => {
    busyOperations = Math.max(0, busyOperations - 1)
    setUpdateBusy(busyOperations > 0)
  }
}

function broadcastTheme(themeColor: AppSettings['themeColor']): void {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    sendToRenderer(settingsWindow, 'theme:changed', themeColor)
  }
  if (captureSession?.window && !captureSession.window.isDestroyed()) {
    sendToRenderer(captureSession.window, 'theme:changed', themeColor)
  }
  for (const overlay of overlays.values()) {
    sendToRenderer(overlay.window, 'theme:changed', themeColor)
  }
}

function broadcastMagnifyingGlassCursor(enabled: boolean): void {
  for (const overlay of overlays.values()) {
    sendToRenderer(overlay.window, 'overlay:magnifying-glass-cursor-changed', enabled)
  }
}

async function showSettings(page = 'providers'): Promise<void> {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show()
    settingsWindow.focus()
    sendToRenderer(settingsWindow, 'settings:navigate', page)
    return
  }
  const window = createProtectedWindow({
    kind: 'settings',
    preload: preloadPath(),
    bounds: { x: 0, y: 0, width: 1120, height: 760 }
  })
  settingsWindow = window
  window.setTitle('Haired Settings')
  window.setMinimumSize(880, 620)
  window.center()
  window.on('close', (event) => {
    if (!quitting) {
      event.preventDefault()
      window.hide()
    }
  })
  window.on('closed', () => {
    if (settingsWindow === window) settingsWindow = null
  })
  window.once('ready-to-show', () => window.show())
  const settings = await settingsStore.load()
  await loadRenderer(window, { kind: 'settings', page, theme: settings.themeColor })
}

function closeCaptureSession(): void {
  const session = captureSession
  captureSession = null
  if (session?.window && !session.window.isDestroyed()) session.window.destroy()
}

async function startCapture(mode: CaptureMode): Promise<void> {
  if (captureStarting) return
  captureStarting = true
  cancelBrowserTabSelection()
  closeCaptureSession()
  try {
    const capture = await captureDisplayAtPointer()
    const settings = await settingsStore.load()
    const window = createProtectedWindow({
      kind: 'selector',
      preload: preloadPath(),
      bounds: capture.display.bounds
    })
    captureSession = { capture, mode, window }
    window.setTitle('Haired Selection')
    window.setResizable(false)
    window.setMovable(false)
    window.on('closed', () => {
      if (captureSession?.window === window) captureSession = null
    })
    await loadRenderer(window, { kind: 'selector', mode, theme: settings.themeColor })
    window.showInactive()
  } finally {
    captureStarting = false
  }
}

function closeTabSelectionWindow(): void {
  const window = tabSelectionWindow
  tabSelectionWindow = null
  if (window && !window.isDestroyed()) window.destroy()
}

function cancelBrowserTabSelection(): void {
  tabSelectionGeneration += 1
  browserTabBridge?.cancel()
  closeTabSelectionWindow()
}

async function selectBrowserTab(): Promise<void> {
  if (!browserTabBridge) throw new Error(browserTabConnectionError || 'Browser tab capture is unavailable.')
  closeCaptureSession()
  cancelBrowserTabSelection()
  const generation = tabSelectionGeneration
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const area = display.workArea
  const window = createProtectedWindow({
    kind: 'tab-selector', preload: preloadPath(),
    bounds: { x: area.x, y: area.y, width: 1, height: 1 }
  })
  tabSelectionWindow = window
  window.setTitle('Haired Tab Selection')
  const settings = await settingsStore.load()
  try {
    await loadRenderer(window, { kind: 'tab-selector', theme: settings.themeColor })
  } catch (error) {
    if (generation !== tabSelectionGeneration || window.isDestroyed()) return
    throw error
  }
  if (generation !== tabSelectionGeneration || window.isDestroyed()) return
  browserTabBridge.arm()
  if (!window.isDestroyed()) {
    // Clicking an already active Chrome tab emits no onActivated event. Giving
    // this transparent focus window lets the companion observe the user's click
    // back into the browser via windows.onFocusChanged instead.
    window.show()
    window.focus()
  }
}

async function answerBrowserTab(capture: TabCapture): Promise<void> {
  const settings = await settingsStore.load()
  let image = nativeImage.createFromBuffer(capture.image)
  if (image.isEmpty()) throw new Error('The browser returned an empty image.')
  const size = image.getSize()
  image = image.resize({ ...constrainedSize(size.width, size.height), quality: 'best' })
  const png = image.toPNG()
  if (png.length > 10 * 1024 * 1024) throw new Error('The captured tab is too large.')
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const overlay = await createOverlay({
    capture: { display, image },
    region: { x: 0, y: 0, width: display.bounds.width, height: display.bounds.height },
    image: png, question: settings.defaultInstruction, mode: settings.defaultMode,
    codeResponseStyle: settings.interviewMode ? 'full-reply' : settings.codeResponseStyle,
    interviewMode: settings.interviewMode, interaction: 'instant'
  })
  void streamOverlay(overlay)
}

async function openScreenRecordingSettings(): Promise<void> {
  if (process.platform !== 'darwin') return
  await shell.openExternal(
    'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
  )
}

async function reportShortcutCaptureFailure(error: unknown): Promise<void> {
  if (captureFailureDialogOpen) return
  captureFailureDialogOpen = true
  try {
    closeCaptureSession()
    const isMac = process.platform === 'darwin'
    const permission = isMac ? systemPreferences.getMediaAccessStatus('screen') : 'unknown'
    try {
      await showSettings(isMac ? 'privacy' : 'shortcuts')
    } catch {
      // The native dialog below still gives the user a recovery path.
    }

    const permissionBlocked =
      isMac &&
      (permission === 'denied' ||
        permission === 'restricted' ||
        permission === 'not-determined')
    const buttons = !isMac
      ? ['OK']
      : permissionBlocked
        ? ['Open Screen Recording Settings', 'Restart Haired', 'Cancel']
        : ['Restart Haired', 'Open Screen Recording Settings', 'Cancel']
    const options = {
      type: 'warning' as const,
      title: 'Screen capture unavailable',
      message: !isMac
        ? 'Haired could not start screen capture.'
        : permissionBlocked
          ? 'Allow Haired to capture the screen, then restart it.'
          : 'Restart Haired to finish enabling screen capture.',
      detail: !isMac
        ? error instanceof Error
          ? error.message
          : 'The operating system did not provide a display source.'
        : permissionBlocked
          ? 'Open macOS System Settings and enable Haired—or Electron while running the development build—under Privacy & Security → Screen & System Audio Recording.'
          : `${error instanceof Error ? error.message : 'Screen capture could not start'} macOS applies screen-capture permission changes only after the app restarts. If it still fails after restarting, reopen Screen Recording Settings and toggle access off and on.`,
      buttons,
      defaultId: 0,
      cancelId: isMac ? 2 : 0,
      noLink: true
    }
    const result =
      settingsWindow && !settingsWindow.isDestroyed()
        ? await dialog.showMessageBox(settingsWindow, options)
        : await dialog.showMessageBox(options)
    if (isMac) {
      const restartResponse = permissionBlocked ? 1 : 0
      const settingsResponse = permissionBlocked ? 0 : 1
      if (result.response === settingsResponse) {
        await openScreenRecordingSettings()
      } else if (result.response === restartResponse) {
        quitting = true
        prepareRelaunchEnvironment(app.isPackaged)
        app.relaunch()
        app.quit()
      }
    }
  } finally {
    captureFailureDialogOpen = false
  }
}

function startCaptureFromShortcut(mode: CaptureMode): void {
  void startCapture(mode).catch((error) => {
    void reportShortcutCaptureFailure(error).catch((reportError) => {
      console.error('Unable to report screen capture failure', reportError)
    })
  })
}

function closeUnpinnedOverlays(): void {
  for (const [id, overlay] of overlays) {
    if (!overlay.pinned) closeOverlay(id)
  }
}

function closeOverlay(id: string): void {
  const overlay = overlays.get(id)
  if (!overlay) return
  overlay.controller?.abort()
  if (!overlay.window.isDestroyed()) overlay.window.destroy()
  overlays.delete(id)
  if (activeOverlayId === id) activeOverlayId = null
}

function overlayForMovement(): OverlaySession | null {
  const active = activeOverlayId ? overlays.get(activeOverlayId) : undefined
  if (active && !active.window.isDestroyed()) return active
  const available = [...overlays.values()].filter(
    (overlay) => !overlay.window.isDestroyed()
  )
  return available.at(-1) ?? null
}

function moveOverlaySession(
  overlay: OverlaySession,
  direction: OverlayMoveDirection
): void {
  if (overlay.window.isDestroyed()) return
  const current = overlay.window.getBounds()
  const workArea = screen.getDisplayMatching(current).workArea
  const next = moveOverlayBounds(current, workArea, direction)
  if (!overlayBoundsChanged(current, next)) return
  overlay.window.setBounds(next)
  overlay.layout = {
    ...overlay.layout,
    workArea,
    originX: next.x,
    bounds: {
      ...overlay.layout.bounds,
      x: next.x,
      y: next.y
    }
  }
  activeOverlayId = overlay.id
}

function moveActiveOverlay(direction: OverlayMoveDirection): OverlaySession | null {
  const overlay = overlayForMovement()
  if (!overlay) return null
  moveOverlaySession(overlay, direction)
  return overlay
}

function stopOverlayMovementRepeat(): void {
  overlayMovementRepeater.stop()
}

function beginOverlayMovement(
  direction: OverlayMoveDirection,
  shortcut: string
): void {
  stopOverlayMovementRepeat()
  const overlay = moveActiveOverlay(direction)
  if (!overlay) return
  overlayMovementRepeater.start(shortcut, direction, () => {
    if (overlay.window.isDestroyed()) {
      stopOverlayMovementRepeat()
      return
    }
    moveOverlaySession(overlay, direction)
  })
}

function registerMovementShortcutBindings(shortcut: string): boolean {
  const registered: string[] = []
  try {
    for (const [direction, accelerator] of movementShortcutBindings) {
      if (
        !globalShortcut.register(accelerator, () =>
          beginOverlayMovement(direction, shortcut)
        )
      ) {
        break
      }
      registered.push(accelerator)
    }
  } catch {
    // Any partially registered movement shortcuts are removed below.
  }
  const complete = registered.length === movementShortcutBindings.length
  if (!complete) {
    for (const accelerator of registered) globalShortcut.unregister(accelerator)
  }
  return complete
}

async function createOverlay(input: {
  capture: CapturedDisplay
  region: CaptureRegion
  image: Buffer
  question: string
  mode: AnalysisMode
  codeResponseStyle: CodeResponseStyle
  interviewMode?: boolean
  interaction?: CaptureMode
  conversation?: OverlaySession['conversation']
}): Promise<OverlaySession> {
  const settings = await settingsStore.load()
  const interviewMode = input.interviewMode ?? settings.interviewMode
  const codeResponseStyle = interviewMode ? 'full-reply' : input.codeResponseStyle
  closeUnpinnedOverlays()
  if (activeOverlayId) {
    const active = overlays.get(activeOverlayId)
    if (active?.pinned) {
      active.controller?.abort()
      active.controller = null
      activeOverlayId = null
    }
  }
  const id = randomUUID()
  const layout = createOverlayLayout(
    input.capture.display.bounds,
    input.capture.display.workArea,
    input.region
  )
  const window = createProtectedWindow({
    kind: 'overlay',
    preload: preloadPath(),
    bounds: layout.bounds,
    query: {}
  })
  const overlay: OverlaySession = {
    id,
    window,
    image: input.image,
    mode: input.mode,
    codeResponseStyle,
    interviewMode,
    question: input.question,
    answer: '',
    pinned: false,
    interaction: input.interaction ?? 'ask',
    conversation: input.conversation ?? [],
    controller: null,
    layout,
    historyId: null
  }
  overlays.set(id, overlay)
  activeOverlayId = id
  window.setTitle('Haired Answer')
  window.on('focus', () => {
    activeOverlayId = id
  })
  window.on('closed', () => {
    overlay.controller?.abort()
    overlays.delete(id)
    if (activeOverlayId === id) activeOverlayId = null
  })
  window.once('ready-to-show', () => {
    window.showInactive()
    sendToRenderer(window, 'overlay:init', {
      id,
      question: input.question,
      interaction: overlay.interaction,
      mode: input.mode,
      codeResponseStyle,
      columnWidth: layout.columnWidth,
      magnifyingGlassCursor: settings.magnifyingGlassCursor
    })
  })
  await loadRenderer(window, {
    kind: 'overlay',
    id,
    opacity: String(settings.overlayOpacity),
    magnifyingGlassCursor: String(settings.magnifyingGlassCursor),
    theme: settings.themeColor
  })
  return overlay
}

async function streamOverlay(overlay: OverlaySession): Promise<void> {
  overlay.controller?.abort()
  const controller = new AbortController()
  overlay.controller = controller
  overlay.answer = ''
  overlay.historyId = null
  const metadata: AnalysisMetadata = {
    requestId: randomUUID(),
    mode: overlay.mode,
    codeResponseStyle: overlay.codeResponseStyle,
    interviewMode: overlay.interviewMode,
    interaction: overlay.interaction,
    prompt: overlay.question,
    conversation: overlay.conversation
  }
  const finishBusy = markBusy()
  let completed = false
  const send = (event: StreamEvent): void => {
    if (overlay.window.isDestroyed()) return
    if (event.type === 'delta') overlay.answer += event.text
    if (event.type === 'usage') {
      overlay.provider = event.provider
      overlay.model = event.model
    }
    if (event.type === 'completed') completed = true
    sendToRenderer(overlay.window, 'overlay:event', event)
  }
  try {
    await providerManager.analyze({
      image: overlay.image,
      metadata,
      onEvent: send,
      signal: controller.signal
    })
    if (completed && overlay.answer.trim()) {
      const savedStyle = overlay.codeResponseStyle
      overlay.historyId = await historyVault.add({
        mode: overlay.mode,
        codeResponseStyle: savedStyle,
        title: overlay.question.trim().slice(0, 72) || 'Screen analysis',
        question: overlay.question,
        answer: overlay.answer,
        screenshot: overlay.image,
        ...(overlay.provider ? { provider: overlay.provider } : {}),
        ...(overlay.model ? { model: overlay.model } : {})
      })
      if (overlay.codeResponseStyle !== savedStyle) {
        historyVault.updateCodeResponseStyle(
          overlay.historyId,
          overlay.codeResponseStyle
        )
      }
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      send({
        type: 'error',
        code: 'provider_unavailable',
        message: error instanceof Error ? error.message : 'Analysis failed',
        retryable: true
      })
    }
  } finally {
    if (overlay.controller === controller) overlay.controller = null
    finishBusy()
  }
}

async function completeSelection(raw: unknown): Promise<{ id: string }> {
  if (!captureSession) throw new Error('Selection session is no longer active')
  const input = raw as { region?: unknown; prompt?: unknown }
  const region = captureRegionSchema.parse(input.region)
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : ''
  const { capture, mode } = captureSession
  closeCaptureSession()
  const settings = await settingsStore.load()
  const image = cropCapture(capture, region)
  const question =
    mode === 'instant'
      ? settings.defaultInstruction
      : prompt || 'Explain and answer what is shown in this selected screen region.'
  const overlay = await createOverlay({
    capture,
    region,
    image,
    question,
    mode: settings.defaultMode,
    codeResponseStyle: settings.interviewMode ? 'full-reply' : settings.codeResponseStyle,
    interviewMode: settings.interviewMode,
    interaction: mode
  })
  void streamOverlay(overlay)
  return { id: overlay.id }
}

function registerShortcuts(settings: AppSettings): ShortcutState {
  stopOverlayMovementRepeat()
  movementShortcutBindings = []
  globalShortcut.unregisterAll()
  const entries: Array<[Exclude<ShortcutId, 'moveOverlay'>, string, () => void]> = [
    ['instant', settings.shortcuts.instant, () => startCaptureFromShortcut('instant')],
    ['ask', settings.shortcuts.ask, () => startCaptureFromShortcut('ask')],
    ['browserTab', settings.shortcuts.browserTab, () => {
      void selectBrowserTab().catch(async (error) => {
        cancelBrowserTabSelection()
        await showSettings('shortcuts')
        await dialog.showMessageBox({ type: 'info', title: 'Browser tab capture', message: error instanceof Error ? error.message : 'Unable to select a browser tab.' })
      })
    }],
    ['settings', settings.shortcuts.settings, () => void showSettings()]
  ]
  shortcutState = {
    instant: false,
    ask: false,
    browserTab: false,
    settings: false,
    moveOverlay: false
  }
  for (const [name, accelerator, action] of entries) {
    try {
      shortcutState[name] = globalShortcut.register(accelerator, action)
    } catch {
      shortcutState[name] = false
    }
  }
  try {
    movementShortcutBindings = overlayMovementAccelerators(
      settings.shortcuts.moveOverlay
    )
    shortcutState.moveOverlay = registerMovementShortcutBindings(
      settings.shortcuts.moveOverlay
    )
  } catch {
    shortcutState.moveOverlay = false
  }
  return shortcutState
}

async function bootstrapData(): Promise<unknown> {
  const settings = await settingsStore.load()
  return {
    appVersion: app.getVersion(),
    platform: process.platform,
    settings,
    shortcuts: shortcutState,
    providers: await providerManager.statuses(),
    historyBytes: historyVault.storageBytes(),
    privacy: {
      label: process.platform === 'win32' ? 'Protected on Windows' : 'Best effort on macOS',
      tone: process.platform === 'win32' ? 'protected' : 'best-effort',
      screenPermission:
        process.platform === 'darwin'
          ? systemPreferences.getMediaAccessStatus('screen')
          : 'granted'
    }
  }
}

async function runPrivacyDiagnostic(): Promise<{
  verdict: 'passed' | 'best-effort' | 'failed'
  detail: string
}> {
  if (process.platform === 'darwin') {
    return {
      verdict: 'best-effort',
      detail:
        'macOS protection is best effort. Confirm the result in the meeting app share preview before presenting.'
    }
  }
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 320, height: 180 }
  })
  const exposed = sources.some((source) => source.name.startsWith('Haired'))
  return exposed
    ? {
        verdict: 'failed',
        detail:
          'The OS window-source list exposed a Haired window. Do not share until you verify the supported meeting paths.'
      }
    : {
        verdict: 'passed',
        detail:
          'The Windows capture stack excluded Haired windows in this diagnostic. This is evidence, not a universal guarantee.'
      }
}

function registerIpc(): void {
  handle('app:bootstrap', () => bootstrapData())
  handle('app:quit', () => {
    quitting = true
    app.quit()
  })
  handle('settings:update', async (_event, raw) => {
    const current = await settingsStore.load()
    const next = appSettingsSchema.parse({
      ...current,
      ...(raw as object),
      shortcuts: { ...current.shortcuts, ...((raw as any)?.shortcuts ?? {}) }
    })
    const settings = await settingsStore.update(next)
    historyVault.pruneOlderThan(settings.historyAutoDeleteDays)
    applyLaunchAtLogin(settings.launchAtLogin)
    if (settings.themeColor !== current.themeColor) broadcastTheme(settings.themeColor)
    if (settings.magnifyingGlassCursor !== current.magnifyingGlassCursor) {
      broadcastMagnifyingGlassCursor(settings.magnifyingGlassCursor)
    }
    return { settings, shortcuts: registerShortcuts(settings) }
  })
  handle('providers:refresh', () => providerManager.statuses())
  handle('providers:update', async (_event, rawProvider, rawPatch) => {
    const provider = providerIdSchema.parse(rawProvider)
    const current = await settingsStore.load()
    const patch =
      rawPatch && typeof rawPatch === 'object'
        ? (rawPatch as Record<string, unknown>)
        : {}
    const providers = {
      ...current.providers,
      [provider]: {
        ...current.providers[provider],
        ...patch
      }
    }
    const settings = await settingsStore.update({ providers })
    return { settings, providers: await providerManager.statuses() }
  })
  handle('providers:select', async (_event, rawProvider) => {
    const provider = providerIdSchema.parse(rawProvider)
    const current = await settingsStore.load()
    const settings = await settingsStore.update({
      providers: { ...current.providers, selected: provider }
    })
    return { settings, providers: await providerManager.statuses() }
  })
  handle('providers:set-key', async (_event, provider, key) => {
    await providerManager.setApiKey(provider, key)
    return providerManager.statuses()
  })
  handle('providers:clear-key', async (_event, provider) => {
    await providerManager.clearApiKey(provider)
    return providerManager.statuses()
  })
  handle('providers:antigravity-install', async () => {
    const finishBusy = markBusy()
    try {
      return await providerManager.installAntigravity()
    } finally {
      finishBusy()
    }
  })
  handle('providers:antigravity-update', async () => {
    const finishBusy = markBusy()
    try {
      return await providerManager.updateAntigravity()
    } finally {
      finishBusy()
    }
  })
  handle('providers:antigravity-sign-in', async () => {
    const finishBusy = markBusy()
    try {
      return await providerManager.signInAntigravity()
    } finally {
      finishBusy()
    }
  })
  handle('providers:antigravity-sign-out', async () => {
    const finishBusy = markBusy()
    try {
      return await providerManager.signOutAntigravity()
    } finally {
      finishBusy()
    }
  })
  handle('providers:antigravity-add-profile', (_event, label) =>
    providerManager.addAntigravityProfile(label)
  )
  handle('providers:antigravity-remove-profile', (_event, profileId) =>
    providerManager.removeAntigravityProfile(profileId)
  )
  handle('capture:complete', (_event, input) => completeSelection(input))
  handle('capture:cancel', () => closeCaptureSession())
  handle('capture:start', (_event, mode) => startCapture(mode === 'ask' ? 'ask' : 'instant'))
  handle('browser-tab:status', () => ({ connected: browserTabBridge?.connected ?? false, error: browserTabConnectionError }))
  handle('browser-tab:copy-pairing-code', (event) => {
    if (new URL(event.sender.getURL()).searchParams.get('kind') !== 'settings') throw new Error('Open Settings to pair the extension.')
    if (!browserTabToken || !browserTabBridge) throw new Error(browserTabConnectionError || 'Tab capture is unavailable.')
    clipboard.writeText(browserTabToken)
    return true
  })
  handle('browser-tab:open-extension', () => shell.openPath(app.isPackaged ? path.join(process.resourcesPath, 'browser-extension') : path.join(app.getAppPath(), 'browser-extension')))
  handle('browser-tab:select', () => selectBrowserTab())
  handle('browser-tab:cancel', () => cancelBrowserTabSelection())
  handle('history:list', (_event, search) =>
    historyVault.list(typeof search === 'string' ? search : '')
  )
  handle('history:get', (_event, id) =>
    typeof id === 'string' ? historyVault.get(id) : null
  )
  handle('history:delete', (_event, id) => {
    if (typeof id !== 'string') throw new Error('Invalid history item')
    return historyVault.delete(id)
  })
  handle('history:clear', async () => {
    const finishBusy = markBusy()
    try {
      await historyVault.clear()
      return true
    } finally {
      finishBusy()
    }
  })
  handle('history:export', async (_event, id) => {
    if (typeof id !== 'string') throw new Error('Invalid history item')
    const result = await dialog.showSaveDialog({
      title: 'Export Haired answer',
      defaultPath: `haired-answer-${id.slice(0, 8)}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (result.canceled || !result.filePath) return false
    const finishBusy = markBusy()
    try {
      await historyVault.export(id, result.filePath)
      return true
    } finally {
      finishBusy()
    }
  })
  handle('history:set-code-response-style', (_event, id, rawStyle) => {
    if (typeof id !== 'string') throw new Error('Invalid history item')
    const style = codeResponseStyleSchema.parse(rawStyle)
    if (!historyVault.updateCodeResponseStyle(id, style)) {
      throw new Error('History item was not found')
    }
    return style
  })
  handle('history:rerun', async (_event, id) => {
    if (typeof id !== 'string') throw new Error('Invalid history item')
    const record = historyVault.get(id)
    if (!record) throw new Error('History item was not found')
    const image = Buffer.from(record.screenshotDataUrl.split(',')[1] ?? '', 'base64')
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const overlay = await createOverlay({
      capture: { display, image: nativeImage.createFromBuffer(image) },
      region: {
        x: Math.round(display.bounds.width * 0.25),
        y: Math.round(display.bounds.height * 0.2),
        width: Math.round(display.bounds.width * 0.5),
        height: Math.round(display.bounds.height * 0.35)
      },
      image,
      question: record.question,
      mode: record.mode,
      codeResponseStyle: record.codeResponseStyle
    })
    void streamOverlay(overlay)
    return { id: overlay.id }
  })
  handle('overlay:copy', (_event, id) => {
    const overlay = typeof id === 'string' ? overlays.get(id) : undefined
    if (!overlay) throw new Error('Answer is no longer available')
    clipboard.writeText(
      visibleAnswerMarkdown(overlay.answer, overlay.codeResponseStyle)
    )
    return true
  })
  handle('overlay:export', async (_event, id) => {
    const overlay = typeof id === 'string' ? overlays.get(id) : undefined
    if (!overlay) throw new Error('Answer is no longer available')
    const result = await dialog.showSaveDialog({
      title: 'Export Haired answer',
      defaultPath: `haired-answer-${id.slice(0, 8)}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }]
    })
    if (result.canceled || !result.filePath) return false
    const finishBusy = markBusy()
    try {
      const markdown = [
        '# Haired answer',
        '',
        '## Question',
        '',
        overlay.question,
        '',
        '## Answer',
        '',
        visibleAnswerMarkdown(overlay.answer, overlay.codeResponseStyle),
        ''
      ].join('\n')
      await writeFile(result.filePath, markdown, { mode: 0o600 })
      return true
    } finally {
      finishBusy()
    }
  })
  handle('overlay:pin', (_event, id, pinned) => {
    const overlay = typeof id === 'string' ? overlays.get(id) : undefined
    if (!overlay) throw new Error('Answer is no longer available')
    if (Boolean(pinned) && !overlay.pinned) {
      const pinnedCount = [...overlays.values()].filter((item) => item.pinned).length
      if (pinnedCount >= 3) throw new Error('You can pin up to three answers')
    }
    overlay.pinned = Boolean(pinned)
    return overlay.pinned
  })
  handle('overlay:set-code-response-style', (_event, id, rawStyle) => {
    const overlay = typeof id === 'string' ? overlays.get(id) : undefined
    if (!overlay) throw new Error('Answer is no longer available')
    const style = codeResponseStyleSchema.parse(rawStyle)
    overlay.codeResponseStyle = style
    if (overlay.historyId) historyVault.updateCodeResponseStyle(overlay.historyId, style)
    return style
  })
  handle('overlay:set-column-count', (_event, id, rawColumnCount) => {
    const overlay = typeof id === 'string' ? overlays.get(id) : undefined
    if (!overlay) throw new Error('Answer is no longer available')
    const bounds = boundsForOverlayColumns(
      overlay.layout,
      parseOverlayColumnCount(rawColumnCount)
    )
    if (!overlay.window.isDestroyed()) {
      const current = overlay.window.getBounds()
      if (overlayBoundsChanged(current, bounds)) {
        overlay.window.setBounds(bounds, process.platform === 'darwin')
      }
    }
    return bounds
  })
  handle('overlay:close', (_event, id) => {
    if (typeof id === 'string') closeOverlay(id)
    return true
  })
  handle('overlay:follow-up', async (_event, id, rawPrompt) => {
    const overlay = typeof id === 'string' ? overlays.get(id) : undefined
    const prompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : ''
    if (!overlay || !prompt) throw new Error('Enter a follow-up question')
    const nextConversation: OverlaySession['conversation'] = [
      ...overlay.conversation,
      { role: 'user', content: overlay.question },
      { role: 'assistant', content: overlay.answer }
    ]
    overlay.conversation = nextConversation.slice(-20)
    overlay.question = prompt
    overlay.interaction = 'ask'
    overlay.answer = ''
    overlay.historyId = null
    if (!sendToRenderer(overlay.window, 'overlay:reset', {
      question: prompt,
      interaction: overlay.interaction,
      codeResponseStyle: overlay.codeResponseStyle
    })) {
      throw new Error('Answer is no longer available')
    }
    void streamOverlay(overlay)
    return true
  })
  handle('privacy:diagnostic', () => runPrivacyDiagnostic())
  handle('privacy:open-permission', async () => {
    await openScreenRecordingSettings()
    return true
  })
}

app.on('second-instance', () => void showSettings())

app.whenReady().then(async () => {
  if (process.platform === 'darwin') app.dock?.hide()
  app.setName('Haired')
  Menu.setApplicationMenu(null)
  const userData = app.getPath('userData')
  settingsStore = new SettingsStore(path.join(userData, 'settings.json'))
  historyVault = new HistoryVault(
    path.join(userData, 'history.sqlite3'),
    path.join(userData, 'history-key.bin')
  )
  providerManager = new ProviderManager(
    settingsStore,
    new ProtectedFile(path.join(userData, 'provider-secrets.bin')),
    path.join(userData, 'providers')
  )
  await historyVault.initialize()
  try {
    const pairing = new ProtectedFile<{ token: string }>(path.join(userData, 'browser-tab-pairing.bin'))
    const stored = await pairing.read()
    browserTabToken = stored && /^[a-f0-9]{64}$/.test(stored.token) ? stored.token : randomBytes(32).toString('hex')
    if (!stored || stored.token !== browserTabToken) await pairing.write({ token: browserTabToken })
    browserTabBridge = new BrowserTabBridge(browserTabToken, answerBrowserTab, (error) => {
      closeTabSelectionWindow()
      if (error) console.warn(`Browser tab capture: ${error}`)
    })
    await browserTabBridge.start()
  } catch (error) {
    browserTabConnectionError = error instanceof Error ? error.message : 'Browser tab capture could not start.'
    if (browserTabBridge) await browserTabBridge.stop().catch(() => undefined)
    browserTabBridge = null
  }
  registerIpc()
  const settings = await settingsStore.load()
  historyVault.pruneOlderThan(settings.historyAutoDeleteDays)
  registerShortcuts(settings)
  applyLaunchAtLogin(settings.launchAtLogin)
  configureUpdates()
  const hasReadyProvider = (await providerManager.statuses()).some(
    (provider) => provider.selected && provider.ready
  )
  if (!app.isPackaged || !app.getLoginItemSettings().wasOpenedAtLogin || !hasReadyProvider) {
    await showSettings()
  }
})

app.on('activate', () => void showSettings())
app.on('will-quit', () => {
  quitting = true
  stopOverlayMovementRepeat()
  globalShortcut.unregisterAll()
  void browserTabBridge?.stop()
  for (const overlay of overlays.values()) overlay.controller?.abort()
  historyVault?.close()
})
app.on('window-all-closed', () => {
  // Haired intentionally remains available through global shortcuts.
})
