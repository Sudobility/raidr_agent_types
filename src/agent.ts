/**
 * The raidr agent flow: a request → its intent → candidate sites (raidr API
 * manifests labeled for that intent) → a run that calls the chosen sites and
 * streams results back.
 *
 * The run streams through the Vercel AI SDK's UI message stream. The custom
 * parts it carries are typed by {@link RaidrAgentDataParts}; the app uses
 * them as `UIMessage<never, RaidrAgentDataParts>`.
 */

import type { ApiManifest } from '@sudobility/raidr_types';

/** The shape of an answer; picks the result view. */
export type ResultKind =
  | 'recipe'
  | 'product'
  | 'article'
  | 'place'
  | 'media'
  | 'financial'
  | 'generic';

export const RESULT_KINDS: readonly ResultKind[] = [
  'recipe',
  'product',
  'article',
  'place',
  'media',
  'financial',
  'generic',
];

/** A concrete value in the request, e.g. `{ name: 'dish', value: 'pad thai' }`. */
export interface IntentSlot {
  name: string;
  value: string;
}

/**
 * How the user picks sites and how results are shown:
 * - `single`: one site; one detailed result (the best of what it returns).
 * - `best`: several sites; results are compared and one best is shown (e.g. travel booking).
 * - `all`: several sites; every result is listed together (e.g. apartment search).
 */
export type SelectionMode = 'single' | 'best' | 'all';

export const SELECTION_MODES: readonly SelectionMode[] = [
  'single',
  'best',
  'all',
];

/** Who the request is for. Usually the user alone. */
export interface IntentWho {
  kind: 'self' | 'party';
  /** Number of people including the user, when known. */
  partySize?: number;
  /** e.g. `2 adults, 1 child`. */
  description?: string;
}

/** When. `start`/`end` are ISO 8601 (date or date-time) resolved against the user's clock. */
export interface IntentWhen {
  /** The user's words, e.g. `tonight`, `next weekend`. */
  text: string;
  start?: string;
  end?: string;
}

/** One place the request names. */
export interface IntentPlace {
  name: string;
  role?: 'area' | 'origin' | 'destination' | 'stop';
}

/**
 * Where. `current`: near the device (location is asked for); `place`: one
 * named place; `places`: several (e.g. a trip's origin and destination).
 */
export interface IntentWhere {
  kind: 'current' | 'place' | 'places';
  places: IntentPlace[];
}

/**
 * What the user wants, understood with the six W's in mind (the
 * `understand-intent` endpoint). A W that does not apply is `null`.
 */
export interface AgentIntent {
  /** Whether this request requires the device's current location (`where.kind === 'current'`). */
  location_needed: boolean;
  /** Lowercase slug, e.g. `recipe`. */
  intent: string;
  /** raidr site labels that can answer it, most relevant first. */
  labels: string[];
  slots: IntentSlot[];
  resultKind: ResultKind;
  /** Search query to send to the sites. */
  query: string;
  /** The action, e.g. `find events`. */
  what: string;
  who: IntentWho | null;
  /** Constraints or preferences, e.g. `cheapest`, `under $2000/month`. */
  how: string | null;
  when: IntentWhen | null;
  where: IntentWhere | null;
  why: string | null;
  selection: SelectionMode;
  /**
   * The language the request is written in (BCP 47: `en`, `de`, `ja`,
   * `zh-Hant`). Everything the agent writes for the user (site reasons, form
   * labels, result summaries) is in it. Absent on intents from before it.
   */
  language?: string;
}

/** How a site's signed-in token travels (raidr's `ApiManifestAuth.style`). */
export type SiteAuthStyle = 'none' | 'bearer' | 'header' | 'cookie' | 'query';

/**
 * A catalog API that needs the user's own API key (`credentialType: 'api_key'`).
 * The agent backend lists these so the app's settings can offer a key field
 * per provider dynamically — no hard-coded provider list. All fields come from
 * the published manifest the indexer built from the API's documentation.
 */
export interface KeyProvider {
  apiHost: string;
  title: string;
  /** One line on what the API returns, from the manifest. */
  description?: string;
  /** How the key travels upstream. */
  authStyle: SiteAuthStyle;
  /** Where the user obtains the key (the provider's doc/signup page), if known. */
  keyUrl?: string;
  /** Present for reviewed providers with a free plan. */
  freePlan?: boolean;
  pricingUrl?: string;
  categories?: string[];
}

