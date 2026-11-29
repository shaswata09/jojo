import type { NavigatorScreenParams } from '@react-navigation/native'
import type { Stage } from '@jojo/service/core/model'

/**
 * The five tools the Vault holds. Kept here rather than in the screen so a
 * navigation call can name one without importing a screen module.
 */
export const VAULT_TOOLS = ['reminders', 'links', 'files', 'snippets', 'people', 'tools'] as const
export type VaultTool = (typeof VAULT_TOOLS)[number]

/**
 * Whether a value names one of them. A `jojo://vault?tool=…` link arrives as a
 * raw string any app or page can write, and an unknown one left the Vault blank.
 */
export const isVaultTool = (x: unknown): x is VaultTool =>
  (VAULT_TOOLS as readonly unknown[]).includes(x)

/** The guide's five pages, in order; each is labelled by `screen.pages.<value>` in the guide catalog. */
export const GUIDE_PAGES = ['overview', 'screens', 'graph', 'tools', 'built'] as const
export type GuidePage = (typeof GUIDE_PAGES)[number]

/*
 * Two one-shot arrivals the search screen sends, cleared by the screen once
 * acted on so a later visit is an ordinary one:
 *
 * - `focus` (Settings, Profile) or `section` (Job scout) names a row or panel
 *   marked with `FocusTarget`; the screen scrolls it into view and lights it.
 * - `options` opens the page's ⋯ options sheet, where its switches live.
 */

export type TabParamList = {
  Today: undefined
  /**
   * `stage` opens the list already filtered — the glance counters use it.
   *
   * `shared` is a URL or a scrap of text handed over by the Android share
   * sheet. The screen opens the create sheet on it and clears the parameter, so
   * it is a one-shot instruction rather than a filter.
   */
  Applications:
    | {
        stage?: Stage | 'all'
        sort?: 'stage' | 'daysAgo' | 'role'
        shared?: string
        options?: boolean
      }
    | undefined
  /** `date` opens on a specific day, `focus` lights up one item on it. */
  Calendar: { date?: string; focus?: string; options?: boolean } | undefined
  Vault: { tool?: VaultTool; focus?: string; options?: boolean } | undefined
  More: undefined
}

export type RootStackParamList = {
  Tabs: NavigatorScreenParams<TabParamList>
  ApplicationDetail: { id: string }
  /** `key` is the employer's slug, or a NodeId from an older link. */
  Organisation: { key: string }
  Search: undefined
  JobScout:
    | { focus?: { kind: 'match' | 'posting'; id: string }; section?: string; options?: boolean }
    | undefined
  Statistics: { options?: boolean } | undefined
  Profile: { focus?: string } | undefined
  Assistant: undefined
  Settings: { focus?: string } | undefined
  Guide: { page?: GuidePage } | undefined
  Graph: undefined
  Transfer: undefined
  /**
   * The in-app browser, and the only screen that reaches the network.
   *
   * `url` is where to open; `applicationId` is what a capture taken here gets
   * filed under, passed in because this screen has no way to work it out — it is
   * reached from an application's own detail screen, which knows.
   */
  PostingBrowser: { url: string; applicationId?: string }
}

/**
 * The root-stack routes that open by name alone: every param they take is
 * optional.
 *
 * A menu row or a create action stores a route and navigates to it with
 * nothing else in hand, so it may only name one of these. Typed as
 * `keyof RootStackParamList` such a field also admitted `ApplicationDetail`,
 * `Organisation`, `PostingBrowser` and `Tabs`, which cannot open without
 * params — and the `navigate(entry.screen as never)` that made the call
 * compile switched the route-name check off along with that one. Derived from
 * the list rather than written out, so a route that gains a required param
 * drops out of here and its menu row stops compiling.
 */
export type ParamlessRoute = {
  [K in keyof RootStackParamList]: undefined extends RootStackParamList[K] ? K : never
}[keyof RootStackParamList]

/**
 * A tab, with the params that tab takes — `{ screen: 'Vault', params: { tool } }`
 * and not `{ screen: 'Calendar', params: { tool } }`. One member per tab, so
 * the params are checked against the screen they are written beside.
 */
export type TabTarget = {
  [S in keyof TabParamList]: { screen: S; params?: TabParamList[S] }
}[keyof TabParamList]

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace ReactNavigation {
    interface RootParamList extends RootStackParamList {}
  }
}
