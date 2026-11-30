import type { ReactNode } from 'react'
import { Chip } from '@/components/common/Chip'
import { PageHeader } from '@/components/common/PageHeader'
import { Panel, PanelTitle } from '@/components/common/Panel'
import { CodeStructure } from '@/components/guide/CodeStructure'
import { SHAPE, WEB_TEST_FILES } from '@/components/guide/code-structure-shape'
import { GuideContents } from '@/components/guide/GuideNav'
import { ImportRule } from '@/components/guide/ImportRule'
import {
  DEVELOPMENT,
  BSD_3_TEXT,
  ISC_TEXT,
  ZERO_BSD_TEXT,
  ZLIB_TEXT,
  MIT_TEXT,
  PHONE,
  RUNTIME,
  type Credit,
} from '@/components/guide/credits'
import { useTitle } from '@/lib/links'
import { CATALOG } from '@jojo/service/agent/catalog'
import { publicUrl } from '@/lib/public-url'
import { EnglishOnlyNotice } from '@/components/guide/EnglishOnlyNotice'

/*
 * The numbers this page prints, derived rather than typed. They were typed
 * once — "62" operations, "57 files, 697 tests" — and stayed on the page long
 * after the registry and the suite had grown several times over. The tool
 * counts read the catalogue the assistant itself is handed; the test-file
 * counts read the table `code-structure.test.ts` re-measures against the
 * tree, so a count that drifts fails there before it can be wrong here.
 */
const READS = CATALOG.filter((entry) => entry.effect === 'read').length
const WRITES = CATALOG.length - READS
const SERVICE_TEST_FILES = SHAPE.filter((row) => row.dir.startsWith('service/')).reduce(
  (sum, row) => sum + row.tests,
  0,
)

/**
 * Page 4 — acknowledgements, plus the few repo facts a contributor needs first.
 *
 * Last because provenance is the one thing nobody has to read to use the app,
 * and its own page because it has a different update cadence from everything
 * else here: it changes when package.json changes and at no other time.
 *
 * One thing on this page is unusual and it is deliberate.
 *
 * It says out loud where the provenance runs out, and names a gap rather than
 * smoothing it over. None is open today. (Three gaps were named here that way
 * and then closed: a mascot runtime that stated no licence at all, replaced by
 * a CC BY model credited below; two Transfer scene images with no recorded
 * source, replaced by images a script in this repository draws; and the light
 * behind the mascot, derived from Aceternity UI's Spotlight under terms that
 * forbid redistributing its source, redrawn as jojo's own MascotLight.) A credits
 * page is the one page in an app where a confident guess is worse than an
 * admitted gap, because a reader has no way to tell the two apart and every
 * other line loses its weight.
 *
 * The full licence texts are not on this page. The build writes them into
 * `THIRD-PARTY-NOTICES.txt` beside the bundle, generated from what the bundle
 * contains (`jojo:licence-notices` in `vite.config.ts`), and this page links
 * to it, to `LICENSE.txt` and to `NOTICE.txt`. They are files, not part of the
 * page, so a reader who never asks for them does not download them.
 *
 * This page listed three packages that did nothing until 0.1.0 — `react-icons`,
 * `@dnd-kit/sortable` and `@dnd-kit/utilities`, installed and imported nowhere.
 * Naming them here rather than quietly crediting them is what made them easy to
 * find and delete; `react-icons` alone was 85 MB of install for no import. The
 * page is now a list of packages that all earn their place, and the rule that
 * got it there stands: credit what is installed, say what it does, and where it
 * does nothing, say that.
 *
 * The list itself is in `credits.ts` — data, so the page is one shape and the
 * next `npm install` has one file to reconcile.
 */
/**
 * How many credits state each licence, read from the lists themselves.
 *
 * This sentence used to be typed — "two are ISC, three are Apache-2.0, one
 * states nothing" — and it was wrong within a few dependency changes: idb and
 * the d3 modules made ISC more than two, firebase and pdfjs-dist made Apache
 * more than three, and nothing stated no licence any more. A count beside the
 * thing it counts is only worth printing if it is computed.
 */
