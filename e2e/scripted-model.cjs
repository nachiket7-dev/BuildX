// Stands in for the AI provider, so apps, chat changes and refinements run the real engines offline.
// For an app it writes every file that is asked for. In the chat it reads one file, changes it, checks
// it and finishes. A test can slow it down, make it fail, give the app another title, or have it
// delete a file instead.
const defaults = { delayMs: 0, failure: null, deletes: null, title: 'Our items' };
const behaviour = { ...defaults };
const behave = (next) => Object.assign(behaviour, defaults, next);
let calls = 0;

const say = (text) => ({
  message: { role: 'assistant', content: text }, text, toolCalls: [], finishReason: 'stop', usage: { total_tokens: 100 },
});

function useTool(name, args) {
  const toolCalls = [{ id: `call-${++calls}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }];
  return {
    message: { role: 'assistant', content: null, tool_calls: toolCalls }, text: '', toolCalls, finishReason: 'tool_calls', usage: { total_tokens: 100 },
  };
}

function edit(path, content) {
  if (path !== 'blueprint.json') return `// Written by the scripted model\n${content}`;
  const blueprint = JSON.parse(content);
  blueprint.features.core.push('Waiting list from the scripted model');
  return JSON.stringify(blueprint);
}

async function think(signal) {
  await new Promise((resolve) => setTimeout(resolve, behaviour.delayMs));
  signal?.throwIfAborted();
  if (behaviour.failure) throw Object.assign(new Error(behaviour.failure), { status: parseInt(behaviour.failure, 10) });
}

const EXAMPLES = '```json\n{ "items": [{ "id": "item-1", "title": "Water the plants" }] }\n```';

const itemsPage = () => `\`\`\`tsx
import { useState } from 'react';
import { Button, Input, Page } from '../components/ui';
import { createItem, listItems } from '../lib/api';
import { useAction, useLoad } from '../lib/hooks';

export default function ItemsPage() {
  const items = useLoad(() => listItems());
  const [title, setTitle] = useState('');
  const add = useAction(async () => {
    await createItem({ title });
    setTitle('');
    await items.reload();
  });
  return (
    <Page title="${behaviour.title}">
      <ul>{items.data?.map((item) => <li key={item.id}>{item.title}</li>)}</ul>
      <form onSubmit={(event) => { event.preventDefault(); void add.run(); }}>
        <Input label="Title" value={title} onChange={(event) => setTitle(event.target.value)} />
        <Button type="submit" loading={add.pending}>Add</Button>
      </form>
    </Page>
  );
}
\`\`\``;

/** The provider for all models. `answers` are those of the backend's own tests. */
const scriptedProvider = ({ answerTo, goodCode }) => ({
  turn,
  async *stream(messages, { signal } = {}) {
    await think(signal);
    yield await answerTo(messages, (subject) => {
      if (subject === 'data') return `${goodCode(subject, messages)}\n${EXAMPLES}`;
      return subject.endsWith('/ItemsPage.tsx') ? itemsPage() : undefined;
    });
  },
});

async function turn(messages, { signal } = {}) {
  if (/into its single wishes/.test(messages[0].content)) return say('[]');
  await think(signal);

  const [system, task] = messages.map((message) => String(message.content));
  if (/Independently review/.test(system)) return say('{"findings":[],"limitations":[]}');

  const [path, project] = /Edit only blueprint\.json/.test(task)
    ? ['blueprint.json', '.']
    : [behaviour.deletes ?? 'frontend/src/App.tsx', 'frontend'];
  const lastResult = messages.filter((message) => message.role === 'tool').at(-1)?.content;
  switch (messages.filter((message) => message.role === 'assistant').length) {
    case 0:
      return useTool('read_file', { path });
    case 1: {
      const [about, ...code] = lastResult.split('\n');
      const { fileRevision } = JSON.parse(about);
      if (path === behaviour.deletes) return useTool('delete_file', { path, expectedRevision: fileRevision });
      return useTool('replace_file', { path, expectedRevision: fileRevision, content: edit(path, code.join('\n')) });
    }
    case 2:
      return useTool('define_acceptance', { criteria: [{ id: 'types', description: 'Type checks', project, kind: 'typecheck' }] });
    case 3:
      return useTool('run_check', { kind: 'typecheck', project });
    default:
      return useTool('finish', { summary: 'Change ready' });
  }
}

module.exports = { behave, scriptedProvider };
