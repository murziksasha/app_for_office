import { useRef, type MutableRefObject } from 'react';

/**
 * Returns a ref that always holds the latest value. Effects that should not
 * re-run when a callback or object changes can read `ref.current` instead of
 * listing it as a dependency.
 */
export function useLatest<T>(value: T): MutableRefObject<T> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
