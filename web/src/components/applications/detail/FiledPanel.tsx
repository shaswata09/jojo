import { useState } from 'react'
import { Link } from 'react-router'
import { Archive, Eye, FileText, Link2, MessageSquare, Scissors } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/common/EmptyState'
import { Panel, PanelTitle } from '@/components/common/Panel'
import { Button } from '@/components/ui/button'
import { FilePreviewDialog } from '@/components/vault/FilePreviewDialog'
import type { VaultFile } from '@jojo/service/core/model'
import { useVault } from '@jojo/service/react/use-vault'
import { useThreads } from '@jojo/service/react/use-threads'
import { assistantPath, vaultPath } from '@/lib/links'

/**
 * Everything filed under this application.
 *
 * The three vault collections have carried an `applicationId` since the graph
 * landed, and the delete confirmation on this very page counted them — "4 files
 * will be kept but unlinked" — so the page knew what was attached and showed
 * none of it. Filing a document under a job and then finding no trace of it on
 * the job is the shape of bug that makes people stop filing.
 *
 * The field it filters on is a LIST now — `FILED_UNDER` is
 * `fromCardinality: 'many'` — so one CV appears on every application it was
 * sent to rather than on whichever one displaced the others. Nothing here
 * changed for it: the filter lives in `forApplication`, which is the point of
 * having the selector.
 *
 * Three sections rather than one merged list: a link opens a URL, a file opens a
 * document and a snippet is text to copy, so they are different rows with
 * different destinations. Merging them would mean re-splitting them to render.
 *
 * Every row lands on the record in its own tool, with `focus` set so the Vault
 * scrolls to it and highlights it. That is the same arrival the calendar and the
 * reminders list already use, so the highlight means one thing everywhere.
 *
 * A file also gets Preview, and that is the difference between reading a record
 * and leaving it. Going to the Vault is the right answer for renaming a
 * document, filing it elsewhere or deleting it — and the wrong one for "what
 * did I actually send them", which was the only question this panel could not
 * answer without unloading the record the person was reading. Preview opens the
 * Vault's own viewer over the record instead; the name beside it still goes to
 * the Vault, so nothing that used to be one click away is now two.
 */

const SECTIONS = [
  { key: 'files', tool: 'files', label: 'filed.files', icon: FileText },
  { key: 'links', tool: 'links', label: 'filed.links', icon: Link2 },
  { key: 'snippets', tool: 'snippets', label: 'filed.snippets', icon: Scissors },
  // People used to be listed here too, read-only, because they arrive on the
  // same `FILED_UNDER` edge a CV does. They have their own panel now
  // (`PeoplePanel`), because a person on a job has a ROLE there and can be
  // added from the job itself — neither of which a list of names could offer.
] as const satisfies readonly {
  key: 'files' | 'links' | 'snippets'
  tool: 'files' | 'links' | 'snippets'
  label: string
  icon: LucideIcon
}[]