const ALL_CREDITS = [...RUNTIME, ...PHONE, ...DEVELOPMENT]
const stating = (licence: string | null) => ALL_CREDITS.filter((c) => c.licence === licence).length

export function GuideBuiltWith() {
  useTitle('Built with')
  const isc = stating('ISC')
  const apache = stating('Apache-2.0')
  const ofl = stating('OFL-1.1')
  const unstated = stating(null)
  const other = ALL_CREDITS.filter(
    (c) => c.licence !== null && !['MIT', 'ISC', 'Apache-2.0', 'OFL-1.1'].includes(c.licence),
  ).length

  return (
    <>
      <PageHeader
        title="Built with"
        subtitle="The open-source work jojo is made of, and how the code around it is arranged."
      />
      <EnglishOnlyNotice />

      <Panel>
        <PanelTitle hint="read from node_modules, not from package.json">
          How this list was made
        </PanelTitle>
        <div className="space-y-2 text-sm text-text-2">
          <p>
            Every version below is the one actually installed, and every licence is the one the
            package states — taken from its own manifest, or from the licence file beside it where
            the manifest says nothing. Neither is inferred from the other and neither is guessed.
          </p>
          <p>
            That matters more than it sounds.{' '}
            <span className="font-mono text-xs break-all">package.json</span> holds ranges rather
            than versions, so a page built from it names software nobody is running. And the obvious
            guess is wrong often enough to be worthless: of the {ALL_CREDITS.length} packages below,{' '}
            {isc} are ISC rather than MIT, {apache} are Apache-2.0, {ofl} — the two typefaces — are
            under the SIL Open Font License, {other} are under something else again (BSD, 0BSD and
            zlib among them), and{' '}
            {unstated === 0
              ? 'every one of them states a licence'
              : `${String(unstated)} state no licence at all`}
            .
          </p>
          <p>
            The full text of every licence, with the copyright line of every package the build put
            in the bundle you are running, is in <NoticeLink file="THIRD-PARTY-NOTICES.txt" />,
            generated by the build from what it bundled. jojo&rsquo;s own licence and notice are{' '}
            <NoticeLink file="LICENSE.txt" /> and <NoticeLink file="NOTICE.txt" />. They are served
            beside the app, so this page fetches none of them until you open one.
          </p>
        </div>
      </Panel>

      <Panel>
        <PanelTitle hint={`${RUNTIME.length} packages`}>In the app</PanelTitle>
        <p className="mb-3 text-sm text-text-2">What ships to the browser and does the work.</p>
        <CreditList credits={RUNTIME} />
      </Panel>

      <Panel>
        <PanelTitle hint={`${PHONE.length} packages`}>In the phone app</PanelTitle>
        <p className="mb-3 text-sm text-text-2">
          None of this is in the bundle you are reading — a browser never loads React Native. These
          are the packages the phone&rsquo;s code names, so that one page answers what jojo is built
          on. The phone carries some seven hundred packages in all; its own Built with page lists
          every one with its licence text, generated from the installed packages.
        </p>
        <CreditList credits={PHONE} />
      </Panel>

      <Panel>
        <PanelTitle hint={`${DEVELOPMENT.length} packages`}>Around the code</PanelTitle>
        <p className="mb-3 text-sm text-text-2">
          The build, the tests and the checks. None of this reaches a browser — it is here because
          the source ships with it, not the app.
        </p>
        <CreditList credits={DEVELOPMENT} />
      </Panel>

      <Panel>
        <PanelTitle>Credits that are not packages</PanelTitle>
        <div className="divide-y divide-hairline text-sm">
          <OtherCredit
            title="Inter, and JetBrains Mono"
            meta="SIL Open Font License 1.1"
            body={
              <>
                Inter is by Rasmus Andersson and the Inter Project Authors; JetBrains Mono is by
                JetBrains and the JetBrains Mono Project Authors. Both are self-hosted from their{' '}
                <span className="font-mono text-xs break-all">@fontsource-variable</span> packages,
                which is why loading jojo fetches no font from anyone else&rsquo;s server — and
                which means the font files are redistributed, served with the app. The OFL asks that
                the copyright notice and the licence travel with them: the build writes both into{' '}
                <NoticeLink file="THIRD-PARTY-NOTICES.txt" /> beside them, and the phone carries the
                same text as <span className="font-mono text-xs break-all">OFL.txt</span> beside its
                copies. Neither face declares a Reserved Font Name.
              </>
            }
          />
          <OtherCredit
            title="The robot mascot"
            meta="CC BY 4.0 — Jungle Jim"
            body={
              <>
                The robot in the sidebar is based on &ldquo;Sci-fi O.B. Robot Unit TH-ICC02
                (animated)&rdquo; by Jungle Jim, licensed under Creative Commons Attribution 4.0 (CC
                BY 4.0). Model:{' '}
                <span className="font-mono text-xs break-all">
                  sketchfab.com/3d-models/sci-fi-ob-robot-unit-th-icc02-animated-6c0764c2bc4c4aaa8e03ba1653f455a6
                </span>
                . Artist:{' '}
                <span className="font-mono text-xs break-all">sketchfab.com/jungle_jim</span>.
                Licence:{' '}
                <span className="font-mono text-xs break-all">
                  creativecommons.org/licenses/by/4.0
                </span>
                . jojo changed it: the mesh and textures are reduced for the web, its bundled
                animation is removed, and jojo adds its own eyes on the visor and its own movements.
                The changes are made by{' '}
                <span className="font-mono text-xs break-all">
                  web/scripts/robot/prepare_model.py
                </span>
                , which lists each one. The model is served from jojo&rsquo;s own origin and drawn
                on your device with three.js, so showing it makes no request to anyone else&rsquo;s
                server. The artist does not endorse jojo.
              </>
            }
          />
          <OtherCredit
            title="shadcn/ui"
            meta="MIT — patterns and generated files, not a dependency at runtime"
            body={
              <>
                Eleven components in{' '}
                <span className="font-mono text-xs break-all">src/components/ui</span> — button,
                command, dialog, input, input group, label, popover, separator, switch, textarea,
                toast — began as shadcn/ui output and live in this repository, edited since. The app
                does not import them from a package; it owns them. Copyright (c) 2023 shadcn.
              </>
            }
          />
          <OtherCredit
            title="Radix UI primitives"
            meta="MIT — Copyright (c) 2022 WorkOS"
            body="Underneath those skins is Radix: the focus trap, the Escape handling, the modality, the roving focus in a menu, and returning focus to whatever opened an overlay. It is the half of a dialog nobody notices until it is missing, and this app has had to fix that half twice."
          />
          <OtherCredit
            title="Lucide, and Feather"
            meta="ISC, with an MIT notice for part of the set"
            body={
              <>
                Lucide is ISC — Copyright (c) 2026 Lucide Icons and Contributors. Lucide began as a
                fork of Feather, and the icons carried over from it keep a second notice: MIT,
                Copyright (c) 2013–present Cole Bemis. Several of those are in use here, among them
                check, search, clock, command, link and calendar. Both notices are reproduced below.
              </>
            }
          />
          <OtherCredit
            title="The two images in the transfer scene"
            meta="jojo's own — Apache-2.0"
            body={
              <>
                <span className="font-mono text-xs break-all">public/transfer/scene.png</span> and{' '}
                <span className="font-mono text-xs break-all">scene-depth.webp</span> are drawn by{' '}
                <span className="font-mono text-xs break-all">
                  web/scripts/make-transfer-scene.py
                </span>{' '}
                from numbers in that script, so they are this project&rsquo;s own work under its
                licence. They replaced two images an earlier version of that page had pulled from a
                third-party host, whose source was never recorded — the gap this entry used to name.
              </>
            }
          />
          <OtherCredit
            title="Google's native Firebase SDKs"
            meta="Google APIs Terms of Service and Firebase terms — phone only"
            body={
              <>
                Underneath the React Native Firebase modules listed above, the phone app links
                Firebase Analytics and Firebase Crashlytics for Android and iOS, with the Google
                libraries they bring. They are Google&rsquo;s, under the Google APIs Terms of
                Service and the Firebase terms rather than an open-source licence, and their
                collection is off unless switched on in Settings.{' '}
                <span className="font-mono text-xs break-all">THIRD-PARTY-NOTICES.md</span> gives
                the versions and what is still to confirm.
              </>
            }
          />
          <OtherCredit
            title="Software jojo talks to but does not ship"
            meta="MarkItDown, and whichever model server you run"
            body={
              <>
                Two programs jojo can reach, both installed and run by you, both at an address you
                type into Settings. Neither is bundled into either app and no code from either is in
                this repository. <span className="text-text-1">MarkItDown</span> is
                Microsoft&rsquo;s, MIT-licensed, and converts your documents — and a job posting,
                when you add an application from a link — to text the model can read. The{' '}
                <span className="text-text-1">model server</span> is whichever you point at:{' '}
                <span className="font-mono text-xs break-all">vLLM</span>,{' '}
                <span className="font-mono text-xs break-all">Ollama</span>,{' '}
                <span className="font-mono text-xs break-all">LM Studio</span> or anything else
                speaking the OpenAI-compatible chat-completions shape. Their names are theirs; jojo
                is not affiliated with, endorsed by or sponsored by any of them. MarkItDown&rsquo;s
                licence is reproduced in full in{' '}
                <span className="font-mono text-xs break-all">THIRD-PARTY-NOTICES.md</span> at the
                root; the model servers are named rather than licensed here because jojo neither
                ships nor requires any particular one.
              </>
            }
          />
          <OtherCredit
            title="jojo itself"
            meta="Apache-2.0 — Copyright 2026 Shaswata Mitra"
            body={
              <>
                The full text is <span className="font-mono text-xs break-all">LICENSE</span> at the
                root of the repository, served beside this app as <NoticeLink file="LICENSE.txt" />,
                with the project&rsquo;s notice as <NoticeLink file="NOTICE.txt" />. Apache-2.0
                §4(d) asks that the notice be passed on with any copy.
              </>
            }
          />
        </div>
      </Panel>

      <Panel>
        <PanelTitle hint="reproduced in full">Licence texts</PanelTitle>
        <p className="mb-3 text-sm text-text-2">
          MIT and ISC both ask that the copyright notice and the permission notice travel with the
          software. The notices are listed against each package above; these are the texts they
          attach to. Every package&rsquo;s own licence file, as it ships it, is in{' '}
          <NoticeLink file="THIRD-PARTY-NOTICES.txt" />.
        </p>

        <LicenceText name="The MIT License" text={MIT_TEXT} />
        <LicenceText name="The ISC License" text={ISC_TEXT} />
        <LicenceText name="The BSD 3-Clause License (d3-ease)" text={BSD_3_TEXT} />
        <LicenceText name="The zlib License (pako's zlib port)" text={ZLIB_TEXT} />
        <LicenceText name="The BSD Zero Clause License (tslib)" text={ZERO_BSD_TEXT} />

        <div className="mt-4 space-y-2 border-t border-hairline pt-4 text-sm text-text-2">
          <p>
            <span className="font-medium text-text-1">Apache License 2.0</span> — covering what
            ships to your browser from <span className="font-mono text-xs break-all">firebase</span>
            , <span className="font-mono text-xs break-all">pdfjs-dist</span> and{' '}
            <span className="font-mono text-xs break-all">class-variance-authority</span>, the phone
            app&rsquo;s <span className="font-mono text-xs break-all">jsqr</span> and React Native
            Firebase modules, and jojo itself. It runs to some eleven thousand words and is not
            reproduced on this page; the full text is <NoticeLink file="LICENSE.txt" />, and{' '}
            <NoticeLink file="THIRD-PARTY-NOTICES.txt" /> carries it again with each package&rsquo;s
            own notice. None of the three web packages ships a NOTICE file. (
            <span className="font-mono text-xs break-all">typescript</span> and{' '}
            <span className="font-mono text-xs break-all">fake-indexeddb</span> are Apache-2.0 too,
            but are build and test tools: neither reaches your browser.)
          </p>
          <p>
            <span className="font-medium text-text-1">SIL Open Font License 1.1</span> — covering
            the two typefaces. Its full text, with each face&rsquo;s copyright line, is in{' '}
            <NoticeLink file="THIRD-PARTY-NOTICES.txt" />. Neither face declares a Reserved Font
            Name.
          </p>
        </div>
      </Panel>

      <section>
        <h2 className="mb-3 text-base font-medium">
          How the code is arranged
          <small className="ms-2 font-sans text-xs font-normal text-text-3 [unicode-bidi:isolate]">
            for anyone opening the repository
          </small>
        </h2>

        <div className="grid grid-cols-1 gap-4 sm:gap-5">
          <Panel>
            <PanelTitle hint="service/kg">One rule, and two scripts that hold it</PanelTitle>
            <p className="mb-3.5 text-sm text-text-2">
              Everything about your records — the model, the writes, the storage — sits under one
              directory in five layers, and the whole architecture is a single rule about which of
              them may import which.
            </p>
            <ImportRule />
          </Panel>

          <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-3">
            <Panel>
              <PanelTitle hint={String(WRITES)}>Every write is a named operation</PanelTitle>
              <p className="text-sm text-text-2">
                Not "save this object" —{' '}
                <span className="font-mono text-xs break-all">application.create</span>,{' '}
                <span className="font-mono text-xs break-all">timeline.item.snooze</span>,{' '}
                <span className="font-mono text-xs break-all">keyword.detach</span>. One registry
                holds all {WRITES}, beside {READS} that only read, which is what the ⌘K palette
                runs, what the audit log lists by name, and what the undo message is titled after.
                An action that writes nothing is not one of them.
              </p>
            </Panel>

            <Panel>
              <PanelTitle hint={`${String(SERVICE_TEST_FILES + WEB_TEST_FILES)} test files`}>
                Tested where it counts
              </PanelTitle>
              <p className="text-sm text-text-2">
                {SERVICE_TEST_FILES} of those files are in{' '}
                <span className="font-mono text-xs break-all">service/</span>, the package both apps
                import, run in Node against a real IndexedDB implementation; the other{' '}
                {WEB_TEST_FILES} are this app's, and the phone has its own beside them. There are no
                component tests in the suite — a deliberate line: the record model is where a silent
                mistake costs you data, so that is where a write is driven through the real store
                and read back, and what a screen decides is lifted into a plain function that a test
                runs. The screens themselves are used twice over: the built app is opened in a
                browser on every check, and the phone app is driven on an emulator in CI.
              </p>
            </Panel>

            <Panel>
              <PanelTitle hint="all five, every time">What has to pass</PanelTitle>
              <ul className="space-y-1.5 text-sm text-text-2">
                <li>
                  <span className="font-mono text-xs text-text-1">tsc -b</span> — a project for each
                  layer of the service and three for this app, and the portable ones compile without
                  the DOM in scope.
                </li>
                <li>
                  <span className="font-mono text-xs text-text-1">npm test</span> — with coverage
                  floors on what each suite can run, and no test allowed to pass without asserting
                  anything.
                </li>
                <li>
                  <span className="font-mono text-xs text-text-1">npm run lint</span> — the linter,
                  then the guard scripts: the two drawn above, the one that fails when a second copy
                  of the layer starts coming back, and the ones that hold the tool graph, the
                  documents and the list of what was asked for to what the code does.
                </li>
                <li>
                  <span className="font-mono text-xs text-text-1">prettier</span> — so no diff here
                  is about whitespace.
                </li>
                <li>
                  <span className="font-mono text-xs text-text-1">smoke</span> — the built app,
                  opened in Chrome: first run, add an application, move it, undo, reload, delete,
                  undo, a deep link, and again with the server stopped.
                </li>
              </ul>
            </Panel>
          </div>
        </div>
      </section>

      {/* The rest of the same subject, one level deeper: which layer a change
          belongs in, why the boundary was drawn, one real feature traced across
          it, the measured size of each directory, and what the suite pins.
          Kept in its own file rather than inlined here because this page has
          two update cadences — the credits above change when package.json does,
          and nothing else on the page changes then. */}
      <CodeStructure />

      {/* The last page of the section, so it ends with a way back rather than
          with a pager arrow that has nowhere to point. */}
      <GuideContents />
    </>
  )
}

