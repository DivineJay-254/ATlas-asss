// Verification checklist for ATLAS Firestore security rules.
// Run against the Firebase Emulator Suite (`@firebase/rules-unit-testing`) when testing locally.
export const DIRTY_DOZEN_CASES = [
  { id: 1, name: 'Unauthenticated read of /journal/entry_1', expect: 'PERMISSION_DENIED' },
  { id: 2, name: 'Non-owner email create on /journal/entry_1', expect: 'PERMISSION_DENIED' },
  { id: 3, name: 'Unverified owner email spoof read on /journal/entry_1', expect: 'PERMISSION_DENIED' },
  { id: 4, name: 'Mismatched ownerId on create', expect: 'PERMISSION_DENIED' },
  { id: 5, name: 'Shadow field injection (placeOrder: true)', expect: 'PERMISSION_DENIED' },
  { id: 6, name: 'Oversized notes string (> 1000 chars)', expect: 'PERMISSION_DENIED' },
  { id: 7, name: 'Malformed or oversized document ID', expect: 'PERMISSION_DENIED' },
  { id: 8, name: 'Client-spoofed createdAt timestamp', expect: 'PERMISSION_DENIED' },
  { id: 9, name: 'Mutating immutable ownerId or createdAt', expect: 'PERMISSION_DENIED' },
  { id: 10, name: 'Value poisoning resultR with string', expect: 'PERMISSION_DENIED' },
  { id: 11, name: 'Out-of-bounds riskPct or negative balance on /settings', expect: 'PERMISSION_DENIED' },
  { id: 12, name: 'Unscoped list query by non-owner', expect: 'PERMISSION_DENIED' },
] as const;
