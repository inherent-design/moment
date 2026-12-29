import type { CatalogIdentity, ServicePort } from '../contracts/index.js';
export interface ServiceOptions {
  root?: string;
  credentialFile?: string;
  startupMillis?: number;
  expectedCatalog?: CatalogIdentity;
  /** Enable local read guards on a new macOS service. Existing instances keep their settings. */
  localReadGuards?: boolean;
}
export function createService(options?: ServiceOptions): ServicePort;