/** The server chooses the adapter. Older responses default to site_api. */
export type IntentMethod = 'site_api' | 'site_mcp' | 'free_api';

/** One source the user can pick, described by a raidr API manifest. */
export interface CandidateSite {
  executionMethod?: IntentMethod;
  apiHost: string;
  title: string;
  description: string;
  labels: string[];
  /** The websites behind this API, e.g. `https://suno.com`. */
  siteOrigins: string[];
  toolCount: number;
  /** `none`: usable without signing in. */
  authStyle: SiteAuthStyle;
  /** Why it was suggested for this intent (from site ranking). */
  reason?: string;
  /**
   * The site's largest raster icon (apple-touch-icon, web-app manifest icon
   * or favicon), absolute https. Absent when none was found.
   */
  iconUrl?: string;
  /**
   * Web search results on this site for the request (at most 3), when the
   * `plan-search` step chose to search and the search found the site.
   */
  searchHits?: SearchHit[];
}

// =============================================================================
// Routing (the agent backend's POST /route, backed by raidr_api POST /route)
// =============================================================================

/** Body of the agent backend's `POST /route`: the user's request in their words. */
export interface AgentRouteRequest {
  /** Structured intent and destination returned by /intent. */
  intent?: AgentIntent;
  targetCountry?: string;
  /** Reviewed provider host names only. Credentials are supplied at execution. */
  connectedProviders?: string[];
  request: string;
  /** Optional domain/brand hints parsed from the request. */
  originHints?: string[];
  /**
   * The catalog label slugs the `/intent` step resolved (e.g.
   * `["concerts","tickets"]`). Sent so raidr_api adds a label recall arm and
   * ranking signal, surfacing category-right hosts however the request is worded.
   */
  labels?: string[];
  /**
   * ISO-3166 alpha-2 of the user's region (e.g. `US`). Routed sites that serve
   * only other markets are dropped — the same service-area gate `/intent` applies.
   */
  country?: string;
  /**
   * BCP-47 primary language subtag of the request (e.g. `en`). A soft signal:
   * a site that is not language-flexible and serves no matching language is
   * down-ranked, never cut (region is the hard gate).
   */
  language?: string;
  /**
   * Hosts the client already knows are the best-known providers for this
   * request — the apiHosts of `/intent`'s own candidates (e.g. `lu.ma`,
   * `eventbrite.com`). `/intent` resolves these via the model's `plan-search`
   * + `knownSites`, but the Sites screen feeds off `/route`; sending them here
   * force-recalls them into the routed bundle with their real tools and auth
   * and floats them to the top, so a model-named canonical provider actually
   * reaches Prepare/Run instead of being dropped by vector distance.
   */
  knownHosts?: string[];
}

/** Why a routed tool is in the bundle. */
export type RoutedToolReason = 'ranked' | 'dependency';

/** One tool in a routed server bundle. */
export interface RoutedTool {
  /** `ApiManifestTool.name`. */
  name: string;
  description: string;
  reason: RoutedToolReason;
  /** Relevance score; absent for a pulled dependency. */
  score?: number;
}

/** One server in the routed bundle, with whether the user can already use it. */
export interface RoutedServer {
  executionMethod?: IntentMethod;
  apiHost: string;
  title: string;
  description: string;
  labels: string[];
  authStyle: SiteAuthStyle;
  /** Whether the caller's credentials already satisfy this server's auth. */
  satisfied: boolean;
  /** Where to sign in when `satisfied` is false. */
  loginDomain?: string;
  /** How to obtain the credential, in plain words. */
  authHint?: string;
  /** Ranked tools plus any pulled dependencies, most relevant first. */
  tools: RoutedTool[];
}

/** Response of the agent backend's `POST /route`: the ranked bundle, best server first. */
export interface AgentRouteResult {
  request: string;
  servers: RoutedServer[];
}

/**
 * The `plan-search` step's decision: search the web first for this request.
 * A request naming a specific thing (an artist's concert tickets, a product
 * model) benefits; a generic one ("events around me") does not, and gets no
 * plan.
 */
