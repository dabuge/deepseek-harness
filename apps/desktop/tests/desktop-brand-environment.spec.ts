import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { unpackedDesktopPaths } from '../scripts/desktop-build-paths.mjs'
import {
  DEFAULT_DESKTOP_ARTIFACT_NAME,
  DEFAULT_DESKTOP_PRODUCT_NAME,
  DESKTOP_ARTIFACT_NAME_ENV,
  DESKTOP_ICON_DIR_ENV,
  DESKTOP_PRODUCT_NAME_ENV,
  resolveDesktopBrandEnvironment,
} from '../scripts/desktop-release-environment.mjs'
import { createElectronBuilderConfig } from '../scripts/electron-builder-config.mjs'
import { applyDesktopProductName, resolveDesktopLocale, resolveDesktopStartupLocale } from '../src/locale.ts'

describe('Desktop brand packaging environment', () => {
  it('defaults to DeepSeek Harness identifiers when brand variables are unset', () => {
    expect(resolveDesktopBrandEnvironment({})).toEqual({
      productName: DEFAULT_DESKTOP_PRODUCT_NAME,
      artifactName: DEFAULT_DESKTOP_ARTIFACT_NAME,
      iconDir: undefined,
    })
  })

  it('accepts valid product name, artifact slug, and absolute icon directory overrides', () => {
    const iconDir = join(tmpdir(), 'custom-desktop-icons')
    expect(resolveDesktopBrandEnvironment({
      [DESKTOP_PRODUCT_NAME_ENV]: '  Acme Studio  ',
      [DESKTOP_ARTIFACT_NAME_ENV]: 'acme-studio',
      [DESKTOP_ICON_DIR_ENV]: iconDir,
    })).toEqual({
      productName: 'Acme Studio',
      artifactName: 'acme-studio',
      iconDir,
    })
  })

  it.each(['', '   ', 'Bad/Name', 'Bad\\Name', 'Line\nBreak', 'Bad:Name'])(
    'rejects invalid DSH_DESKTOP_PRODUCT_NAME %j',
    (value) => {
      expect(() => resolveDesktopBrandEnvironment({ [DESKTOP_PRODUCT_NAME_ENV]: value }))
        .toThrow(DESKTOP_PRODUCT_NAME_ENV)
    },
  )

  it.each(['', '   ', 'UpperCase', 'bad_slug', '-leading', 'space slug'])(
    'rejects invalid DSH_DESKTOP_ARTIFACT_NAME %j',
    (value) => {
      expect(() => resolveDesktopBrandEnvironment({ [DESKTOP_ARTIFACT_NAME_ENV]: value }))
        .toThrow(DESKTOP_ARTIFACT_NAME_ENV)
    },
  )

  it.each(['', '   ', 'relative/icons'])(
    'rejects non-absolute DSH_DESKTOP_ICON_DIR %j',
    (value) => {
      expect(() => resolveDesktopBrandEnvironment({ [DESKTOP_ICON_DIR_ENV]: value }))
        .toThrow(DESKTOP_ICON_DIR_ENV)
    },
  )

  it('wires brand overrides into electron-builder config and keeps default metadata unchanged', async () => {
    const baseEnv = {
      DSH_DESKTOP_APP_ID: 'com.example.studio',
      DSH_DESKTOP_UNSIGNED: '1',
      DSH_DESKTOP_TARGET_PLATFORM: 'darwin',
      DSH_DESKTOP_TARGET_ARCH: 'arm64',
    }
    const defaultConfig = createElectronBuilderConfig(baseEnv, 'darwin', 'arm64')
    expect(defaultConfig.productName).toBe(DEFAULT_DESKTOP_PRODUCT_NAME)
    expect(defaultConfig.artifactName).toBe('deepseek-harness-${version}-${os}-${arch}-unsigned.${ext}')
    expect(defaultConfig.extraMetadata).not.toHaveProperty('dshDesktopProductName')

    const iconDir = await mkdtemp(join(tmpdir(), 'dsh-brand-icons-'))
    try {
      const macIcon = join(iconDir, 'icon-macos.png')
      await writeFile(macIcon, 'png')
      const branded = createElectronBuilderConfig({
        ...baseEnv,
        [DESKTOP_PRODUCT_NAME_ENV]: 'Acme Studio',
        [DESKTOP_ARTIFACT_NAME_ENV]: 'acme-studio',
        [DESKTOP_ICON_DIR_ENV]: iconDir,
      }, 'darwin', 'arm64')
      expect(branded.productName).toBe('Acme Studio')
      expect(branded.artifactName).toBe('acme-studio-${version}-${os}-${arch}-unsigned.${ext}')
      expect(branded.protocols[0].name).toBe('Acme Studio')
      expect(branded.extraMetadata.dshDesktopProductName).toBe('Acme Studio')
      expect(branded.mac.icon).toBe(macIcon)
      expect(branded.mac.extendInfo.NSMicrophoneUsageDescription).toContain('Acme Studio')
      expect(branded.linux.executableName).toBe('acme-studio')
    } finally {
      await rm(iconDir, { recursive: true, force: true })
    }
  })

  it('resolves unpacked desktop paths with configured product and artifact names', () => {
    const env = {
      [DESKTOP_PRODUCT_NAME_ENV]: 'Acme Studio',
      [DESKTOP_ARTIFACT_NAME_ENV]: 'acme-studio',
    }
    expect(unpackedDesktopPaths('/out', 'mac-arm64', env).executable)
      .toBe(join('/out', 'mac-arm64', 'Acme Studio.app', 'Contents', 'MacOS', 'Acme Studio'))
    expect(unpackedDesktopPaths('/out', 'win-x64', env).executable)
      .toBe(join('/out', 'win-unpacked', 'Acme Studio.exe'))
    expect(unpackedDesktopPaths('/out', 'linux-x64', env).executable)
      .toBe(join('/out', 'linux-unpacked', 'acme-studio'))
  })

  it('substitutes the configured product name in shell locale copy without mutating defaults', () => {
    const defaultZh = resolveDesktopLocale('zh-CN')
    const brandedZh = resolveDesktopLocale('zh-CN', 'Acme Studio')
    expect(brandedZh.messages.aboutMenu).toBe('关于 Acme Studio')
    expect(brandedZh.messages.quitApplication).toBe('退出 Acme Studio')
    expect(defaultZh.messages.aboutMenu).toBe('关于 DeepSeek Harness')
    expect(applyDesktopProductName(defaultZh.messages, DEFAULT_DESKTOP_PRODUCT_NAME)).toBe(defaultZh.messages)

    const brandedEn = resolveDesktopStartupLocale('en', ['zh-CN'], 'Acme Studio')
    expect(brandedEn.messages.aboutMenu).toBe('About Acme Studio')
    expect(brandedEn.messages.welcomeTitle).toBe('Acme Studio')
  })
})
