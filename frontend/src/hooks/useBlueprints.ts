import { useCallback, useEffect, useMemo } from 'react';
import { useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchBlueprint, fetchCovers, fetchPictures, fetchProjects, setBlueprintVisibility, type ListScope } from '../lib/api';
import { useAuth } from './useAuth';
import { queryKeys } from '../lib/queryKeys';
import type { SavedBlueprint } from '../lib/types';

/** A list of projects. It comes in pages: the next one on request, or all of them if it has to be `complete`. */
export function useBlueprintList(scope: ListScope, { enabled = true, complete = false } = {}) {
  const { user, authReady } = useAuth();
  const { data, error, isPending, isError, isFetching, hasNextPage, refetch, fetchNextPage } = useInfiniteQuery({
    queryKey: [...queryKeys.blueprints.list(scope), scope === 'mine' ? user?.id : 'public'],
    queryFn: ({ pageParam }) => fetchProjects(scope, pageParam),
    initialPageParam: 0,
    getNextPageParam: ({ more }, pages) => (more ? pages.length : undefined),
    enabled: enabled && (scope === 'public' || (authReady && Boolean(user))),
    staleTime: 60_000,
  });
  const loadMore = useCallback(() => void fetchNextPage({ cancelRefetch: false }), [fetchNextPage]);
  useEffect(() => {
    if (complete && hasNextPage && !isFetching && !isError) loadMore();
  }, [complete, hasNextPage, isFetching, isError, loadMore]);
  // A new project moves all others on by one, so the next page may start with one that is here already.
  const items = useMemo(
    () => [...new Map(data?.pages.flatMap((page) => page.items).map((item) => [item.id, item])).values()],
    [data],
  );
  return { items, pages: data?.pages.length ?? 0, hasMore: hasNextPage, error, isPending, isError, isFetching, refetch, loadMore };
}
export type BlueprintList = ReturnType<typeof useBlueprintList>;

/** The pictures for the first pages of a list. They come after the names, and a list works without them. */
export function useCovers(scope: ListScope, pages: number) {
  const { user } = useAuth();
  return useQueries({
    queries: Array.from({ length: pages }, (_, page) => ({
      queryKey: [...queryKeys.blueprints.covers(scope), scope === 'mine' ? user?.id : 'public', page],
      queryFn: () => fetchCovers(scope, page),
      staleTime: 60_000,
    })),
    combine: (answers) => ({
      covers: Object.assign({}, ...answers.map(({ data }) => data)) as Awaited<ReturnType<typeof fetchCovers>>,
      isFetching: answers.some((answer) => answer.isFetching),
    }),
  });
}

/** The pictures of the pages of a project: not there yet, or null if it has none. They come after its texts. */
export function usePictures(id: string | null) {
  const { data, isError } = useQuery({
    queryKey: queryKeys.blueprints.pictures(id ?? ''),
    queryFn: () => fetchPictures(id!),
    enabled: Boolean(id),
    staleTime: 60_000,
  });
  return data === undefined && (!id || isError) ? null : data;
}

const detail = (id: string) => ({ queryKey: queryKeys.blueprints.detail(id), queryFn: () => fetchBlueprint(id) });

export function useBlueprintDetail(id: string | undefined, enabled = true) {
  return useQuery({ ...detail(id ?? ''), enabled: Boolean(id) && enabled, staleTime: 30_000 });
}

/** Asks for a project as it is now. All who ask for it at the same time get the same answer. */
export function useFetchBlueprint() {
  const queryClient = useQueryClient();
  return useCallback((id: string) => queryClient.fetchQuery({ ...detail(id), staleTime: 0 }), [queryClient]);
}

export function useVisibilityMutation(blueprintId: string | null) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (isPublic: boolean) => {
      if (!blueprintId) throw new Error('No blueprint id');
      return setBlueprintVisibility(blueprintId, isPublic);
    },
    onSuccess: (_data, isPublic) => {
      if (!blueprintId) return;
      queryClient.setQueryData<SavedBlueprint>(
        queryKeys.blueprints.detail(blueprintId),
        (old) => (old ? { ...old, isPublic } : old)
      );
      queryClient.invalidateQueries({ queryKey: queryKeys.blueprints.all });
    },
  });
}

export function invalidateBlueprintQueries(
  queryClient: ReturnType<typeof useQueryClient>
) {
  return queryClient.invalidateQueries({ queryKey: queryKeys.blueprints.all });
}