export interface SearchPlan {
  /** The query to send, in the language people in `country` search in. */
  query: string;
  /**
   * ISO 3166-1 alpha-2 of the region whose web to search (`CN` gets Chinese
   * sites), usually the user's; null searches worldwide.
   */
  country: string | null;
  /** Why searching helps (for logs and the UI). */
  reason: string;
}

/** One web search result. */
export interface SearchHit {
  /** Absolute http(s) URL. */
  url: string;
  title: string;
  snippet: string;
}

/** What the optional search did for `POST /intent`. */
export interface SearchSummary {
  query: string;
  country: string | null;
  /** Results the engine returned. */
  hits: number;
  /** Catalog sites (apiHosts) the results led to. */
  matched: string[];
  /** Result origins not in the catalog, queued for crawling. */
  queued: string[];
  /** Set when the search itself failed (the flow went on without it). */
  error?: string;
}

/** Body of `POST /intent`. */
export interface IntentRequest {
  /** Reviewed provider host names only. Credentials are supplied at execution. */
  connectedProviders?: string[];
  request: string;
  /** ISO 3166-1 alpha-2 of the device's region, e.g. `US`. Ranks sites. */
  country?: string;
  /** BCP 47, e.g. `en-US`. */
  locale?: string;
  /** IANA zone, e.g. `America/Los_Angeles`; resolves `when`. */
  timeZone?: string;
  /** ISO 8601 of the device clock; resolves `when`. */
  now?: string;
}

/** Answer of `POST /intent`. */
export interface IntentResponse {
  /** ISO country when the destination differs from the device region. */
  targetCountry?: string;
  intent: AgentIntent;
  candidates: CandidateSite[];
  /** Present when the request was searched first (`plan-search`). */
  search?: SearchSummary;
}

/**
 * What the app needs to sign the user in to a site in a web view and
 * recognise the token: `GET /sites/:apiHost/auth`.
 */
export interface SiteAuthInfo {
  apiHost: string;
  /** Page to open; the site's home page when no login page is known. */
  loginUrl: string;
  auth: {
    style: SiteAuthStyle;
    headerName?: string;
    cookieName?: string;
    tokenPrefix?: string;
  };
  /** Path templates of endpoints that only answer when signed in. */
  userPaths: string[];
}

/** A site chosen for a run, with the user's token when it needs one. */
export interface RunSiteSelection {
  apiHost: string;
  /** The site token from the device's secure storage. Used for this run only, never stored. */
  token?: string;
  /** Tools `prepare` chose, most useful first; the planner sees these first. */
  tools?: string[];
}

/** The run's input, sent alongside the AI SDK chat request to `POST /runs`. */
export interface RunRequest {
  request: string;
  intent: AgentIntent;
  /** Sent only after foreground location permission is granted. */
  location?: GeoLocation;
  sites: RunSiteSelection[];
  /** The user's answers to the prepared form, keyed by {@link FormField.name}. */
  inputs?: Record<string, FormValue>;
}

// =============================================================================
// Prepare: per chosen site, which tools, whether sign-in is needed, which inputs
// =============================================================================

/** Per-endpoint auth from raidr's API docs (`ApiEndpoint.auth`). */
export type ToolAuth = 'none' | 'user' | 'api_key';

/** A value the user entered in the prepared form. */
export type FormValue = string | number | boolean | string[];

export type FormFieldType =
  | 'text'
  | 'number'
  | 'date'
  | 'datetime'
  | 'select'
  | 'multiselect'
  | 'boolean';

/**
 * One input the user is asked for before the run. Names are canonical
 * snake_case (`category`, `keyword`, `start_date`, `price_max`, `party_size`…)
 * so the same field from several sites is asked once.
 */
export interface FormField {
  name: string;
  label: string;
  type: FormFieldType;
  required: boolean;
  description?: string;
  options?: { value: string; label: string }[];
  /** Prefilled from the intent when it already says it. */
  default?: FormValue;
}

/**
 * Whether a site needs the user signed in for this request:
 * `required` — the request is about the user's own data (or every useful tool is signed-in only);
 * `fallback` — tools are flagged signed-in but the request is public: run without asking (with a stored token if the user has one), ask only on 401/403;
 * `none`.
 */
export type SiteLogin = 'required' | 'fallback' | 'none';

