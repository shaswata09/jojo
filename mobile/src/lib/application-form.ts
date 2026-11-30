/**
 * The application sheet's rules, out where they can be run.
 *
 * `sheets/ApplicationSheet.tsx` imports React Native and nothing in this suite
 * mounts it (D20), so while these lived inside the component no test could
 * execute one. Two changes survived on a green suite: `validate` and the
 * duplicate check could be stepped past — the `return` after `setConfirm` was
 * dropped and a posting already tracked was added a second time without
 * waiting for the person's answer. The web keeps the same rules in
 * `web/src/components/applications/dialog/form-state.ts`, executed by its
 * `form-state.test.ts`; `application-form.test.ts` runs these with its cases.
 *
 * NOT the web's module copied over: the phone's form has no `confirmationRef`
 * or note formatting, says its errors from the `sheets` catalogue, checks no
 * date text (its date field cannot hold any other), and reads the stored
 * deadline off the calendar rather than off `initial`.
 *
 * No React and no React Native in this file, on purpose.
 */

import { i18next } from '@/i18n/i18n'
import type { Application, RoleTag, Source, Stage } from '@jojo/service/core/model'
import type { DuplicateFound } from '@/lib/duplicate-agent'
import { refKey } from '@/lib/ids'
import { isOpenableUrl } from '@/lib/urls'

/**
 * `deadline` is not on `Application` — it is a timeline item, written by the
 * same tool call that saves the record (see `createNow`).
 * `keywords` is not either: it lives in the label store, and travels here for
 * two reasons — so a discarded draft can be handed back intact by the undo in
 * its toast, and so a sheet opened from a posting can arrive with the keywords
 * the model matched already ticked (`matchKeywords`, in agent/read-posting).
 */
export type ApplicationInitial = Partial<Application> & {
  deadline?: string
  keywords?: string[]
  /** The saved posting "From link" kept, filed under the application on create. See web's `form-state.ts`. */
  postingFileId?: string
}

export type FormState = {
  org: string
  role: string
  /** Empty until picked. There is no sensible default — see `validate`. */
  roleTag: RoleTag | ''
  stage: Stage
  /** `Source` is optional on the model, and a segment has no empty state. */
  source: Source | 'none'
  url: string
  /** The posting's own reference, when it states one. See `core/duplicates.ts`. */
  postingId: string
  location: string
  comp: string
  deadline: string
  note: string
}

type FieldKey = 'org' | 'role' | 'roleTag' | 'url'
export type Errors = Partial<Record<FieldKey, string>>

export function formFrom(initial?: ApplicationInitial): FormState {
  return {
    org: initial?.org ?? '',
    role: initial?.role ?? '',
    roleTag: initial?.roleTag ?? '',
    stage: initial?.stage ?? 'draft',
    source: initial?.source ?? 'none',
    url: initial?.url ?? '',
    postingId: initial?.postingId ?? '',
    location: initial?.location ?? '',
    comp: initial?.comp ?? '',
    deadline: initial?.deadline ?? '',
    note: initial?.note ?? '',
  }
}

export function validate(form: FormState): Errors {
  const errors: Errors = {}
  // Read at call time, so the messages are in whatever language is current.
  const t = (key: string) => i18next.t(`sheets:application.errors.${key}`)
  if (!form.org.trim()) errors.org = t('org')
  if (!form.role.trim()) errors.role = t('role')
  if (!form.roleTag) errors.roleTag = t('roleTag')
  if (form.url.trim() && !isOpenableUrl(form.url.trim())) errors.url = t('url')
  return errors
}

/**
 * Whether Save stops before writing anything: a field the form refuses, or a
 * reason the sheet cannot save at all (an edit whose record is gone).
 */
export function saveBlocked(errors: Errors, blocker: string | undefined): boolean {
  return Object.keys(errors).length > 0 || Boolean(blocker)
}

/**
 * The keywords already on this record.
 *
 * Read under both spellings — belt and braces now rather than a necessity. The
 * comment here used to say the label store keyed the seeded applications by
 * bare id while `refKey` spelled the same edge 'app:rice', so both were live at
 * once. Since D14 they are not: `recordKey` in `react/use-keywords` unwraps the
 * wrapper, both spellings land on the same node, and the `Set` below therefore
 * dedupes one answer against itself. Left in place because it costs one graph
 * read and is what makes this safe while `refKey` still has call sites; the
 * wrong half of the old note is what mattered, because the same false premise
 * is what put a keyword-clearing `removeRecord` in the sheet's `onSave`.
 */
export function keywordsOf(
  initial: ApplicationInitial | undefined,
  labelIdsOf: (recordId: string) => string[],
) {
  // A restored draft wins over the store: it is what the user had typed, which
  // by definition has not been committed anywhere yet.
  if (initial?.keywords) return initial.keywords
  const id = initial?.id
  if (!id) return []
  return [...new Set([...labelIdsOf(refKey('app', id)), ...labelIdsOf(id)])]
}

/** Anything typed that closing would take with it. */
export function isDirty(
  form: FormState,
  keywords: readonly string[],
  initial: ApplicationInitial | undefined,
  labelIdsOf: (recordId: string) => string[],
): boolean {
  return (
    JSON.stringify(form) !== JSON.stringify(formFrom(initial)) ||
    [...keywords].sort().join(' ') !== [...keywordsOf(initial, labelIdsOf)].sort().join(' ')
  )
}

/**
 * What an edit sends for the deadline, given the date the calendar holds for
 * the record now (`undefined` when it holds none): `undefined` leaves it alone,
 * `null` takes it off the calendar, a date sets or moves it. The sheet's
 * `deadlineWrite` says why it is compared with the calendar.
 */
export function deadlineAgainst(
  form: Pick<FormState, 'deadline'>,
  existingDate: string | undefined,
): string | null | undefined {
  if (form.deadline === (existingDate ?? '')) return undefined
  return form.deadline === '' ? null : form.deadline
}

/**
 * The check between Save and the write: nothing is written until the person
 * has seen the original.
 *
 * `check` is the duplicate check (`useDuplicateCheck`), handed the abort
 * signal; a check that throws counts as finding nothing. `started` and
 * `settled` are the sheet's own bookkeeping around it (the abort ref and the
 * spinner). A check aborted meanwhile — the sheet was closed — goes nowhere. A
 * duplicate found is handed to `confirm` and NOTHING is created; only a clean
 * check reaches `create`.
 */
export async function checkThenCreate(
  check: (signal: AbortSignal) => Promise<DuplicateFound<Application> | null>,
  {
    started,
    settled,
    confirm,
    create,
  }: {
    started: (stop: AbortController) => void
    settled: () => void
    confirm: (found: DuplicateFound<Application>) => void
    create: () => void
  },
): Promise<void> {
  const stop = new AbortController()
  started(stop)
  let found: DuplicateFound<Application> | null = null
  try {
    found = await check(stop.signal)
  } catch {
    found = null
  }
  settled()
  if (stop.signal.aborted) return
  if (found) {
    confirm(found)
    return
  }
  create()
}
