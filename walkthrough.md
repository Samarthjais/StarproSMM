# Security Summary

**Reviewed Files**: 51
**Issues Resolved**: 11

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Shared-Cloud CORS Wildcards & Missing CSP | `server/app.ts` | 23–99 | CORS allowed any `*.vercel.app`, `*.onrender.com`, or `*.run.app` preview domain with credentials, and Helmet CSP was disabled (`contentSecurityPolicy: false`). | High | Fixed | Removed wildcard cloud subdomains from `isAllowedOrigin`, restricted origins to StarproSMM domains and configured deployment URLs, enabled Helmet CSP (`object-src 'none'`, `base-uri 'self'`, `form-action 'self'`), and added `Cache-Control: no-store` + `Referrer-Policy: no-referrer` on auth, admin, and API v2 routes. |
| Vulnerable Email Dependency & Header/HTML Injection | `package.json`, `server/services/mail.ts`, `server/routes/auth.ts` | 1–73, 189–205 | `nodemailer@6.10.1` carried 22 known advisories (including High SSRF/file access issues), SMTP subjects/addresses lacked CRLF stripping, and password-reset emails interpolated `username` and `resetUrl` raw into HTML. | High | Fixed | Upgraded `nodemailer` to `^10.6.7`, enabled `disableFileAccess` and `disableUrlAccess`, added `sanitizeHeaderText` / `isCleanEmailAddress`, and escaped `username` and `resetUrl` via `escapeHtml` in reset emails. |
| Provider SSRF via Redirects & DNS Rebinding | `server/services/providerClient.ts`, `server/routes/admin.ts` | 60–210, 718–785 | Provider checks inspected initial hostname text only and followed HTTP redirects automatically, allowing redirect chains or DNS records resolving to internal/metadata IPs. | High | Fixed | Added `assertResolvedSafeProviderUrl` using `dns.lookup(..., { all: true, verbatim: true })` to reject loopback, private, CGNAT, and metadata IPs, blocked embedded URL credentials, and set `redirect: 'manual'` in `fetch` to reject HTTP `3xx` redirects. |
| Staff Role Wildcard Privilege Escalation | `server/routes/admin.ts` | 39–50, 195–210, 315–350 | `POST /api/admin/users` and `PUT /api/admin/users/:id` accepted arbitrary boolean permission keys (`z.record(z.boolean())`), allowing a `staff` user to receive `{ all: true }`. | High | Fixed | Added `sanitizeStaffPermissions` whitelisting only `ADMIN_PERMISSIONS` keys for `staff` accounts and stripping `all` and unrecognized permission keys. |
| Automatic External Auth Forwarding | `server/config.ts`, `server/services/supabaseClient.ts`, `.env.example` | 47, 71–77 | Signups, logins, and password updates automatically forwarded credentials to `SUPABASE_URL` whenever env vars were present, even when using only the Postgres pooler. | Medium | Fixed | Added `SUPABASE_AUTH_SYNC_ENABLED` defaulting to `false` (`config.supabaseAuthSyncEnabled`) and gated `isSupabaseConfigured()` on explicit opt-in. |
| Spoofable Client IP Parsing | `server/middleware/auth.ts` | 12–16 | `getClientIp()` trusted raw `X-Forwarded-For` header values directly, enabling spoofed rate-limit and audit log IPs. | Medium | Fixed | Updated `getClientIp()` to rely on Express proxy-verified `req.ip` (`trust proxy = 1`). |
| API v2 Query-String Key Exposure | `server/routes/smmApiV2.ts`, `src/pages/PublicPages.tsx` | 261–264, 321 | `/api/v2` accepted secret reseller API keys in `GET` URL query strings (exposing keys in access logs and referrer headers) without dedicated rate limiting or invalid-key guard logs. | Medium | Fixed | Restricted `/api/v2` strictly to `POST` (`405` on `GET`), added `apiV2Limiter`, logged invalid API keys to `guard_logs`, and updated API Docs UI. |
| Spoofed Image Uploads & Unsandboxed `/uploads` | `server/middleware/upload.ts`, `server/routes/admin.ts`, `server/app.ts` | 48–99, 134–143, 1814–1835 | Branding uploads relied only on client MIME type and served `/uploads` without sandbox headers. | Medium | Fixed | Added `verifyUploadedImageMagicBytes` (PNG/JPEG/WEBP/ICO header verification + immediate deletion & `guard_logs` recording on mismatch) and served `/uploads` with `Content-Security-Policy: sandbox; default-src 'none'; img-src 'self'`, `Cross-Origin-Resource-Policy: same-site`, and `X-Content-Type-Options: nosniff`. |
| Unsanitized Dynamic URLs & Broken Test-SMTP Status | `src/utils/safeUrl.ts`, `src/lib/neonAuth.ts`, `src/components/Layout.tsx`, `src/context/AppContext.tsx`, `server/routes/admin.ts` | Multiple | Branding/social URLs and `neon_auth_url` lacked protocol checks (`javascript:` / `http:` origins), and Postgres JSON backups included `payment_methods` without explicit column filtering. | Medium | Fixed | Validated URL schemes on both backend (`PUT /api/admin/settings`) and frontend (`toSafeAssetUrl`, `toSafeExternalUrl`, `isValidNeonAuthUrl`), excluded `config_enc` from Postgres JSON backups, added missing Zod schemas across admin endpoints, and fixed `runTestSmtp` response handling. |
| Transitive `zod` Dependency Advisory in `@neon/*` | `package.json`, `bun.lock` | — | `@neon/auth`, `@neon/config`, and `@neon/env` pull `zod` `<4.6.6` with a memory exhaustion advisory on oversized constrained collections. | Medium | Needs Follow-Up | Retained Neon Auth per owner decision; mitigated risk via Express `1mb` body limit and bounded array limits (`max(2000)` on service import). Monitor upstream `@neon/*` releases for a major `zod` update or remove `@neon/*` if Neon Auth is discontinued. |
| External Hosting, Registrar & Credential Hygiene | External Infrastructure | — | Hosting dashboards, GitHub repo collaborators, Supabase dashboard, and DNS registrar settings cannot be inspected from application source code alone. | High | Needs Follow-Up | Rotate `SESSION_SECRET`, `ENCRYPTION_KEY`, `PGPASSWORD`, `ADMIN_SETUP_TOKEN`, SMTP, and payment secrets in your hosting dashboard; verify domain/DNS/GitHub/Supabase access lists manually. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| API Keys & Secrets | `server/config.ts`, `server/utils/crypto.ts`, `server/routes/admin.ts` | Provider API keys, SMTP passwords, and reCAPTCHA secrets are encrypted with AES-256-GCM on the server and never returned in public or admin list responses. |
| Database Queries | `server/routes/*.ts`, `server/services/*.ts` | All SQLite and PostgreSQL queries use bound `?` parameters (`$1..$N` translated in `server/db/adapter.ts`) with strict numeric ID validation (`parsePositiveIntId`). |
| Access Control & Admin Setup | `server/middleware/auth.ts`, `server/routes/adminInstall.ts`, `server/routes/auth.ts` | All admin endpoints enforce `requireAdmin` + `requirePermission`, public signup forces `role='user'`, and Super Admin installation requires a timing-safe `ADMIN_SETUP_TOKEN` and locks permanently once created. |
| Wallet & Order Integrity | `server/routes/panel.ts`, `server/routes/admin.ts` | Balance deductions, P2P transfers, deposit approvals, and partial/canceled order refunds execute inside atomic transactions with row-level locking on PostgreSQL and cumulative refund caps. |
| Cross-Site & Session Protections | `server/app.ts`, `server/middleware/auth.ts` | Sessions use `HttpOnly` + `SameSite` cookies storing SHA-256 token hashes; mutating routes enforce double-submit CSRF tokens (`X-CSRF-Token`); password updates revoke all other active sessions. |