/** `prepare` result for one site. */
export interface SitePlan {
  apiHost: string;
  title: string;
  tools: string[];
  login: SiteLogin;
  /** A provider-issued API key is entered in Settings, never captured by login. */
  credentialType?: 'api_key';
  /** Shown to the user when `login !== 'none'`. */
  loginReason?: string;
  /** Set when the site cannot serve this request (it is then left out). */
  unsupported?: string;
}

/** Body of `POST /prepare`. */
export interface PrepareRequest {
  request: string;
  intent: AgentIntent;
  sites: string[];
  /**
   * The next-best candidates, in order. When fewer than three of `sites` can
   * serve the request the server prepares these too and adds the ones that
   * can to the answer.
   */
  alternates?: string[];
  location?: GeoLocation;
}

/** Answer of `POST /prepare`: per-site plans plus one merged form. */
export interface PrepareResponse {
  sites: SitePlan[];
  form: FormField[];
}

/** An API response field: `endpoint` is the endpoint key (`GET /event/{id}`), `field` a dotted path with `[]` for array items (`entries[].event.url`). */
export interface ResponseFieldRef {
  endpoint: string;
  field: string;
}

/**
 * A page on the site (raidr `SiteRoute`), found by raidr_crawler in the site's
 * routing code. Results get their page URL from these deterministically:
 * a `urlFields` value read from the result's response item, or `url` filled
 * from the item's fields named by each param's `sources`. Never generated.
 */
export interface SitePageRoute {
  /** Absolute template, e.g. `https://luma.com/{slug}`. */
  url: string;
  description?: string;
  params: { name: string; description?: string; sources: ResponseFieldRef[] }[];
  /** Response fields that hold this page's full URL. */
  urlFields: ResponseFieldRef[];
  /** How raidr found the route, strongest first (`router` > `code` > `response` > `visited` > `link`); ranks routes. */
  sources?: SitePageRouteSource[];
  /** Query parameter names the site adds to this URL; fewer is preferred. */
  query?: string[];
}

/** raidr's `SiteRouteSource`: how a route was found, strongest first. */
export type SitePageRouteSource =
  'router' | 'code' | 'response' | 'visited' | 'link';

/** Every {@link SitePageRouteSource}, strongest first. */
export const SITE_PAGE_ROUTE_SOURCES: readonly SitePageRouteSource[] = [
  'router',
  'code',
  'response',
  'visited',
  'link',
];

/**
 * Where a result came from, so its page URL can be built from the raw
 * response: the call, and the JSON path of the item inside its body
 * (`entries[3]`, or `` for the whole body).
 */
export interface ResultSource {
  callId: string;
  tool: string;
  /** The tool's endpoint key (`GET /discover/bootstrap-page`). */
  endpoint: string;
  itemPath: string;
}

/** Everything the agent needs about one site: `GET /sites/:apiHost/context`. */
export interface SiteContext {
  executionMethod?: IntentMethod;
  manifest: ApiManifest;
  /** Tool name → its endpoint's auth; tools without an API-doc match are absent. */
  toolAuth: Record<string, ToolAuth>;
  /** Page routes of the site's origins (capped). */
  routes: SitePageRoute[];
}

/** Geographic coordinates in decimal degrees. */
export interface GeoLocation {
  latitude: number;
  longitude: number;
  accuracy?: number;
}

export interface RecipeDetails {
  /** With amounts, e.g. `200 g rice noodles`. */
  ingredients: string[];
  steps: string[];
  totalMinutes: number | null;
  servings: number | null;
}

export interface ResultField {
  label: string;
  value: string;
}

/** One answer card. */
export interface ResultItem {
  /** Location of this result, when the extractor can identify one. */
  location?: GeoLocation | null;
  id: string;
  apiHost: string;
  siteTitle: string;
  title: string;
  summary: string;
  /** Absolute URL or empty. */
  imageUrl: string;
  /** Absolute URL or empty. */
  sourceUrl: string;
  /**
   * The result's page on the site, built from {@link SitePageRoute}s and the
   * raw response item (host is one of the site's origins); empty when no route
   * maps to the item. Opened in the browser.
   */
  pageUrl: string;
  source?: ResultSource;
  /** Filled for `recipe` results. */
  recipe: RecipeDetails | null;
  fields: ResultField[];
}

export type SiteRunStatus =
  'queued' | 'planning' | 'calling' | 'extracting' | 'done' | 'failed';

