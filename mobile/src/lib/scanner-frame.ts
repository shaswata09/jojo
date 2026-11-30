/**
 * The boxes the camera scanner sits in (Q363).
 *
 * The scanner is a WebView playing the camera into a `<video>`
 * (`components/transfer/scanner-page.ts`). On Android, a WebView inside a view
 * that clips its children to rounded corners — `borderRadius` with
 * `overflow: 'hidden'` — is not drawn at all: not the video, not the WebView's
 * own black page, not the hint laid over it. The camera was open (the driver
 * streamed frames the whole time) and the person saw an empty Receive card with
 * "point at the code on the other device" above it. Reproduced on the emulator
 * and fixed by taking the clipping away on Android only; nothing else changed.
 *
 * iOS keeps the rounded corners: WKWebView is drawn inside a clipping parent.
 * On Android the camera's corners are square inside the rounded card, which is
 * the price of seeing the camera at all.
 *
 * `os` is passed in (`Platform.OS` at the call site) so this can be run by a
 * test without React Native.
 */

/** The scanner's height on the Receive and Send cards. */
export const SCANNER_HEIGHT = 320

const RADIUS = 12

/** Whether a parent of the scanner WebView may clip to rounded corners on `os`. */
export const clipsAroundWebView = (os: string): boolean => os !== 'android'

const rounded = (os: string) =>
  clipsAroundWebView(os) ? { borderRadius: RADIUS, overflow: 'hidden' as const } : {}

/** The card's viewfinder box, around the scanner. */
export const viewfinderStyle = (os: string) => ({ height: SCANNER_HEIGHT, ...rounded(os) })

/** The scanner's own frame, around the WebView and the hint laid over it. */
export const scannerFrameStyle = (os: string) => ({ flex: 1, ...rounded(os) })
