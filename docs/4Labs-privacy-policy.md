# 4Labs privacy policy: Cortex Pinterest import

Effective 22 December 2026

Cortex is a personal, self-hosted app made by 4Labs. Its Pinterest import
reads the owner's own boards and pins and copies them into a private
library on the owner's server. It only reads, and nothing is sold or
shared.

## Who runs it

Cortex is a self-hosted suite of personal apps. This policy covers the
Pinterest app registered by 4Labs, the maintainer of this repository, who
runs Cortex on their own server for their own use. It is not a commercial
service, it has no ads, and it is not offered to the public.

Anyone else who self-hosts Cortex registers their own Pinterest app, and
their data stays on their own server, under their control.

## What it reads from Pinterest

After you sign in with Pinterest and approve access, Cortex reads:

- your account name and account type
- your boards, including secret boards, so you can choose which to import
- the pins on the boards you choose: title, description, link, images and
  the date saved

It asks for read-only scopes: `user_accounts:read`, `boards:read`,
`boards:read_secret`, `pins:read` and `pins:read_secret`. It never creates,
edits or deletes anything on Pinterest, and it never posts for you.

## How the data is used

Pins become bookmarks in the owner's Cortex library, with one collection
for each imported board, so they can be organised and searched. If the
owner chooses, pictures and videos are downloaded slowly to the same server
so they're kept locally. A later import adds only pins that are new since
the last one.

## Where it's kept and how it's protected

Everything stays on the owner's own server. The Pinterest sign-in tokens
and the app secret are encrypted there (AES-GCM) and are never sent to the
browser. Access to Cortex requires the owner's own sign-in.

## Sharing

Pinterest data is not sold, rented or shared with anyone. It isn't used
for advertising, analytics, profiling or training AI models.

## How long it's kept and how to delete it

- Signing out of Pinterest in Cortex deletes the stored tokens straight
  away.
- Removing the Pinterest app in Cortex also deletes the stored app ID and
  secret.
- Imported bookmarks stay until the owner deletes them, which they can do
  at any time.
- You can also remove Cortex's access from your Pinterest account
  settings, under apps.

## Changes

If this policy changes, the new version will be published at this address
with a new effective date.

## Contact

Questions about this policy: open an issue at
https://github.com/Fergtato/cortex/issues.
