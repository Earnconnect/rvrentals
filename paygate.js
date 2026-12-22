// PayGate.to online payments. Guests pay by card or wallet on PayGate's hosted page and the money arrives as USDC
// (Polygon) in the business's own wallet. There are no API keys: each payment gets a one-off receiving address tied
// to a callback URL, and PayGate calls that URL when the payment lands.
//
// Three settings (Admin → Settings → Online payments, or environment variables):
//   endpoint  the business's dedicated PayGate address (https://api-….paygate.to). Kept server-side: PayGate
//             warns that an exposed endpoint can be targeted and blocked.
//   wallet    the USDC (Polygon) address that receives payouts.
//   domain    the checkout domain guests see (e.g. pay.example.com). It points at this site, which passes every
//             request on to the endpoint: PayGate's "own server" setup.
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { db, getSettings } from './db.js';

// PayGate signs every callback (RSA 2048, SHA-256, PKCS#1 v1.5). Keys are published at
// https://paygate.to/docs/paygate_callback_public.pem and named by the X-PayGate-Key-Id header.
const PUBLIC_KEYS = {
  v1: `-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAsSTZxO5ze2B2QdkfYUuI
1KgBKcwuKfYq35ktaJFH0m3EfUQhn+6qgTsYHedF/49uFm6UP20tm3/mhwVfcTIa
vdfZhBtcQhyRAa4RDvHlrobZ0y/no99uPqOMLwOCgSRE6LPOpz2hOBM0/p1MX9UV
NiR7XuWDP+JPWEaI0agBK0hEzaEC1foyHv+QgjrM4Mt/1oXl0PDFbP5hVIg6rc7j
q8c4+cyC/iEPWraWnFipBDHA01svSkUoAB8WxlFDwaJ2dh5k1hRlYH2fbZOaGqIh
g1Vxb9qrSEEAZh/PxAtK7NkksvxyPa5eRQpCAyO7LJ2xKOuZ8iFJnI4+iJ76IHRR
TwIDAQAB
-----END PUBLIC KEY-----`
};

export const WALLET_RE = /^0x[0-9a-fA-F]{40}$/;
export const cleanDomain = v => String(v || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
export function paygateConfig() {
  const s = getSettings();
  return {
    endpoint: String(s.paygate_endpoint || process.env.PAYGATE_ENDPOINT || '').trim().replace(/\/+$/, ''),
    wallet: String(s.paygate_wallet || process.env.PAYGATE_WALLET || '').trim(),
    domain: cleanDomain(s.paygate_checkout_domain || process.env.PAYGATE_CHECKOUT_DOMAIN),
    // The payment methods offered as buttons on the site's own checkout page (PayGate provider ids).
    methods: (Array.isArray(s.paygate_methods) ? s.paygate_methods : []).map(m => String(m).trim().toLowerCase()).filter(m => /^[a-z0-9_-]{1,40}$/.test(m))
  };
}
// Online payments run only when staff have switched them on (Settings) and all three details are in place.
// Switched off, the site goes back to collecting payment by hand.
export const paygateSwitchedOn = () => getSettings().paygate_enabled === true;
export const paygateReady = () => { const c = paygateConfig(); return Boolean(paygateSwitchedOn() && c.endpoint && WALLET_RE.test(c.wallet) && c.domain); };

async function getJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok || !data) throw new Error(`PayGate answered ${res.status}${data?.error ? ': ' + data.error : text ? ': ' + text.slice(0, 120) : ''}`);
  return data;
}

