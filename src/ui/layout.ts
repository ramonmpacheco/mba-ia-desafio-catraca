import type { SessionUser } from '../types.js';

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function formatCentsToBRL(cents: number): string {
  const negative = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(cents));
  const reais = Math.floor(abs / 100);
  const centavos = String(abs % 100).padStart(2, '0');
  const reaisFormatted = reais.toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negative}R$ ${reaisFormatted},${centavos}`;
}

export function parsePriceToCents(raw: unknown): number | null {
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const cleaned = String(raw)
    .trim()
    .replace(/^R\$\s*/i, '')
    .replace(/\s+/g, '');
  if (!cleaned) return null;

  let normalized = cleaned;
  if (cleaned.includes(',') && cleaned.includes('.')) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (cleaned.includes(',')) {
    normalized = cleaned.replace(',', '.');
  }

  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) {
    return null;
  }
  const num = Number(normalized);
  if (!Number.isFinite(num)) return null;
  const cents = Math.round(num * 100);
  return cents > 0 ? cents : null;
}

export interface LayoutOptions {
  title: string;
  user: SessionUser | null;
  body: string;
  flashMessage?: { type: 'error' | 'success' | 'info'; text: string } | null;
}

export function renderLayout(options: LayoutOptions): string {
  const { title, user, body, flashMessage } = options;

  let navLinks = `<a href="/">Vitrine</a>`;
  if (!user) {
    navLinks += ` <a href="/login">Entrar</a> <a href="/signup">Criar conta</a>`;
  } else if (user.role === 'participant') {
    navLinks += ` <a href="/my-tickets">Meus ingressos</a>`;
    navLinks += ` <span class="user-badge">${escapeHtml(user.name)} (Participante)</span>`;
    navLinks += ` <form method="POST" action="/logout" class="inline-form"><button type="submit">Sair</button></form>`;
  } else if (user.role === 'organizer') {
    navLinks += ` <a href="/organizer">Meus Eventos (Organizador)</a>`;
    navLinks += ` <span class="user-badge">${escapeHtml(user.name)} (Organizador)</span>`;
    navLinks += ` <form method="POST" action="/logout" class="inline-form"><button type="submit">Sair</button></form>`;
  }

  const flashHtml = flashMessage
    ? `<div role="alert" class="flash flash-${flashMessage.type}">${escapeHtml(flashMessage.text)}</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — Catraca</title>
  <style>
    :root { color-scheme: light; font-family: system-ui, -apple-system, sans-serif; }
    body { max-width: 960px; margin: 0 auto; padding: 1rem 1.25rem 3rem; color: #111827; background: #f9fafb; line-height: 1.5; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 1rem; padding-bottom: 1rem; margin-bottom: 1.5rem; border-bottom: 1px solid #e5e7eb; }
    nav { display: flex; flex-wrap: wrap; align-items: center; gap: 0.85rem; }
    a { color: #1d4ed8; text-decoration: none; font-weight: 500; }
    a:hover { text-decoration: underline; }
    .brand { font-size: 1.25rem; font-weight: 700; color: #111827; }
    .inline-form { display: inline; margin: 0; }
    .card { background: #ffffff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 1.25rem; margin-bottom: 1rem; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 0.75rem; }
    .metric { background: #f3f4f6; border-radius: 6px; padding: 0.75rem; }
    .metric-label { font-size: 0.85rem; color: #4b5563; display: block; }
    .metric-value { font-size: 1.25rem; font-weight: 700; }
    label { display: block; font-weight: 600; margin-top: 0.75rem; margin-bottom: 0.25rem; }
    input, select { width: 100%; max-width: 420px; padding: 0.5rem; border: 1px solid #d1d5db; border-radius: 6px; font-size: 1rem; box-sizing: border-box; }
    button, .btn { display: inline-block; margin-top: 0.75rem; padding: 0.5rem 1rem; border-radius: 6px; border: 1px solid #1d4ed8; background: #1d4ed8; color: #ffffff; font-weight: 600; cursor: pointer; font-size: 0.95rem; }
    button.danger { background: #b91c1c; border-color: #b91c1c; }
    button.secondary { background: #ffffff; color: #1f2937; border-color: #d1d5db; }
    .inline-form button { margin-top: 0; padding: 0.3rem 0.65rem; font-size: 0.85rem; }
    .flash { padding: 0.75rem 1rem; border-radius: 6px; margin-bottom: 1rem; font-weight: 600; }
    .flash-error { background: #fee2e2; color: #991b1b; border: 1px solid #fca5a5; }
    .flash-success { background: #dcfce7; color: #166534; border: 1px solid #86efac; }
    .flash-info { background: #dbeafe; color: #1e40af; border: 1px solid #93c5fd; }
    .badge { display: inline-block; padding: 0.15rem 0.55rem; border-radius: 999px; font-size: 0.8rem; font-weight: 600; background: #e5e7eb; color: #1f2937; }
    table { width: 100%; border-collapse: collapse; margin-top: 0.75rem; }
    th, td { text-align: left; padding: 0.6rem; border-bottom: 1px solid #e5e7eb; }
    .user-badge { font-size: 0.875rem; color: #4b5563; }
  </style>
</head>
<body>
  <header>
    <a href="/" class="brand">Catraca</a>
    <nav>${navLinks}</nav>
  </header>
  <main>
    ${flashHtml}
    ${body}
  </main>
</body>
</html>`;
}
