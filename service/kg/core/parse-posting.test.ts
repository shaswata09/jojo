/**
 * The URL guesser, pinned at the cases the comments in it argue about.
 *
 * These are guesses and they are wrong often enough to matter, so nothing here
 * saves anything — the output is a prefill for a form the user still looks at.
 * The tests that matter are the ones where the RIGHT answer is to guess nothing:
 * a wrong employer wearing a right employer's clothes never gets corrected.
 */

import { describe, expect, it } from 'vitest'
import {
  draftFromShare,
  draftFromText,
  draftFromUrl,
  employerSite,
  roleFromTitle,
} from './parse-posting'

describe('draftFromText', () => {
  it('splits on the first separator only', () => {
    expect(draftFromText('Stripe — ML engineer')).toEqual({ org: 'Stripe', role: 'ML engineer' })
    expect(draftFromText('UNT — Assistant professor — remote')).toEqual({
      org: 'UNT',
      role: 'Assistant professor — remote',
    })
  })

  it('accepts an en dash and a spaced hyphen and keeps a hyphenated employer whole', () => {
    expect(draftFromText('Rice – Statistics')).toEqual({ org: 'Rice', role: 'Statistics' })
    expect(draftFromText('Texas A&M-Commerce')).toEqual({ org: 'Texas A&M-Commerce' })
  })

  // The employer is the half worth keeping: a record filed under the right
  // employer with a blank role is findable, and the reverse is not.
  it('keeps the whole string as the employer when there is no separator to trust', () => {
    expect(draftFromText('Stripe')).toEqual({ org: 'Stripe' })
    expect(draftFromText('— Assistant professor')).toEqual({ org: '— Assistant professor' })
    expect(draftFromText('   ')).toEqual({})
  })
})

