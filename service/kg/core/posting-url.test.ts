/**
 * Which posting an address names, tested where the rule now lives.
 *
 * These cases were written in two files — `capture.test.ts`, when the address
 * functions sat at the bottom of the capture policy, and `proposal.test.ts`,
 * which held `postingKey` and `isKnownPosting` — and moved here with the
 * functions, each under the title it already had.
 */

import { describe, expect, it } from 'vitest'
import { pageKey } from './board'
import {
  canonicalPostingUrl,
  isKnownPosting,
  onBoard,
  pageIdentity,
  postingIdentity,
  postingKey,
} from './posting-url'

describe('canonicalPostingUrl', () => {
  it('leaves a LinkedIn job URL that already works alone', () => {
    expect(canonicalPostingUrl('https://www.linkedin.com/jobs/view/4378357766/')).toBe(
      'https://www.linkedin.com/jobs/view/4378357766/',
    )
  })

  it('rewrites the job-alert email shape, which redirects to the login wall', () => {
    // Measured: /comm/jobs/view/<id> 302s to /uas/login, while /jobs/view/<id>
    // serves the whole description signed out.
    expect(canonicalPostingUrl('https://www.linkedin.com/comm/jobs/view/4378357766')).toBe(
      'https://www.linkedin.com/jobs/view/4378357766/',
    )
  })

  it('rewrites the app share shape, which redirects too', () => {
    expect(
      canonicalPostingUrl(
        'https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4378357766',
      ),
    ).toBe('https://www.linkedin.com/jobs/view/4378357766/')
  })

  it('takes the id off a slugged URL rather than being confused by the slug', () => {
    expect(
      canonicalPostingUrl(
        'https://www.linkedin.com/jobs/view/software-engineer-at-nuvo-4378357766',
      ),
    ).toBe('https://www.linkedin.com/jobs/view/4378357766/')
  })

  it('touches nothing on any other board', () => {
    // Deliberately narrow: Greenhouse and Workday put identity in the path, but
    // smaller boards use `?id=`, and a generic tracking-param strip would
    // eventually throw away the posting itself.
    for (const url of [
      'https://job-boards.greenhouse.io/anthropic/jobs/5390799008',
      'https://jobs.lever.co/matchgroup/1deea0b0?lever-source=X',
      'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/x?currentJobId=9',
    ]) {
      expect(canonicalPostingUrl(url)).toBe(url)
    }
  })

  it('answers rather than throwing for something that is not a URL', () => {
    expect(canonicalPostingUrl('nonsense')).toBe('nonsense')
  })
})

