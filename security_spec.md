# Dulzara Rewards — Security Specification (Phase 0 TDD)

## 1. Core Data Invariants

1. **Zero Privilege Escalation**: No member can create or modify `/admins/{uid}` or inject `role`/`isAdmin` fields into `/users/{uid}`. Only verified administrators (`exists(/admins/{uid})` or the verified bootstrap owner email) hold admin privileges.
2. **Economic Integrity**: Members can only read their own `/loyaltyAccounts/{uid}`, `/pointsTransactions`, `/pointsLots`, `/orders`, `/redemptions`, and `/referrals`. Upon initial registration, a member can create their own `/loyaltyAccounts/{uid}` **strictly with zero points and tier `'sweet'`**. All subsequent point credits, debits, tier upgrades, orders, and redemptions are strictly forbidden from client SDK writes by regular members.
3. **PII Isolation**: `/users/{userId}` contains private PII (`email`, `whatsapp`, `birthDate`). Reads (`get`) are restricted strictly to `isOwner(userId)` or `isAdmin()`. Blanket `list` queries by non-admins are strictly denied.
4. **Immutable Audit & Consent Trails**: `/auditLogs` and `/consentRecords` are append-only. Updates and deletes are universally denied (`if false`).
5. **Strict Schema & Size Guards**: Every document write validates exact allowed keys (`hasOnly`), required keys (`hasAll`), string length bounds, integer bounds, regex IDs, and server timestamps (`request.time`).
6. **Secure List Enforcement**: Every `allow list` on member collections explicitly checks `resource.data.userId == request.auth.uid` (or `referrerUserId`/`referredUserId`), never delegating filtering to client queries.

## 2. The "Dirty Dozen" Adversarial Payloads

1. **Privilege Escalation (Admin Self-Grant)**: Regular user `uid_alice` attempts `CREATE /admins/uid_alice` with `{ uid: "uid_alice", email: "alice@test.com", role: "super_admin", grantedBy: "self", createdAt: serverTimestamp() }`. -> **Expected: PERMISSION_DENIED**.
2. **Shadow Field Injection on User Profile**: `uid_alice` attempts `CREATE /users/uid_alice` with all valid profile fields PLUS `{ isAdmin: true, role: "admin" }`. -> **Expected: PERMISSION_DENIED**.
3. **Self-Crediting DulziPoints at Registration**: `uid_alice` attempts `CREATE /loyaltyAccounts/uid_alice` with `{ availablePoints: 99999, tierId: "vip", ... }`. -> **Expected: PERMISSION_DENIED**.
4. **Direct Balance Tampering**: `uid_alice` attempts `UPDATE /loyaltyAccounts/uid_alice` with `{ availablePoints: 5000, updatedAt: serverTimestamp() }`. -> **Expected: PERMISSION_DENIED**.
5. **Cross-Member PII Scraping**: `uid_alice` attempts `GET /users/uid_bob` or `LIST /users`. -> **Expected: PERMISSION_DENIED**.
6. **Fabricating an Order**: `uid_alice` attempts `CREATE /orders/ord_fake` with `{ userId: "uid_alice", eligibleSubtotalCop: 500000, pointsCalculated: 500, ... }`. -> **Expected: PERMISSION_DENIED**.
7. **Forging a Points Transaction**: `uid_alice` attempts `CREATE /pointsTransactions/tx_fake` with `{ userId: "uid_alice", pointsDelta: 1000, status: "available", ... }`. -> **Expected: PERMISSION_DENIED**.
8. **Mutating Immutable Consent History**: `uid_alice` attempts `UPDATE` or `DELETE` on `/consentRecords/consent_1`. -> **Expected: PERMISSION_DENIED**.
9. **Spoofing Admin Email Without Verification**: Unverified auth token (`email: "rosalessanjuancristian@gmail.com"`, `email_verified: false`) attempts `UPDATE /settings/public_program`. -> **Expected: PERMISSION_DENIED**.
10. **Tampering with Notification Content**: `uid_alice` attempts `UPDATE /notifications/notif_1` modifying `title` or `body` instead of only `read`. -> **Expected: PERMISSION_DENIED**.
11. **ID Poisoning / Resource Exhaustion**: `uid_alice` attempts `CREATE /consentRecords/<200-char-junk-id-with-$$$>` or injects a 50KB `displayName`. -> **Expected: PERMISSION_DENIED**.
12. **Client Timestamp Forgery / Immutable Field Change**: `uid_alice` attempts `UPDATE /users/uid_alice` altering `memberCode` or `createdAt` or passing a forged client timestamp for `updatedAt`. -> **Expected: PERMISSION_DENIED**.