function CreditList({ credits }: { credits: readonly Credit[] }) {
  return (
    <ul className="divide-y divide-hairline">
      {credits.map((credit) => (
        <li key={credit.name} className="py-3 first:pt-0 last:pb-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="font-mono text-sm font-medium text-text-1">{credit.name}</span>
            <span className="tabular font-mono text-xs text-text-3">{credit.version}</span>
            {/* The licence is the reason this page exists, so it is the one
                thing on the row that carries a border and a fill. "Not stated"
                is amber rather than grey: it is a thing to resolve, not a
                neutral fact about a package. */}
            {credit.licence ? (
              <Chip size="sm">{credit.licence}</Chip>
            ) : (
              <Chip size="sm" tone="amber">
                licence not stated
              </Chip>
            )}
          </div>
          <p className="mt-1 text-sm text-text-2">{credit.what}</p>
          <p className="mt-1 text-xs text-text-3">
            {credit.holder ? <>Copyright {credit.holder}. </> : null}
            {credit.where ? <span className="font-mono">{credit.where}</span> : null}
          </p>
        </li>
      ))}
    </ul>
  )
}

/**
 * A link to one of the notice files the build writes beside the bundle.
 *
 * A plain anchor to a static file rather than a route: the files are text the
 * build emits into `dist/` (`jojo:licence-notices`), not pages of the app.
 * Addressed through `publicUrl` so it is right under the Pages subpath as well
 * as at the root. They exist in a built copy only — the dev server has no
 * bundle to list — so in `npm run dev` the link lands on the app instead.
 */