describe('canonicalising the four boards the scout reads', () => {
  /*
   * These were added when the scout started reading search-results pages, which
   * is what makes them load-bearing rather than tidy: a results page attaches
   * its own tracking to every row, so the same job reached from a search and
   * from a saved link read as two different jobs and the scout proposed it
   * twice. Every pair below is one job under two real spellings.
   */
  const same = (a: string, b: string) => expect(canonicalPostingUrl(a)).toBe(canonicalPostingUrl(b))

  it('folds Greenhouse’s two live hostnames and its search tracking', () => {
    same(
      'https://boards.greenhouse.io/anthropic/jobs/5390799008',
      'https://job-boards.greenhouse.io/anthropic/jobs/5390799008?gh_src=abc123',
    )
    expect(canonicalPostingUrl('https://boards.greenhouse.io/anthropic/jobs/5390799008')).toBe(
      'https://job-boards.greenhouse.io/anthropic/jobs/5390799008',
    )
  })

  it('keeps two different Greenhouse jobs apart', () => {
    expect(canonicalPostingUrl('https://job-boards.greenhouse.io/acme/jobs/1')).not.toBe(
      canonicalPostingUrl('https://job-boards.greenhouse.io/acme/jobs/2'),
    )
  })

  it('reads Lever’s /apply as the same job with the form open', () => {
    same(
      'https://jobs.lever.co/matchgroup/1deea0b0-9f37-4f2a-b8c1-0d4e5f6a7b8c',
      'https://jobs.lever.co/matchgroup/1deea0b0-9f37-4f2a-b8c1-0d4e5f6a7b8c/apply?lever-source=LinkedIn',
    )
  })

  it('reads Ashby’s /application the same way', () => {
    same(
      'https://jobs.ashbyhq.com/openai/6ba0a5e0-3a1f-4c2b-9d8e-1f2a3b4c5d6e',
      'https://jobs.ashbyhq.com/openai/6ba0a5e0-3a1f-4c2b-9d8e-1f2a3b4c5d6e/application?utm_source=x',
    )
  })

  /*
   * Workday's own site structure changes between /job/<location>/<slug>_<REQ>
   * and /details/<slug>_<REQ> for one posting. The req is unique within a
   * tenant and the tenant is the hostname, so everything between them is
   * decoration.
   */
  it('reduces Workday to its tenant and its requisition number', () => {
    same(
      'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Senior-Software-Engineer_JR1988734',
      'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/details/Senior-Software-Engineer_JR1988734?source=LinkedIn',
    )
    expect(
      canonicalPostingUrl(
        'https://nvidia.wd5.myworkdayjobs.com/en-US/Site/job/Loc/Engineer_JR1988734',
      ),
    ).toBe('https://nvidia.wd5.myworkdayjobs.com/JR1988734')
  })

  it('keeps two tenants apart even at the same requisition number', () => {
    expect(canonicalPostingUrl('https://a.wd5.myworkdayjobs.com/en-US/S/job/L/E_JR1')).not.toBe(
      canonicalPostingUrl('https://b.wd5.myworkdayjobs.com/en-US/S/job/L/E_JR1'),
    )
  })

  /*
   * The philosophy the file states, held as a test: a board this does not
   * recognise is returned untouched rather than tidied, because plenty of
   * smaller boards put the posting's identity in a query parameter.
   */
  it('leaves a board it does not recognise exactly as it found it', () => {
    const odd = 'https://jobs.example.test/listing?id=99&utm_source=x#top'
    expect(canonicalPostingUrl(odd)).toBe(odd)
  })

  it('leaves a board’s own index page alone rather than inventing an id', () => {
    expect(canonicalPostingUrl('https://jobs.lever.co/matchgroup')).toBe(
      'https://jobs.lever.co/matchgroup',
    )
    expect(canonicalPostingUrl('https://job-boards.greenhouse.io/anthropic')).toBe(
      'https://job-boards.greenhouse.io/anthropic',
    )
  })

  /**
   * Every board, with an address that is on it and names no job: a search, an
   * index, an id that is not shaped like one. Nothing is invented and nothing
   * is dropped — the query a search page carries is the page.
   */
  it('gives back a known board’s address untouched when it names no job', () => {
    for (const url of [
      'https://www.linkedin.com/jobs/search/?keywords=statistics',
      'https://www.linkedin.com/jobs/search/?currentJobId=abc&keywords=statistics',
      'https://www.linkedin.com/jobs/view/',
      'https://boards.greenhouse.io/embed/job_app?for=acme',
      'https://boards.greenhouse.io/embed/job_app?for=acme&token=abc',
      'https://boards.greenhouse.io/embed/job_app?for=a%2Fb&token=4011',
      'https://boards.greenhouse.io/embed/job_app?token=4011',
      'https://jobs.ashbyhq.com/acme',
      'https://jobs.ashbyhq.com/acme/not-a-job-id',
      'https://academicjobsonline.org/ajo/jobs',
      'https://academicjobsonline.org/ajo?joblist-0-0-0-----',
      'https://www.higheredjobs.com/faculty/search.cfm?JobCat=91',
      'https://www.higheredjobs.com/faculty/details.cfm?JobCode=abc',
      'https://www.higheredjobs.com/search/advanced_action.cfm?JobCode=179593001&Title=Dean',
      'https://www.indeed.com/jobs?q=statistics&l=Houston',
      'https://www.indeed.com/viewjob?jk=not-hex',
      'https://www.indeed.com/viewjob?jk=abc',
      'https://www.indeed.com/jobs?q=statistics&vjk=xyz',
      'https://acme.wd5.myworkdayjobs.com/en-US/Careers',
    ]) {
      expect(canonicalPostingUrl(url)).toBe(url)
    }
  })

  // The address as the parser reads it — host in lower case — not the text as
  // typed. Each of these reaches its board's own rule and is turned away there.
  it('reads such an address as an address, on every board', () => {
    for (const [typed, read] of [
      ['https://WWW.LinkedIn.com/jobs/search/', 'https://www.linkedin.com/jobs/search/'],
      ['https://Boards.Greenhouse.io/anthropic', 'https://boards.greenhouse.io/anthropic'],
      [
        'https://Boards.Greenhouse.io/embed/job_app?for=acme',
        'https://boards.greenhouse.io/embed/job_app?for=acme',
      ],
      ['https://Jobs.Lever.co/matchgroup', 'https://jobs.lever.co/matchgroup'],
      ['https://Jobs.AshbyHQ.com/acme', 'https://jobs.ashbyhq.com/acme'],
      ['https://Acme.WD5.MyWorkdayJobs.com/Careers', 'https://acme.wd5.myworkdayjobs.com/Careers'],
      ['https://AcademicJobsOnline.org/ajo/jobs', 'https://academicjobsonline.org/ajo/jobs'],
      [
        'https://WWW.HigherEdJobs.com/faculty/search.cfm?JobCat=91',
        'https://www.higheredjobs.com/faculty/search.cfm?JobCat=91',
      ],
      ['https://WWW.Indeed.com/jobs?q=statistics', 'https://www.indeed.com/jobs?q=statistics'],
    ] as const) {
      expect(canonicalPostingUrl(typed)).toBe(read)
    }
  })
})