/** Stream part `data-site-status`: one site's progress (id = apiHost, so it updates in place). */
export interface SiteStatusData {
  apiHost: string;
  title: string;
  status: SiteRunStatus;
  /** Why it failed, or what it is doing. */
  message?: string;
  resultCount?: number;
  /**
   * Set on a failed site when every call it made was refused with 401/403:
   * the app offers "Sign in to <site> and retry".
   */
  needsSignIn?: boolean;
}

/** Stream part `data-call`: one API call (id = callId, so it updates in place). */
export interface CallData {
  callId: string;
  apiHost: string;
  tool: string;
  arguments: Record<string, unknown>;
  status: 'running' | 'ok' | 'error';
  /** Upstream HTTP status, when the call reached the site. */
  httpStatus?: number;
  durationMs?: number;
}

/** Stream part `data-run`: the run as a whole. */
export interface RunData {
  runId: string;
  status: 'running' | 'done' | 'failed';
  resultCount?: number;
}

/** Stream part `data-best` (`best`/`single` runs): the chosen result. */
export interface BestData {
  resultId: string;
  reason: string;
}

/** One copy of a merged result: which result, and what sets it apart. */
export interface ResultGroupMember {
  resultId: string;
  /** Short difference from the other copies, e.g. "$85 · GA"; '' when none. */
  note: string;
}

/**
 * Results that are the same thing (the same concert on two ticket sites),
 * shown as one item. `members[0]` is the one the item shows; at least two.
 */
export interface ResultGroup {
  members: ResultGroupMember[];
}

/**
 * Stream part `data-groups` (`all` runs, after every site finished): the
 * duplicates merged by the `dedupe` step. Results in no group stand alone.
 */
export interface GroupsData {
  groups: ResultGroup[];
}

/** The custom data parts of a run's UI message stream (`data-<key>`). */
export type RaidrAgentDataParts = {
  run: RunData;
  'site-status': SiteStatusData;
  call: CallData;
  result: ResultItem;
  best: BestData;
  groups: GroupsData;
};

export type RunStatus = 'running' | 'done' | 'failed';

/** `GET /runs` row. */
export interface RunSummary {
  id: string;
  request: string;
  intent: AgentIntent;
  status: RunStatus;
  siteCount: number;
  resultCount: number;
  createdAt: string;
  finishedAt: string | null;
}

/** `GET /runs/:id`. */
export interface RunDetail extends RunSummary {
  sites: Array<{
    apiHost: string;
    status: SiteRunStatus;
    error: string | null;
  }>;
  results: ResultItem[];
  best?: BestData | null;
  /** Merged duplicates of an `all` run; absent or [] when none. */
  groups?: ResultGroup[];
}

// =============================================================================
// Local mode: the device calls the LLM provider and the sites itself
// =============================================================================

/** Providers the app can call directly with the user's own key. */
export type LocalLlmProvider =
  'openai' | 'anthropic' | 'deepseek' | 'openrouter';

/** Every {@link LocalLlmProvider}, in the app's default order. */
export const LOCAL_LLM_PROVIDERS: readonly LocalLlmProvider[] = [
  'openai',
  'anthropic',
  'deepseek',
  'openrouter',
];

/** One model decision in the agent flow (one ShapeShyft endpoint each). */
export type AgentStep =
  | 'understand'
  | 'plan-search'
  | 'rank-sites'
  | 'prepare'
  | 'plan'
  | 'extract'
  | 'pick-best'
  | 'dedupe'
  | 'site-regions';

export const AGENT_STEPS: readonly AgentStep[] = [
  'understand',
  'plan-search',
  'rank-sites',
  'prepare',
  'plan',
  'extract',
  'pick-best',
  'dedupe',
  'site-regions',
];

/**
 * Where a website serves people: everywhere, or only some countries. Known
 * per registrable domain (`sympla.com.br`, `africatickets.org`), so a site's
 * API hosts share it. Sites are left out of a request for a country they do
 * not serve.
 */
export interface SiteServiceArea {
  /** Registrable domain, lower-case (`eventbrite.com`, `ticketpro.co.za`). */
  domain: string;
  /** Serves users in any country. */
  global: boolean;
  /** ISO 3166-1 alpha-2 codes it serves when not global (upper-case). */
  countries: string[];
}

