# EcoMarket

EcoMarket is a Node.js and Express waste and recycling marketplace. Sellers list sorted waste and used items, buyers post material demands, and the government (admin) approves accounts, moderates listings, resolves disputes, and monitors recycling analytics. Data is stored in JSON files under `data/`.

## Run locally

```bash
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). Copy `.env.example` to `.env` if you want to customize `PORT` or enable Google Gemini for the AI Assistant:

```env
PORT=3000
GEMINI_API_KEY=your_key_here
```

If `GEMINI_API_KEY` is omitted, the AI Assistant automatically answers using local search over current listings and demands.

## Demo accounts

All demo accounts use the password `ecomarket`.

| Role | Name | Email | Status |
| --- | --- | --- | --- |
| Buyer | Nadia Putri | `nadia@email.com` | Verified |
| Seller | Sari Daur Ulang | `sari@email.com` | Verified |
| Seller | Budi Santoso | `budi@email.com` | Pending verification |
| Admin | Dinas Lingkungan | `admin@ecomarket.id` | Active |

## API

- `GET /api/health` — health check
- `GET /api/state` — read marketplace data
- `PUT /api/state` — save marketplace data
- `POST /api/auth/login` — authenticate with `{ "email": "...", "password": "..." }`
- `POST /api/auth/register` — create a pending buyer or seller account
- `POST /api/ai/chat` — server-side AI Assistant (`{ "question": "...", "role": "buyer" | "seller" }`)

## Tests

Run `npm test`.
