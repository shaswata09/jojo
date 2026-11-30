import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, StyleSheet, View } from 'react-native'
import Clipboard from '@react-native-clipboard/clipboard'
import { keepLocalCopy, pick, types } from '@react-native-documents/picker'
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import ReactNativeBlobUtil from 'react-native-blob-util'
import { bucket } from '@jojo/service/core/analytics'
import type { RestorePlan } from '@jojo/service/core/backup'
import { useGraph, useKg } from '@jojo/service/react/kg-context'
import { settingsStyles } from '@/components/settings/settings-styles'
import { Button } from '@/components/ui/Button'
import { ConfirmSheet } from '@/components/ui/ConfirmSheet'
import { SettingRow } from '@/components/ui/Field'
import { FocusTarget } from '@/components/ui/FocusTarget'
import { Segment } from '@/components/ui/Segment'
import { Divider, Panel, PanelTitle } from '@/components/ui/Surface'
import { Txt } from '@/components/ui/Text'
import { useDomain } from '@/i18n/domain'
import { report } from '@/lib/analytics'
import { copyExport } from '@/lib/clipboard-export'
import { forgetDocuments } from '@/lib/documents'
import {
  confirmOfferedImport,
  importOutcomeToast,
  offerPlannedImport,
  pathOfUri,
  pickFailure,
  planImport,
  planImportBase64,
  type ImportDoors,
  type ImportPlan,
} from '@/lib/import-backup'
import { buildPhoneBackup } from '@/lib/phone-backup'
import { applyPlan } from '@/lib/restore-received'
import { useStoreAdmin, useVault } from '@/lib/store-context'
import { useToast } from '@/lib/toast-context'
import type { RootStackParamList } from '@/navigation/types'
import { useColors } from '@/theme/theme-context'
import { space } from '@/theme/tokens'

// The option table below is values only; its labels are catalog keys
// under `settings.*`, translated where the segment is drawn.
const DATA_SETS = ['demo', 'empty'] as const

/** Which destructive data action is waiting on a confirmation. */
type PendingData = 'demo' | 'empty' | 'reset'

/**
 * The data panel on Settings: export, import, which records are loaded, and
 * reset — with the state behind them (which destructive action is waiting, the
 * backup being offered, a restore in flight) and the two confirmations only
 * this panel raises.
 *
 * Lifted out of `SettingsScreen` with that state (review mob-5), where it
 * shared one component with the model connection and the document reader.
 *
 * The confirmations are drawn inside the panel, as `KeywordManager` draws its
 * own: a sheet is a `Modal` and takes no room, and inside the panel it is not
 * a child of the screen's `Columns`, which deals its children into two columns
 * by position on a tablet — the reason the screen used to keep them outside.
 */
