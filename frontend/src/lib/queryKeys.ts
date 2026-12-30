import type { ListScope } from './api';

export const queryKeys = {
  blueprints: {
    all: ['blueprints'] as const,
    list: (scope: ListScope) => ['blueprints', 'list', scope] as const,
    covers: (scope: ListScope) => ['blueprints', 'covers', scope] as const,
    detail: (id: string) => ['blueprints', 'detail', id] as const,
    pictures: (id: string) => ['blueprints', 'pictures', id] as const,
  },
};
