/*
 * AI Office dashboard — public configuration.
 *
 * ⚠️ PUBLIC FILE: never put secrets (API keys, tokens, passwords) here.
 *    Only these two public values belong in this file:
 *
 * 1. GOOGLE_CLIENT_ID
 *    Google Cloud Console → APIs & Services → Credentials
 *    → OAuth 2.0 Client ID → Web application.
 *    Authorized JavaScript origins must include:
 *      https://jin-s-k.github.io
 *
 * 2. RELAY_URL
 *    The Render web service URL of ai-office-relay (no trailing slash).
 *    Example: "https://ai-office-relay.onrender.com"
 *
 * When both are filled in, commit and push this file — GitHub Pages serves it.
 */
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "874401807168-n7mvfjf412abo62unp2slilksortir3j.apps.googleusercontent.com",
  RELAY_URL: "https://ai-office-relay-gzof.onrender.com"
};
