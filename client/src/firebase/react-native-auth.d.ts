// ─── react-native-auth.d.ts ───
// firebase/auth's React Native build exports getReactNativePersistence, but the
// package's TypeScript entry is the browser one, which omits it.
import type { Persistence } from 'firebase/auth';

declare module 'firebase/auth' {
  export function getReactNativePersistence(storage: {
    getItem: (key: string) => Promise<string | null>;
    setItem: (key: string, value: string) => Promise<void>;
    removeItem: (key: string) => Promise<void>;
  }): Persistence;
}
