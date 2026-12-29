# ATLAS Security Specification (`firestore.rules`)

## Data Invariants
1. Only the verified owner account (`divineakenak2@gmail.com` with `email_verified == true`) may read, list, create, update, or delete any document in `/journal/{entryId}` or `/settings/{userId}`.
2. Every document in `/journal/{entryId}` must include `ownerId == request.auth.uid`, valid `ruleVersion` (`^v[0-9]+\.[0-9]+\.[0-9]+$`), bounded strings, allowed enums, and immutable `ownerId` and `createdAt`.
3. Every document in `/settings/{userId}` must have `userId == request.auth.uid`, `ownerId == request.auth.uid`, bounded numeric risk fields, and server-validated `updatedAt == request.time`.
4. All timestamps (`createdAt`, `updatedAt`) must equal `request.time`.
5. No shadow/unknown fields are allowed on create or update (`hasOnly` + `affectedKeys().hasOnly`).
6. No client order-execution or broker credential fields exist anywhere in the schema.
7. Default-deny catch-all closes every other path (`/{document=**}`).

## Dirty Dozen Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. Unauthenticated read of `/journal/entry_1`.
2. Signed-in user with different email (`attacker@gmail.com`) attempting `create` on `/journal/entry_1`.
3. Spoofed owner email with `email_verified: false` attempting `get` on `/journal/entry_1`.
4. Owner attempting `create` with mismatched `ownerId: "other_uid"`.
5. Shadow field injection (`isAdmin: true` or `placeOrder: true`) on `/journal/entry_1`.
6. Oversized `notes` string (> 1000 chars) on `/journal/entry_1`.
7. Oversized or malformed document ID (`../../bad` or > 128 chars).
8. Client-spoofed `createdAt` timestamp not equal to `request.time`.
9. Updating immutable `ownerId` or `createdAt` on `/journal/entry_1`.
10. Value poisoning: updating `resultR` to a string `"win"` instead of a number or `null`.
11. Unbounded risk update: setting `riskPct: 99` or negative `accountBalanceCad: -500` on `/settings/{uid}`.
12. Query scraping: `list` on `/journal` by any non-owner or without matching `resource.data.ownerId == request.auth.uid`.