export function FiledPanel({ applicationId }: { applicationId: string }) {
  const { t } = useTranslation('applications')
  const { forApplication } = useVault()
  const { threads } = useThreads()
  const filed = forApplication(applicationId)

  /**
   * Conversations filed here, listed beside the documents.
   *
   * They arrive on the same `FILED_UNDER` edge a document does, which is why
   * they belong on this panel rather than on one of their own: a person who
   * filed a conversation under the Rice job meant "this is about Rice", and a
   * panel headed "everything filed here" that quietly left one kind out would
   * make the filing look like it had not worked.
   */
  const conversations = threads.filter((thread) => thread.applicationId === applicationId)

  /**
   * The document being previewed, or `null`.
   *
   * One piece of state for the whole panel rather than one per row: only one
   * document can be on screen at a time, and a flag per row would let two
   * dialogs open at once the moment a second Preview was pressed while the
   * first was still animating out.
   */
  const [preview, setPreview] = useState<VaultFile | null>(null)

  const total =
    filed.files.length + filed.links.length + filed.snippets.length + conversations.length

  return (
    <Panel>
      <PanelTitle hint={total > 0 ? t('filed.hint', { count: total }) : undefined}>
        {t('filed.title')}
      </PanelTitle>

      {total === 0 ? (
        <EmptyState
          icon={Archive}
          title={t('filed.emptyTitle')}
          description={t('filed.emptyBody')}
        />
      ) : (
        <div className="space-y-4">
          {conversations.length > 0 ? (
            <li>
              <h3 className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-text-3">
                <MessageSquare className="size-3.5" strokeWidth={1.8} aria-hidden />
                {t('filed.conversations')}
              </h3>
              <ul className="space-y-1">
                {conversations.map((thread) => (
                  <li key={thread.id}>
                    <Link
                      to={assistantPath({ thread: thread.id })}
                      className="pressable block truncate rounded-md border border-hairline bg-well px-2.5 py-1.5 text-sm text-text-1 transition-colors hover:border-hairline-strong"
                    >
                      {thread.title}
                      <span className="ms-2 text-xs text-text-3 [unicode-bidi:isolate]">
                        {t('filed.asked', {
                          count: thread.entries.filter((e) => e.kind === 'you').length,
                        })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </li>
          ) : null}

          {SECTIONS.map((section) => {
            const rows = filed[section.key]
            if (rows.length === 0) return null
            return (
              <section key={section.key}>
                <h3 className="mb-1.5 flex items-center gap-1.5 text-xs text-text-3">
                  <section.icon aria-hidden strokeWidth={1.8} className="size-3.5" />
                  {t(section.label)}
                  <span className="tabular">{rows.length}</span>
                </h3>
                <ul className="space-y-0.5">
                  {rows.map((row) => (
                    // The row is the flex container now, with the link inside
                    // it, because Preview is a BUTTON and a button nested in an
                    // anchor is neither valid markup nor reliably clickable.
                    <li
                      key={row.id}
                      className="flex items-baseline gap-1 rounded-sm px-1 transition-colors hover:bg-row-hover"
                    >
                      <Link
                        to={vaultPath({ tool: section.tool, focus: row.id })}
                        className="flex min-w-0 flex-1 items-baseline gap-2 py-1"
                      >
                        <span
                          className={`min-w-0 flex-1 truncate text-sm text-text-1 ${
                            section.key === 'files' ? 'font-mono' : ''
                          }`}
                        >
                          {'name' in row ? row.name : row.title}
                        </span>
                        {/* The one word that says which of its own list it is
                            in — a bucket, a category, a tag. Not the same field
                            on the three shapes, which is why it is read here
                            rather than declared in SECTIONS. */}
                        <span className="shrink-0 text-xs text-text-3">
                          {'bucket' in row
                            ? row.bucket
                            : 'category' in row
                              ? row.category
                              : row.tag}
                        </span>
                      </Link>
                      {/* `'bucket' in row` is both the question and the answer:
                          only a file has one, so it says this row is a file and
                          it is what narrows the type to hand to the viewer.
                          `section.key === 'files'` reads better and narrows
                          nothing — `rows` is a union of three arrays, and the
                          section it came from is not a fact TypeScript can
                          carry into the row.

                          Offered on every file, including the kinds that cannot
                          be drawn. The viewer is the one place that knows what
                          it can render and says so in the right words for each
                          case — a .docx, a page captured on another device, a
                          demo row with no bytes — and second-guessing it here
                          would mean keeping a copy of that list in step. */}
                      {'bucket' in row ? (
                        <Button
                          variant="ghost"
                          size="xs"
                          className="shrink-0 self-center text-text-3"
                          // Named with the document, because a panel with three
                          // files otherwise offers three buttons all called
                          // "Preview". It opens with the visible word, so the
                          // spoken name still contains the one on screen.
                          aria-label={t('filed.previewName', { name: row.name })}
                          title={t('filed.previewName', { name: row.name })}
                          onClick={() => setPreview(row)}
                        >
                          <Eye aria-hidden strokeWidth={1.9} />
                          {t('common.preview')}
                        </Button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            )
          })}
        </div>
      )}

      {/* Mounted only when this record has documents, because the viewer's hook
          opens the blob store: a record with nothing filed under it should not
          pay for a preview it cannot offer. */}
      {filed.files.length > 0 ? (
        <FilePreviewDialog file={preview} onClose={() => setPreview(null)} />
      ) : null}
    </Panel>
  )
}
