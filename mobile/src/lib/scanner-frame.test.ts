/**
 * The camera scanner is drawn on Android (Q363).
 *
 * On Android a WebView inside a parent that clips to rounded corners is not
 * drawn at all, and the scanner is a WebView. Both the Receive card and the
 * scanner's own frame clipped, so "Receive from a computer" opened the rear
 * camera and showed an empty card. These run the rule the boxes take their
 * style from, and check — narrowly, from the source, because nothing here
 * renders — that every box around the scanner takes it.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  SCANNER_HEIGHT,
  clipsAroundWebView,
  scannerFrameStyle,
  viewfinderStyle,
} from './scanner-frame'

describe('the boxes around the camera scanner', () => {
  it('do not clip on Android, where a clipping parent leaves the camera undrawn', () => {
    expect(clipsAroundWebView('android')).toBe(false)
    expect(viewfinderStyle('android')).toEqual({ height: SCANNER_HEIGHT })
    expect(scannerFrameStyle('android')).toEqual({ flex: 1 })
  })

  it('keep their rounded corners on iOS, where the camera is drawn inside them', () => {
    expect(viewfinderStyle('ios')).toMatchObject({
      height: SCANNER_HEIGHT,
      overflow: 'hidden',
      borderRadius: 12,
    })
    expect(scannerFrameStyle('ios')).toMatchObject({
      flex: 1,
      overflow: 'hidden',
      borderRadius: 12,
    })
  })

  it('are the only style the Receive card, the Send card and the scanner give them', () => {
    const read = (rel: string) =>
      readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), rel), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, ' ')
        .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    for (const panel of [
      '../components/transfer/ReceivePanel.tsx',
      '../components/transfer/SendPanel.tsx',
    ]) {
      const code = read(panel)
      // The box the scanner is mounted in takes the shared rule…
      expect(code, panel).toMatch(
        /<View style=\{viewfinderStyle\(Platform\.OS\)\}>\s*<PairingScanner/,
      )
      // …and no style of its own that clips.
      expect(code, panel).not.toMatch(/viewfinder:\s*\{[^}]*overflow:\s*'hidden'/)
    }
    const scanner = read('../components/transfer/PairingScanner.tsx')
    expect(scanner).toMatch(/<View style=\{scannerFrameStyle\(Platform\.OS\)\}>\s*<WebView/)
    // Nothing between the frame and the WebView clips either.
    expect(scanner).not.toMatch(/frame:\s*\{[^}]*overflow:\s*'hidden'/)
  })
})