describe('postingIdentity', () => {
  /**
   * The one answer to "are these the same posting", shared by the duplicate
   * warning, the capture filing and the posting lookup. Each of the three had
   * its own answer before 2026-09-12 and all three were wrong differently.
   */
  const same = (a: string, b: string) => postingIdentity(a) === postingIdentity(b)

  it('keeps what identifies a posting on the boards that key by query', () => {
    const hej = 'https://www.higheredjobs.com/faculty/details.cfm?JobCode=179545452'
    expect(same(hej, 'https://www.higheredjobs.com/faculty/details.cfm?JobCode=188000001')).toBe(
      false,
    )
    expect(
      same(
        'https://www.indeed.com/viewjob?jk=1111111111',
        'https://www.indeed.com/viewjob?jk=2222222222',
      ),
    ).toBe(false)
    // `Title` is the one HigherEdJobs parameter that identifies nothing — it
    // repeats the advert's title and changes when the employer edits it — so
    // that board's own rule folds it. Any other board keeps an unknown
    // parameter, which is the safe way to be wrong.
    expect(same(hej, `${hej}&Title=Assistant%20Professor`)).toBe(true)
    expect(
      same(
        'https://boards.test/details.cfm?JobCode=1',
        'https://boards.test/details.cfm?JobCode=1&Title=X',
      ),
    ).toBe(false)
  })

  it('drops what a copied link picks up on the way', () => {
    const hej = 'https://www.higheredjobs.com/faculty/details.cfm?JobCode=179545452'
    for (const noise of [
      '&utm_source=email&utm_campaign=weekly',
      '&gh_src=abc',
      '&src=digest&ref=mail',
      '#apply',
    ]) {
      expect(same(hej, `${hej}${noise}`), noise).toBe(true)
    }
    expect(same('https://boards.test/j?a=1&b=2', 'https://boards.test/j?b=2&a=1')).toBe(true)
    expect(same('https://www.boards.test/j/', 'http://boards.test/j')).toBe(true)
  })

  it('folds the boards `canonicalPostingUrl` knows before comparing', () => {
    expect(
      same(
        'https://www.linkedin.com/jobs/view/senior-engineer-4012?trk=x',
        'https://www.linkedin.com/jobs/view/4012/',
      ),
    ).toBe(true)
    expect(
      same(
        'https://boards.greenhouse.io/acme/jobs/4',
        'https://job-boards.greenhouse.io/acme/jobs/4?gh_src=abc',
      ),
    ).toBe(true)
  })

  it('is undefined for anything that is not an address, so nothing matches it', () => {
    for (const text of ['', '   ', 'the careers page', 'not a url']) {
      expect(postingIdentity(text), text).toBeUndefined()
    }
  })

  it('is undefined for a scheme that is not the web, which would otherwise collide', () => {
    // The identity is host and path, and those are the same either side of the
    // scheme: without the http/https guard `ftp://acme.com/jobs/4` reads as the
    // same posting as `https://acme.com/jobs/4`, and a `file:///…` page saved
    // from disk gets one built on an empty host.
    for (const text of ['ftp://acme.com/jobs/4', 'file:///Users/me/Downloads/posting.html']) {
      expect(postingIdentity(text), text).toBeUndefined()
    }
  })
})

