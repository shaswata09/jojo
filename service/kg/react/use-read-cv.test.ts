/**
 * One assertion, and it is the COMPILER that makes it.
 *
 * `useReadCv` is a hook and nothing in this package renders (D20), so the thing
 * that went wrong here cannot be caught by running it: the reader was already
 * putting `linking` into its successful result, and the result type did not say
 * so. Every consumer that tried to read the field got TS2339 and the only way
 * past that is an assertion, which is how a reported number becomes an
 * unreported one.
 *
 * `tsconfig.react.json` includes `kg/react`, `.test.ts` files and all, so this
 * file is compiled by `tsc -b` under the same flags as the source it is about.
 * Delete the `linking` declaration from `CvOutcome` and the build fails here —
 * on the literal below, which cannot carry an undeclared field, and on the read
 * beneath it. That is the regression test; the `expect` is only what gives
 * vitest something to run.
 */

import { describe, expect, it, vi } from 'vitest'
import type { Cancellation } from '../agent/loop'
import type { ModelSettings } from '../core/provider'
import type { Turn } from '../core/model-server-turn'
import { readCvWith } from './use-read-cv'
import type { AgentTurnFn, CvOutcome } from './use-read-cv'

it('declares `linking` on the success arm, so a caller can read what the pass cost', () => {
  const outcome: CvOutcome = {
    ok: true,
    background: [],
    relations: [],
    skipped: [],
    // Nine batches asked, one of them lost — the case the field exists for. A
    // caller seeing this says the graph is thin, not that it is complete.
    linking: { relations: [], asked: 9, failed: 1 },
  }

  expect(outcome.ok && outcome.linking?.failed).toBe(1)
})

it('leaves `linking` off entirely when no pass ran, rather than carrying undefined', () => {
  // `exactOptionalPropertyTypes`: an absent key and a present-and-undefined one
  // are different values below the seam, and a structured clone keeps the
  // second. The reader spreads conditionally for that reason, so the type has to
  // permit the key being missing rather than requiring `linking: undefined`.
  const outcome: CvOutcome = { ok: true, background: [], relations: [], skipped: [] }

  expect('linking' in outcome).toBe(false)
})

/*
 * The reader itself, where it goes wrong.
 *
 * `readCvWith` is a plain function over an injected model turn and document
 * reader, so every way a read can fail is a script: a document that will not
 * open, one that is a picture, a pass that times out, a reply that is not JSON,
 * a person who presses Stop. Each has its own sentence or its own silence, and
 * the rule under all of them is that a failed pass costs that pass — never the
 * sections that were read.
 */
