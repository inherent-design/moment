import type { IntegrationPort } from '../contracts/index.js';
export function createIntegration(options?: { credentialFile?: string | null; localReadGuards?: boolean }): IntegrationPort;