function NoticeLink({ file }: { file: string }) {
  return (
    <a
      href={publicUrl(file)}
      target="_blank"
      rel="noreferrer"
      className="font-mono text-xs break-all text-accent underline decoration-1 underline-offset-4"
    >
      {file}
    </a>
  )
}

/**
 * One credit that did not come from npm — a typeface, an asset, a set of
 * patterns.
 *
 * Not called `Credit`: that name is taken by the data type imported at the top
 * of this file, and a component sharing a name with a type in the same module
 * is a rename waiting to go wrong. These have no version and no manifest to
 * read, which is exactly why they are the entries most often left off a page
 * like this one.
 */
function OtherCredit({
  title,
  meta,
  body,
  warn,
}: {
  title: string
  meta: string
  body: ReactNode
  /** For a credit that is a known gap rather than a settled attribution. */
  warn?: true
}) {
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium text-text-1">{title}</span>
        <span className={warn ? 'text-xs text-warning' : 'text-xs text-text-3'}>{meta}</span>
      </p>
      <p className="mt-1 text-sm text-text-2">{body}</p>
    </div>
  )
}

/**
 * A licence, quoted.
 *
 * `whitespace-pre-line` rather than a <pre>: the paragraph breaks in these
 * texts are meaningful and the line breaks are not, so preserving the newlines
 * while letting the lines rewrap is what keeps a 70-column legal text readable
 * on a 390px phone without a horizontal scroller.
 */
function LicenceText({ name, text }: { name: string; text: string }) {
  return (
    <div className="mt-3 first:mt-0">
      <h3 className="text-sm font-medium">{name}</h3>
      <blockquote className="mt-1.5 border-s-2 border-hairline ps-3 text-xs whitespace-pre-line text-text-3">
        {text}
      </blockquote>
    </div>
  )
}
