import { createAuthClient } from "better-auth/react";
import { adminClient, twoFactorClient } from "better-auth/client/plugins";

/**
 * Better Auth client: same-origin, cookie sessions; apps/server serves it at
 * the default /api/auth. A sign-in that needs a second step answers
 * `{ twoFactorRedirect: true }`, and AuthGate shows the code form.
 */
export const authClient = createAuthClient({
  plugins: [adminClient(), twoFactorClient()],
});
