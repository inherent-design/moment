import type { Input, Method, MomentClient, Output, SurfaceInput, SurfaceOperation, ManagedClient, SurfaceOutput, Result } from '../contracts/index.js';

export interface ClientOptions {
  token?: string;
  credentialFile?: string;
  timeoutMillis?: number;
  id?: string;
}
export type RpcReply<T> =
  | { jsonrpc: '2.0'; id: string; result: Result<T> }
  | { jsonrpc: '2.0'; id: string | null; error: { code: number; message: string } };

/** Preserve the original generic kernel signature alongside managed calls. */
export function request<M extends Method>(root: string, method: M, input: Input<M>, options?: ClientOptions): Promise<RpcReply<Output<M>>>;
export function request<M extends SurfaceOperation>(root: string, method: M, input: SurfaceInput<M>, options?: ClientOptions): Promise<RpcReply<SurfaceOutput<M>>>;
export function createClient(root: string, options?: ClientOptions): MomentClient & ManagedClient;
