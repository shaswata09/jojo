/**
 * What Job Scout's "save posting" row files for a typed address.
 *
 * No page is fetched — nothing on that row can — so the record says what it
 * is: a URL the person kept, titled with the employer and role guessed off it
 * (`draftFromUrl`, the shared parser), or with the address itself when nothing
 * can be guessed.
 *
 * Nothing at all for an empty field. That guard was one line in the screen's
 * handler (`if (!text) return`), where no test could run it, and with it
 * removed a tap on Save filed a posting with a blank title and a blank URL.
 */

import { draftFromUrl } from '@jojo/service/core/parse-posting'

export type PostingFromUrl = { title: string; url: string; size: string }

/** The posting to file, or `null` when the field holds nothing to keep. */
export function postingFromUrl(typed: string): PostingFromUrl | null {
  const text = typed.trim()
  if (!text) return null
  const guess = draftFromUrl(text)
  const title = [guess.org, guess.role].filter(Boolean).join(' — ') || text
  return { title, url: text, size: '—' }
}
