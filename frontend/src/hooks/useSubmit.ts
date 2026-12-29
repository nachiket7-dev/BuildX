import { useCallback, useRef, useState } from 'react';
import { messageOf } from '../lib/request';

/** Something that is sent to the server at the press of a button: whether it is on its way, and what went wrong. */
export function useSubmit() {
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState('');
  const running = useRef(false);

  const submit = useCallback(async (work: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setIsBusy(true);
    setError('');
    try {
      await work();
    } catch (problem) {
      setError(messageOf(problem));
    } finally {
      running.current = false;
      setIsBusy(false);
    }
  }, []);

  return { isBusy, error, setError, submit };
}
