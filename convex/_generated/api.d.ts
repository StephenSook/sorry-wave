/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accounts from "../accounts.js";
import type * as clerk from "../clerk.js";
import type * as clerkData from "../clerkData.js";
import type * as corners from "../corners.js";
import type * as crons from "../crons.js";
import type * as gateway from "../gateway.js";
import type * as geo from "../geo.js";
import type * as health from "../health.js";
import type * as http from "../http.js";
import type * as kernel from "../kernel.js";
import type * as limits from "../limits.js";
import type * as localDate from "../localDate.js";
import type * as mastraEvalRun from "../mastraEvalRun.js";
import type * as mastraEvals from "../mastraEvals.js";
import type * as mastraStorage from "../mastraStorage.js";
import type * as models from "../models.js";
import type * as parse_corners from "../parse/corners.js";
import type * as parse_gatewayCheck from "../parse/gatewayCheck.js";
import type * as parse_grammar from "../parse/grammar.js";
import type * as parse_keyterms from "../parse/keyterms.js";
import type * as parse_lexicon from "../parse/lexicon.js";
import type * as parse_roadUsers from "../parse/roadUsers.js";
import type * as parse_scrub from "../parse/scrub.js";
import type * as parse_wilson from "../parse/wilson.js";
import type * as photon from "../photon.js";
import type * as photonData from "../photonData.js";
import type * as photonSeats from "../photonSeats.js";
import type * as photonText from "../photonText.js";
import type * as photonTurn from "../photonTurn.js";
import type * as photonVoice from "../photonVoice.js";
import type * as photonWebhook from "../photonWebhook.js";
import type * as places from "../places.js";
import type * as presence from "../presence.js";
import type * as presenceRules from "../presenceRules.js";
import type * as proof from "../proof.js";
import type * as recordsRefresh from "../recordsRefresh.js";
import type * as rooms from "../rooms.js";
import type * as seed from "../seed.js";
import type * as sentryCron from "../sentryCron.js";
import type * as socrataParse from "../socrataParse.js";
import type * as speech from "../speech.js";
import type * as stories from "../stories.js";
import type * as tallies from "../tallies.js";
import type * as timings from "../timings.js";
import type * as wordsRescrub from "../wordsRescrub.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accounts: typeof accounts;
  clerk: typeof clerk;
  clerkData: typeof clerkData;
  corners: typeof corners;
  crons: typeof crons;
  gateway: typeof gateway;
  geo: typeof geo;
  health: typeof health;
  http: typeof http;
  kernel: typeof kernel;
  limits: typeof limits;
  localDate: typeof localDate;
  mastraEvalRun: typeof mastraEvalRun;
  mastraEvals: typeof mastraEvals;
  mastraStorage: typeof mastraStorage;
  models: typeof models;
  "parse/corners": typeof parse_corners;
  "parse/gatewayCheck": typeof parse_gatewayCheck;
  "parse/grammar": typeof parse_grammar;
  "parse/keyterms": typeof parse_keyterms;
  "parse/lexicon": typeof parse_lexicon;
  "parse/roadUsers": typeof parse_roadUsers;
  "parse/scrub": typeof parse_scrub;
  "parse/wilson": typeof parse_wilson;
  photon: typeof photon;
  photonData: typeof photonData;
  photonSeats: typeof photonSeats;
  photonText: typeof photonText;
  photonTurn: typeof photonTurn;
  photonVoice: typeof photonVoice;
  photonWebhook: typeof photonWebhook;
  places: typeof places;
  presence: typeof presence;
  presenceRules: typeof presenceRules;
  proof: typeof proof;
  recordsRefresh: typeof recordsRefresh;
  rooms: typeof rooms;
  seed: typeof seed;
  sentryCron: typeof sentryCron;
  socrataParse: typeof socrataParse;
  speech: typeof speech;
  stories: typeof stories;
  tallies: typeof tallies;
  timings: typeof timings;
  wordsRescrub: typeof wordsRescrub;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  staticHosting: import("@convex-dev/static-hosting/_generated/component.js").ComponentApi<"staticHosting">;
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
  photon: import("@photon-ai/convex/_generated/component.js").ComponentApi<"photon">;
  geospatial: import("@convex-dev/geospatial/_generated/component.js").ComponentApi<"geospatial">;
  presence: import("@convex-dev/presence/_generated/component.js").ComponentApi<"presence">;
};