describe('draftFromUrl', () => {
  it('reads the employer off a careers hostname and the job off the path', () => {
    expect(draftFromUrl('https://jobs.rice.edu/postings/statistics-tt')).toEqual({
      source: 'Careers page',
      url: 'https://jobs.rice.edu/postings/statistics-tt',
      org: 'Rice',
      role: 'Statistics tt',
    })
  })

  // Walks in past the public suffix rather than taking a fixed position: the
  // interesting label is second-to-last on a .com and third-to-last on a .co.uk.
  it('finds the employer past a multi-part suffix', () => {
    expect(draftFromUrl('https://careers.google.co.uk/jobs/ml-engineer')?.org).toBe('Google')
  })

  it('keeps a two-letter employer that is not the country code', () => {
    // Every two-letter label used to count as a suffix, so these came back as
    // an employer called 'Jobs' or 'Careers'.
    expect(draftFromUrl('https://jobs.ox.ac.uk/job/research-fellow')?.org).toBe('OX')
    expect(draftFromUrl('https://careers.ge.com/data-scientist-12345')?.org).toBe('GE')
    expect(draftFromUrl('https://careers.hp.com/ml-engineer')?.org).toBe('HP')
    expect(draftFromUrl('https://jobs.gm.com/en-us/software-engineer')?.org).toBe('GM')
    expect(draftFromUrl('https://careers.example.de/stelle')?.org).toBe('Example')
    expect(draftFromUrl('https://jobs.unimelb.edu.au/en/job/1')?.org).toBe('Unimelb')
  })

  // Government and research hosts outside the English-speaking world register
  // under second levels of their own. Each of these became an employer called
  // 'GO', 'GC', 'RE' or 'GV' once two-letter labels stopped all counting as
  // suffixes.
  it('walks past the second levels other countries register under', () => {
    expect(draftFromUrl('https://www.aist.go.jp/aist_e/careers/postdoc.html')?.org).toBe('Aist')
    expect(draftFromUrl('https://www.nrc-cnrc.gc.ca/eng/careers/associate.html')?.org).toBe(
      'NRC Cnrc',
    )
    expect(draftFromUrl('https://www.kist.re.kr/eng/careers/postdoc')?.org).toBe('Kist')
    expect(draftFromUrl('https://www.bmbwf.gv.at/jobs/referent')?.org).toBe('Bmbwf')
    expect(draftFromUrl('https://www.riken.or.jp/careers/postdoc')?.org).toBe('Riken')
    expect(draftFromUrl('https://www.nict.go.kr/careers/postdoc')?.org).toBe('Nict')
    expect(draftFromUrl('https://www.city.lg.jp/careers/clerk')?.org).toBe('City')
    // A third-level label that happens to be in that list is still a name.
    expect(draftFromUrl('https://www.ed.ac.uk/jobs/lecturer')?.org).toBe('ED')
    expect(draftFromUrl('https://jobs.lever.co/mistral/abc-123')?.org).toBe('Mistral')
    expect(draftFromUrl('https://careers.openai.com/research-scientist')?.org).toBe('Openai')
  })

  it('never names the employer after the site’s own filing label', () => {
    expect(draftFromUrl('https://careers.co.uk/ml-engineer')?.org).toBeUndefined()
  })

  it('treats jobs.ac.uk as a board that does not carry the employer', () => {
    const draft = draftFromUrl('https://www.jobs.ac.uk/job/DEF123/lecturer-in-statistics')
    expect(draft.org).toBeUndefined()
    expect(draft.source).toBe('Job board')
    expect(draft.role).toBe('Lecturer in statistics')
    // Not even when the path leads with a name, which a tenant board reads
    // as the employer.
    expect(draftFromUrl('https://www.jobs.ac.uk/lecturer-in-statistics/ABC123').org).toBeUndefined()
  })

  // The scout's four boards, at the link shapes measured on each. None of them
  // carries the employer in the address, so none may name one, and none is
  // one employer's site — two jobs there with the same requisition number are
  // at two employers.
  it.each([
    ['https://www.higheredjobs.com/faculty/details.cfm?JobCode=180000001&Title=Lecturer'],
    ['https://academicjobsonline.org/ajo/jobs/29411'],
    ['https://www.academiccareers.com/job/123456/assistant-professor-of-computer-science/'],
    ['https://careercenter.cra.org/job/assistant-professor/71234567/'],
    ['https://cra.org/ads/12345'],
  ])('treats the scout board %s as a board that does not carry the employer', (url) => {
    const draft = draftFromUrl(url)
    expect(draft.org).toBeUndefined()
    expect(draft.source).toBe('Job board')
    expect(employerSite(url)).toBeUndefined()
  })

  it.each([
    [
      'https://www.higheredjobs.com/faculty/details.cfm?JobCode=180000001&Title=Lecturer',
      undefined,
    ],
    ['https://academicjobsonline.org/ajo/jobs/29411', undefined],
    ['https://cra.org/ads/12345', undefined],
    ['https://careercenter.cra.org/job/assistant-professor/71234567/', 'Assistant professor'],
  ])('reads no role from the scout board’s own routing in %s', (url, role) => {
    expect(draftFromUrl(url).role).toBe(role)
  })

  it('keeps a CRA look-alike host an employer site', () => {
    expect(employerSite('https://evil-cra.org/jobs/1')).toBe('evil-cra.org')
  })

  it('reads a second-level label as a suffix only before a country code', () => {
    expect(draftFromUrl('https://jobs.net.com/platform-engineer')?.org).toBe('NET')
  })

  it('uppercases short names, because UNT is a name where Unt is a typo', () => {
    expect(draftFromUrl('https://jobs.unt.edu/postings/cs-faculty')?.org).toBe('UNT')
  })

  /**
   * The aggregators do not carry the employer in the URL at all — it is text on
   * the page. Blank is a question the user answers; 'LinkedIn' is a wrong answer
   * that looks like a right one and is never corrected.
   */
  it('guesses no employer on an aggregator', () => {
    const draft = draftFromUrl('https://www.linkedin.com/jobs/view/3812345678')
    expect(draft.org).toBeUndefined()
    expect(draft.source).toBe('Job board')
  })

  it('takes the tenant out of a board path and out of a board hostname', () => {
    expect(draftFromUrl('https://boards.greenhouse.io/acme/jobs/4567')?.org).toBe('Acme')
    expect(draftFromUrl('https://acme.wd1.myworkdayjobs.com/careers/job/ML-Engineer')?.org).toBe(
      'Acme',
    )
  })

  // The employer's own segment can never also be the role, or a Greenhouse link
  // comes back as 'Acme — Acme'.
  it('never reuses the employer segment as the role', () => {
    const draft = draftFromUrl('https://boards.greenhouse.io/acme/jobs/4567')
    expect(draft.role).toBeUndefined()
  })

  // A role of '3812345678' is worse than no role, because it looks deliberate.
  it('drops id-shaped segments but keeps a title carrying a requisition number', () => {
    expect(draftFromUrl('https://jobs.acmecorp.com/postings/4482')?.role).toBeUndefined()
    expect(draftFromUrl('https://jobs.acmecorp.com/Data-Scientist_R-12345')?.role).toBe(
      'Data scientist',
    )
  })

  // 'Stripe' is a perfectly valid URL once a scheme is bolted on, and saving it
  // as this application's posting link is how a search box becomes a bad link.
  it('falls back to the text parser for anything that is not really a URL', () => {
    expect(draftFromUrl('Stripe — ML engineer')).toEqual({ org: 'Stripe', role: 'ML engineer' })
    expect(draftFromUrl('Stripe')).toEqual({ org: 'Stripe' })
  })

  it('accepts a scheme-less URL and keeps the one it was given', () => {
    expect(draftFromUrl('boards.greenhouse.io/acme/jobs/4567').url).toBe(
      'https://boards.greenhouse.io/acme/jobs/4567',
    )
  })

  // A `javascript:` or `data:` string parses happily and must never reach an
  // anchor.
  it('refuses a scheme that is not http or https', () => {
    expect(draftFromUrl('javascript:alert(1)').url).toBeUndefined()
    expect(draftFromUrl('data:text/html,<b>x</b>').url).toBeUndefined()
  })
})

