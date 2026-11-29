import { StyleSheet } from 'react-native'
import { fonts, radius, space, type } from '@/theme/tokens'

/**
 * The transcript and composer, as both Assistant screens draw them.
 *
 * One sheet, because the connected screen (`screens/AssistantScreen.tsx`) and
 * the worked-example one (`ScriptedScreen.tsx`) must look the same to the
 * person who has not set a model up yet — the bubble, the reply card, the
 * composer and the openers. They shared a `StyleSheet` while they lived in one
 * file; splitting the file must not turn that into two sheets that can drift.
 */
export const transcriptStyles = StyleSheet.create({
  youRow: { alignItems: 'flex-end' },
  you: {
    maxWidth: '88%',
    borderRadius: radius.lg,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  reply: { borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, padding: space[3] },
  replyActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2], marginTop: space[2.5] },
  composer: { flexDirection: 'row', alignItems: 'center', gap: space[2], marginTop: space[4] },
  input: {
    flex: 1,
    minHeight: 44,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: space[3],
    fontFamily: fonts.regular,
    fontSize: type.base,
  },
  prompts: { gap: space[2], alignItems: 'flex-start' },
})
