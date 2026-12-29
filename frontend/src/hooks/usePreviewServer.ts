import { useQuery } from '@tanstack/react-query';
import { fetchPreviewServer } from '../lib/api';

/**
 * The server half for the preview of a project that has none of its own, because an earlier version
 * of BuildX made it. It is undefined while it is on its way, and null when there is none.
 */
export function usePreviewServer(blueprintId: string | undefined, isNeeded: boolean): Record<string, string> | null | undefined {
  const enabled = Boolean(blueprintId) && isNeeded;
  const { data, isPending } = useQuery({
    queryKey: ['preview-server', blueprintId],
    queryFn: () => fetchPreviewServer(blueprintId!),
    enabled,
    // The blueprint can have changed since the last visit. Nothing starts again if it has not.
    staleTime: 0,
    refetchOnWindowFocus: false,
  });
  return enabled && isPending ? undefined : data ?? null;
}
