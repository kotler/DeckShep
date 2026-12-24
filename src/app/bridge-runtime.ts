import type { Config, PressContext } from '../domain/types';
import type { GuardPipeline } from '../guards/pipeline';
import { GuardedBackend } from '../terminals/contract/backend';
import { DeliveryKernel } from './delivery';

export const backendKey = (c: Config) =>
  c.backend +
  '|claude:' +
  String(c.claude?.enabled === true) +
  '|' +
  (c.backend === 'herdr-app'
    ? [
        c.herdrApp?.home || '',
        c.herdrApp?.coreSocketPath || '',
        c.herdrApp?.readbackEnabled === true,
        c.herdrApp?.inputEnabled === true,
      ].join('|')
    : c.backend === 'herdr'
      ? [c.herdr?.socketPath || '', c.herdr?.titleIdentity === true].join('|')
      : c.rexPath || '');

export function attachBridge(
  b: ConstructorParameters<typeof DeliveryKernel>[0] & {
    backendKey: string;
    attachDelivery(kernel: DeliveryKernel): void;
  },
  c: Config,
  generation: number,
  guards: GuardPipeline,
  active: () => PressContext | null,
  beforeTransport?: ConstructorParameters<typeof DeliveryKernel>[4],
) {
  b.backendKey = backendKey(c);
  b.generation = generation;
  b.attachDelivery(
    new DeliveryKernel(
      b,
      guards,
      active,
      c.backend === 'herdr-app'
        ? (driver, authority) => {
            const backend = new GuardedBackend(
              'herdr-app',
              new Set(),
              driver,
              authority,
              'unverified',
            );
            void backend.connect(new AbortController().signal);
            backend.generation = b.generation;
            return backend;
          }
        : undefined,
      beforeTransport,
    ),
  );
}
