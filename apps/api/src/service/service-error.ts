// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).

/** A refusal the service API answers with its status and code. */
export class ServiceError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    readonly code: string,
  ) {
    super(code);
  }
}
