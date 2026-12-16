// The consent a person gives on the consent sheet, in the shape the consents table stores.

/** Bump when the consent sheet's words change, so a stored consent names what was shown. */
export const CONSENT_VERSION = 1;

export interface Consent {
  /** The person ticked "Show it on the public corner". Off unless they tick it. */
  publicCorner: boolean;
  /** The kept words are saved with the account. True: the sheet exists to save them. */
  storeWords: boolean;
  /** The sheet carried a model-training disclosure. False: it carries none. */
  trainingDisclosed: boolean;
  version: number;
}
