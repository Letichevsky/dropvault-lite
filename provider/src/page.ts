/** Minimal HTML rendering. Every dynamic value goes through escapeHtml. */

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  body { font-family: system-ui, sans-serif; background: #f4f5f7; color: #1d2433; display: grid; place-items: center; min-height: 100vh; margin: 0; }
  main { background: #fff; padding: 32px; border-radius: 12px; box-shadow: 0 4px 24px rgba(0,0,0,.08); width: min(420px, 90vw); }
  h1 { font-size: 20px; margin: 0 0 4px; }
  .muted { color: #6b7385; font-size: 14px; }
  .amount { font-size: 32px; font-weight: 700; margin: 20px 0; }
  .buttons { display: flex; gap: 12px; }
  button { flex: 1; padding: 12px; font-size: 16px; border: 0; border-radius: 8px; cursor: pointer; }
  .ok { background: #1a7f37; color: #fff; }
  .fail { background: #cf222e; color: #fff; }
  .demo { margin-top: 20px; padding-top: 16px; border-top: 1px dashed #d0d7de; }
  .demo button { width: 100%; background: #fff; color: #1d2433; border: 1px dashed #8c959f; }
  .demo p { margin: 6px 0 0; }
  a { color: #0969da; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

export function formatAmount(amountCents: number): string {
  return `$${(amountCents / 100).toFixed(2)}`;
}

export function payPage(p: {
  paymentId: string;
  amountCents: number;
  description: string;
  returnUrl: string;
  expires: number;
  sig: string;
}): string {
  const hidden = (name: string, value: string) =>
    `<input type="hidden" name="${name}" value="${escapeHtml(value)}">`;
  return layout(
    'MockPay',
    `<h1>MockPay</h1>
<p class="muted">Test payment provider. No real money moves.</p>
<p>${escapeHtml(p.description)}</p>
<div class="amount">${formatAmount(p.amountCents)}</div>
<form method="post" action="/pay/${escapeHtml(p.paymentId)}">
  ${hidden('amount_cents', String(p.amountCents))}
  ${hidden('description', p.description)}
  ${hidden('return_url', p.returnUrl)}
  ${hidden('expires', String(p.expires))}
  ${hidden('sig', p.sig)}
  <div class="buttons">
    <button class="ok" type="submit" name="outcome" value="succeeded">Pay (succeed)</button>
    <button class="fail" type="submit" name="outcome" value="failed">Decline (fail)</button>
  </div>
  <div class="demo">
    <button type="submit" name="outcome" value="succeeded_twice">Pay (deliver webhook twice, demo)</button>
    <p class="muted">Demo tool: succeeds and sends the same webhook event twice, to show that the store creates only one order.</p>
  </div>
</form>
<p class="muted">Payment ${escapeHtml(p.paymentId)}</p>`,
  );
}

export function messagePage(title: string, message: string, returnUrl?: string): string {
  const back = returnUrl ? `<p><a href="${escapeHtml(returnUrl)}">Back to the store</a></p>` : '';
  return layout(title, `<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>${back}`);
}