describe('a host that merely ends with a board’s domain', () => {
  /*
   * `host.endsWith('lever.co')` is true of `careers.unilever.co`, and these
   * are real registrable domains rather than invented ones. A posting on one
   * of them, with a path shaped like the board's, was canonicalised onto the
   * BOARD's URL — so it deduplicated against real postings there and was filed
   * under the wrong employer. The dot is the fix.
   */
  it('does not rewrite a lookalike onto the board it resembles', () => {
    for (const url of [
      'https://careers.unilever.co/acme/0123456789abcdef01234567',
      'https://jobs.clever.co/team/0123456789abcdef01234567',
      'https://evergreenhouse.io/acme/jobs/12345',
      'https://notlinkedin.com/jobs/view/12345',
      'https://myworkdayjobs.com.example.net/x/_R12345',
    ]) {
      expect(canonicalPostingUrl(url), url).toBe(url)
    }
  })

  it('still canonicalises the boards themselves, and their subdomains', () => {
    expect(canonicalPostingUrl('https://boards.greenhouse.io/acme/jobs/12345')).toContain(
      'greenhouse.io/acme/jobs/12345',
    )
    expect(canonicalPostingUrl('https://www.linkedin.com/jobs/view/4012345678')).toContain(
      'linkedin.com/jobs/view/4012345678',
    )
  })

  it('matches a bare domain as well as a subdomain', () => {
    expect(onBoard('lever.co', 'lever.co')).toBe(true)
    expect(onBoard('jobs.lever.co', 'lever.co')).toBe(true)
    expect(onBoard('unilever.co', 'lever.co')).toBe(false)
    expect(onBoard('careers.unilever.co', 'lever.co')).toBe(false)
  })
})

describe('postingIdentity, the jobs it used to merge', () => {
  const same = (a: string, b: string) => postingIdentity(a) === postingIdentity(b)

  it('keeps two Indeed jobs opened from one search apart', () => {
    expect(
      same(
        'https://www.indeed.com/jobs?q=engineer&vjk=0123456789abcdef',
        'https://www.indeed.com/jobs?q=engineer&vjk=fedcba9876543210',
      ),
    ).toBe(false)
  })

  it('reads a search page’s open job as that job', () => {
    expect(
      same(
        'https://www.indeed.com/jobs?q=engineer&l=Remote&vjk=0123456789abcdef',
        'https://www.indeed.com/viewjob?jk=0123456789abcdef&tk=abc&from=serp',
      ),
    ).toBe(true)
  })

  it('keeps two jobs on a hash-routed board apart', () => {
    expect(same('https://careers.acme.test/#/job/123', 'https://careers.acme.test/#/job/456')).toBe(
      false,
    )
    expect(same('https://acme.test/jobs#!/posting/1', 'https://acme.test/jobs#!/posting/2')).toBe(
      false,
    )
    expect(same('https://acme.test/#job-1', 'https://acme.test/#job-2')).toBe(false)
  })

  it('still folds a fragment that is only a scroll position', () => {
    expect(same('https://acme.test/jobs/1#apply', 'https://acme.test/jobs/1')).toBe(true)
  })

  it('folds the Greenhouse embed form onto the job it embeds', () => {
    expect(
      canonicalPostingUrl('https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345'),
    ).toBe('https://job-boards.greenhouse.io/acme/jobs/4012345')
    expect(
      same(
        'https://boards.greenhouse.io/embed/job_app?for=acme&token=4012345',
        'https://job-boards.greenhouse.io/acme/jobs/4012345',
      ),
    ).toBe(true)
  })
})

describe('pageIdentity', () => {
  it('keeps a listing’s paging parameters, which a posting key would drop', () => {
    expect(pageIdentity('https://board.test/jobs?from=0')).not.toBe(
      pageIdentity('https://board.test/jobs?from=20'),
    )
  })

  it('does not fold a search page onto the job open beside it', () => {
    expect(
      pageIdentity('https://www.linkedin.com/jobs/search/?currentJobId=4012&start=25'),
    ).not.toBe(pageIdentity('https://www.linkedin.com/jobs/search/?currentJobId=4012&start=50'))
  })

  it('drops analytics and folds www and a trailing slash', () => {
    expect(pageIdentity('https://www.board.test/jobs/?utm_source=x&gclid=1')).toBe(
      'board.test/jobs',
    )
  })
})