export function DataPanel() {
  const { t } = useTranslation('screens')
  const domain = useDomain()
  const dataSets = DATA_SETS.map((value) => ({ value, label: t(`settings.dataSets.${value}`) }))
  const c = useColors()
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>()
  const { exportJSON, reset, clearAll, isEmpty } = useStoreAdmin()
  // The rows an export has to carry, and the clock it stamps. `now()` rather
  // than `new Date()` for the reason `kg-context` gives: one clock, injected,
  // so nothing in this tree disagrees about when something happened.
  const graph = useGraph()
  const { now, repo } = useKg()
  // Only for the paths below: the copies behind the file rows have to be named
  // before the rows go, and the rows are the only record of where they are.
  const { files } = useVault()
  const { toast } = useToast()

  // All three start off. They were on by default in a panel whose own copy says
  // nothing is connected — and in an app whose promise is that your data stays
  // on your device, a switch that claims to be writing files somewhere is the
  // single most consequential thing a person could be wrong about.
  const [pending, setPending] = useState<PendingData | null>(null)

  const dataSet = isEmpty ? 'empty' : 'demo'

  // Not async any more: `setString` is synchronous where `setStringAsync` was
  // not, and this is only ever an onPress. Keeping the keyword would have left
  // a promise nobody awaits and a signature that claims work it no longer does.
  const onExport = () => {
    // There is no downloads folder to write to on a phone, and no file picker
    // wired up. The clipboard is the honest export here: it is the one channel
    // that reaches another app without this build claiming a filesystem it has
    // not asked for.
    //
    // Through `copyExport` rather than straight at `setString`, because the
    // clipboard drops an oversized payload WITHOUT telling anybody — Android's
    // module swallows the `TransactionTooLargeException` — and this used to
    // raise "Copied to the clipboard" either way. See `lib/clipboard-export.ts`
    // for the buffer, the measure and why refusing is the safe direction.
    //
    // WHAT IS COPIED IS A BACKUP, not the projections on their own. It used to
    // be `exportJSON()`, and that string is a file this app REFUSES: run it
    // through `core/backup.ts`'s `readBackup` — the same reader the Transfer
    // screen puts every arriving file through — and it comes back
    // `backup/not-a-backup`, "this is an older export that holds only the
    // readable summary, not the data needed to restore". So the phone's one
    // outbound route wrote something only the phone's own eyes could use, on
    // the screen whose Clear-every-record confirmation tells people to export
    // first. Driven end to end after the change: `readBackup` accepts this
    // envelope and `repo/restore.ts` puts the records back.
    //
    // Built in `lib/phone-backup.ts` rather than here, and the move is the
    // regression test: this is a component, D20 bans mounting one, so while the
    // envelope was assembled inside this `onPress` nothing in the repo could
    // ask `readBackup` whether it accepted the result — which for two releases
    // it did not. `phone-backup.test.ts` asserts that round trip now, and keeps
    // the old projections-only payload beside it as the case that must stay
    // refused.
    const backup = buildPhoneBackup({
      exportedAt: now(),
      nodes: graph.nodes(),
      edges: graph.edges(),
      // Parsed back out of `exportJSON()` rather than rebuilt: that function is
      // the one spelling of what the readable half contains, and a second
      // projection list in this file is exactly the drift that put a wrong
      // sentence about keywords under this button.
      readable: JSON.parse(exportJSON()) as unknown,
    })
    const said = copyExport(backup, (text) => Clipboard.setString(text), Platform.OS === 'android')
    toast(said)
    // The web's event, from the phone: counted only when the copy landed.
    if (said.tone !== 'danger') {
      void report('backup_used', { direction: 'export', records: bucket(graph.nodes().length) })
    }
  }

  /*
   * IMPORT — a backup file, or the phone's own export pasted back.
   *
   * The button was disabled with a sentence saying the picker was not wired,
   * and Export's clipboard backup had no way back in at all. Both now end at
   * the transfer receive's own question, "Replace everything on this phone?",
   * and at the same `applyPlan` — with `handover: false`, because a file the
   * person kept is not a device holding a copy.
   *
   * What is said to the person is decided in `lib/import-backup.ts`, where it
   * can be tested; these handlers only move bytes between the picker, the disk
   * and those functions.
   */
  const [importing, setImporting] = useState<RestorePlan | null>(null)
  const [restoring, setRestoring] = useState(false)

  const refuseImport = (description: string) =>
    toast({ title: t('settings.import.refused'), description, tone: 'danger' })

  /*
   * The panel's three doors, and nothing about which one a plan goes through:
   * `lib/import-backup.ts` decides that, where a test runs it. A plan that has
   * only been read is asked about; `apply` is reached from the sheet's confirm
   * button and nowhere else.
   */
  const importDoors = (): ImportDoors => ({
    refuse: refuseImport,
    ask: setImporting,
    apply: applyImport,
  })

  const offerImport = (planned: ImportPlan) => offerPlannedImport(planned, importDoors())

  const onImportFile = async () => {
    try {
      // All files as well: some Android file managers report a .json as
      // octet-stream, which would grey it out. The reader refuses what is not
      // a backup, with a sentence, so offering everything costs nothing.
      const [picked] = await pick({ type: [types.json, types.plainText, types.allFiles] })
      // A copy first, as `pickDocuments` does: on Android the picker hands back
      // a `content://` uri whose read grant belongs to the activity, and
      // `keepLocalCopy` is the module's own way to turn it into a path.
      const [copy] = await keepLocalCopy({
        files: [{ uri: picked.uri, fileName: picked.name ?? 'backup.json' }],
        destination: 'cachesDirectory',
      })
      if (copy.status !== 'success') {
        refuseImport(t('settings.import.fileFailed', { reason: copy.copyError }))
        return
      }
      const path = pathOfUri(copy.localUri)
      try {
        offerImport(planImportBase64(await ReactNativeBlobUtil.fs.readFile(path, 'base64')))
      } finally {
        // The plan holds what it needs; the cached copy of a whole backup does
        // not get to outlive the question.
        void ReactNativeBlobUtil.fs.unlink(path).catch(() => undefined)
      }
    } catch (error) {
      const reason = pickFailure(error)
      if (reason !== null) refuseImport(reason)
    }
  }

  const onPasteBackup = async () => {
    try {
      offerImport(planImport(await Clipboard.getString(), 'clipboard'))
    } catch (error) {
      refuseImport(
        t('settings.import.clipboardFailed', {
          reason: error instanceof Error ? error.message : String(error),
        }),
      )
    }
  }

  /*
   * Called from `ConfirmSheet`'s confirm button, which runs `onClose()` first —
   * so the plan comes in as an argument from the render that showed the sheet,
   * not from state `onClose` has just cleared. `onClose` only clears; it never
   * declines anything destructive (see `lib/receive-decision.ts` for the panel
   * where it did).
   */
  const applyImport = (plan: RestorePlan) => {
    setRestoring(true)
    applyPlan(repo, plan, now(), { handover: false })
      .then((done) => {
        toast(importOutcomeToast(done))
        // A transfer is counted once, by the computer; a backup brought in by
        // hand is this phone's own event.
        if (done.ok)
          void report('backup_used', { direction: 'restore', records: bucket(done.nodes) })
      })
      .catch((error: unknown) =>
        toast({
          title: t('settings.import.unfinished'),
          description: error instanceof Error ? error.message : String(error),
          tone: 'danger',
        }),
      )
      .finally(() => setRestoring(false))
  }

  /**
   * Wiping the store, and the bytes the store was pointing at.
   *
   * THE DOCUMENTS ARE THE PART THAT WAS MISSING. A file row can hold a real
   * document copied into this app's sandbox, and the graph only ever holds its
   * path (D27). Emptying the graph therefore took the rows and left every copy
   * on the device — reclaimable by uninstalling the app and by nothing else —
   * while the confirmation the user had just read said the vault was going.
   * That is the shape of defect this codebase treats as worst: not a crash, a
   * sentence on screen that is not true.
   *
   * All three actions below take every record with them and none of them has an
   * Undo, which is the condition that makes deleting bytes safe here and unsafe
   * on a single row — see `onDelete` in `screens/vault/FilesTool.tsx`.
   *
   * Read BEFORE the store call, because `files` is the projection this render
   * closed over: after `clearAll()` it is still the old array, but relying on
   * that would be relying on a render boundary rather than on a local. Not
   * awaited, because the unlinks are best-effort and the store is already
   * empty on screen — see `forgetDocuments`, which never rejects.
   */
  const applyPending = () => {
    const attached = files.map((f) => f.uri)

    if (pending === 'empty') {
      clearAll()
      void forgetDocuments(attached)
      toast({
        title: t('settings.data.cleared'),
        description: t('settings.data.clearedDescription'),
        tone: 'danger',
      })
      return
    }
    reset()
    void forgetDocuments(attached)
    toast({
      title: pending === 'reset' ? t('settings.data.resetDone') : t('settings.data.loaded'),
      description: t('settings.data.loadedDescription'),
    })
  }

  const pendingCopy: Record<PendingData, { title: string; description: string; confirm: string }> =
    {
      empty: {
        title: t('settings.confirm.empty.title'),
        description: t('settings.confirm.empty.description'),
        confirm: t('settings.confirm.empty.confirm'),
      },
      demo: {
        title: t('settings.confirm.demo.title'),
        description: t('settings.confirm.demo.description'),
        confirm: t('settings.confirm.demo.confirm'),
      },
      reset: {
        title: t('settings.confirm.reset.title'),
        description: t('settings.confirm.reset.description'),
        confirm: t('settings.confirm.reset.confirm'),
      },
    }

  return (
    <Panel focusId="settings.data">
      <PanelTitle>{t('settings.data.title')}</PanelTitle>
      <FocusTarget id="settings.data.backup" style={styles.dataRow}>
        <Button
          label={t('settings.data.export')}
          icon="upload"
          variant="outline"
          onPress={onExport}
        />
        {/* Was disabled behind three successive blockers; the last said the
            picker was not wired, and it is now. A .json or .txt backup from
            wherever the person keeps it, or Export's own clipboard backup
            pasted back — both through the same plan, question and restore
            as a transfer. Disabled only while a restore is writing. */}
        <Button
          label={t('settings.data.import')}
          icon="download"
          variant="outline"
          disabled={restoring}
          onPress={() => void onImportFile()}
        />
        <Button
          label={t('settings.data.paste')}
          icon="clipboard"
          variant="outline"
          disabled={restoring}
          onPress={() => void onPasteBackup()}
        />
      </FocusTarget>
      {/* This paragraph said keywords "live in their own store and are not in
          it yet". They have not lived in their own store since D14 — a
          keyword is a node and tagging is a TAGS edge — and `exportJSON` in
          `@jojo/service/react/use-admin` has carried both `keywords` and
          `keywordsByRecord` ever since. The sentence told people their
          backup was lossier than it is, on the screen whose whole job is
          saying what is in the file, and it is the same claim the service
          layer's own comment records as having stopped being true. */}
      {/* And the second sentence now says what the file is FOR. It used to
          end "It is the whole store", which was true of what a person could
          read in it and false of what the app could do with it: the reader
          on the Transfer screen refused this export as "not a backup". The
          copy is worth as much as the format here — somebody clearing every
          record is told to export first, and they are entitled to know that
          the attached documents themselves stay on the phone. */}
      <Txt size="xs" tone="muted" style={{ marginTop: space[2] }}>
        {t('settings.data.exportNote')}
      </Txt>

      <View style={{ marginTop: space[3] }}>
        <SettingRow
          focusId="settings.data.records"
          label={t('settings.data.records')}
          description={isEmpty ? t('settings.data.recordsEmpty') : t('settings.data.recordsDemo')}
          control={null}
        />
        <Segment
          label={t('settings.data.records')}
          options={dataSets}
          value={dataSet}
          // The segment reflects the store rather than a local flag, so it
          // does not flip until the confirmation behind it has been taken.
          onChange={(next) => setPending(next === 'empty' ? 'empty' : 'demo')}
        />

        <Divider style={{ marginVertical: space[3] }} />

        <SettingRow
          focusId="settings.data.move"
          label={t('settings.data.move')}
          description={t('settings.data.moveDescription')}
          onPress={() => navigation.navigate('Transfer')}
        />
        <SettingRow
          focusId="settings.data.reset"
          label={t('settings.data.reset')}
          description={t('settings.data.resetDescription')}
          stacked={isEmpty}
          control={
            <Button
              label={t('settings.data.resetButton')}
              icon="rotate-ccw"
              variant="outline"
              blocker={isEmpty ? t('settings.data.resetBlocker') : undefined}
              onPress={() => setPending('reset')}
            />
          }
        />
      </View>

      <View
        style={[
          settingsStyles.warning,
          { backgroundColor: c.warningSoft, borderColor: c.warningBorder },
        ]}
      >
        <Txt size="sm" tone="warning">
          {t('settings.data.warning')}
        </Txt>
      </View>

      <ConfirmSheet
        open={pending !== null}
        onClose={() => setPending(null)}
        title={pending ? pendingCopy[pending].title : t('settings.confirm.fallbackTitle')}
        description={pending ? pendingCopy[pending].description : ''}
        confirmLabel={pending ? pendingCopy[pending].confirm : t('settings.confirm.continue')}
        tone="danger"
        onConfirm={applyPending}
      />

      {/* The transfer receive's own gate, word for word: what is arriving and
          what it replaces. */}
      <ConfirmSheet
        open={importing !== null}
        onClose={() => setImporting(null)}
        title={t('settings.import.replaceTitle')}
        description={
          importing === null
            ? ''
            : t('settings.import.replaceDescription', {
                described: domain.backup(importing),
                replaces: domain.replaces(importing, 'phone'),
              })
        }
        confirmLabel={t('settings.import.replace')}
        tone="danger"
        onConfirm={() => confirmOfferedImport(importing, importDoors())}
      />
    </Panel>
  )
}

const styles = StyleSheet.create({
  dataRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
})
