import { mountFoilPouchGL } from './foilPouchGL';
import type { UnboxContainerDescriptor, UnboxContainerType } from './types';

const registry = new Map<UnboxContainerType, UnboxContainerDescriptor>([
  [
    'FOIL_POUCH',
    {
      type: 'FOIL_POUCH',
      label: '3D Foil Pouch (WebGL2)',
      supported: true,
      mount: mountFoilPouchGL,
    },
  ],
  [
    'MYSTERY_BOX',
    {
      type: 'MYSTERY_BOX',
      label: 'Mystery Box (Reserved Slot)',
      supported: false,
    },
  ],
  [
    'TREASURE_CRATE',
    {
      type: 'TREASURE_CRATE',
      label: 'Treasure Crate (Reserved Slot)',
      supported: false,
    },
  ],
  [
    'ENVELOPE',
    {
      type: 'ENVELOPE',
      label: 'Collector Envelope (Reserved Slot)',
      supported: false,
    },
  ],
]);

export function listUnboxContainers(): UnboxContainerDescriptor[] {
  return Array.from(registry.values());
}

export function registerUnboxContainer(descriptor: UnboxContainerDescriptor): void {
  registry.set(descriptor.type, descriptor);
}

/**
 * Resolves a container renderer by type. If the requested slot is not yet implemented,
 * safely falls back to `FOIL_POUCH` so playback never crashes.
 */
export function resolveUnboxContainer(type?: UnboxContainerType | string | null): UnboxContainerDescriptor {
  const key = String(type ?? 'FOIL_POUCH').toUpperCase() as UnboxContainerType;
  const hit = registry.get(key);
  if (hit && hit.supported && hit.mount) return hit;
  return registry.get('FOIL_POUCH')!;
}