---

## PoC Verification

### Shared-Cloud CORS Wildcard & Missing CSP
#### Summary
| Field | Value |
|---|---|
| Issue Type | Permissive CORS Origin Reflection & Disabled CSP |
| Impact | High |
| Affected File | `server/app.ts:23-99` |
| Test Scenario | `GET /api/public/bootstrap` with `Origin: https://attacker.vercel.app` and `GET /api/auth/me` with `Origin: https://starprosmm.live` |

#### How It Was Fixed
Removed wildcard suffix checks (`*.vercel.app`, `*.onrender.com`, `*.run.app`) from `isAllowedOrigin()` and enabled Helmet's Content Security Policy (`objectSrc: ["'none'"]`, `baseUri: ["'self'"]`, `formAction: ["'self'"]`).

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request with `Origin: https://attacker.vercel.app` enters `cors()` middleware at `server/app.ts:88`. | Checked against `isAllowedOrigin()` |
| 2 | `isAllowedOrigin()` (`server/app.ts:23-54`) verifies configured allowlist and `starprosmm.live` domains; attacker origin matches none. | Returns `false`; no `Access-Control-Allow-Origin` header emitted |
| 3 | Response passes Helmet CSP and `sensitiveNoStore` headers (`server/app.ts:65-86, 120-126`). | **Handled Safely** |

