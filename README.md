# jobseeker — JobHunter (LinkedIn PHP/Laravel & Java 1-Click Apply)

Node.js + Express + EJS + MongoDB application designed for Render Free Tier + External Cron (`cron-job.org`).

## Features
- **MongoDB-Backed Auth:** Admin credentials (`users` collection, bcrypt hashed) + first-time `/setup` wizard when database is empty.
- **2 Separate Tracks:** `PHP / Laravel (1–4 Yrs)` and `Java Developer (1–4 Yrs)` with independent queries, email templates, and PDF resumes.
- **MongoDB Resume Storage:** Separate PDF resumes stored in MongoDB so Render ephemeral filesystem restarts never wipe your resumes.
- **Automatic Contact Extraction:** Extracts HR emails (`@gmail.com` prioritized), Indian/international phone numbers, and experience hints from LinkedIn search snippets.
- **External Cron Endpoint:** `GET /api/cron/fetch?key=YOUR_CRON_SECRET` wakes Render daily and stores new non-duplicate LinkedIn posts as `pending`.
- **1-Click Approve & Send:** Supports **Gmail REST API (OAuth2)** and **Brevo HTTP API** over HTTPS port 443 (works on Render Free Tier where SMTP is blocked), plus a **Gmail Web** compose fallback.

## Local Setup
1. Copy `.env.example` to `.env` (already created locally) and set `MONGODB_URI`, `SERPER_API_KEY`, `SESSION_SECRET`, `CRON_SECRET`.
2. Run:
   ```bash
   npm install
   npm start
   ```
3. Open `http://localhost:3000`:
   - If no user exists in MongoDB and `ADMIN_PASSWORD` is empty, `/setup` opens so you can create your admin account.
   - Upload your **PHP/Laravel** and **Java** Resume PDFs via **Upload Resume** in the bottom of the sidebar.

## Render Deployment
1. Push this repo to GitHub (`.env` is gitignored).
2. Create a **Web Service** on Render:
   - Runtime: **Node**
   - Build Command: `npm install`
   - Start Command: `npm start`
3. Add all variables from `.env.example` under **Environment** (`NODE_ENV=production`, `APP_BASE_URL=https://your-app.onrender.com`, `MONGODB_URI`, `SERPER_API_KEY`, `SESSION_SECRET`, `CRON_SECRET`, and Email Provider keys).
4. In MongoDB Atlas **Network Access**, allow `0.0.0.0/0`.
5. In **cron-job.org**, schedule a daily GET request to the Fetch Cron URL shown in **Queries & Cron** (`/settings`).
6. To prevent Render's 15-minute free-tier sleep, monitor the Keep-Alive URL (`https://your-app.onrender.com/api/health`) every 5–10 minutes on UptimeRobot or cron-job.org (0 Serper credits used).
