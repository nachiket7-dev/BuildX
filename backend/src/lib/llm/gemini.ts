import { ChatProvider } from './chatProvider';

/** Google puts its errors into a list, which the client cannot read. Undefined for anything else, such as a page of a server in between. */
function errorIn(text: string): string | undefined {
  try {
    const [body] = [JSON.parse(text)].flat();
    return body?.error ? JSON.stringify(body) : undefined;
  } catch {
    return undefined;
  }
}

/** An answer that breaks off ends with an error that is no event, so the client would pass over it. This makes it one. */
function withErrorEvent(body: ReadableStream<Uint8Array>) {
  const isEvent = (line: string) => /^\w*:|^\s*$/.test(line);
  let line = '';
  let others = '';
  return body.pipeThrough(new TextDecoderStream()).pipeThrough(new TransformStream<string, string>({
    transform(text, events) {
      const lines = (line + text).split('\n');
      line = lines.pop()!;
      for (const whole of lines) {
        if (isEvent(whole)) events.enqueue(`${whole}\n`);
        else others += whole;
      }
    },
    flush(events) {
      if (isEvent(line)) events.enqueue(`${line}\n`);
      else others += line;
      const error = errorIn(others);
      if (error) events.enqueue(`\ndata: ${error}\n\n`);
    },
  })).pipeThrough(new TextEncoderStream());
}

/** The text of an error says which limit is used up, and until when. */
const withReadableErrors: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const { status, statusText, headers } = response;
  if (status >= 400) {
    const text = await response.text();
    return new Response(errorIn(text) ?? text, { status, statusText, headers });
  }
  if (!response.body || !headers.get('content-type')?.includes('event-stream')) return response;
  return new Response(withErrorEvent(response.body), { status, statusText, headers });
};

export class GeminiProvider extends ChatProvider {
  constructor(model: string) {
    super(model, ['GEMINI_API_KEY'], 'https://generativelanguage.googleapis.com/v1beta/openai/', 45000);
    // Gemini 4 treats legacy sampling controls as unsupported in OpenAI-compat mode
    // and supports `xhigh` thinking_level via reasoning_effort.
    const isGemini4 = /^gemini-(4-|helium)/i.test(model);
    const isGemma = /^gemma-/i.test(model);
    this.omitTemperature = isGemini4;
    this.supportsReasoningEffort = !isGemma;
    this.supportsXHighReasoning = isGemini4;
    this.send = withReadableErrors;
  }
}
