# EcoMarket

EcoMarket is a Node.js and Express waste and recycling marketplace. Sellers list sorted waste and used items, buyers post material demands, and the government (admin) approves accounts, moderates listings, resolves disputes, and monitors recycling analytics. Data is stored in Supabase.

## Setup

1. In Supabase, open **SQL Editor**, paste `supabase/schema.sql`, and run it once.
2. Under **Authentication > URL Configuration**, set Site URL to `http://localhost:3000`.
3. Copy `.env.example` to `.env` and fill in the values.
4. Run `npm install`, then `npm start`.
5. Register, click the email link, then run `supabase/make-admin.sql` with your email to make the first admin.

Run `npm test` for the server tests.

Database scripts, run once each in this order: `schema.sql`, `phase2.sql`, `phase3.sql`, `phase4.sql`.

## Deploy (Vercel)

1. Push the project to GitHub (`.env` stays out).
2. Import the repository in Vercel and add the `.env` values as environment variables. Set `APP_URL` to the Vercel address and `NODE_ENV` to `production`.
3. In Supabase, **Authentication > URL Configuration**, set Site URL to the same address.
4. Change the passwords of the demo accounts, or delete them: they are public in this file.

## Demo accounts

Create them with `node scripts/seed-demo.js`. All use the password `ecomarket`. They are for testing only: remove them in Supabase before real users join.

| Role | Name | Email | Status |
| --- | --- | --- | --- |
| Buyer | Nadia Putri | `nadia@email.com` | Verified |
| Seller | Sari Daur Ulang | `sari@email.com` | Verified |
| Seller | Budi Santoso | `budi@email.com` | Pending verification |
| Admin | Dinas Lingkungan | `admin@ecomarket.id` | Active |
