# Security Specification — BooyahDrop Firestore Rules

## 1. Data Invariants
- Every document in `/users/{uid}` MUST belong exclusively to the authenticated Firebase user whose `request.auth.uid == uid` and `request.auth.token.email_verified == true`.
- `uid` inside `/users/{uid}` is immutable and MUST always equal `uid` path parameter and `request.auth.uid`.
- `email` is PII: `get` is restricted strictly to the owner (`isOwner(uid)`), and `list` is explicitly `false` (no cross-user enumeration or scraping).
- `createdAt` is immutable (`incoming().createdAt == existing().createdAt`) and enforced to equal `request.time` on creation.
- `updatedAt` MUST equal `request.time` on both `create` and `update`.
- `favoritePlayerId` must be empty `""` or strictly 5–16 ASCII digits (`^(\\d{5,16})?$`).
- No shadow/arbitrary keys allowed (`keys().hasOnly(...)` on create, `affectedKeys().hasOnly(...)` on update).

## 2. "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read on `/users/userA`
2. Authenticated `userB` reading `/users/userA` (PII cross-read)
3. Authenticated `userA` executing `list` query on `/users`
4. Unverified email user (`email_verified: false`) creating `/users/userA`
5. `userA` creating `/users/userB` (path UID mismatch)
6. `userA` creating `/users/userA` with `data.uid = "userB"` (body UID spoofing)
7. `userA` creating `/users/userA` with shadow key `{ ..., role: "admin" }`
8. `userA` creating `/users/userA` with forged past `createdAt` (`!= request.time`)
9. `userA` creating `/users/userA` with 2KB string in `displayName` or `favoriteNick`
10. `userA` creating `/users/userA` with non-digit `favoritePlayerId: "<script>"`
11. `userA` updating `/users/userA` trying to mutate `createdAt` or `uid`
12. `userA` deleting `/users/userA` (deletes denied to preserve audit integrity)
