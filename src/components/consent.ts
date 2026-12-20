// The consent a person gives on the consent sheet, in the shape the consents table stores.

/** Bump when the consent sheet's words change, so a stored consent names what was shown. */
export const CONSENT_VERSION = 2;

export interface Consent {
  /**
   * The person ticked the box that shares the story: on the public corner, or in a judge room
   * outside the public count. Off unless they tick it.
   */
  publicCorner: boolean;
  /** The kept words are saved with the account. True: the sheet exists to save them. */
  storeWords: boolean;
  /** The sheet carried a model-training disclosure. False: it carries none. */
  trainingDisclosed: boolean;
  version: number;
}
