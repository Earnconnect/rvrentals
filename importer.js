// Listing importer: turns a listing page (or text pasted from one) into a filled-in draft for the admin's add form.
// Staff always review the draft before saving, so nothing imported goes live on its own.
//   RV n' GO (rvngo.com)       → RV Fleet       (rental listings)
//   RVProperty (rvproperty.com) → RV Sites / Pads (sites for rent) or Sales Listings (lots for sale)
//   RentScout (your own scout site, behind a login) → RV Sites / Pads, with all of the listing's photos
//   Any other page              → read from its standard share tags and structured data
//   RVLot Scraper (desktop app) → RV Sites / Pads, pasted with its "Copy for StayCamp" button, with all photos
//   Pasted text                 → for sites that block automatic access, such as RVezy
// Seller contact details are never imported.
import dns from 'node:dns/promises';
import net from 'node:net';
import crypto from 'node:crypto';
import { parse } from 'node-html-parser';
import { db, getSettings } from './db.js';
import './public/js/regions.js';

const R = globalThis.RFRegions;
export class ImportError extends Error { constructor(message) { super(message); this.name = 'ImportError'; } }

// ---------- fetching (public web pages only) ----------
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
// Never fetch addresses inside a private network (protects the server from being used to reach internal services).
function privateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}
// RentScout is the business's own listing library. It sits behind a login, saved in Admin → Settings
// (or in SCOUT_USER / SCOUT_PASSWORD).
const scoutHost = () => (process.env.SCOUT_HOST || 'scout.automateedge.tech').toLowerCase();
const isScout = u => u.protocol === 'https:' && u.hostname.toLowerCase() === scoutHost();
function scoutAuth() {
  const s = getSettings();
  const user = s.scout_user || process.env.SCOUT_USER || '', pass = s.scout_password || process.env.SCOUT_PASSWORD || '';
  if (!user || !pass) throw new ImportError('RentScout needs a login. Add your RentScout username and password under Settings → RentScout import, then try again.');
  return 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64');
}
async function safeFetch(url, { maxBytes, accept = 'text/html,*/*' }) {
  for (let hop = 0; hop < 5; hop++) {
    let u;
    try { u = new URL(url); } catch { throw new ImportError('That doesn’t look like a web link.'); }
    if (!['http:', 'https:'].includes(u.protocol) || (u.port && !['80', '443'].includes(u.port))) throw new ImportError('Only normal web links (https://…) can be imported.');
    const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
    if (!addrs.length) throw new ImportError(`Couldn’t find the website ${u.hostname}.`);
    if (addrs.some(a => privateIp(a.address))) throw new ImportError('That address can’t be imported.');
    // The RentScout login is only ever sent to RentScout itself, over https.
    const auth = isScout(u) ? { Authorization: scoutAuth() } : {};
    let res;
    try {
      res = await fetch(u, { redirect: 'manual', headers: { 'User-Agent': BROWSER_UA, Accept: accept, 'Accept-Language': 'en-US,en;q=0.9', ...auth }, signal: AbortSignal.timeout(12000) });
    } catch { throw new ImportError(`Couldn’t reach ${u.hostname}. Check the link and try again.`); }
    if (res.status === 401 && isScout(u)) throw new ImportError('RentScout didn’t accept the saved login. Check the username and password under Settings → RentScout import.');
    const next = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && next) { url = new URL(next, u).href; continue; }
    if (res.headers.get('cf-mitigated') || ([403, 429, 503].includes(res.status) && /cloudflare/i.test(res.headers.get('server') || '')))
      throw new ImportError(`${u.hostname.replace(/^www\./, '')} blocks automatic imports. Open the listing in your browser, select all the text (Ctrl+A, then Ctrl+C) and use “Paste text” instead.`);
    if (!res.ok) throw new ImportError(`${u.hostname.replace(/^www\./, '')} answered with an error (${res.status}). Check that the listing is still online.`);
    const chunks = []; let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > maxBytes) throw new ImportError('That page or photo is too large to import.');
      chunks.push(chunk);
    }
    return { buf: Buffer.concat(chunks), type: res.headers.get('content-type') || '', url: u.href };
  }
  throw new ImportError('That link redirects too many times.');
}

