# DukanFlow

DukanFlow is a production-oriented, static multi-tenant storefront and shop administration platform for Indian kirana stores, bakeries, dairies, tiffin services, and college canteens.

## 1. Supabase setup

1. Create a Supabase project.
2. Open the SQL Editor and run `supabase/schema.sql`.
3. Run `supabase/voucher_upgrade.sql` in the SQL Editor to add voucher validation and usage tracking.
4. Run `supabase/theme_activation_upgrade.sql` to add PIN-protected shop activation and storefront theme settings.
5. Run `supabase/jan1_ordering_upgrade.sql` after the schema and existing upgrades to enable pickup/instructions and the pending-first order flow.
6. Run `supabase/jan1_cancel_fix.sql` to configure the customer cancellation RPC for text cancellation tokens.
7. In Supabase Auth URL Configuration, add the deployed domain and `localhost`/preview domains to the allowed redirect URLs.
8. Create a first super-admin account through the Supabase dashboard, then run:

```sql
update public.profiles
set role = 'super_admin'
where email = 'admin@example.com';
```

9. Add this secret to Edge Functions:

```text
GROQ_API_KEY=your_groq_api_key
```

The theme/activation migration also ensures `logo_url` exists for older projects.

## 2. Configure the frontend

Edit `js/config.js`:

```js
export const SUPABASE_URL = "https://YOUR_PROJECT_REF.supabase.co";
export const SUPABASE_ANON_KEY = "YOUR_SUPABASE_ANON_KEY";
```

Use only the public anon key in frontend files.

## 3. Deploy

DukanFlow has no build step. Deploy the project root as a Render Static Site or any static host.

Suggested Render settings:

- Build command: none
- Publish directory: project root
- SPA rewrites: not required for `?shop=slug` storefront links
- Clean `/slug` paths require the host to rewrite `/<slug>` to `/index.html`

## 4. Deploy the AI bill scanner

Install the Supabase CLI and run:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase secrets set GROQ_API_KEY=your_groq_api_key
supabase functions deploy scan-bill --no-verify-jwt
```

The function still validates the Supabase JWT and role itself.

## 5. First shop activation

In the Super Admin dashboard, onboard the shop and share its six-digit activation PIN with the owner. On `login.html`, choose **Activate your shop with PIN**, verify the owner email and PIN, then create the owner account and password. The PIN verification returns a short-lived server-side activation token; the auth trigger only links the shop after a valid token is included during account creation.

The storefront theme and optional festive banner can be changed from the shop's QR & Profile tab or by a Super Admin in Edit Shop.

Shopkeepers are assigned the `shopkeeper` role by default. Only a super-admin can grant `super_admin`.

## 6. Storefront links

- Query-string link: `index.html?shop=shop-slug`
- Clean path: `/shop-slug` with a static-host rewrite to `/index.html`

## 7. Security notes

- Never place the Supabase `service_role` key or Groq API key in frontend JavaScript.
- Product and order totals are verified and calculated inside Supabase RPC functions.
- Row-level security protects customer and partner data.
- Public storefront access is limited to active and trial shops.