/**
 * The half `draftFromUrl` cannot answer.
 *
 * A posting's URL often names the employer and nothing else, and the job is
 * only written down in the title line. The two title spellings in circulation
 * disagree about which half comes first, so these pin both orders.
 */
describe('roleFromTitle', () => {
  // The bug: 'jobs.rice.edu/postings/29411' names Rice and no job, so promoting
  // the seeded posting produced an application displayed as bare 'Rice'.
  it('reads the job out of a title that puts the employer last', () => {
    expect(roleFromTitle('Assistant Professor of Computer Science — Rice University', 'Rice')).toBe(
      'Assistant Professor of Computer Science',
    )
  })

  // What the Save-a-posting field writes, because that is what draftFromUrl
  // guessed: employer first.
  it('reads the job out of a title that puts the employer first', () => {
    expect(roleFromTitle('Rice — Assistant professor', 'Rice')).toBe('Assistant professor')
    expect(roleFromTitle('ML Engineer, Payments — Stripe', 'Stripe')).toBe('ML Engineer, Payments')
  })

  // 'UNT — Assistant professor — remote' is one employer and one long role, the
  // same reading draftFromText takes of the same string.
  it('keeps everything that is not the employer, rejoined', () => {
    expect(roleFromTitle('UNT — Assistant professor — remote', 'UNT')).toBe(
      'Assistant professor — remote',
    )
  })

  // Blank is the honest answer, and the important one: a role reading
  // 'jobs.rice.edu/postings/29411' would look deliberate.
  it('returns nothing when the title names only the employer or is the URL', () => {
    expect(roleFromTitle('Rice University', 'Rice')).toBe('')
    expect(roleFromTitle('Rice', 'Rice University')).toBe('')
    expect(roleFromTitle('jobs.rice.edu/postings/29411', 'jobs.rice.edu/postings/29411')).toBe('')
  })

  // With no employer to drop there is nothing to identify, so the whole line is
  // the job rather than nothing at all.
  it('keeps the whole title when no employer is known', () => {
    expect(roleFromTitle('Assistant Professor of Computer Science', '')).toBe(
      'Assistant Professor of Computer Science',
    )
  })
})

/**
 * What arrives from Android's share sheet.
 *
 * Every case here is a real shape a share takes, and the first one is the bug:
 * Chrome sends the page title and the URL in one string, and the version of the
 * share target that shipped before this handed the whole thing to
 * `draftFromUrl` — which found no URL, fell through to `draftFromText`, and
 * filed the job under an employer named after the entire share.
 */