/**
 * Three answers to "same posting URL" disagreed — `postingIdentity`, the scout's
 * `postingKey` (which kept the scheme, `www.` and `utm_*`), and the board
 * reader's `pageKey` — so the scout re-proposed a job the duplicate warning
 * would have called saved. Both now route through the one reduction here.
 */
describe('the posting keys agree', () => {
  const pairs: [string, string][] = [
    ['http://www.boards.test/jobs/1/?utm_source=mail', 'https://boards.test/jobs/1'],
    [
      'https://www.indeed.com/jobs?q=x&vjk=0123456789abcdef',
      'https://www.indeed.com/viewjob?jk=0123456789abcdef',
    ],
    ['https://careers.acme.test/#/job/1?x', 'https://careers.acme.test/#/job/2?x'],
  ]
  it.each(pairs)('postingKey(%s) agrees with postingIdentity', (a, b) => {
    expect(postingKey(a) === postingKey(b)).toBe(postingIdentity(a) === postingIdentity(b))
  })

  it('folds what postingIdentity folds, where postingKey used to keep it', () => {
    expect(postingKey('http://www.boards.test/jobs/1/?utm_source=mail')).toBe(
      postingKey('https://boards.test/jobs/1'),
    )
  })

  it('still compares a non-address as its folded text', () => {
    expect(postingKey('  Senior Engineer at Acme ')).toBe('senior engineer at acme')
  })

  it('gives pageKey the same host, slash and fragment rules', () => {
    expect(pageKey('https://www.board.test/jobs/?utm_campaign=x')).toBe(
      pageKey('http://board.test/jobs'),
    )
    expect(pageKey('https://board.test/#/jobs?page=1')).not.toBe(
      pageKey('https://board.test/#/jobs?page=2'),
    )
    expect(pageKey('https://board.test/jobs?page=2#top')).toBe(
      pageKey('https://board.test/jobs?page=2'),
    )
  })
})

describe('recognising a job already seen', () => {
  it('reads three spellings of one LinkedIn job as one job', () => {
    const canonical = postingKey('https://www.linkedin.com/jobs/view/4021234567/')
    expect(postingKey('https://www.linkedin.com/jobs/view/senior-engineer-4021234567')).toBe(
      canonical,
    )
    expect(
      postingKey('https://www.linkedin.com/jobs/search/?currentJobId=4021234567&keywords=x'),
    ).toBe(canonical)
  })

  it('keeps two different jobs apart', () => {
    expect(postingKey('https://www.linkedin.com/jobs/view/4021234567/')).not.toBe(
      postingKey('https://www.linkedin.com/jobs/view/4021234568/'),
    )
  })

  it('ignores the fragment and a trailing slash on any board', () => {
    expect(postingKey('https://boards.greenhouse.io/acme/jobs/55#apply')).toBe(
      postingKey('https://boards.greenhouse.io/acme/jobs/55/'),
    )
  })

  /*
   * The query string SURVIVES on a board we have no canonicaliser for, and that
   * is the deliberate half. On Workday and Greenhouse the parameters are often
   * the posting's whole identity, so stripping them to look tidy would fold two
   * different jobs into one and silently drop the second.
   */
  it('keeps the query string where it carries the identity', () => {
    expect(postingKey('https://acme.wd1.myworkdayjobs.com/careers?job=R-101')).not.toBe(
      postingKey('https://acme.wd1.myworkdayjobs.com/careers?job=R-102'),
    )
  })

  it('folds text that is not a URL rather than throwing', () => {
    expect(postingKey('  Senior Engineer at Acme ')).toBe('senior engineer at acme')
  })

  it('finds a job in a list under a different spelling', () => {
    const known = ['https://www.linkedin.com/jobs/view/senior-engineer-4021234567']
    expect(isKnownPosting(known, 'https://www.linkedin.com/jobs/view/4021234567/')).toBe(true)
    expect(isKnownPosting(known, 'https://www.linkedin.com/jobs/view/9999999999/')).toBe(false)
    expect(isKnownPosting([], 'https://example.com/a')).toBe(false)
  })
})
