import 'vitest';
import type { TestingLibraryMatchers } from '@testing-library/jest-dom/matchers';

// jest-dom 6 still extends `Assertion<T>`, which has two type parameters in
// Vitest 5. `Matchers` is where Vitest says to add your own.
declare module 'vitest' {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unused-vars -- T must match Vitest's declaration
  interface Matchers<R, T> extends TestingLibraryMatchers<any, R> {}
}
