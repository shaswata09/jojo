import { StyleSheet } from 'react-native'
import { radius, space } from '@/theme/tokens'

/*
 * The one style two Settings panels share: the amber box under the model
 * address (a server that is not on this phone's network) and at the foot of
 * the data panel.
 *
 * Here rather than in either panel because the screen was split into a file per
 * panel (review mob-5), and an entry copied into two stylesheets is two boxes
 * free to drift apart. A style only one panel uses lives in that panel's file.
 */
export const settingsStyles = StyleSheet.create({
  warning: {
    marginTop: space[4],
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.lg,
    paddingHorizontal: space[3.5],
    paddingVertical: space[3],
  },
})
