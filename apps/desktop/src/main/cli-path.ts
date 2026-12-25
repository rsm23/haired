import { accessSync, constants } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function cliEnvironment(
  environment: NodeJS.ProcessEnv = process.env,
  platform = process.platform,
  home = os.homedir()
): NodeJS.ProcessEnv {
  if (platform !== 'darwin') return environment
  const directories = [
    ...(environment.PATH ?? '/usr/bin:/bin:/usr/sbin:/sbin').split(':'),
    path.posix.join(home, '.vite-plus', 'bin'),
    path.posix.join(home, '.local', 'bin'),
    path.posix.join(home, '.npm-global', 'bin'),
    '/opt/homebrew/bin', '/usr/local/bin'
  ].filter(Boolean)
  return { ...environment, PATH: [...new Set(directories)].join(':') }
}

export function resolveCliExecutable(binary: string, environment = cliEnvironment()): string {
  // An explicit user path takes precedence over auto-detection.
  if (binary.includes('/') || binary.includes('\\')) return binary
  for (const directory of (environment.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(directory, binary)
    try { accessSync(candidate, constants.X_OK); return candidate } catch { /* Try the next directory. */ }
  }
  return binary
}

export function resolveAntigravityExecutable(
  binary: string,
  environment = cliEnvironment(),
  platform = process.platform,
  home = os.homedir()
): string {
  const resolved = resolveCliExecutable(binary, environment)
  if (resolved.includes('/') || resolved.includes('\\')) return resolved
  const normalized = binary.toLowerCase()
  if (platform === 'win32' && !/\.(exe|cmd|bat)$/i.test(binary)) {
    for (const directory of (environment.PATH ?? '').split(path.delimiter).filter(Boolean)) {
      for (const extension of ['.exe', '.cmd']) {
        const candidate = path.join(directory, `${binary}${extension}`)
        try {
          accessSync(candidate, constants.X_OK)
          return candidate
        } catch {
          // Try the next PATH candidate.
        }
      }
    }
  }
  if (normalized !== 'agy' && normalized !== 'agy.exe') return resolved

  const candidates =
    platform === 'win32'
      ? [
          environment.LOCALAPPDATA
            ? path.join(environment.LOCALAPPDATA, 'agy', 'bin', 'agy.exe')
            : '',
          path.join(home, 'AppData', 'Local', 'agy', 'bin', 'agy.exe'),
          path.join(home, '.local', 'bin', 'agy.exe'),
          path.join(home, '.local', 'bin', 'agy.cmd')
        ]
      : [
          path.join(home, '.local', 'bin', 'agy'),
          path.join(home, '.antigravity', 'bin', 'agy'),
          '/opt/homebrew/bin/agy',
          '/usr/local/bin/agy'
        ]

  for (const candidate of candidates.filter(Boolean)) {
    try {
      accessSync(candidate, constants.X_OK)
      return candidate
    } catch {
      // Try the next standard installation location.
    }
  }
  return resolved
}