#### Conclusion
**Fix Verified** - Automated tests confirm arbitrary `*.vercel.app` / `*.onrender.com` / `*.run.app` origins receive no CORS grant while `https://starprosmm.live` is allowed and security headers (`CSP`, `nosniff`, `no-store`) are present.

---

### Staff Wildcard Permission Escalation
#### Summary
| Field | Value |
|---|---|
| Issue Type | Improper Privilege Assignment (`{ all: true }` on Staff) |
| Impact | High |
| Affected File | `server/routes/admin.ts:39-50, 195-210` |
| Test Scenario | `POST /api/admin/users` creating `role: 'staff'` with `permissions: { all: true, orders: true, rogue_flag: true }` |

#### How It Was Fixed
Introduced `sanitizeStaffPermissions()`, filtering incoming permission maps strictly against `ADMIN_PERMISSIONS` so `all` and unrecognized keys are discarded when saving `staff` accounts.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/admin/users` receives `{ role: 'staff', permissions: { all: true, orders: true, rogue_flag: true } }`. | Verified actor is `superadmin` |
| 2 | `sanitizeStaffPermissions()` (`server/routes/admin.ts:41-50`) filters keys against `ALLOWED_STAFF_PERMISSION_SET`. | Persists only `{"orders":true}` |
| 3 | Signed-in `limitedstaff` accesses `GET /api/admin/settings` and `GET /api/admin/users`. | **Handled Safely** (`403 Forbidden`) |

#### Conclusion
**Fix Verified** - Verified in automated integration tests that `{ all: true }` and unknown permission keys are stripped from staff records and restricted admin routes return `403`.

---

### Provider SSRF & HTTP Redirect Bypass
#### Summary
| Field | Value |
|---|---|
| Issue Type | Server-Side Request Forgery (SSRF) |
| Impact | High |
| Affected File | `server/services/providerClient.ts:119-206`, `server/routes/admin.ts:718-785` |
| Test Scenario | `POST /api/admin/providers` with `api_url: 'http://169.254.169.254/latest/meta-data/'` and `assertResolvedSafeProviderUrl('http://127.0.0.1:3000/api/health')` |

#### How It Was Fixed
Added DNS resolution validation (`assertResolvedSafeProviderUrl` using `dns.lookup(..., { all: true, verbatim: true })`), embedded credential blocking, and `redirect: 'manual'` on outbound `fetch` calls to reject HTTP `3xx` redirects.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/admin/providers` sends `api_url: 'http://169.254.169.254/latest/meta-data/'` into `server/routes/admin.ts:718`. | Invokes `assertResolvedSafeProviderUrl` |
| 2 | `isPrivateOrBlockedHost()` (`server/services/providerClient.ts:60-98`) detects `169.254.x.x` link-local metadata range. | Throws validation error before any outbound socket is opened |
| 3 | Route catches error and responds with `400 Bad Request`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Private IPv4/IPv6 ranges, metadata endpoints, embedded credentials, and HTTP redirects are blocked before or during outbound provider calls.

---

### Spoofed Image Upload & Script Content Execution
#### Summary
| Field | Value |
|---|---|
| Issue Type | Unrestricted File Content Upload |
| Impact | Medium |
| Affected File | `server/middleware/upload.ts:48-99`, `server/routes/admin.ts:1814-1835`, `server/app.ts:134-143` |
| Test Scenario | `POST /api/admin/settings/upload` sending `<script>alert(1)</script>` with `Content-Type: image/png` |

#### How It Was Fixed
Verified uploaded image file headers (`verifyUploadedImageMagicBytes`) after upload, deleted mismatched files immediately while logging to `guard_logs`, and added `sandbox` CSP headers to `/uploads`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Multipart upload arrives at `POST /api/admin/settings/upload` with `Content-Type: image/png` and script body. | Enters `verifyUploadedImageMagicBytes()` |
| 2 | Header bytes do not match PNG signature (`0x89 0x50 0x4E 0x47...`) at `server/middleware/upload.ts:56-68`. | Unlinks file and logs `invalid_upload_signature` |
| 3 | Endpoint returns `400 Bad Request`; valid PNG assets served from `/uploads` include `sandbox; default-src 'none'; img-src 'self'`. | **Handled Safely** |

#### Conclusion
**Fix Verified** - Automated upload tests confirm mismatched files are rejected with `400` and valid assets are served inside a sandbox CSP.
