import type { LLMMessage } from '../llm/types';

/** Bytes of a conversation, about 30,000 tokens: the files that a usual change touches fit without being read twice. */
const CONVERSATION_BYTES = 120_000;

/** Preserve provider-owned assistant envelopes and call IDs. Only old, rereadable
 * repository tool results, stale check logs, and oversized edit payloads may be
 * compacted; decisions/checks stay in durable state. */
export function compactRepositoryContext(messages: LLMMessage[], threshold = CONVERSATION_BYTES) {
  const size = () => Buffer.byteLength(JSON.stringify(messages), 'utf8');
  const before = size();
  if (before <= threshold) return { messages, compacted: 0, before, after: before };

  const names = new Map<string, string>();
  for (const message of messages) {
    for (const tool of message.tool_calls || []) {
      names.set(tool.id, tool.function.name);
    }
  }

  const copy = messages.slice();
  let compacted = 0;
  const cutoff = Math.max(0, copy.length - 12);

  for (let i = 0; i < cutoff; i++) {
    const message = copy[i];

    // Compact oversized old edit tool-call payloads while keeping strict object identity for small calls.
    if (message.role === 'assistant' && message.tool_calls?.length) {
      let mutatedCalls = false;
      const nextCalls = message.tool_calls.map((tool) => {
        if (
          ['apply_patch', 'apply_patches', 'replace_file'].includes(tool.function.name) &&
          tool.function.arguments.length >= 4000
        ) {
          mutatedCalls = true;
          let path: string | undefined;
          try {
            path = JSON.parse(tool.function.arguments).path;
          } catch {
            path = undefined;
          }
          return {
            ...tool,
            function: {
              ...tool.function,
              arguments: JSON.stringify({
                compacted: true,
                tool: tool.function.name,
                ...(path ? { path } : {}),
              }),
            },
          };
        }
        return tool;
      });
      if (mutatedCalls) {
        copy[i] = { ...message, tool_calls: nextCalls };
        compacted++;
        if (Buffer.byteLength(JSON.stringify(copy), 'utf8') <= threshold) break;
      }
      continue;
    }

    if (message.role !== 'tool' || typeof message.content !== 'string') continue;
    const name = names.get(message.tool_call_id || '');

    if (name === 'run_check' && message.content.length >= 1500) {
      let summary: Record<string, unknown> = { compacted: true, tool: 'run_check' };
      try {
        const parsed = JSON.parse(message.content);
        summary = {
          compacted: true,
          tool: 'run_check',
          kind: parsed.kind,
          project: parsed.project,
          status: parsed.status,
          revision: parsed.revision,
          note: 'Verbose check output omitted to bound context; re-run run_check if full logs are needed.',
        };
      } catch {
        summary.note = 'Verbose check output omitted to bound context.';
      }
      copy[i] = { ...message, content: JSON.stringify(summary) };
      compacted++;
      if (Buffer.byteLength(JSON.stringify(copy), 'utf8') <= threshold) break;
      continue;
    }

    if (
      !['read_file', 'read_files', 'search_code', 'get_project_context', 'find_relevant_files'].includes(name || '') ||
      message.content.length < 1500
    ) {
      continue;
    }

    copy[i] = {
      ...message,
      content: JSON.stringify({
        compacted: true,
        tool: name,
        note: 'Earlier repository output omitted to bound context. Re-run this read/search tool for current source; do not guess omitted content.',
      }),
    };
    compacted++;
    if (Buffer.byteLength(JSON.stringify(copy), 'utf8') <= threshold) break;
  }

  return { messages: copy, compacted, before, after: Buffer.byteLength(JSON.stringify(copy), 'utf8') };
}