// ---------- text helpers ----------
const clean = s => String(s ?? '').replace(/ /g, ' ').replace(/[ \t]+/g, ' ').trim();
const SMALL = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
// Ad titles are often typed in capitals ("BEAUTIFUL EAST FACING LOT"); turn those into Title Case. Model codes like 30T stay.
function tidyTitle(s) {
  s = clean(s).replace(/\s*[|–-]\s*(RV Property|RVnGO|RVezy)\s*$/i, '');
  const letters = s.replace(/[^A-Za-z]/g, '');
  if (!letters || letters.replace(/[^A-Z]/g, '').length / letters.length < 0.7) return s;
  return s.toLowerCase().split(' ').map((w, i) => /\d/.test(w) ? w.toUpperCase()
    : i && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}
const sentenceCase = s => { s = clean(s).replace(/[.;,]+$/, ''); return s.charAt(0).toUpperCase() + s.slice(1); };
const num = s => { const m = String(s ?? '').replace(/,/g, '').match(/\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; };
// Phone numbers, email addresses and "text me / call me" lines belong to the original seller, so they're dropped.
const CONTACT = /https?:\/\/\S+|\bwww\.\S+|\b[\w.+-]+@[\w-]+\.[\w.]+\b|\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b|\b(text|call|email|e-mail|contact|message|reach)\s+(me|us|todd|the owner|owner)\b|\bplease (text|call|email|e-mail|contact|reach out)\b|\b(email|call|text) or (call|text|email)\b/i;
// HTML → plain text that keeps paragraphs, line breaks and list items.
function htmlText(html) {
  const marked = String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|li|ul|ol|h\d|tr|section)>/gi, '\n\n');
  return parse(marked).text.split('\n').map(clean).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
// Splits free text into description paragraphs and a features list (lines written as "- item" or "• item").
function splitText(text, { proseOnly = false } = {}) {
  const features = [], paras = [];
  let para = [];
  const flush = () => { if (para.length) { paras.push(para.join(' ')); para = []; } };
  for (const raw of String(text || '').split('\n')) {
    const line = clean(raw.replace(/[*_]{2,}/g, ''));
    if (!line) { flush(); continue; }
    const bullet = line.match(/^(?:[-•*–·✓✔]|\d+[.)])\s+(.+)/);
    if (bullet) { flush(); if (!CONTACT.test(bullet[1])) features.push(sentenceCase(bullet[1]).slice(0, 120)); continue; }
    if (/^-{2,}.*-{2,}$/.test(line) || /^[A-Za-z][A-Za-z &'/-]{1,30}:$/.test(line)) { flush(); continue; }   // headings: "--- Layout ---", "Features:"
    // Copied page text is full of short labels and buttons; there, only real sentences count as description.
    if (proseOnly && (line.length < 40 || !/[.!?)]$/.test(line))) { flush(); continue; }
    para.push(line);
  }
  flush();
  // Drop contact sentences from the prose too.
  const description = paras
    .map(p => p.split(/(?<=[.!?])\s+/).filter(sn => !CONTACT.test(sn)).join(' ').trim())
    .filter(p => p && !/^no smoking\.?$/i.test(p)).join('\n\n');
  return { description: description.slice(0, 5000), features: [...new Set(features)].slice(0, 16) };
}
const STATE_CODES = Object.fromEntries(Object.entries(R.STATES).map(([code, name]) => [name.toLowerCase(), code]));
// "10173 N Suncoast Blvd, Crystal River, FL 34428, USA" → "Crystal River, FL" (the street address is the seller's).
function cityState(address, stateName) {
  const parts = clean(address).split(',').map(clean).filter(Boolean);
  const i = parts.findIndex(p => /^[A-Z]{2}(\s+\d{5}(-\d{4})?)?$/.test(p) && R.STATES[p.slice(0, 2)]);
  if (i > 0) return `${parts[i - 1]}, ${parts[i].slice(0, 2)}`;
  const code = STATE_CODES[clean(stateName).toLowerCase()];
  return code ? R.STATES[code] : clean(stateName);
}
const RV_TYPES = [[/toy\s*hauler/i, 'Toy Hauler'], [/fifth|5th[\s-]*wheel/i, 'Fifth Wheel'], [/pop[\s-]*up|tent\s*trailer|folding/i, 'Pop-up Camper'],
  [/class\s*b\b|camper\s*van|\bvan\b/i, 'Class B Camper Van'], [/class\s*c\b|super\s*c\b/i, 'Class C Motorhome'], [/class\s*a\b|diesel\s*pusher|motor\s*coach|\bbus\b/i, 'Class A Motorhome'],
  [/travel\s*trailer|teardrop|\btrailer\b|airstream/i, 'Travel Trailer']];
const rvType = s => RV_TYPES.find(([re]) => re.test(s))?.[1] || null;
const towable = type => /trailer|fifth|toy|pop-up/i.test(type || '');

// ---------- site readers: page → raw facts ----------
function readRvProperty(root) {
  const icons = Object.fromEntries(root.querySelectorAll('.single-icons li').map(li => [li.getAttribute('class') || '', clean(li.text)]));
  const body = root.querySelector('#single-ad-content .one_half.first');
  return {
    source: 'RVProperty',
    title: root.querySelector('h1')?.text,
    text: htmlText(body?.innerHTML),
    photos: root.querySelectorAll('.lightgallery__item').map(el => el.getAttribute('data-src')).filter(Boolean),
    priceText: clean(root.querySelector('#single-ad-content .price')?.text),
    location: cityState(root.querySelector('#single-ad-content .loc')?.text, icons.state),
    category: icons.featured || '',
    specs: {}
  };
}
function readRvngo(root) {
  const specs = {};
  for (const item of root.querySelectorAll('.spec-item')) {
    const k = clean(item.querySelector('.spec-label')?.text), v = clean(item.querySelector('.spec-value')?.text);
    if (k) specs[k.toLowerCase()] = v;
  }
  for (const row of root.querySelectorAll('.rv-rules li, .rv-rules .rule-item, .rv-rules tr')) {
    const m = clean(row.text).match(/^(Minimum Stay|Maximum Stay|Check-in Time|Check-out Time)\s+(.+)$/i);
    if (m) specs[m[1].toLowerCase()] = m[2];
  }
  const rules = clean(root.querySelector('#rentalRulesSection')?.text);
  const min = rules.match(/Minimum Stay\s+(\d+)\s*night/i);
  if (min) specs['minimum stay'] = min[1];
  const map = root.querySelector('.rv-pickup-map');
  const gallery = root.querySelectorAll('#rvGalleryCarousel .carousel-item img').map(img => img.getAttribute('src'));
  return {
    source: 'RV n’ GO',
    title: root.querySelector('meta[property="og:title"]')?.getAttribute('content')?.replace(/\s+Rental in .*$/i, '') || root.querySelector('h1')?.text,
    text: htmlText(root.querySelector('.rv-description')?.innerHTML),
    amenities: root.querySelectorAll('.amenity-item').map(el => clean(el.text)).filter(Boolean),
    photos: gallery.filter(Boolean).map(src => src.replace(/image_\d+$/, 'image_1920')),
    priceText: clean(root.querySelector('#bookingCard .h4')?.text),
    location: map ? `${map.getAttribute('data-city')}, ${map.getAttribute('data-state')}` : '',
    category: specs['rv type'] || '',
    specs
  };
}
// ---------- tidy formatting for RentScout imports ----------
// Owner ads arrive as loose text. These helpers turn one into a clean description with headed sections and
// checklists (the website shows "Heading:" lines as headings and "- item" lines as a checklist), plus amenities.
const PHONE = /\(?\b\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g;
const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu;
// Sentences written to the ad site or to callers, not to guests.
const CHATTER = /\bmy ad\b|back and forth|looking forward to (?:speaking|hearing)|speak on the phone|area code|\bmessage (?:me )?for (?:more )?details|now taking applications|^available now[.!]?$|^thank you[.!]?$/i;
const ACRONYMS = /^(rv|rvs|bbq|blm|atv|hoa|usa)$/i;
const titleCase = s => clean(s).split(' ').map((w, i) => ACRONYMS.test(w) ? w.toUpperCase() : /^[A-Z]{2,3}[.,]?$/.test(w) ? w : i && SMALL.has(w.toLowerCase()) ? w.toLowerCase()
  : /[a-z]/.test(w.slice(1)) && /[A-Z]/.test(w.slice(1)) ? w : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
const mostlyCaps = s => { const l = s.replace(/[^A-Za-z]/g, ''); return l.length > 8 && l.replace(/[^A-Z]/g, '').length / l.length > 0.7; };
// One line of ad copy → clean guest-facing text: no contact details, emoji, stray asterisks or shouting.
function polish(s) {
  s = clean(String(s).replace(EMOJI, '').replace(/[*_]+/g, ' ')).replace(/^[-–•·]\s*/, '');
  s = s.split(/(?<=[.!?])\s+/).filter(sn => !CONTACT.test(sn) && !CHATTER.test(sn)).join(' ');
  if (mostlyCaps(s)) s = s.toLowerCase().replace(/(^|[.!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase());
  s = s.replace(PHONE, '').replace(/\s+([.,!?;:])/g, '$1').replace(/!{2,}/g, '!').replace(/\brvs?\b/gi, m => m.length > 2 ? 'RVs' : 'RV')
    .replace(/\b(\d+)\s?amps?\b/gi, '$1 amp').replace(/\bwi-?fi\b/gi, 'Wi-Fi').replace(/\bbbq\b/gi, 'BBQ');
  s = clean(s);
  return s.charAt(0).toUpperCase() + s.slice(1);
}
function formatAd(text, title) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map(l => l.trim()).filter(Boolean);
  const sections = [{ head: '', items: [] }];
  lines.forEach((raw, i) => {
    const bare = clean(raw.replace(EMOJI, '').replace(/^\*+\s*|\s*\*+$/g, ''));
    // Ads often repeat their title as the first line.
    if (i === 0 && lines.length > 1 && bare.length < 120 && !bare.endsWith('.') && String(title).toLowerCase().includes(bare.slice(0, 15).toLowerCase())) return;
    const bullet = bare.match(/^[-•–·✓✔]\s*(.+)/);
    const caps = bare === bare.toUpperCase() && bare.replace(/[^A-Z]/g, '').length >= 4;
    if (!bullet && bare.length <= 40 && !/\$|\d{3}/.test(bare) && (bare.endsWith(':') || caps)) {
      sections.push({ head: titleCase(bare.replace(/:$/, '').toLowerCase()), items: [] });
      return;
    }
    const t = polish(bullet ? bullet[1] : bare), sec = sections.at(-1);
    if (t.length < 3) return;
    if (bullet) sec.marked = true;
    sec.items.push({ li: Boolean(bullet), text: t });
  });
  // Under a heading with no bullet marks, short lines are the list.
  for (const sec of sections.slice(1)) if (!sec.marked) sec.items.forEach(it => { it.li = it.text.length < 140; });
  // Before the first heading: price lines move to "Rates & terms", loose bullets to "Site details".
  const intro = sections[0], priceLines = intro.items.filter(it => /\$\s?\d/.test(it.text) && it.text.length < 70);
  const introList = intro.items.filter(it => it.li && !priceLines.includes(it));
  intro.items = intro.items.filter(it => !it.li && !priceLines.includes(it));
  if (introList.length) sections.splice(1, 0, { head: 'Site Details', items: introList });
  if (priceLines.length) {
    let terms = sections.find(s => /term|pric|rate|rent/i.test(s.head));
    if (!terms) sections.push(terms = { head: 'Rates & Terms', items: [] });
    const price = t => t.match(/\$\s?[\d,]+/)?.[0];
    for (const it of priceLines) if (!terms.items.some(x => price(x.text) === price(it.text))) terms.items.push({ li: true, text: it.text });
  }
  const bullets = [];
  const description = sections.filter(s => s.items.length).map(s => {
    const out = s.head ? [`${s.head.slice(0, 58)}:`] : [];
    s.items.forEach((it, i) => {
      // List items lose a lone closing full stop; paragraphs gain one if the owner left it off.
      const text = it.li ? it.text.replace(/(?<![.!?].*)\.$/, '') : /[A-Za-z0-9)]$/.test(it.text) ? it.text + '.' : it.text;
      if (it.li) bullets.push(text);
      // A blank line before each paragraph (but not straight after the heading); list items stay together.
      if (!it.li && i) out.push('');
      else if (it.li && i && !s.items[i - 1].li) out.push('');
      out.push(it.li ? `- ${text}` : text);
    });
    return out.join('\n');
  }).join('\n\n');
  return { description: description.slice(0, 5000), bullets };
}
// What the site offers, in consistent wording. `not` guards against "no sewer", "everything except internet".
const AMENITIES = [
  [/full[\s-]*hook[\s-]*ups?/i, 'Full hookups'],
  [/\b50[\s-]*amp/i, '50-amp electric'],
  [/\b30[\s-]*amp/i, '30-amp electric'],
  [/\bwater\b/i, 'Water hookup', /\bno\s+water\b/i],
  [/\b(?:sewer|septic)\b/i, 'Sewer hookup', /\bno\s+(?:sewer|septic)\b/i],
  [/wi-?fi|internet|starlink/i, 'Wi-Fi / internet', /\b(?:no|except|not including|excluding)\s+(?:internet|wi-?fi)/i],
  [/utilities (?:are )?included|all utilities|includes everything|electricity (?:is )?included|completely covers/i, 'Utilities included'],
  [/trash|garbage/i, 'Trash service'],
  [/laundry/i, 'Laundry'],
  [/\bgated\b|keypad gate|security gate/i, 'Gated entry'],
  [/security camera/i, 'Security cameras'],
  [/fenced|fencing/i, 'Fenced'],
  [/concrete\s*(?:parking\s*)?pad/i, 'Concrete pad'],
  [/gravel/i, 'Gravel pad'],
  [/carport|covered parking/i, 'Covered parking'],
  [/big[\s-]*rigs?|rvs of all sizes|full-size rvs/i, 'Big-rig friendly'],
  [/storage/i, 'Storage available'],
  [/playground/i, 'Playground'],
  [/\bpool\b/i, 'Pool'],
  [/fishing/i, 'Fishing nearby'],
  [/pets? (?:are )?(?:welcome|friendly|allowed)|pet-friendly|dogs? (?:are )?(?:welcome|allowed)|allow dogs/i, 'Pet friendly', /\bno\s+pets\b/i]
];
function scoutAmenities(all, j) {
  const out = AMENITIES.filter(([re, , not]) => re.test(all) && !(not && not.test(all))).map(a => a[1]);
  if (j.pet_friendly && !out.includes('Pet friendly') && !/\bno\s+pets\b/i.test(all)) out.push('Pet friendly');
  if (j.has_pool && !out.includes('Pool')) out.push('Pool');
  // "Full hookups" means water and sewer too, unless the ad says otherwise.
  if (out.includes('Full hookups')) for (const [re, label, not] of AMENITIES.slice(3, 5)) if (!out.includes(label) && !not.test(all)) out.splice(out.indexOf('Full hookups') + 1, 0, label);
  return out;
}
// Short facts for the highlights list under "About this site".
function scoutHighlights(all, j) {
  const acres = all.match(/(?<![\d/.])(\d+(?:\.\d+)?)[\s-]*acres?\b/i);
  return [
    clean(j.lot_size) && `Lot size ${clean(j.lot_size)}`,
    acres && `Set on a ${acres[1]}-acre property`,
    /private/i.test(all) && 'Private property setting',
    /quiet|peaceful|secluded|serenity/i.test(all) && 'Quiet, peaceful setting',
    /long[\s-]*term|extended stay|by the month|monthly|seasonal|annual/i.test(all) && 'Long-term stays welcome',
    /snowbirds?/i.test(all) && 'Snowbirds welcome',
    /adults only/i.test(all) && 'Adults only',
    /pull[\s-]*thr(?:ough|u)/i.test(all) && 'Pull-through access',
    /back[\s-]*in\b/i.test(all) && 'Back-in pad'
  ].filter(Boolean);
}
// A clean listing name: no phone numbers, prices or shouting, and the town added when the ad title is generic.
function scoutTitle(j, place) {
  let t = clean(String(j.title || '').replace(EMOJI, ''));
  if (CONTACT.test(t)) t = clean(t.replace(/[\s,;:–-]*(?:please\s+)?(?:call|text|email|e-mail|contact|message)\b.*$/i, '').replace(PHONE, ''));
  t = clean(t.replace(/\s*\([^)]*\)/g, '').replace(/\s*[–-]\s*available\b.*$/i, '').replace(/\s*!+\s*$/, ''));
  // "RV SPACE FOR LEASE! CURRENTLY 5 SPOTS AVAILABLE NOW" → keep the part before the sales pitch.
  const cut = t.indexOf('!');
  if (cut >= 10) t = t.slice(0, cut);
  t = clean(t.replace(/[.!\s]+$/, ''));
  if (t.length < 6 || /^\$?\s?[\d,.]+\s*(?:\/|per|a)?\s*(?:night|day|week|month)?$/i.test(t)) return `RV Site${place ? ' in ' + place : ''}`;
  t = titleCase(mostlyCaps(t) ? t.toLowerCase() : t);
  if (place && t.length <= 45 && j.city && !t.toLowerCase().includes(String(j.city).toLowerCase())) t += ` in ${place}`;
  return t.slice(0, 120);
}

// RentScout keeps each listing's data as JSON next to its page: /homes/<slug>/listing.html → /homes/<slug>/listing.json
const scoutSlug = u => u.pathname.match(/^\/homes\/([^/]+)(?:\/|$)/)?.[1] || '';
async function readScout(pageUrl) {
  const u = new URL(pageUrl), slug = scoutSlug(u);
  if (!slug) throw new ImportError('Open the listing in RentScout, choose “Open in new tab”, and paste that link (it ends in /listing.html).');
  const base = `${u.origin}/homes/${slug}/`;
  const file = await safeFetch(base + 'listing.json', { maxBytes: 2 * 1024 * 1024, accept: 'application/json' });
  let j;
  try { j = JSON.parse(file.buf.toString('utf8')); } catch { throw new ImportError('Couldn’t read that RentScout listing.'); }
  if (j.kind !== 'rv_lot') throw new ImportError('That RentScout listing is a house, not an RV lot. Only RV lots can be imported.');
  return scoutFacts(j, base);
}
// The listing's JSON → raw facts. Shared by RentScout links and listings copied from RVLot Scraper.
function scoutFacts(j, base) {
  const place = [j.city, j.state].map(clean).filter(Boolean).join(', ');
  const title = scoutTitle(j, place);
  const all = `${j.title || ''}\n${j.description || ''}`.replace(/[*_]{2,}/g, '');
  const fullAddress = clean(j.full_address);
  const titleRate = /\$\s?[\d,]+(?:\.\d{2})?\s*(?:\/|per\s+|a\s+)\s*(?:night|day|week|month)/i.test(j.title || '') ? clean(j.title) : '';
  const period = /night|day/i.test(j.rent_period) ? 'night' : /week/i.test(j.rent_period) ? 'week' : 'month';
  // RentScout's own copies of the photos, falling back to the original links.
  const files = base ? [].concat(j.photo_files || []).filter(f => /^photos\/[\w.-]+$/.test(f)).map(f => base + f) : [];
  return {
    source: 'RentScout', title, text: String(j.description || ''),
    photos: files.length ? files : [].concat(j.photos || []).filter(Boolean),
    allPhotos: true,
    priceText: [j.rent ? `$${j.rent}/${period}` : '', titleRate].filter(Boolean).join(' '),
    location: place, category: 'RV lot for rent',
    lotLength: num(j.lot_details?.Length), lotSize: clean(j.lot_size),
    // The whole address as listed (street and ZIP when the ad gives them).
    address: fullAddress && fullAddress !== place ? fullAddress : '',
    formatted: formatAd(j.description, j.title), amenities: scoutAmenities(all, j), highlights: scoutHighlights(all, j),
    specs: {}
  };
}
// RVLot Scraper (the desktop scraper app) copies a listing as text whose last line is "RVLOT-DATA:{…}".
// That line carries the same fields as a RentScout listing, with public links to every photo.
const RVLOT_PHOTOS = 20;   // the most photos a listing can hold
function readRvlot(text) {
  const m = String(text).match(/RVLOT-DATA:(\{[\s\S]*\})\s*$/);
  if (!m) return null;
  let j;
  try { j = JSON.parse(m[1]); } catch { throw new ImportError('The RVLot listing was cut off. Copy it again with “Copy for StayCamp” and paste the whole thing.'); }
  if (j.kind !== 'rv_lot') return null;
  j.photos = [].concat(j.photos || []).filter(p => /^https:\/\//.test(p));
  return { ...scoutFacts(j, ''), source: 'RVLot Scraper', maxPhotos: RVLOT_PHOTOS, link: /^https?:\/\/\S+$/.test(j.url || '') ? String(j.url).slice(0, 1000) : '' };
}
// Any other page: schema.org data first, then share tags, then the page's main text.
function readGeneric(root) {
  const ld = [];
  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) {
    try { const j = JSON.parse(s.text); ld.push(...[].concat(j, j['@graph'] || [])); } catch {}
  }
  const item = ld.find(x => /Product|Vehicle|Car|Offer|RealEstateListing|Accommodation|Place|Residence/i.test([].concat(x?.['@type'] || []).join(' '))) || {};
  const meta = k => root.querySelector(`meta[property="${k}"], meta[name="${k}"]`)?.getAttribute('content');
  const offer = [].concat(item.offers || [])[0] || {};
  const addr = item.address || item.location?.address || {};
  const images = [].concat(item.image || []).map(i => typeof i === 'string' ? i : i?.url).filter(Boolean);
  root.querySelectorAll('script,style,noscript,svg,header,footer,nav,form').forEach(n => n.remove());
  const main = root.querySelector('main, article, [role=main]');
  return {
    source: null,
    title: item.name || meta('og:title') || root.querySelector('h1')?.text || root.querySelector('title')?.text,
    text: item.description || meta('og:description') || meta('description') || (main ? htmlText(main.innerHTML).slice(0, 4000) : ''),
    photos: [...images, meta('og:image')].filter(Boolean),
    priceText: offer.price != null ? `$${offer.price}` : '',
    location: [addr.addressLocality, addr.addressRegion].filter(Boolean).join(', '),
    category: [].concat(item['@type'] || []).join(' '),
    specs: {}
  };
}
// Text copied from a listing page: first meaningful line is the title, "Label: value" lines become specs.
function readPasted(text) {
  const lines = String(text).split(/\r?\n/).map(clean);
  const specs = {};
  for (const l of lines) { const m = l.match(/^([A-Za-z][A-Za-z /&'-]{1,30})\s*[:|]\s*(.{1,80})$/); if (m) specs[m[1].toLowerCase()] = m[2]; }
  const title = lines.find(l => /\b(19[5-9]\d|20[0-4]\d)\b/.test(l) && l.length < 90) || lines.find(l => l.length > 3 && l.length < 90) || '';
  const price = lines.join(' ').match(/\$\s?[\d,]+(?:\.\d{2})?\s*(?:\/|per\s+)\s*(?:night|day)/i)?.[0] || '';
  const loc = lines.join('\n').match(/\b([A-Z][a-zA-Z .'-]{2,30}),\s*([A-Z]{2})\b/);
  return { source: null, pasted: true, title, text: lines.filter(l => l !== title).join('\n'), photos: [], priceText: price, location: loc ? `${loc[1]}, ${loc[2]}` : '', category: '', specs };
}

// ---------- facts → draft records ----------
// Rates written like "$75/night", "$450 per week", "$1,200 a month".
function rates(text) {
  const out = {};
  for (const m of String(text).matchAll(/\$\s?([\d,]+(?:\.\d{2})?)\s*(?:\/|per\s+|a\s+)\s*(night|nt|day|week|wk|month|mo)\b/gi)) {
    const unit = /^(night|nt|day)$/i.test(m[2]) ? 'nightly' : /^w/i.test(m[2]) ? 'weekly' : 'monthly';
    out[unit] ??= num(m[1]);
  }
  for (const m of String(text).replace(/[*_]{2,}/g, '').matchAll(/\b(nightly|daily|weekly|monthly)\s*(?:rate|rent|price)?\s*:?\s*\$\s?([\d,]+(?:\.\d{2})?)/gi)) {
    const unit = /^(nightly|daily)$/i.test(m[1]) ? 'nightly' : /^w/i.test(m[1]) ? 'weekly' : 'monthly';
    out[unit] ??= num(m[2]);
  }
  return out;
}
const yearMakeModel = title => {
  const m = clean(title).match(/\b(19[5-9]\d|20[0-4]\d)\s+([A-Za-z][\w&'-]*(?:\s+(?:River|Rambler|Design|Rv|Coach|Motor|Wood|Lake|Hill))?)\s+([^|,–]+)/i);
  return m ? { year: Number(m[1]), make: tidyTitle(m[2]), model: tidyTitle(m[3]).replace(/\s+(Class [ABC]|Motorhome|Travel Trailer|Fifth Wheel|Rental).*$/i, '').trim() } : {};
};

function toRv(f, notes) {
  const split = t => splitText(t, { proseOnly: f.pasted });
  const all = `${f.title}\n${f.category}\n${f.text}\n${Object.entries(f.specs).map(([k, v]) => `${k}: ${v}`).join('\n')}`;
  const { description, features } = split(f.text);
  const ymm = yearMakeModel(f.title);
  const type = rvType(f.specs['rv type'] || f.category) || rvType(all);
  if (!type) notes.push('Couldn’t tell the RV type. Please choose it.');
  const r = rates(`${f.priceText} ${f.text}`);
  const nightly = r.nightly || (/night|day/i.test(f.priceText) ? num(f.priceText) : null);
  if (!nightly) notes.push('No nightly price was shown on the listing. Enter your nightly rate.');
  const sleeps = num(f.specs.sleeps) || num(all.match(/sleeps\s*(?:up to\s*)?(\d{1,2})/i)?.[1]);
  if (!sleeps) notes.push('Sleeping capacity wasn’t found. Please enter it.');
  const len = num(f.specs.length) || num(all.match(/\b(\d{2}(?:\.\d)?)\s*(?:ft|foot|feet|′|')(?!\s*(?:x|×|by|wide))/i)?.[1]);
  const deposit = num(all.match(/(?:security\s+)?deposit[^$\n]{0,20}\$\s?([\d,]+)/i)?.[1]);
  const cleaning = num(all.match(/cleaning(?:\s+fee)?[^$\n]{0,20}\$\s?([\d,]+)/i)?.[1]);
  const slides = num(f.specs['slide outs']);
  const extra = [slides ? `${slides} slide-out${slides > 1 ? 's' : ''}` : '', ...(f.amenities || [])].filter(Boolean);
  return {
    name: tidyTitle(f.title).slice(0, 120),
    type: type || 'Class C Motorhome',
    year: num(f.specs.year) || ymm.year || null,
    make: tidyTitle(f.specs.make || ymm.make || ''),
    model: tidyTitle(f.specs.model || ymm.model || ''),
    sleeps: sleeps || null,
    length_ft: len && len >= 10 && len <= 60 ? Math.round(len) : null,
    nightly_rate: nightly || null,
    weekly_rate: r.weekly || null,
    deposit: deposit || null,
    cleaning_fee: cleaning || null,
    pickup_location: f.location || '',
    miles_per_night: towable(type) ? 0 : 100,
    min_nights: num(f.specs['minimum stay']) || num(all.match(/(\d+)[\s-]*night\s*minimum|minimum\s*(?:of\s*)?(\d+)\s*nights?/i)?.slice(1).find(Boolean)) || 2,
    status: 'active',
    description,
    features: [...new Set([...extra, ...features])].slice(0, 16)
  };
}

function toLot(f, notes) {
  const split = t => splitText(t, { proseOnly: f.pasted });
  const all = `${f.title}\n${f.category}\n${f.text}`.replace(/[*_]{2,}/g, '');
  const { description, features } = split(f.text);
  const r = rates(`${f.priceText} ${f.text}`);
  // A bare price ("$650") on a rental ad is usually monthly when the ad talks about months or seasons.
  const bare = !Object.keys(r).length && num(f.priceText);
  if (bare) { if (/month|season|annual|year|lease/i.test(all)) r.monthly = bare; else if (/week/i.test(all)) r.weekly = bare; else r.nightly = bare; }
  if (/for sale/i.test(f.category) && !/rent/i.test(f.category)) notes.push('This ad looks like a lot for sale, not a site for rent. Sales Listings may be the better place for it.');
  if (!r.nightly) notes.push(r.monthly || r.weekly ? 'Only a weekly or monthly rate was shown. Enter a nightly rate too.' : 'No rate was shown. Enter your nightly rate.');
  const full = /full[\s-]*hook[\s-]*ups?/i.test(all);
  const has50 = /\b50(?:\s*|-)amp|\b50\b.{0,6}?amp/i.test(all), has30 = /\b30(?:\s*|-)amp|\b30\b.{0,14}?amp/i.test(all);
  const maxLen = num(all.match(/(?:up to|max(?:imum)?|fits?)\s*(\d{2,3})\s*(?:ft|foot|feet|′|')/i)?.[1]) || num(all.match(/\b(\d{2,3})\s*(?:ft|foot|feet|′|')\s*(?:rig|rv|motorhome|coach)/i)?.[1]);
  const minM = all.match(/(\d+)[\s-]*(day|night|month)s?\s*min(?:imum)?|min(?:imum)?\s*(?:stay\s*(?:of\s*)?)?(\d+)\s*(day|night|month)/i);
  const minN = minM ? (num(minM[1] || minM[3]) * (/month/i.test(minM[2] || minM[4]) ? 30 : 1)) : (r.monthly && !r.nightly ? 30 : 1);
  const extras = [full && 'Full hookups', /wi-?fi|internet/i.test(all) && 'Wi-Fi', /concrete\s*pad/i.test(all) && 'Concrete pad', /patio/i.test(all) && 'Patio',
    /pool/i.test(all) && 'Pool access', /pet/i.test(all) && 'Pet friendly', /laundry/i.test(all) && 'Laundry', /gated/i.test(all) && 'Gated community'].filter(Boolean);
  notes.push('Saved as a standalone site. To add it to one of your campgrounds instead, choose the campground and enter a site number.');
  // RentScout listings arrive already tidied: a sectioned description, amenities, highlights and the full address.
  if (f.formatted) {
    const am = f.amenities, has = a => am.includes(a);
    if (f.formatted.bullets.some(b => /\$\s?\d/.test(b)) || /\$\s?\d/.test(f.formatted.description)) notes.push('The description includes the owner’s prices and terms. Make sure they match what you offer.');
    return {
      standalone: true, name: f.title.slice(0, 120), location: f.location || '', address: f.address || '', amenities: am,
      code: '1', section: 'Private site',
      site_type: /pull[\s-]*thr(?:ough|u)/i.test(all) ? 'Pull-through' : 'Back-in',
      max_length: maxLen && maxLen >= 15 && maxLen <= 100 ? maxLen : f.lotLength >= 15 && f.lotLength <= 100 ? Math.round(f.lotLength) : 40,
      amps: has50 && has30 ? '30/50' : has50 ? '50' : has30 ? '30' : '30/50',
      water: full || has('Water hookup') ? 1 : 0, sewer: full && !/\bno\s+(?:sewer|septic)/i.test(all) || has('Sewer hookup') ? 1 : 0, wifi: has('Wi-Fi / internet') ? 1 : 0,
      nightly_rate: r.nightly || null, weekly_rate: r.weekly || null, monthly_rate: r.monthly || null, min_nights: minN || 1,
      status: 'active', description: f.formatted.description, features: f.highlights.slice(0, 16)
    };
  }
  return {
    standalone: true, name: tidyTitle(f.title).slice(0, 120), location: f.location || '',
    code: '1', section: /season/i.test(all) ? 'Seasonal' : /month|long[\s-]*term|extended/i.test(all) ? 'Extended Stay' : 'Standard',
    site_type: /pull[\s-]*thr(?:ough|u)/i.test(all) ? 'Pull-through' : 'Back-in',
    max_length: maxLen && maxLen >= 15 && maxLen <= 100 ? maxLen : f.lotLength >= 15 && f.lotLength <= 100 ? Math.round(f.lotLength) : 40,
    amps: has50 && has30 ? '30/50' : has50 ? '50' : has30 ? '30' : '30/50',
    water: full || /water/i.test(all) ? 1 : 0, sewer: !/\bno\s+(?:sewer|septic)/i.test(all) && (full || /sewer|septic/i.test(all)) ? 1 : 0, wifi: /wi-?fi|internet/i.test(all) ? 1 : 0,
    nightly_rate: r.nightly || null, weekly_rate: r.weekly || null, monthly_rate: r.monthly || null, min_nights: minN || 1,
    status: 'active', description, features: [...new Set([...extras, f.lotSize && `Lot size ${f.lotSize}`, ...features].filter(Boolean))].slice(0, 16)
  };
}

function toSale(f, notes) {
  const split = t => splitText(t, { proseOnly: f.pasted });
  const all = `${f.title}\n${f.category}\n${f.text}`;
  const { description, features } = split(f.text);
  const isRv = /\b(rv|motorhome|trailer|fifth|5th|camper|coach|van|toy hauler)s?\b/i.test(f.category) && !/\blots?\b|land|propert|membership|park model|home/i.test(f.category);
  const ymm = isRv ? yearMakeModel(f.title) : {};
  const price = /month|\/mo\b|per\s+(?:night|week)/i.test(f.priceText) ? null : num(f.priceText);
  if (!price) notes.push(/month|night|week/i.test(f.priceText) ? 'The listed price is a rent, not a sale price. Enter the asking price.' : 'No asking price was shown. Enter it before saving.');
  const acres = all.match(/(\d+(?:\.\d+)?)\s*\+?\s*acres?\b/i);
  const dims = all.match(/(\d{2,3})\s*(?:feet|ft|′|')?\s*(?:wide\s*)?(?:x|×|by)\s*(\d{2,3})\s*(?:feet|ft|′|')?/i);
  const lotType = /membership/i.test(all) ? 'Campground Membership' : /park\s*model/i.test(all) ? 'Park Model & Lot' : /rv\s*park|campground/i.test(f.category) ? 'RV Park / Campground'
    : /\bhome|house|barndominium/i.test(f.category + f.title) ? 'Home with RV Parking' : /deeded/i.test(all) ? 'Deeded RV Lot' : 'RV Lot';
  const condition = isRv ? (ymm.year >= new Date().getFullYear() ? 'New' : 'Used') : /deeded|owned land|fee simple/i.test(all) ? 'Deeded' : /\b(lease|leasehold|leased|membership|rent|rental)\b/i.test(all) ? 'Leasehold' : 'Deeded';
  if (isRv && !rvType(all)) notes.push('Couldn’t tell the RV type. Please enter it.');
  if (!isRv) notes.push(`Type “${lotType}” and condition “${condition}” are best guesses. Please check them.`);
  return {
    category: isRv ? 'rv' : 'lot',
    title: tidyTitle(f.title).slice(0, 140),
    type: isRv ? (rvType(all) || '') : lotType,
    price, condition, status: 'available',
    year: ymm.year || null, make: ymm.make || '', model: ymm.model || '',
    mileage: isRv ? num(all.match(/([\d,]{1,7})\s*(?:miles|mi)\b/i)?.[1]) : null,
    sleeps: num(all.match(/sleeps\s*(?:up to\s*)?(\d{1,2})/i)?.[1]),
    length_ft: isRv ? num(all.match(/\b(\d{2})\s*(?:ft|foot|feet|′|')(?!\s*(?:x|×|by|wide))/i)?.[1]) : null,
    lot_size: isRv ? '' : acres ? `${acres[1]} acre${acres[1] === '1' ? '' : 's'}` : dims ? `${dims[1]} × ${dims[2]} ft` : '',
    location: f.location || '',
    description, features
  };
}

// ---------- photos ----------
const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
function sniffImage(buf) {
  if (buf.length < 12) return '';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf.readUInt32BE(0) === 0x89504E47) return 'image/png';
  if (buf.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}
// Copies a photo into our own photo storage, so the listing never depends on the other site.
async function savePhoto(url) {
  try {
    const img = await safeFetch(url, { maxBytes: 4 * 1024 * 1024, accept: 'image/*' });
    let type = img.type.split(';')[0].trim().toLowerCase();
    // Some photo hosts label their files "binary/octet-stream"; then the file's first bytes say what it is.
    if (!IMAGE_TYPES[type]) type = sniffImage(img.buf);
    if (!IMAGE_TYPES[type] || img.buf.length < 2000) return null;
    const name = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${IMAGE_TYPES[type]}`;
    await db.prepare('INSERT INTO uploads (name, type, data) VALUES (?, ?, ?)').run(name, type, img.buf);
    return `/uploads/${name}`;
  } catch { return null; }
}
// The first photo that downloads (out of the first three) becomes the main photo.
async function saveMainPhoto(urls) {
  for (const url of urls.slice(0, 3)) { const saved = await savePhoto(url); if (saved) return saved; }
  return null;
}
// Every photo, in the listing's order, downloaded a few at a time.
const MAX_IMPORT_PHOTOS = 12;
async function saveAllPhotos(urls, max = MAX_IMPORT_PHOTOS) {
  const out = [];
  urls = urls.slice(0, max);
  for (let i = 0; i < urls.length; i += 5) out.push(...await Promise.all(urls.slice(i, i + 5).map(savePhoto)));
  return out.filter(Boolean);
}

// ---------- entry point ----------
const TARGETS = { rvs: toRv, lots: toLot, sales: toSale };
const TABLES = { rvs: 'rvs', lots: 'lots', sales: 'sales' };
export async function importListing({ target, url = '', text = '', photoUrl = '' }) {
  if (!TARGETS[target]) throw new ImportError('Choose where to import the listing.');
  let facts, sourceUrl = '';
  let scoutUrl = null;
  try { const u = new URL(url); if (u.hostname.toLowerCase() === scoutHost()) { u.protocol = 'https:'; scoutUrl = u; } } catch {}
  if (scoutUrl) {
    if (target !== 'lots') throw new ImportError('RentScout listings are RV lots for rent. Import them under RV Sites / Pads.');
    facts = await readScout(scoutUrl.href);
    sourceUrl = `${scoutUrl.origin}/homes/${scoutSlug(scoutUrl)}/listing.html`;
  } else if (url) {
    const page = await safeFetch(url, { maxBytes: 3 * 1024 * 1024 });
    if (!/html/i.test(page.type)) throw new ImportError('That link isn’t a web page.');
    const host = new URL(page.url).hostname.replace(/^www\./, '');
    const root = parse(page.buf.toString('utf8'));
    facts = host === 'rvproperty.com' ? readRvProperty(root) : host === 'rvngo.com' ? readRvngo(root) : readGeneric(root);
    sourceUrl = page.url;
    if (host === 'rvproperty.com' && target === 'rvs') throw new ImportError('RVProperty ads are lots and sites. Import them under RV Sites / Pads or Sales Listings.');
    if (host === 'rvngo.com' && target !== 'rvs') throw new ImportError('RV n’ GO listings are RV rentals. Import them under RV Fleet.');
  } else if (clean(text).length > 20) {
    facts = readRvlot(text);
    if (facts && target !== 'lots') throw new ImportError('RVLot listings are RV lots for rent. Import them under RV Sites / Pads.');
    if (facts) sourceUrl = facts.link; else facts = readPasted(text);
  } else {
    throw new ImportError('Paste a listing link, or the listing’s text.');
  }
  if (!clean(facts.title)) throw new ImportError('Couldn’t find a listing on that page. Check that the link opens a single listing.');
  const notes = [];
  const draft = TARGETS[target](facts, notes);
  if (sourceUrl) draft.source_url = sourceUrl;
  const photos = [...new Set([photoUrl, ...facts.photos].filter(Boolean).map(p => new URL(p, sourceUrl || undefined).href))];
  const cap = facts.maxPhotos || MAX_IMPORT_PHOTOS;
  if (facts.allPhotos) {
    draft.photos = await saveAllPhotos(photos, cap);
    draft.image_url = draft.photos[0] || null;
  } else {
    draft.image_url = photos.length ? await saveMainPhoto(photos) : null;
  }
  if (!draft.image_url) notes.push(photos.length ? 'The photo couldn’t be downloaded. Upload one yourself.' : 'No photo was imported. Upload one, or paste a photo link.');
  else if (facts.allPhotos) notes.push(`Imported ${draft.photos.length} of the listing’s ${photos.length} photos${draft.photos.length < Math.min(photos.length, cap) ? ' (broken or thumbnail-size images are skipped)' : ''}. The first one is the main photo.`);
  else if (facts.photos.length > 1) notes.push(`Imported the main photo (the listing has ${facts.photos.length}).`);
  if (sourceUrl) {
    const dupe = await db.prepare(`SELECT id FROM ${TABLES[target]} WHERE source_url = ?`).get(sourceUrl);
    if (dupe) notes.unshift('This link was imported before. Saving will create a second copy.');
  }
  notes.push('Seller contact details are never imported.');
  return { draft, notes, source: facts.source || (sourceUrl ? new URL(sourceUrl).hostname.replace(/^www\./, '') : 'pasted text') };
}