/** Body of `POST /llm/payload`. For `understand` the server adds `vocabulary` itself. */
export interface LlmPayloadRequest {
  step: AgentStep;
  input: Record<string, unknown>;
  provider: LocalLlmProvider;
  model?: string;
}

/**
 * The provider request ShapeShyft `/prompt` builds: the device adds the auth
 * header (`auth.header: auth.prefix + key`) and sends it. A structural copy
 * of ShapeShyft's `AiProviderRequest` (whose `provider` is its `LlmProvider`).
 */
export interface AiProviderRequest {
  provider: string;
  model: string;
  method: 'POST';
  /** Full chat URL. */
  url: string;
  /** Non-secret headers, e.g. `content-type`, `anthropic-version`. */
  headers: Record<string, string>;
  /** Where the user's key goes: `{ header: 'Authorization', prefix: 'Bearer ' }` or `{ header: 'x-api-key', prefix: '' }`. */
  auth: { header: string; prefix: string };
  /** Exactly what a server-side invoke would send. */
  body: Record<string, unknown>;
}

/** Answer of `POST /llm/payload`. */
export interface LlmPayloadResponse {
  request: AiProviderRequest;
}

/**
 * Body of `POST /agent/step`: one decision of the client-side agentic loop,
 * made with this server's key through the managed `agent` ShapeShyft endpoint
 * (the cloud route — no user key). The loop itself and all site calls stay on
 * the device; only this single model decision is delegated to the server.
 */
export interface AgentStepRequest {
  /**
   * The dynamic decision inputs the managed `agent` prompt interpolates —
   * `goal`, `tools`, `memory`, `observations`, and optional `context`. The
   * prompt and output schema live on the endpoint, so this is data only.
   */
  input: Record<string, unknown>;
}

/**
 * Answer of `POST /agent/step`: the model's structured decision
 * (`{ thought, action?, done, respond? }`). Untrusted — the caller validates
 * and coerces it.
 */
export interface AgentStepResponse {
  output: unknown;
}

/** Body of `POST /candidates`: the intent's labels, most relevant first. Unranked label matches (local mode ranks them with `rank-sites`). */
export interface CandidatesRequest {
  labels: string[];
}

/** Body of `POST /runs/import`: a run the device ran locally, for History. */
export interface RunImportRequest {
  request: string;
  intent: AgentIntent;
  status: 'done' | 'failed';
  /** ISO 8601. */
  createdAt: string;
  /** ISO 8601. */
  finishedAt: string;
  sites: { apiHost: string; status: 'done' | 'failed'; error?: string }[];
  /** Finished calls only (`ok` or `error`). */
  calls: CallData[];
  results: ResultItem[];
  best?: BestData | null;
  groups?: ResultGroup[];
}

/**
 * Caps `POST /runs/import` enforces (the server answers 400 above them).
 * `sites` matches `POST /runs`; a run plans at most 4 rounds of 3 calls per
 * site and extracts at most 10 results per site.
 */
export const RUN_IMPORT_LIMITS = {
  sites: 8,
  calls: 200,
  results: 100,
} as const;

/**
 * Answer of `GET /sites/:apiHost/icon`: the domain the site is known by (its
 * first origin's host without `www.`) and its largest raster icon, or null.
 */
export interface SiteIconResponse {
  domain: string;
  iconUrl: string | null;
}

/**
 * One row of `GET /sites/search?q=`: a site whose domain contains the query
 * and that has something to sign in to (`authStyle` is never `'none'`).
 * `apiHost` is what `GET /sites/:apiHost/auth` and the login web view take.
 */
export interface SiteSearchHit {
  /** The site's host without `www.` (`suno.com`). */
  domain: string;
  origin: string;
  apiHost: string;
  title: string;
  authStyle: SiteAuthStyle;
}

/** Answer of `POST /runs/import`. */
export interface RunImportResponse {
  runId: string;
}

// =============================================================================
// Saved agents (synced settings)
//
// A saved agent is a reusable run definition — effectively a {@link RunRequest}
// minus the per-run site tokens (which always come from the device's secure
// storage at run time), plus a name and an optional schedule. The server only
// stores the whole {@link SavedAgentsDocument} per user as an opaque settings
// blob so a user's agents follow them across devices; it never schedules or
// executes anything. All scheduling and execution happen on the client.
// =============================================================================

