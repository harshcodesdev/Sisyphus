// Who an account is: an admin (ADMIN_EMAILS) or a guest (no Google sign-in).
// Kept free of other imports so any module can use it.
export const adminEmails = () => (process.env.ADMIN_EMAILS ?? 'harshcodes.dev@gmail.com')
  .split(',').map((e) => e.trim().toLowerCase()).filter(Boolean);

// Guests are 'local' (single-user era) or 'guest:<id>', one per visitor.
export const isGuestSub = (sub) => sub === 'local' || String(sub || '').startsWith('guest:');

export const isAdminEmail = (email) => Boolean(email && adminEmails().includes(String(email).toLowerCase()));

// A guest has no verified email, so only a Google-signed-in account can be an admin.
export const isAdmin = (account) => Boolean(account && !isGuestSub(account.google_sub) && isAdminEmail(account.email));