// Starts one payment: asks PayGate for a one-off receiving address tied to a callback only this payment has, then
// returns the page to send the guest to: one payment method's own page, or (with no method) PayGate's list.
export async function paygateCheckout({ booking, amount, baseUrl, provider = '' }) {
  const { endpoint, wallet, domain } = paygateConfig();
  if (!paygateReady()) throw new Error('PayGate is not fully set up.');
  const token = crypto.randomBytes(18).toString('hex');
  const callbackBase = `${baseUrl}/api/payments/paygate/callback`;
  const w = await getJson(`${endpoint}/control/wallet.php?address=${wallet}&callback=${encodeURIComponent(`${callbackBase}?ref=${token}`)}`);
  if (!w.address_in) throw new Error('PayGate did not return a payment address.');
  await db.prepare('INSERT INTO paygate_payments (token, booking_id, amount, polygon_address, ipn_token, callback_base) VALUES (?,?,?,?,?,?)')
    .run(token, booking.id, amount, w.polygon_address_in || '', w.ipn_token || '', callbackBase);
  // address_in arrives already URL-encoded and is passed on exactly as given.
  const common = `address=${w.address_in}&amount=${amount.toFixed(2)}&email=${encodeURIComponent(booking.customer_email)}&currency=USD`;
  return provider ? `https://${domain}/process-payment.php?${common}&provider=${encodeURIComponent(provider)}` : `https://${domain}/pay.php?${common}&domain=${encodeURIComponent(domain)}`;
}

// True when the callback really came from PayGate: the signature covers our callback address plus the query string
// exactly as it arrived (never rebuilt from parsed values).
export function signedByPaygate(callbackBase, originalUrl, signature, keyId = 'v1', keys = PUBLIC_KEYS) {
  const pem = keys[keyId || 'v1'];
  if (!pem || !signature) return false;
  const i = originalUrl.indexOf('?');
  try { return crypto.createVerify('RSA-SHA256').update(callbackBase + (i === -1 ? '' : originalUrl.slice(i))).end().verify(pem, signature, 'base64'); }
  catch { return false; }
}
// What each method is called on the checkout page. Anything not listed uses PayGate's own name for it.
const METHOD_LABELS = {
  creditcard: ['Credit or debit card', 'Visa, Mastercard and more'], stripe: ['Card with Link', 'US and EU cards'], paypal: ['PayPal', 'Pay with your PayPal account'],
  applepay: ['Apple Pay', 'On iPhone, iPad and Mac'], googlepay: ['Google Pay', 'Cards saved to your Google account'], venmo: ['Venmo', 'US Venmo accounts'],
  cashapp: ['Cash App', 'US Cash App accounts'], revolut: ['Revolut', 'EU and EEA accounts'], robinhood: ['Robinhood', 'US Robinhood accounts'], interac: ['Interac', 'Canadian bank accounts']
};
// PayGate's current list of payment methods, remembered for a few minutes so the checkout page stays quick.
let providerCache = { at: 0, list: [] };
export async function paygateProviders() {
  const { endpoint } = paygateConfig();
  if (!endpoint) return [];
  if (Date.now() - providerCache.at < 5 * 60000 && providerCache.list.length) return providerCache.list;
  try {
    const p = await getJson(`${endpoint}/control/provider-status/`);
    providerCache = { at: Date.now(), list: (p.providers || []).map(x => ({ id: String(x.id), name: String(x.provider_name || x.id), status: String(x.status || ''), fees: String(x.fees || ''), min: Number(x.minimum_amount) || 0, currency: String(x.minimum_currency || 'USD') })) };
  } catch { /* keep the last list we had */ }
  return providerCache.list;
}
// The buttons to show for a payment of this size: the methods staff chose, where PayGate offers them in US dollars
// and the amount meets the method's minimum.
export async function checkoutMethods(amount) {
  const { methods } = paygateConfig(), live = await paygateProviders();
  return methods.map(id => live.find(x => x.id === id)).filter(x => x && x.status !== 'inactive' && x.currency === 'USD' && amount >= x.min)
    .map(x => ({ id: x.id, label: METHOD_LABELS[x.id]?.[0] || x.name, note: METHOD_LABELS[x.id]?.[1] || '' }));
}

