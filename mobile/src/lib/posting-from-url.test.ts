/**
 * Job Scout's "save posting" row, run: what is filed for a typed address, and
 * that an empty field files nothing. The guessing itself is the shared
 * parser's (`service/kg/core/parse-posting.test.ts`).
 */

import { describe, expect, it } from 'vitest'
import { postingFromUrl } from './posting-from-url'

describe('postingFromUrl', () => {
  it('files nothing for an empty field, or one holding only spaces', () => {
    expect(postingFromUrl('')).toBeNull()
    expect(postingFromUrl('   ')).toBeNull()
    expect(postingFromUrl('\n\t')).toBeNull()
  })

  it('titles a posting with the employer and role guessed off its address', () => {
    expect(postingFromUrl('https://jobs.rice.edu/postings/statistics-tt')).toEqual({
      title: 'Rice — Statistics tt',
      url: 'https://jobs.rice.edu/postings/statistics-tt',
      size: '—',
    })
  })

  it('keeps the address as typed, without the spaces around it', () => {
    const posting = postingFromUrl('  https://jobs.rice.edu/postings/statistics-tt \n')
    expect(posting?.url).toBe('https://jobs.rice.edu/postings/statistics-tt')
  })

  it('falls back to the address for a title when nothing can be guessed', () => {
    // A board whose link names neither the employer nor the job.
    const bare = 'https://www.linkedin.com/jobs/view/4012345678'
    expect(postingFromUrl(bare)).toEqual({ title: bare, url: bare, size: '—' })
  })

  it('never files a blank title', () => {
    for (const typed of ['x', 'https://example.com', 'Stripe — ML engineer']) {
      expect(postingFromUrl(typed)?.title.trim(), typed).not.toBe('')
    }
  })
})
