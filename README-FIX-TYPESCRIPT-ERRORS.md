# Fixes for the 20 TypeScript diagnostics in the supplied terminal report

## Files included

Copy these files into the same paths in the 1Go project:

- `src/theme/colors.ts` — adds backwards-compatible `lightColors` and `darkColors` aliases that follow the active theme.
- `src/components/ChatWallpaper.tsx` — replaces the unsupported `StyleSheet.absoluteFillObject` with `StyleSheet.absoluteFill`.
- `src/lib/offline/media-storage.ts` — removes the unsupported `size` option from `getInfoAsync` and safely reads the returned size.
- `tsconfig.json` — excludes Supabase Edge Functions from the Expo app TypeScript project because they use Deno globals and URL imports.

The Edge Functions are not being ignored as invalid code; they must be checked with Deno separately. See `supabase/functions/README.md`.

## Commands to run

From the project root:

```bash
npx expo install --fix
npx tsc --noEmit
```

Then separately, when Deno is installed:

```bash
deno check supabase/functions/check-account-email/index.ts
deno check supabase/functions/dev-reset-password/index.ts
```

Do not run `npm audit fix --force` just to silence the audit notice. It can introduce breaking dependency upgrades and is unrelated to these TypeScript errors.

## Expected result

The six application-side diagnostics in `phone.tsx`, `ChatWallpaper.tsx`, and `src/lib/offline/media-storage.ts` should be resolved by these patches. The Deno function diagnostics should no longer appear in the app's `npx tsc --noEmit`; they are handled by `deno check` instead.

A full project check still needs to be run in the user's installed project because its exact dependency tree and current files are not available in this workspace.
