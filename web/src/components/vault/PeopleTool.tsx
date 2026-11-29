import { useMemo, useState } from 'react'
import { FileSpreadsheet, Mail, Pencil, Phone, Plus, Trash2, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '@/components/common/EmptyState'
import { Field, FormField } from '@/components/common/Field'
import { RichNoteField } from '@/components/common/RichTextEditorField'
import { MenuItem, MenuSection, RowMenu } from '@/components/common/RowMenu'
import { Panel, Row, RowList } from '@/components/common/Panel'
import { ApplicationPicker } from '@/components/vault/ApplicationPicker'
import { RefereePackDialog } from '@/components/vault/RefereePackDialog'
import { VaultSearch, VaultToolbar } from '@/components/vault/VaultToolbar'
import { matchesQuery } from '@/components/vault/search'
import { Button } from '@/components/ui/button'
import { useApplications } from '@jojo/service/react/use-applications'
import { useVault } from '@jojo/service/react/use-vault'
import type { NodeId, Person } from '@jojo/service/core/model'
import { encodeFormat } from '@jojo/service/core/note-format'
import { useGraph } from '@jojo/service/react/kg-context'
import { displayName } from '@jojo/service/core/model'
import { useToast } from '@/lib/toast-context'
import { report } from '@/lib/analytics'
import { announceRefusal } from '@/components/common/write-result'

/**
 * The people a job search is actually made of.
 *
 * WHY THIS EXISTS. Until now there was nowhere to put one. A referee, a search
 * chair, the recruiter who owes you an answer — all of them lived as prose
 * inside a reminder, which is what the seeded data still shows: "Chase the third
 * reference letter for Texas Tech" is a dated task with a person buried in the
 * sentence. Nothing could count outstanding letters, list everyone at one
 * university, or notice that the same referee is late for three jobs.
 *
 * WHY IT IS IN THE VAULT rather than a page of its own. A person is filed under
 * an application through `FILED_UNDER`, exactly as a CV is, and for exactly the
 * same reason the relation is many-to-many: a referee writes for every job you
 * name them on, and filing them under the last one edited would lose them from
 * the other eight. Everything the Vault already does — the filing picker, the
 * keyword chips, the search box, undo, Transfer — arrives with that decision
 * rather than being built again.
 *
 * WHAT IS DELIBERATELY NOT HERE: any notion of an interaction log. "When did I
 * last email Anita" is a real question and it wants dated records, which the
 * timeline already is. A second half-timeline attached to a person would be the
 * kind of thing that looks complete in a demo and disagrees with the calendar
 * by the second week.
 */
export function PeopleTool({ focus }: { focus?: string }) {
  const { t } = useTranslation('vault')
  const { people, addPerson, updatePerson, removePerson } = useVault()
  const { byId } = useApplications()
  const { toast } = useToast()

  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<Person | null>(null)
  /** Whose list is open. Held by id, so the dialog sees the person's latest briefs. */
  const [packingId, setPackingId] = useState<string | null>(null)
  const packing = packingId === null ? undefined : people.find((p) => p.id === packingId)

  const shown = useMemo(
    () => people.filter((p) => matchesQuery(query, p.name, p.role, p.affiliation, p.email, p.note)),
    [people, query],
  )

  /** A person's jobs, grouped by what they are on each. */
  const namedOn = (person: Person) => {
    // Each group is one whole sentence in the catalog, the names its placeholder.
    const groups: { lead: 'recommender' | 'contact' | 'named'; names: string[] }[] = [
      { lead: 'recommender', names: [] },
      { lead: 'contact', names: [] },
      { lead: 'named', names: [] },
    ]
    for (const id of person.applicationIds) {
      const application = byId.get(id)
      if (!application) continue
      const role = person.roles?.[id]
      const group = groups[role === 'recommender' ? 0 : role === 'contact' ? 1 : 2]
      group?.names.push(displayName(application))
    }
    return groups.filter((g) => g.names.length > 0)
  }

  const onDelete = (person: Person) => {
    const removed = removePerson(person.id)
    if (!removed.ok) {
      toast({
        title: t('common.deleteFailed'),
        description: removed.refusal ?? t('snippets.toast.stillThere', { title: person.name }),
        tone: 'danger',
      })
      return
    }
    const { restore } = removed
    toast({
      title: t('people.toast.removed'),
      description: person.name,
      action: { label: t('common.undo'), onClick: restore },
    })
  }

  return (
    <Panel>
      {/* The same toolbar shape as the other four tools — filter, search, add —
          with no filter, because a search has one kind of person in it and a
          chip row over five names would be furniture. */}
      <VaultToolbar
        search={
          <VaultSearch
            label={t('people.searchLabel')}
            placeholder={t('people.searchPlaceholder')}
            value={query}
            onChange={setQuery}
          />
        }
        action={
          <Button
            size="sm"
            onClick={() => {
              setEditing(null)
              setAdding(true)
            }}
          >
            <Plus className="size-3.5" strokeWidth={2} aria-hidden />
            {t('people.add')}
          </Button>
        }
      />

      {adding || editing ? (
        <PersonForm
          // Keyed by its subject: the form seeds its draft once, so moving
          // from one person's Edit to another's (or to Add) must remount it,
          // or Save writes the first person's fields onto the second.
          key={editing ? editing.id : 'new'}
          person={editing}
          onCancel={() => {
            setAdding(false)
            setEditing(null)
          }}
          onSave={(draft) => {
            if (editing) {
              if (announceRefusal(updatePerson(editing.id, draft), toast)) return
            } else {
              addPerson(draft)
              // Only on a new one. An edit is not a filing, and counting it as
              // one would make the vault look busier than it is.
              report('vault_item_added', { kind: 'person' })
            }
            setAdding(false)
            setEditing(null)
            toast({ title: t('people.toast.saved'), description: draft.name })
          }}
        />
      ) : null}

      {shown.length === 0 ? (
        <EmptyState
          icon={UserRound}
          title={people.length === 0 ? t('people.empty.zeroTitle') : t('people.empty.searchTitle')}
          description={
            people.length === 0
              ? t('people.empty.zeroDescription')
              : t('people.empty.searchDescription')
          }
        />
      ) : (
        <RowList>
          {shown.map((p) => (
            <Row key={p.id} className={focus === p.id ? 'arrival-highlight rounded-md' : undefined}>
              <div className="min-w-0 flex-1 basis-64">
                <div className="text-sm text-text-1">{p.name}</div>
                {p.role || p.affiliation ? (
                  <div className="mt-0.5 text-xs text-text-3">
                    {[p.role, p.affiliation].filter(Boolean).join(' · ')}
                  </div>
                ) : null}

                {/* Real links, because the point of keeping an address is to
                    use it — and a mail client is the one place this app can
                    hand someone off to without pretending to send anything. */}
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                  {p.email ? (
                    <a
                      href={`mailto:${p.email}`}
                      className="inline-flex items-center gap-1 font-mono text-text-2 underline-offset-2 hover:text-accent hover:underline"
                    >
                      <Mail className="size-3 shrink-0" strokeWidth={1.8} aria-hidden />
                      {p.email}
                    </a>
                  ) : null}
                  {p.phone ? (
                    <a
                      href={`tel:${p.phone.replace(/\s+/g, '')}`}
                      className="inline-flex items-center gap-1 font-mono text-text-2 underline-offset-2 hover:text-accent hover:underline"
                    >
                      <Phone className="size-3 shrink-0" strokeWidth={1.8} aria-hidden />
                      {p.phone}
                    </a>
                  ) : null}
                </div>

                {p.note ? <div className="mt-1 text-xs text-text-2">{p.note}</div> : null}

                {/* Named on, not filed under — the wording matters because it is
                    what a reader checks against their own memory. Split by what
                    they are on each job (`ContactRole`), set from the job's own
                    People panel; a filing with no role stays "Named on". */}
                {p.applicationIds.length > 0 ? (
                  <div className="mt-1 text-xs text-text-3">
                    {namedOn(p)
                      .map(({ lead, names }) =>
                        t(`people.namedOn.${lead}`, { names: names.join(', ') }),
                      )
                      .join(' · ')}
                  </div>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {/* On the row, not only in the menu: sending a referee their list
                    is the reason most people are in here at all. Only for
                    someone named on at least one job — for anyone else the list
                    would be empty. */}
                {p.applicationIds.length > 0 ? (
                  <Button variant="ghost" size="sm" onClick={() => setPackingId(p.id)}>
                    <FileSpreadsheet className="size-3.5" strokeWidth={1.8} aria-hidden />
                    {t('people.applicationsList')}
                  </Button>
                ) : null}
                <RowMenu name={p.name}>
                  {p.applicationIds.length > 0 ? (
                    <MenuItem icon={FileSpreadsheet} onSelect={() => setPackingId(p.id)}>
                      {t('people.applicationsList')}
                    </MenuItem>
                  ) : null}
                  <MenuItem
                    icon={Pencil}
                    onSelect={() => {
                      setAdding(false)
                      setEditing(p)
                    }}
                  >
                    {t('common.edit')}
                  </MenuItem>
                  <MenuSection>
                    <MenuItem icon={Trash2} danger onSelect={() => onDelete(p)}>
                      {t('common.delete')}
                    </MenuItem>
                  </MenuSection>
                </RowMenu>
              </div>
            </Row>
          ))}
        </RowList>
      )}

      {packing ? (
        <RefereePackDialog
          person={packing}
          open
          onOpenChange={(open) => {
            if (!open) setPackingId(null)
          }}
        />
      ) : null}
    </Panel>
  )
}

/**
 * `format` is the note's formatting, ENCODED (`encodeFormat`) — the name the
 * snippet draft uses for the same thing — carried beside the text so a bold
 * word saves in the same write as the rest of the person (Q268).
 */
type Draft = Omit<Person, 'id'> & { format?: string }

/**
 * One form for adding and for editing, because they ask the same questions.
 *
 * Only the name is required. The first thing anyone records about a referee is
 * that they exist and have not sent the letter, and a form that demanded an
 * email before it would keep a name is a form people work around by typing the
 * name into a note — which is the state this whole tool replaces.
 */
function PersonForm({
  person,
  onSave,
  onCancel,
}: {
  person: Person | null
  onSave: (draft: Draft) => void
  onCancel: () => void
}) {
  const { t } = useTranslation('vault')
  const [draft, setDraft] = useState<Draft>({
    name: person?.name ?? '',
    role: person?.role ?? '',
    affiliation: person?.affiliation ?? '',
    email: person?.email ?? '',
    phone: person?.phone ?? '',
    note: person?.note ?? '',
    applicationIds: person?.applicationIds ?? [],
  })
  /*
   * Read off the node, as the application's note panel reads its own; a person
   * saved before notes could be formatted, and a new one, start plain.
   */
  const graph = useGraph()
  const [format, setFormat] = useState(() =>
    person ? (encodeFormat(graph.node(person.id as NodeId, 'person')?.props.noteFormat) ?? '') : '',
  )
  const [submitted, setSubmitted] = useState(false)

  const set = (key: keyof Draft) => (event: { target: { value: string } }) => {
    setDraft((prev) => ({ ...prev, [key]: event.target.value }))
  }

  const named = draft.name.trim().length > 0

  return (
    <form
      noValidate
      className="mb-3.5 rounded-lg border border-hairline p-3"
      onSubmit={(event) => {
        event.preventDefault()
        setSubmitted(true)
        if (!named) return
        onSave({ ...draft, name: draft.name.trim(), format })
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={t('people.form.name')}
          required
          autoFocus
          value={draft.name}
          error={submitted && !named ? t('people.form.nameError') : undefined}
          announce
          placeholder={t('people.form.namePlaceholder')}
          onChange={set('name')}
        />
        <Field
          label={t('people.form.role')}
          value={draft.role ?? ''}
          placeholder={t('people.form.rolePlaceholder')}
          onChange={set('role')}
        />
        <Field
          label={t('people.form.affiliation')}
          value={draft.affiliation ?? ''}
          placeholder={t('people.form.affiliationPlaceholder')}
          hint={t('people.form.affiliationHint')}
          onChange={set('affiliation')}
        />
        <Field
          label={t('people.form.email')}
          type="email"
          mono
          value={draft.email ?? ''}
          placeholder="n.okafor@example.edu"
          onChange={set('email')}
        />
        <Field
          label={t('people.form.phone')}
          mono
          value={draft.phone ?? ''}
          placeholder="+1 555 0134"
          onChange={set('phone')}
        />
        <FormField label={t('people.form.namedOn')} hint={t('people.form.namedOnHint')}>
          <ApplicationPicker
            values={draft.applicationIds}
            what="person"
            onChange={(ids) => setDraft((prev) => ({ ...prev, applicationIds: ids }))}
          />
        </FormField>
        {/* The rich text editor, as on an application's note (Q268). */}
        <RichNoteField
          label={t('links.fields.note')}
          className="sm:col-span-2"
          text={draft.note ?? ''}
          format={format}
          placeholder={t('people.form.notePlaceholder')}
          onChange={(text, next) => {
            setDraft((prev) => ({ ...prev, note: text }))
            setFormat(next)
          }}
        />
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="submit" size="sm">
          {person ? t('people.form.save') : t('people.add')}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  )
}