// A second opinion straight from PayGate, for a callback whose signature could not be checked.
export async function paidAccordingToPaygate(ipnToken) {
  const { endpoint } = paygateConfig();
  if (!endpoint || !ipnToken) return null;
  try { const s = await getJson(`${endpoint}/control/payment-status.php?ipn_token=${ipnToken}`); return s.status === 'paid' ? s : null; }
  catch { return null; }
}

// The checkout domain: every request to it is passed to the dedicated endpoint and the answer handed back unchanged.
const HOP = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'accept-encoding', 'keep-alive', 'upgrade', 'te', 'trailer',
  'x-forwarded-host', 'x-forwarded-proto', 'x-forwarded-port', 'forwarded', 'x-real-ip', 'x-vercel-id', 'x-vercel-deployment-url', 'x-vercel-forwarded-for', 'x-vercel-proxied-for']);
export async function proxyCheckout(req, res) {
  const { endpoint, domain } = paygateConfig();
  const headers = {};
  for (const [k, v] of Object.entries(req.headers)) if (!HOP.has(k) && !k.startsWith('x-vercel-ip') && typeof v === 'string') headers[k] = v;
  // PayGate can't see the guest's location through this site, so their country is passed along where it is known.
  const country = req.headers['x-vercel-ip-country'];
  if (typeof country === 'string' && /^[A-Z]{2}$/.test(country)) headers['PGTO-IPCountry'] = country;
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  // JSON bodies were already read by the site's parser; anything else is still a stream.
  const parsed = hasBody && req.is('application/json') && req.body && Object.keys(req.body).length;
  let upstream;
  try {
    upstream = await fetch(endpoint + req.originalUrl, {
      method: req.method, headers, redirect: 'manual', signal: AbortSignal.timeout(25000),
      ...(hasBody ? (parsed ? { body: JSON.stringify(req.body) } : { body: Readable.toWeb(req), duplex: 'half' }) : {})
    });
  } catch { return res.status(502).type('text/plain').send('The payment page could not be reached. Please try again in a moment.'); }
  res.status(upstream.status);
  const endpointHost = new URL(endpoint).host;
  upstream.headers.forEach((v, k) => {
    if (['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'set-cookie'].includes(k)) return;
    // A redirect back to the endpoint would show guests its address; keep them on the checkout domain.
    res.setHeader(k, k === 'location' ? v.replace(endpointHost, domain) : v);
  });
  const cookies = upstream.headers.getSetCookie?.() || [];
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  // The site's own pages forbid framing and limit referrers; a payment page sets its own rules.
  res.removeHeader('X-Frame-Options'); res.removeHeader('Referrer-Policy');
  res.send(Buffer.from(await upstream.arrayBuffer()));
}

// For the Settings page: what is missing, and whether each part answers.
export async function paygateStatus() {
  const { endpoint, wallet, domain } = paygateConfig();
  const missing = [!endpoint && 'your dedicated PayGate address', !WALLET_RE.test(wallet) && 'your USDC (Polygon) wallet address', !domain && 'your checkout domain'].filter(Boolean);
  const out = { enabled: paygateSwitchedOn(), ready: !missing.length, missing, endpoint_ok: null, providers: 0, domain_ok: null, domain, methods: paygateConfig().methods, list: [] };
  if (endpoint) {
    try { const p = await getJson(`${endpoint}/control/provider-status/`); out.providers = (p.providers || []).filter(x => x.status === 'active').length; out.endpoint_ok = true;
      out.list = (p.providers || []).map(x => ({ id: String(x.id), name: METHOD_LABELS[x.id]?.[0] || String(x.provider_name || x.id), status: String(x.status || ''), fees: String(x.fees || ''), min: `${x.minimum_amount ?? ''} ${x.minimum_currency || ''}`.trim() })); }
    catch (e) { out.endpoint_ok = false; out.endpoint_error = e.message; }
  }
  if (domain) {
    try { const p = await getJson(`https://${domain}/control/provider-status/`); out.domain_ok = Array.isArray(p.providers); }
    catch (e) { out.domain_ok = false; out.domain_error = e.message; }
  }
  return out;
}
