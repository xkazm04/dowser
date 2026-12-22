// @ts-check
/** The model provider's hourly usage quota is used up (Forge LLMs: 429 FORGE_LLMS_USAGE_QUOTA_EXCEEDED). */
export class ModelQuotaError extends Error {
  constructor() { super('the hourly model quota is used up'); this.name = 'ModelQuotaError'; }
}
