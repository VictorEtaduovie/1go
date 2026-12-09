# Supabase Edge Function type-checking

The app TypeScript project (`tsconfig.json`) intentionally excludes this folder because Supabase Edge Functions run in the Deno runtime, not the React Native/Expo runtime.

Check these functions using the Supabase/Deno toolchain instead of `npx tsc --noEmit`. From the project root, run:

```bash
deno check supabase/functions/check-account-email/index.ts
deno check supabase/functions/dev-reset-password/index.ts
```

Do not replace `Deno.serve`, `Deno.env`, or the Deno remote module imports with React Native shims.
