import type { Input, Method, Output } from './contract.ts';
import type { Rpc } from './rpc.ts';

/** Ask the hub, with the types of the contract. The hub is trusted, so its answers are not checked again. */
export const ask = <M extends Method>(hub: Rpc, method: M, input: Input<M>, timeoutMs?: number): Promise<Output<M>> =>
  hub.call(method, input, timeoutMs) as Promise<Output<M>>;
