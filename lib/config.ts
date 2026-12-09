// Base URL of the backend (REST API and Socket.IO). Defaults to the local
// Flask server; set NEXT_PUBLIC_API_URL to point elsewhere (see .env.example).
export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:5001";
