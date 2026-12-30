function frontendUrl(): string {
  return process.env['FRONTEND_URL'] || 'http://localhost:4200';
}

/** Link del correo de confirmación: verifyOtp con token_hash, sin PKCE. */
export function confirmationUrl(hashedToken: string): string {
  return `${frontendUrl()}/auth/confirmar?token_hash=${encodeURIComponent(hashedToken)}&type=signup`;
}

/** Link del correo de recuperación (CLI-243): también con token_hash, sin PKCE. */
export function recoveryUrl(hashedToken: string): string {
  return `${frontendUrl()}/auth/reset-password?token_hash=${encodeURIComponent(hashedToken)}&type=recovery`;
}
