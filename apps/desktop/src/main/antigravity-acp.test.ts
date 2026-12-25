import { chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  appSettingsSchema,
  type AppSettings,
  type ProviderId,
  type StreamEvent
} from '@haired/contracts'
import {
  antigravityProfileIdFromLabel,
  antigravityRuntimePaths,
  buildAntigravityEnvironment,
  parseAntigravitySessionMetadata,
  selectAntigravityThoughtLevel
} from './antigravity-acp'
import { ProviderManager } from './provider-manager'
import type { ProtectedFile } from './secure-storage'
import { SettingsStore } from './settings-store'

class MemorySecrets {
  value: Partial<Record<ProviderId, string>> | null = null
  async read() {
    return this.value
  }
  async write(value: Partial<Record<ProviderId, string>>) {
    this.value = { ...value }
  }
  async clear() {
    this.value = null
  }
}

async function createMockAgyBinary(directory: string, scriptBody: string): Promise<string> {
  if (process.platform === 'win32') {
    const scriptPath = path.join(directory, 'mock-agy.cjs')
    const wrapperPath = path.join(directory, 'mock-agy.cmd')
    await writeFile(scriptPath, `${scriptBody}\n`)
    await writeFile(wrapperPath, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`)
    return wrapperPath
  }
  const executable = path.join(directory, 'mock-agy')
  await writeFile(executable, `#!/usr/bin/env node\n${scriptBody}\n`, { mode: 0o700 })
  await chmod(executable, 0o700)
  return executable
}

const mockAcpServerScript = `
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

const args = process.argv.slice(2);
const geminiIdx = args.indexOf('--gemini-dir');
const geminiDir = geminiIdx >= 0 ? args[geminiIdx + 1] : process.cwd();
const tokenFile = path.join(geminiDir, 'mock-auth-token');
const logFile = path.join(geminiDir, 'mock-log.jsonl');
const forceFile = process.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE === '1';

const log = (entry) => {
  fs.mkdirSync(geminiDir, { recursive: true });
  fs.appendFileSync(logFile, JSON.stringify(entry) + '\\n');
};

if (args[0] === 'update') {
  log({ cmd: 'update' });
  console.log('Updated agy to 1.6.4');
  process.exit(0);
}

const send = (obj) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...obj }) + '\\n');

let currentModel = 'gemini-4-neon';
let currentThought = 'high';
let permissionOutcome = null;

const configOptionsFor = (model, thought) => {
  const options = [
    {
      id: 'model',
      name: 'Model',
      category: 'model',
      type: 'select',
      currentValue: model,
      options: [
        { value: 'gemini-4-neon', name: 'Gemini Neon' },
        { value: 'gemini-4-carbon', name: 'Gemini Carbon' },
        { value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' }
      ]
    }
  ];
  if (model === 'gemini-4-neon') {
    options.push({
      id: 'thought_level',
      name: 'Thinking Level',
      category: 'thought_level',
      type: 'select',
      currentValue: thought,
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' },
        { value: 'xhigh', name: 'Extra' }
      ]
    });
  } else if (model === 'gemini-4-carbon') {
    options.push({
      id: 'thought_level',
      name: 'Thinking Level',
      category: 'thought_level',
      type: 'select',
      currentValue: thought === 'xhigh' ? 'high' : thought,
      options: [
        { value: 'low', name: 'Low' },
        { value: 'medium', name: 'Medium' },
        { value: 'high', name: 'High' }
      ]
    });
  }
  return options;
};

let pendingPromptId = null;

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id === 'perm-1') {
    permissionOutcome = msg.result?.outcome?.outcome || null;
    log({ permissionOutcome });
    send({
      method: 'session/update',
      params: {
        sessionId: 'sess-1',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'AGY_' }
        }
      }
    });
    send({
      method: 'session/update',
      params: {
        sessionId: 'sess-1',
        update: {
          sessionUpdate: 'agent_message_chunk',
          content: { type: 'text', text: 'STREAM_OK' }
        }
      }
    });
    send({
      id: pendingPromptId,
      result: {
        stopReason: 'end_turn',
        usage: { inputTokens: 120, outputTokens: 14 }
      }
    });
    return;
  }

  log({
    method: msg.method,
    params: msg.params,
    forceFile,
    hasSsh: Boolean(process.env.SSH_CONNECTION),
    hasNoBrowser: Boolean(process.env.NO_BROWSER)
  });

  if (msg.method === 'initialize') {
    send({
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: '1.6.4' },
        agentCapabilities: { promptCapabilities: { image: true }, auth: { logout: {} } }
      }
    });
  } else if (msg.method === 'authenticate') {
    const hasToken = !forceFile || fs.existsSync(tokenFile);
    if (!hasToken) {
      if (process.env.SSH_CONNECTION || process.env.NO_BROWSER) {
        send({
          id: msg.id,
          error: { code: -32603, message: 'No browser is available here' }
        });
        return;
      }
      fs.mkdirSync(geminiDir, { recursive: true });
      fs.writeFileSync(tokenFile, 'signed-in');
    }
    send({
      id: msg.id,
      result: { _meta: { antigravity: { tier: { name: 'Google AI Pro' } } } }
    });
  } else if (msg.method === 'auth/logout') {
    fs.rmSync(tokenFile, { force: true });
    send({ id: msg.id, result: {} });
  } else if (msg.method === 'session/new') {
    send({
      id: msg.id,
      result: {
        sessionId: 'sess-1',
        configOptions: configOptionsFor(currentModel, currentThought),
        _meta: { antigravity: { tier: { name: 'Google AI Pro' } } }
      }
    });
  } else if (msg.method === 'session/set_config_option') {
    if (msg.params.configId === 'model') currentModel = msg.params.value;
    if (msg.params.configId === 'thought_level') currentThought = msg.params.value;
    send({
      id: msg.id,
      result: { configOptions: configOptionsFor(currentModel, currentThought) }
    });
  } else if (msg.method === 'session/prompt') {
    pendingPromptId = msg.id;
    send({
      id: 'perm-1',
      method: 'session/request_permission',
      params: { sessionId: msg.params.sessionId, toolCall: { title: 'run shell' } }
    });
  } else if (msg.method === 'session/close') {
    send({ id: msg.id, result: {} });
  }
});
`

describe('antigravity ACP helpers', () => {
  it('parses models, labels, thinking levels, and tier from session metadata', () => {
    const meta = parseAntigravitySessionMetadata({
      configOptions: [
        {
          id: 'model',
          category: 'model',
          currentValue: 'gemini-4-neon',
          options: [
            { value: 'gemini-4-neon', name: 'Gemini Neon' },
            { value: 'gemini-4-carbon', name: 'Gemini Carbon' }
          ]
        },
        {
          id: 'thought_level',
          category: 'thought_level',
          currentValue: 'high',
          options: [
            { value: 'low', name: 'Low' },
            { value: 'medium', name: 'Medium' },
            { value: 'high', name: 'High' },
            { value: 'xhigh', name: 'Extra' }
          ]
        }
      ],
      _meta: { antigravity: { tier: { name: 'Google AI Pro' } } }
    })

    expect(meta).toEqual({
      models: ['gemini-4-neon', 'gemini-4-carbon'],
      modelLabels: {
        'gemini-4-neon': 'Gemini Neon',
        'gemini-4-carbon': 'Gemini Carbon'
      },
      defaultModel: 'gemini-4-neon',
      reasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
      defaultReasoningEffort: 'high',
      tierName: 'Google AI Pro'
    })
  })

  it('handles models without manual thought levels such as Orchestrator', () => {
    const meta = parseAntigravitySessionMetadata({
      configOptions: [
        {
          id: 'model',
          currentValue: 'gemini-pro-orchestrator-neon',
          options: [{ value: 'gemini-pro-orchestrator-neon', name: 'Orchestrator (Neon)' }]
        }
      ]
    })
    expect(meta.reasoningEfforts).toEqual([])
    expect(meta.defaultReasoningEffort).toBeUndefined()
    expect(selectAntigravityThoughtLevel('high', 'deep', meta.reasoningEfforts)).toBeNull()
  })

  it('maps and clamps reasoning effort to supported Antigravity thought levels', () => {
    expect(selectAntigravityThoughtLevel('auto', 'fast', ['low', 'medium', 'high'])).toBe('low')
    expect(selectAntigravityThoughtLevel('auto', 'deep', ['low', 'medium', 'high'])).toBe('high')
    expect(selectAntigravityThoughtLevel('xhigh', 'fast', ['low', 'medium', 'high'])).toBe('high')
    expect(
      selectAntigravityThoughtLevel('xhigh', 'fast', ['low', 'medium', 'high', 'xhigh'])
    ).toBe('xhigh')
  })

  it('isolates profile directories and environment flags per account mode', () => {
    const isolated = antigravityRuntimePaths('/data/providers', 'isolated', 'work-google')
    expect(isolated.forceFileTokenStorage).toBe(true)
    expect(isolated.geminiDir).toBe(
      path.join('/data/providers', 'antigravity', 'profiles', 'work-google')
    )

    const system = antigravityRuntimePaths('/data/providers', 'system', 'default')
    expect(system.forceFileTokenStorage).toBe(false)
    expect(system.geminiDir).toBe(path.join('/data/providers', 'antigravity', 'system-runtime'))

    const nonInteractiveSystem = buildAntigravityEnvironment({
      baseEnv: { PATH: '/usr/bin', AGY_CLI_FORCE_FILE_TOKEN_STORAGE: '1' },
      forceFileTokenStorage: false,
      interactiveLogin: false
    })
    expect(nonInteractiveSystem.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined()
    expect(nonInteractiveSystem.AGY_ACP_FORCE_FILE_STORAGE).toBe('1')
    expect(nonInteractiveSystem.NO_BROWSER).toBe('1')

    const interactiveIsolated = buildAntigravityEnvironment({
      baseEnv: { PATH: '/usr/bin', SSH_CONNECTION: '1', NO_BROWSER: '1' },
      forceFileTokenStorage: true,
      interactiveLogin: true
    })
    expect(interactiveIsolated.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe('1')
    expect(interactiveIsolated.SSH_CONNECTION).toBeUndefined()
    expect(interactiveIsolated.NO_BROWSER).toBeUndefined()
  })

  it('creates unique URL-safe profile IDs from labels', () => {
    expect(antigravityProfileIdFromLabel('Work Google', ['default'])).toBe('work-google')
    expect(antigravityProfileIdFromLabel('Work Google', ['default', 'work-google'])).toBe(
      'work-google-2'
    )
  })
})

describe('antigravity ACP provider integration', () => {
  it('discovers models, streams image analysis, denies tool permissions, and manages isolated profiles', async () => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'haired-agy-test-'))
    try {
      const mockBinary = await createMockAgyBinary(tempDir, mockAcpServerScript)
      const settingsPath = path.join(tempDir, 'settings.json')
      const providersDataDir = path.join(tempDir, 'providers')
      const store = new SettingsStore(settingsPath)
      const initialSettings: AppSettings = appSettingsSchema.parse({
        providers: {
          selected: 'antigravity',
          codex: { enabled: false, binaryPath: path.join(tempDir, 'no-codex'), model: '' },
          claude: { enabled: false, binaryPath: path.join(tempDir, 'no-claude'), model: 'sonnet' },
          antigravity: {
            enabled: true,
            binaryPath: mockBinary,
            model: 'gemini-4-carbon',
            reasoningEffort: 'xhigh',
            accountMode: 'system',
            profileId: 'default'
          }
        }
      })
      await store.update(initialSettings)
      const manager = new ProviderManager(
        store,
        new MemorySecrets() as unknown as ProtectedFile<Partial<Record<ProviderId, string>>>,
        providersDataDir
      )

      // 1. Status discovery in system mode updates thought levels for the configured model
      const status = (await manager.statuses()).find((item) => item.id === 'antigravity')
      expect(status).toMatchObject({
        installed: true,
        authenticated: true,
        ready: true,
        cliVersion: '1.6.4',
        authLabel: 'Google AI Pro',
        model: 'gemini-4-carbon',
        models: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-pro-orchestrator-neon'],
        modelLabels: {
          'gemini-4-neon': 'Gemini Neon',
          'gemini-4-carbon': 'Gemini Carbon',
          'gemini-pro-orchestrator-neon': 'Orchestrator (Neon)'
        },
        reasoningEfforts: ['low', 'medium', 'high']
      })

      // 2. End-to-end streaming image prompt over ACP with auto-cancelled tool permissions
      const events: StreamEvent[] = []
      await manager.analyze({
        image: Buffer.from('mock-png-bytes'),
        metadata: {
          requestId: crypto.randomUUID(),
          mode: 'deep',
          prompt: 'Analyze the screenshot',
          conversation: []
        },
        signal: new AbortController().signal,
        onEvent: (event) => events.push(event)
      })
      const streamed = events
        .filter((event): event is Extract<StreamEvent, { type: 'delta' }> => event.type === 'delta')
        .map((event) => event.text)
        .join('')
      expect(streamed).toBe('AGY_STREAM_OK')
      expect(events.find((event) => event.type === 'usage')).toMatchObject({
        provider: 'antigravity',
        model: 'gemini-4-carbon',
        inputTokens: 120,
        outputTokens: 14
      })
      expect(events.at(-1)?.type).toBe('completed')

      // 3. Separate isolated Google account profile lifecycle (add -> unauthenticated -> sign in -> sign out -> remove)
      const added = await manager.addAntigravityProfile('Work Google')
      expect(added.settings.providers.antigravity.accountMode).toBe('isolated')
      expect(added.settings.providers.antigravity.profileId).toBe('work-google')
      expect(
        added.providers.find((item) => item.id === 'antigravity')
      ).toMatchObject({
        installed: true,
        authenticated: false,
        ready: false,
        accountProfile: 'Work Google'
      })

      const afterSignIn = await manager.signInAntigravity()
      expect(afterSignIn.find((item) => item.id === 'antigravity')).toMatchObject({
        installed: true,
        authenticated: true,
        ready: true,
        accountProfile: 'Work Google'
      })

      const afterSignOut = await manager.signOutAntigravity()
      expect(afterSignOut.find((item) => item.id === 'antigravity')).toMatchObject({
        installed: true,
        authenticated: false,
        ready: false
      })

      const profileDir = antigravityRuntimePaths(
        providersDataDir,
        'isolated',
        'work-google'
      ).geminiDir
      const removed = await manager.removeAntigravityProfile('work-google')
      expect(removed.settings.providers.antigravity.profileId).toBe('default')
      expect(removed.settings.providers.antigravity.profiles.map((p) => p.id)).toEqual(['default'])
      await expect(stat(profileDir)).rejects.toThrow()
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  }, 15_000)
})