describe('draftFromShare', () => {
  it('keeps the shared title over a one-word role read off a board’s address', () => {
    const ajo = draftFromShare(
      'Assistant Professor of Computer Science https://academicjobsonline.org/ajo/jobs/12345',
    )
    expect(ajo.role).toBe('Assistant Professor of Computer Science')
    expect(ajo.source).toBe('Job board')
    const dept = draftFromShare(
      'Lecturer in Statistics https://academicjobsonline.org/ajo/MIT/CS/29411',
    )
    expect(dept.role).toBe('Lecturer in Statistics')
    // A slug that reads as a title still wins over the words round it.
    expect(
      draftFromShare('look at this https://careercenter.cra.org/job/assistant-professor/71234567/')
        .role,
    ).toBe('Assistant professor')
  })

  it('pulls the link out of a title-and-URL share', () => {
    const d = draftFromShare(
      'Assistant Professor of Computer Science https://jobs.rice.edu/postings/29411',
    )
    expect(d.url).toBe('https://jobs.rice.edu/postings/29411')
    expect(d.org).not.toContain('https')
    expect(d.org).toBe('Rice')
  })

  it('keeps the shared words as the role when the address has none', () => {
    const d = draftFromShare('Assistant Professor of Computer Science https://rice.edu/careers')
    expect(d.role).toBe('Assistant Professor of Computer Science')
  })

  it('takes an employer — role split out of the shared words', () => {
    const d = draftFromShare('Rice — Assistant Professor https://rice.edu/careers')
    expect(d.org).toBe('Rice')
    expect(d.role).toBe('Assistant Professor')
  })

  it('handles a bare link exactly as a paste would', () => {
    expect(draftFromShare('https://boards.greenhouse.io/acme/jobs/4')).toEqual(
      draftFromUrl('https://boards.greenhouse.io/acme/jobs/4'),
    )
  })

  it('survives a share with no link in it at all', () => {
    expect(draftFromShare('Rice — Statistics')).toEqual({ org: 'Rice', role: 'Statistics' })
    expect(draftFromShare('   ')).toEqual({})
  })

  it('trims punctuation the sender never meant as part of the link', () => {
    expect(draftFromShare('Look at this: https://rice.edu/careers.').url).toBe(
      'https://rice.edu/careers',
    )
    expect(draftFromShare('(https://rice.edu/careers)').url).toBe('https://rice.edu/careers')
  })

  it('takes the first link when a share carries several', () => {
    expect(draftFromShare('https://rice.edu/a and https://example.com/b').url).toBe(
      'https://rice.edu/a',
    )
  })

  it('copes with the newline Chrome actually sends', () => {
    const d = draftFromShare('Assistant Professor, CS\nhttps://jobs.rice.edu/postings/29411')
    expect(d.url).toBe('https://jobs.rice.edu/postings/29411')
    expect(d.role).toBe('Assistant Professor, CS')
  })
})

/**
 * Workday and iCIMS keep the tenant in the hostname (review 2026-11-17). A
 * Workday path starts with the career SITE's name, so a locale-less link was
 * filed under an employer called "External".
 */
describe('a board that keeps the employer in its hostname', () => {
  it('takes the Workday tenant, not the career-site segment', () => {
    expect(
      draftFromUrl(
        'https://acme.wd1.myworkdayjobs.com/External/job/Austin-TX/Data-Scientist_R-12345',
      ),
    ).toMatchObject({ org: 'Acme', role: 'Data scientist' })
    expect(
      draftFromUrl(
        'https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/US-CA/Senior-Engineer_JR1988734',
      )?.org,
    ).toBe('Nvidia')
  })

  it("drops a requisition number written with an underscore, '_R_00012345'", () => {
    expect(
      draftFromUrl(
        'https://utexas.wd1.myworkdayjobs.com/UTstaff/job/AUSTIN-TX/Research-Scientist_R_00012345',
      ),
    ).toMatchObject({ org: 'Utexas', role: 'Research scientist' })
  })

  it('strips the careers affix from an iCIMS tenant', () => {
    expect(draftFromUrl('https://careers-acme.icims.com/jobs/12345/data-scientist/job')?.org).toBe(
      'Acme',
    )
  })

  it('still reads a Greenhouse tenant from the path', () => {
    expect(draftFromUrl('https://boards.greenhouse.io/acme/jobs/4567')?.org).toBe('Acme')
  })
})