/**
 * How a saved agent runs: `retrieval` replays the one-shot retrieval flow (the
 * default); `autonomous` runs the client-side agentic tool-use loop that can
 * take actions and keep per-agent memory (requires the user's own LLM key).
 */
export type AgentMode = 'retrieval' | 'autonomous';

export const AGENT_MODES: readonly AgentMode[] = [
  'retrieval',
  'autonomous',
] as const;

/** How often a saved agent's schedule fires. */
export type AgentScheduleKind = 'interval' | 'daily' | 'weekly';

export const AGENT_SCHEDULE_KINDS: readonly AgentScheduleKind[] = [
  'interval',
  'daily',
  'weekly',
] as const;

/**
 * A saved agent's schedule. The client computes {@link nextRunAt} and runs the
 * agent when it is due while the app process is alive; the server never reads
 * these fields.
 */
export interface AgentSchedule {
  /** When false, the schedule is kept but does not fire. */
  enabled: boolean;
  kind: AgentScheduleKind;
  /** For `kind: 'interval'`: minutes between runs (>= 1). */
  intervalMinutes?: number;
  /** For `kind: 'daily' | 'weekly'`: local time of day, `"HH:mm"` (24h). */
  timeOfDay?: string;
  /** For `kind: 'weekly'`: days to fire, 0 = Sunday … 6 = Saturday. */
  daysOfWeek?: number[];
  /** IANA time zone the `daily`/`weekly` time is interpreted in. */
  timeZone?: string;
  /** ISO 8601 of the last completed run, or null if it has never run. */
  lastRunAt?: string | null;
  /** ISO 8601 the client computed for the next run, or null. */
  nextRunAt?: string | null;
}

/** A site a saved agent runs, without the per-run token ({@link RunSiteSelection} minus `token`). */
export interface SavedAgentSite {
  apiHost: string;
  /** Tools `prepare` chose, most useful first. */
  tools?: string[];
}

/**
 * A reusable, user-named agent. Run by rebuilding a {@link RunRequest} from it:
 * re-fetch each site's token from secure storage, then run cloud or local as
 * usual. No secrets are ever stored on a saved agent.
 */
export interface SavedAgent {
  /** Client-generated stable id (uuid). */
  id: string;
  /** User-facing name. */
  name: string;
  /** Optional free-form user tags. */
  tags?: string[];
  /** How the agent runs; absent/`retrieval` is the default one-shot flow. */
  mode?: AgentMode;
  /** For an autonomous agent: the natural-language goal (defaults to `request`). */
  goal?: string;
  request: string;
  intent: AgentIntent;
  sites: SavedAgentSite[];
  /** The user's answers to the prepared form, keyed by {@link FormField.name}. */
  inputs: Record<string, FormValue>;
  /** Captured at save time for a location-based run; re-fetched later if stale. */
  location?: GeoLocation;
  /** Optional recurring schedule; null/absent means run on demand only. */
  schedule?: AgentSchedule | null;
  /** ISO 8601. */
  createdAt: string;
  /** ISO 8601; bumped on every edit. Used for last-write-wins sync merges. */
  updatedAt: string;
}

/** The current {@link SavedAgentsDocument.version}. */
export const SAVED_AGENTS_DOCUMENT_VERSION = 1;

/**
 * The per-user settings blob the server stores and syncs. The server treats
 * `agents` as opaque; the client owns its shape and merges by
 * {@link SavedAgent.updatedAt}.
 */
export interface SavedAgentsDocument {
  version: number;
  agents: SavedAgent[];
  /** ISO 8601 of the last write by any device. */
  updatedAt: string;
}

/** Caps `PUT /agent-settings` enforces (the server answers 400 above them). */
export const SAVED_AGENTS_LIMITS = {
  agents: 200,
  /** Approximate max body size in bytes. */
  bytes: 1_000_000,
} as const;

/** Body of `PUT /api/v1/agent-settings`: the full settings blob to persist. */
export type PutAgentSettingsRequest = SavedAgentsDocument;

/** Answer of `GET /api/v1/agent-settings` and `PUT /api/v1/agent-settings`. */
export type AgentSettingsResponse = SavedAgentsDocument;