describe('reading a document that does not go to plan', () => {
  const MODEL: ModelSettings = {
    provider: 'ollama',
    endpoint: 'http://model.test',
    model: 'gemma3',
  }

  const said = (text: string | null): Turn => ({
    ok: true,
    text,
    toolCalls: [],
    finishReason: 'stop',
  })

  const entries = (...titles: string[]): Turn =>
    said(JSON.stringify({ background: titles.map((title) => ({ kind: 'employment', title })) }))

  /**
   * A model that gives these replies in order, then finds nothing more.
   *
   * The reply after the script runs out is an empty object: no entries for the
   * second look and no relations for the linking pass, which is the commonest
   * honest answer to both.
   */
  function scripted(...replies: Turn[]) {
    const queue = [...replies]
    return vi.fn<AgentTurnFn<Cancellation>>(async () => queue.shift() ?? said('{}'))
  }

  /** A section too long to share a pass with another, so each is its own call. */
  const section = (heading: string) =>
    `## ${heading}\n${`- ${heading}: taught, wrote, built and reviewed, every year.\n`.repeat(260)}`

  const TWO_SECTIONS = [section('Education'), section('Experience')].join('\n')

  /** Long enough to read, short enough to be one pass. */
  const SHORT_CV = [
    '## Experience',
    '- Research scientist, Acme Labs, 2021–2024: built retrieval systems for scientific text.',
    '- Lecturer, University of Illinois, 2019–2021: taught statistics to first-year students.',
  ].join('\n')

  const reading = (markdown: string, turn: AgentTurnFn<Cancellation>) =>
    readCvWith({ turn, readDocument: async () => ({ ok: true, markdown }) })

  const options = { fileId: 'file:cv', name: 'CV.pdf', settings: MODEL }

  it('gives the reader’s own reason when the document cannot be opened, and asks the model nothing', async () => {
    const turn = scripted()
    const read = readCvWith({
      turn,
      readDocument: async () => ({ ok: false, reason: 'The document reader is not running.' }),
    })

    expect(await read(options)).toEqual({
      ok: false,
      reason: 'The document reader is not running.',
    })
    expect(turn).not.toHaveBeenCalled()
  })

  it('refuses a document with almost no text as a scan, before paying for a model call', async () => {
    const turn = scripted(entries('Research scientist'))
    // Padded with blank lines: what counts is the text, not the file's length.
    const scanned = `\n\n${'x'.repeat(50)}\n${' '.repeat(400)}\n`

    const outcome = await reading(scanned, turn)(options)

    expect(outcome.ok).toBe(false)
    if (outcome.ok) return
    expect(outcome.reason).toContain('CV.pdf came back with almost no text')
    expect(outcome.reason).toContain('scanned rather than typed')
    expect(turn).not.toHaveBeenCalled()
  })

  it('draws the too-short line at 120 characters of text', async () => {
    const under = scripted(entries('Research scientist'))
    expect((await reading('x'.repeat(119), under)(options)).ok).toBe(false)
    expect(under).not.toHaveBeenCalled()

    // A one-page CV of somebody early in their career is genuinely short.
    const at = scripted(entries('Research scientist'))
    expect((await reading('x'.repeat(120), at)(options)).ok).toBe(true)
    expect(at).toHaveBeenCalledTimes(1)
  })

  it('reads a short document in one pass and does not ask again when that pass was clean', async () => {
    const turn = scripted(entries('Research scientist'))
    const steps: string[] = []

    const outcome = await reading(SHORT_CV, turn)({ ...options, onStep: (s) => steps.push(s) })

    expect(outcome).toEqual({
      ok: true,
      background: [{ kind: 'employment', title: 'Research scientist' }],
      relations: [],
      skipped: [],
    })
    // Checking a single clean answer against the text it just read is the
    // round trip that earns least.
    expect(turn).toHaveBeenCalledTimes(1)
    expect(steps).toEqual(['Opening the document', 'Reading your CV'])
  })

  it('keeps the sections that were read when one pass fails, and says which was lost', async () => {
    const turn = scripted(entries('PhD, Computer Science'), {
      ok: false,
      kind: 'unreachable',
      reason: 'The model took too long to answer.',
    })
    const steps: string[] = []

    const outcome = await reading(TWO_SECTIONS, turn)({ ...options, onStep: (s) => steps.push(s) })

    expect(outcome).toEqual({
      ok: true,
      background: [{ kind: 'employment', title: 'PhD, Computer Science' }],
      relations: [],
      skipped: ['Experience: The model took too long to answer.'],
    })
    // Both sections asked for, then the look for anything missed.
    expect(turn).toHaveBeenCalledTimes(3)
    expect(steps).toEqual([
      'Opening the document',
      'Reading Education (1 of 2)',
      'Reading Experience (2 of 2)',
      'Checking for anything missed',
    ])
  })

  it('reports the first thing that went wrong when no pass found anything', async () => {
    // One pass answered with nothing and the other with prose: neither is a
    // fact, and there is nothing to look again at.
    const turn = scripted(said('   '), said('I could not find anything to list.'))

    const outcome = await reading(TWO_SECTIONS, turn)(options)

    expect(outcome).toEqual({
      ok: false,
      reason: 'Education: the model answered with nothing at all.',
    })
    expect(turn).toHaveBeenCalledTimes(2)
  })

  it('names each pass that answered with nothing, or with something that was not JSON', async () => {
    const turn = scripted(
      said(null),
      said('I could not find anything to list.'),
      entries('Research scientist'),
    )
    const markdown = [section('Education'), section('Interests'), section('Experience')].join('\n')

    const outcome = await reading(markdown, turn)(options)

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.background).toEqual([{ kind: 'employment', title: 'Research scientist' }])
    expect(outcome.skipped).toEqual([
      'Education: the model answered with nothing at all.',
      'Interests: The model did not return JSON.',
    ])
  })

  it('keeps the rows a pass could read and names the ones it could not', async () => {
    const turn = scripted(
      said(
        JSON.stringify({
          background: [
            { kind: 'employment', title: 'Research scientist' },
            { kind: 'hobby', title: 'Chess' },
          ],
        }),
      ),
    )

    const outcome = await reading(SHORT_CV, turn)(options)

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.background).toEqual([{ kind: 'employment', title: 'Research scientist' }])
    expect(outcome.skipped).toEqual(['Experience: entry 2: kind "hobby" is not one jojo knows'])
    // Something was lost, so even a one-pass document is looked at again.
    expect(turn).toHaveBeenCalledTimes(2)
  })

  it('adds what the second look found to what the passes found', async () => {
    const turn = scripted(
      entries('PhD, Computer Science'),
      entries('Research scientist'),
      // The look for anything missed: one it had, one it had not.
      entries('Research scientist', 'Visiting lecturer'),
    )

    const outcome = await reading(TWO_SECTIONS, turn)(options)

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.background.map((b) => b.title)).toEqual([
      'PhD, Computer Science',
      'Research scientist',
      'Visiting lecturer',
    ])
    expect(outcome.skipped).toEqual([])
  })

  it('reads the first eight sections of a longer document and says the rest were not read', async () => {
    const turn = scripted(...Array.from({ length: 8 }, () => entries('Research scientist')))
    const markdown = Array.from({ length: 9 }, (_, i) => section(`Part ${String(i + 1)}`)).join(
      '\n',
    )
    const steps: string[] = []

    const outcome = await reading(markdown, turn)({ ...options, onStep: (s) => steps.push(s) })

    expect(outcome.ok).toBe(true)
    if (!outcome.ok) return
    expect(outcome.skipped).toEqual(['The document has 9 sections and only the first 8 were read.'])
    // Eight passes and the second look; the ninth section is never sent.
    expect(turn).toHaveBeenCalledTimes(9)
    expect(steps.filter((s) => s.startsWith('Reading '))).toHaveLength(8)
    expect(steps).toContain('Reading Part 8 (8 of 8)')
  })

  it('asks nothing more once the read is stopped between passes, and keeps what it had', async () => {
    const signal = { aborted: false }
    const queue = [entries('PhD, Computer Science', 'Research scientist')]
    const turn = vi.fn<AgentTurnFn<Cancellation>>(async () => {
      // Stop pressed while the first section is being read.
      signal.aborted = true
      return queue.shift() ?? said('{}')
    })

    const outcome = await reading(TWO_SECTIONS, turn)({ ...options, signal })

    // No second section, no second look, and no linking of the two it has.
    expect(turn).toHaveBeenCalledTimes(1)
    expect(outcome).toEqual({
      ok: true,
      background: [
        { kind: 'employment', title: 'PhD, Computer Science' },
        { kind: 'employment', title: 'Research scientist' },
      ],
      relations: [],
      skipped: [],
    })
  })

  it('asks the model nothing at all when the read was stopped before it began', async () => {
    const turn = scripted(entries('Research scientist'))

    const outcome = await reading(TWO_SECTIONS, turn)({ ...options, signal: { aborted: true } })

    expect(turn).not.toHaveBeenCalled()
    expect(outcome).toEqual({
      ok: false,
      reason: 'Nothing in that document could be read as a fact about you.',
    })
  })

  it('hands every turn the settings and the signal it was given, and no tools', async () => {
    const signal = { aborted: false }
    const turn = scripted(entries('PhD, Computer Science'), entries('Research scientist'))

    await reading(TWO_SECTIONS, turn)({ ...options, signal })

    expect(turn.mock.calls.length).toBeGreaterThan(2)
    for (const call of turn.mock.calls) {
      expect(call[0]).toBe(MODEL)
      expect(call[2]).toEqual([])
      expect(call[3]).toBe(signal)
    }
  })
})
