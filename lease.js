// Lease agreement PDF. Sent to the guest once a booking is confirmed and paid in full: an RV Site Lease Agreement
// for site bookings, an RV Rental Agreement for RV rentals. The wording draws on the business's own policies
// (Admin → Settings), so editing those updates every new agreement.
// The fonts are imported as code and the logo is embedded, so nothing is read from disk when a PDF is built.
import PDFDocument, { registerStdFonts } from 'pdfkit';
import Helvetica from 'pdfkit/standard-fonts/Helvetica';
import HelveticaBold from 'pdfkit/standard-fonts/HelveticaBold';
import HelveticaOblique from 'pdfkit/standard-fonts/HelveticaOblique';
import TimesBold from 'pdfkit/standard-fonts/TimesBold';
import { db, getSettings } from './db.js';
import { LOGO_PNG } from './lease-logo.js';
import './public/js/regions.js';

registerStdFonts(Helvetica, HelveticaBold, HelveticaOblique, TimesBold);
const R = globalThis.RFRegions;

// A lease goes out when the stay is confirmed (or the guest has checked in) and nothing is left to pay.
// Monthly stays pay the first month up front, so their agreement is ready once that month is in.
export const firstMonthPaid = b => Boolean(b) && b.due_now > 0 && b.amount_paid + 0.005 >= b.due_now;
export const leaseDue = b => Boolean(b) && ['confirmed', 'checked_in'].includes(b.status) && (b.payment_status === 'paid' || firstMonthPaid(b));
export const leaseTitle = b => b.kind === 'rv' ? 'RV Rental Agreement' : 'RV Site Lease Agreement';
export const leaseFileName = b => `${b.kind === 'rv' ? 'RV-Rental-Agreement' : 'RV-Site-Lease-Agreement'}-${String(b.code).replace(/[^A-Za-z0-9-]/g, '')}.pdf`;

// ---------- helpers ----------
const C = { ink: '#13201E', text: '#33413F', muted: '#6B7674', line: '#DDD6C8', soft: '#FAF7F1', palm: '#0E3B36', palm2: '#17695D', sun: '#E4572E', gold: '#F7A55B', mint: '#9FC2B9' };
const PAGE = { w: 612, h: 792, m: 54 };
const CW = PAGE.w - PAGE.m * 2;
const BOTTOM = PAGE.h - 74;
// The built-in PDF fonts cover Western European text; anything else (emoji, other scripts) is dropped.
const safe = s => String(s ?? '').replace(/[^\x09\x0A\x20-\x7E\xA0-\xFF‘’“”–—•…]/g, '').replace(/[ \t]+/g, ' ').trim();
const money = n => '$' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const longDate = s => s ? new Date(String(s).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
const shortDate = s => s ? new Date(String(s).slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const parseList = s => { try { const v = typeof s === 'string' ? JSON.parse(s) : s; return Array.isArray(v) ? v : []; } catch { return []; } };
// "…, Georgetown, TX 78626" → "Texas". Falls back to the state of the business's headquarters.
function stateOf(...places) {
  for (const p of places) {
    const codes = [...String(p || '').matchAll(/,\s*([A-Z]{2})\b/g)].map(m => m[1]).filter(c => R.STATES[c]);
    if (codes.length) return R.STATES[codes.at(-1)];
  }
  return R.STATES[R.hqCode(getSettings())] || 'Florida';
}

// ---------- what the agreement says ----------
async function gather(b) {
  const s = getSettings();
  const table = b.kind === 'rv' ? 'rvs' : 'lots';
  const item = await db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(b.item_id) || {};
  const camp = item.campground_id ? await db.prepare('SELECT * FROM campgrounds WHERE id = ?').get(item.campground_id) : null;
  const lastPayment = await db.prepare('SELECT MAX(paid_on) AS d FROM payments WHERE booking_id = ? AND amount > 0').get(b.id);
  const paid = b.payment_status === 'paid', paidOn = lastPayment?.d || today();
  return {
    s, item, camp, addons: parseList(b.addons), paidOn, issued: today(), owner: safe(s.business_name) || 'STAYCAMPRV LLC',
    // Staff can preview the agreement before the booking is confirmed and paid; that copy is marked as a draft.
    draft: leaseDue(b) || (b.status === 'completed' && paid) ? '' : 'DRAFT  ·  ',
    paidFact: paid ? ['Total paid', `${money(b.amount_paid)} (paid in full)`] : ['Paid to date', `${money(b.amount_paid)} of ${money(b.total)}`],
    paidLine: what => paid ? `Host confirms that it has received ${money(b.amount_paid)}, most recently on ${shortDate(paidOn)}, and that ${what} are paid in full.`
      : firstMonthPaid(b) ? `Host has received ${money(b.amount_paid)} to date, most recently on ${shortDate(paidOn)}, which covers the first month. The balance shown is due in monthly payments, each before the month it covers, as set out in Host’s payment instructions.`
      : `Host has received ${money(b.amount_paid)} to date. The balance shown is due as set out in Host’s payment instructions, and this Agreement takes effect once it is paid in full.`
  };
}
const chargeRows = (b, addons, baseLabel) => [
  [baseLabel, b.base],
  ...addons.map(a => [safe(a.name), a.amount]),
  b.fees ? ['Cleaning and preparation fee', b.fees] : null,
  ['Taxes', b.tax],
  ['Total for the term', b.total, true],
  ['Paid to date', b.amount_paid],
  ['Balance due', Math.max(0, Math.round((b.total - b.amount_paid) * 100) / 100), true]
].filter(Boolean);

function siteLease(b, d) {
  const { s, item, camp, owner } = d;
  const site = camp ? `RV Site ${safe(item.code)} at ${safe(camp.name)}` : safe(item.name) || `RV Site ${safe(item.code)}`;
  const address = safe(camp?.address || item.address || camp?.location || item.location);
  const hookups = [item.water && 'water', item.sewer && 'sewer', item.amps && `${item.amps}-amp electric`, item.wifi && 'Wi-Fi'].filter(Boolean);
  const rates = [item.nightly_rate && `${money(item.nightly_rate)} per night`, item.weekly_rate && `${money(item.weekly_rate)} per week`, item.monthly_rate && `${money(item.monthly_rate)} per month`].filter(Boolean);
  const state = stateOf(camp?.address, item.address, camp?.location, item.location);
  const guest = safe(b.customer_name);
  return {
    title: 'RV Site Lease Agreement', kicker: d.draft + 'LEASE AGREEMENT',
    intro: `This RV Site Lease Agreement (the “Agreement”) is made on ${shortDate(d.issued)} between ${owner} (“Host”) and ${guest} (“Guest”). Host agrees to lease, and Guest agrees to take, the RV site described below on the terms that follow.`,
    facts: [
      ['Host', owner], ['Guest', [guest, safe(b.customer_email), safe(b.customer_phone)].filter(Boolean).join('\n')],
      ['Site', site], ['Location', address || 'As shown on the booking'],
      ['Move-in', `${longDate(b.start_date)}\nfrom ${safe(s.check_in_time)}`], ['Move-out', `${longDate(b.end_date)}\nby ${safe(s.check_out_time)}`],
      ['Term', `${b.nights} night${b.nights === 1 ? '' : 's'}`], ['Occupants', `Up to ${b.guests} guest${b.guests === 1 ? '' : 's'}`],
      ['Guest’s RV', safe(b.rig_info) || 'One recreational vehicle'], d.paidFact
    ],
    sections: [
      ['The Site', [
        `Host leases to Guest ${camp ? site : `the RV site listed as “${site}”`}${address ? `, located at ${address}` : ''} (the “Site”), for parking and occupying one recreational vehicle and the vehicles permitted by the Site rules.`,
        `${hookups.length ? `The Site is provided with ${hookups.join(', ').replace(/, ([^,]*)$/, ' and $1')} hookups` : 'The Site is provided as described in the listing'}${item.max_length ? ` and is suitable for a rig up to ${item.max_length} feet long` : ''}. Guest has inspected the listing, accepts the Site in its present condition, and will tell Host promptly of anything that needs attention.`
      ]],
      ['Term', [
        `The term begins on ${longDate(b.start_date)} at ${safe(s.check_in_time)} and ends on ${longDate(b.end_date)} at ${safe(s.check_out_time)}, a total of ${b.nights} night${b.nights === 1 ? '' : 's'}.`,
        'This Agreement does not renew automatically. To stay longer, Guest must make a new booking or agree an extension with Host in writing before the term ends. If Guest stays beyond the term without Host’s agreement, Guest will pay Host’s current nightly rate for each extra night and will vacate the Site when asked.'
      ]],
      ['Rent and Payment', [
        `The rent and charges for the term are set out below. ${d.paidLine('the amounts due under this Agreement')}`,
        { rows: chargeRows(b, d.addons, `Site rent, ${b.nights} night${b.nights === 1 ? '' : 's'}`) },
        `${rates.length ? `Host’s listed rates for the Site are ${rates.join(', ').replace(/, ([^,]*)$/, ' and $1')}. ` : ''}Any charge that the Site rules say is billed separately, such as metered electric on longer stays, is payable when Host bills it.`
      ]],
      ['Occupancy and Use', [
        `The Site may be occupied by up to ${b.guests} guest${b.guests === 1 ? '' : 's'} and one recreational vehicle${safe(b.rig_info) ? ` (${safe(b.rig_info)})` : ''}. Guest will use the Site only for parking and living in that RV, and will not run a business from the Site, sublet it, or transfer this Agreement to anyone else without Host’s written consent.`,
        'Guest’s RV must be roadworthy, self-contained, registered and insured, and kept in good and safe condition throughout the term. Guest is responsible for the conduct of everyone Guest allows onto the Site.'
      ]],
      ['Site Rules', [
        `Guest agrees to follow Host’s Site rules, which form part of this Agreement: ${safe(s.site_policy)}`,
        `Check-in is from ${safe(s.check_in_time)} and check-out is by ${safe(s.check_out_time)}. Host may update the rules on reasonable notice where needed for safety or the fair use of the property.`
      ]],
      ['Care of the Site', [
        'Guest will keep the Site clean and free of hazards, connect to water, sewer and electric hookups properly, and dispose of waste only where permitted. Guest will not alter the Site, build on it, or store hazardous materials there.',
        'Guest will leave the Site clean and in the condition in which it was received, ordinary wear excepted, and will pay the reasonable cost of repairing any damage caused by Guest, Guest’s RV, visitors or pets.'
      ]],
      ['Cancellation and Refunds', [
        `Host’s cancellation policy applies to this Agreement: ${safe(s.cancellation_policy)}`
      ]],
      ['Host’s Access and Ending the Agreement Early', [
        'Host may enter the Site, but not Guest’s RV, at reasonable times to maintain the property and its utilities, and at any time in an emergency.',
        'Host may end this Agreement and require Guest to leave if Guest seriously or repeatedly breaks this Agreement or the Site rules, uses the Site unlawfully, or puts people or property at risk. Where the law requires notice or a refund, Host will give it.'
      ]],
      ['Risk, Insurance and Liability', [
        'Guest is responsible for Guest’s RV, vehicles and belongings, and is encouraged to carry insurance for them. To the extent the law allows, Host is not liable for loss, theft or damage to them, or for interruptions to utilities or services outside Host’s reasonable control, unless caused by Host’s negligence or deliberate act.',
        'Guest will reimburse Host for losses and claims that result from Guest’s breach of this Agreement or from the acts of Guest, Guest’s visitors or pets.'
      ]],
      ['General Terms', [
        `This Agreement is governed by the laws of the State of ${state}. It is the whole agreement between Host and Guest about the Site and replaces anything said or written before. Changes must be agreed in writing. If any part of it cannot be enforced, the rest still applies.`,
        'This Agreement gives Guest the right to use the Site for the term only and does not transfer any ownership interest in the property.'
      ]]
    ],
    acceptance: `Guest accepted this Agreement electronically by booking the Site and paying for the stay under confirmation code ${safe(b.code)}. It takes effect without a handwritten signature; the lines below are provided for the parties’ records.`
  };
}

function rvRental(b, d) {
  const { s, item, owner } = d;
  const rv = safe(item.name) || 'Rental RV';
  const spec = [[item.year, safe(item.make), safe(item.model)].filter(Boolean).join(' '), safe(item.type), item.length_ft && `${item.length_ft} ft`, item.sleeps && `sleeps ${item.sleeps}`].filter(Boolean).join(', ');
  const pickup = safe(item.pickup_location) || safe(s.address);
  const state = stateOf(item.pickup_location, s.address);
  const guest = safe(b.customer_name);
  const miles = Number(item.miles_per_night) > 0;
  return {
    title: 'RV Rental Agreement', kicker: d.draft + 'RENTAL AGREEMENT',
    intro: `This RV Rental Agreement (the “Agreement”) is made on ${shortDate(d.issued)} between ${owner} (“Host”) and ${guest} (“Renter”). Host agrees to rent, and Renter agrees to hire, the recreational vehicle described below on the terms that follow.`,
    facts: [
      ['Host', owner], ['Renter', [guest, safe(b.customer_email), safe(b.customer_phone)].filter(Boolean).join('\n')],
      ['RV', rv], ['Details', spec || 'As shown on the booking'],
      ['Pickup', `${longDate(b.start_date)}\nat ${safe(s.rv_pickup_time)}`], ['Return', `${longDate(b.end_date)}\nby ${safe(s.rv_return_time)}`],
      ['Rental period', `${b.nights} night${b.nights === 1 ? '' : 's'}`], ['Pickup location', pickup],
      ['Travelers', `Up to ${b.guests}`], d.paidFact
    ],
    sections: [
      ['The RV', [
        `Host rents to Renter the ${rv}${spec ? ` (${spec})` : ''} (the “RV”), together with its equipment and any add-ons listed in the charges below. This Agreement gives Renter the use of the RV for the rental period only and no ownership interest in it.`,
        'Host will hand over the RV clean, road-checked and in good working order. Host and Renter will walk through the RV together at pickup and note its condition, fuel and propane levels.'
      ]],
      ['Rental Period', [
        `The rental begins on ${longDate(b.start_date)} at ${safe(s.rv_pickup_time)} and ends on ${longDate(b.end_date)} at ${safe(s.rv_return_time)}, a total of ${b.nights} night${b.nights === 1 ? '' : 's'}. Pickup and return are at ${pickup}.`,
        'Renter will return the RV on time. A late return without Host’s agreement is charged at Host’s current nightly rate for each extra night or part of a night, and Renter is responsible for losses a late return causes to the next booking.'
      ]],
      ['Charges and Payment', [
        `The rental charges are set out below. ${d.paidLine('the rental charges')}`,
        { rows: chargeRows(b, d.addons, `RV rental, ${b.nights} night${b.nights === 1 ? '' : 's'}`) },
        `${b.deposit ? `A refundable security deposit of ${money(b.deposit)} is collected at pickup and returned within 7 days of the return inspection, less any amounts owed under this Agreement. ` : ''}${miles ? `The rental includes ${item.miles_per_night} miles per night; additional miles are charged as set out in the rental terms below.` : 'The RV is a towable unit and has no mileage allowance.'}`
      ]],
      ['Drivers and Use', [
        `Renter agrees to Host’s rental terms, which form part of this Agreement: ${safe(s.rental_policy)}`,
        'Only drivers approved by Host may drive or tow the RV. Renter will use it lawfully and with care, will not take it off maintained roads, use it for hire, racing or towing beyond its rating, and will not carry more people than it is designed for.'
      ]],
      ['Care, Breakdowns and Accidents', [
        'Renter will check fluid levels and tire pressures as a careful owner would, and will stop driving and call Host if a warning light, fault or damage appears. Renter will not arrange repairs without Host’s approval, except where needed to make the RV safe.',
        'Renter will report any accident, theft or damage to Host as soon as it is safe to do so, and to the police where the law requires, and will give Host and its insurers the help they reasonably ask for.'
      ]],
      ['Returning the RV', [
        'Renter will return the RV with all equipment, emptied waste tanks, and fuel and propane at the pickup level, in the condition in which it was received, ordinary wear excepted. Renter will pay the reasonable cost of cleaning, refuelling, missing items and repairs made necessary by the rental.'
      ]],
      ['Cancellation and Refunds', [
        `Host’s cancellation policy applies to this Agreement: ${safe(s.cancellation_policy)}`
      ]],
      ['Insurance and Liability', [
        'Renter must hold the insurance Host requires for the rental period and show proof of it at pickup. Renter is responsible for loss of or damage to the RV during the rental, and for fines, tolls and penalties incurred, to the extent not covered by insurance or caused by Host.',
        'To the extent the law allows, Host is not liable for Renter’s belongings or for trip delays and costs arising from a breakdown or events outside Host’s reasonable control, unless caused by Host’s negligence or deliberate act.'
      ]],
      ['General Terms', [
        `This Agreement is governed by the laws of the State of ${state}. It is the whole agreement between Host and Renter about the rental and replaces anything said or written before. Changes must be agreed in writing. If any part of it cannot be enforced, the rest still applies.`
      ]]
    ],
    acceptance: `Renter accepted this Agreement electronically by booking the RV and paying for the rental under confirmation code ${safe(b.code)}. It takes effect without a handwritten signature; the lines below are provided for the parties’ records.`,
    party: 'Renter'
  };
}

// ---------- drawing ----------
function drawHeader(doc, owner, kicker, code) {
  doc.rect(0, 0, PAGE.w, 94).fill(C.palm);
  doc.rect(0, 94, PAGE.w, 3).fill(C.sun);
  try { doc.image(LOGO_PNG, PAGE.m, 24, { width: 46, height: 46 }); } catch {}
  // Wordmark: the name in white with a closing "RV" in gold, as on the website.
  const short = owner.replace(/,?\s+(LLC|Inc\.?|Co\.?)$/i, '').toUpperCase(), m = short.match(/^(.*?)(RV)$/);
  doc.font('Helvetica-Bold').fontSize(19).fillColor('#FFFFFF').text(m ? m[1] : short, PAGE.m + 60, 29, { characterSpacing: 2.2, continued: Boolean(m), lineBreak: false });
  if (m) doc.fillColor(C.gold).text('RV', { characterSpacing: 2.2, lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(6.5).fillColor(C.mint).text('RV RENTALS  ·  CAMPGROUNDS  ·  SALES', PAGE.m + 60, 54, { characterSpacing: 1.5, lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(8).fillColor(C.gold).text(kicker, PAGE.m, 31, { width: CW, align: 'right', characterSpacing: 1.6, lineBreak: false });
  doc.font('Helvetica').fontSize(10).fillColor('#FFFFFF').text(`No. ${code}`, PAGE.m, 46, { width: CW, align: 'right', lineBreak: false });
}
const room = (doc, h) => { if (doc.y + h > BOTTOM) doc.addPage(); };

function drawFacts(doc, facts) {
  const pad = 16, gap = 22, colW = (CW - pad * 2 - gap) / 2;
  const pairs = [];
  for (let i = 0; i < facts.length; i += 2) pairs.push(facts.slice(i, i + 2));
  doc.font('Helvetica-Bold').fontSize(10);
  const heights = pairs.map(p => Math.max(...p.map(([, v]) => doc.heightOfString(v, { width: colW, lineGap: 1.5 }))) + 13 + 11);
  const total = heights.reduce((a, b) => a + b, 0) + pad * 2 - 11;
  room(doc, total + 10);
  const top = doc.y;
  doc.roundedRect(PAGE.m, top, CW, total, 9).fillAndStroke(C.soft, C.line);
  let y = top + pad;
  pairs.forEach((pair, r) => {
    pair.forEach(([label, value], c) => {
      const x = PAGE.m + pad + c * (colW + gap);
      doc.font('Helvetica-Bold').fontSize(6.8).fillColor(C.muted).text(label.toUpperCase(), x, y, { width: colW, characterSpacing: 0.9, lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(10).fillColor(C.ink).text(value, x, y + 13, { width: colW, lineGap: 1.5 });
    });
    y += heights[r];
    if (r < pairs.length - 1) doc.moveTo(PAGE.m + pad, y - 6).lineTo(PAGE.m + CW - pad, y - 6).lineWidth(0.5).strokeColor(C.line).stroke();
  });
  doc.x = PAGE.m; doc.y = top + total + 18;
}

function drawCharges(doc, rows) {
  const w = 330, x = PAGE.m + 18, rowH = 17;
  room(doc, rows.length * rowH + 22);
  let y = doc.y + 2;
  rows.forEach(([label, amount, strong]) => {
    if (strong) { doc.moveTo(x, y - 3).lineTo(x + w, y - 3).lineWidth(0.6).strokeColor(C.line).stroke(); }
    doc.font(strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.5).fillColor(strong ? C.ink : C.text);
    doc.text(label, x, y + 1, { width: w - 100, lineBreak: false });
    doc.text(money(amount), x + w - 100, y + 1, { width: 100, align: 'right', lineBreak: false });
    y += rowH;
  });
  doc.x = PAGE.m; doc.y = y + 8;
}

function drawSection(doc, n, title, parts) {
  // Keep the heading with the start of its text.
  doc.font('Helvetica').fontSize(9.6);
  const first = typeof parts[0] === 'string' ? Math.min(doc.heightOfString(parts[0], { width: CW, lineGap: 2.6 }), 44) : 40;
  room(doc, 22 + first);
  doc.font('Helvetica-Bold').fontSize(10.8).fillColor(C.palm2).text(`${n}.   ${title}`, PAGE.m, doc.y, { width: CW });
  doc.moveDown(0.35);
  for (const part of parts) {
    if (typeof part !== 'string') { drawCharges(doc, part.rows); continue; }
    doc.font('Helvetica').fontSize(9.6).fillColor(C.text).text(part, PAGE.m, doc.y, { width: CW, lineGap: 2.6, align: 'left' });
    doc.moveDown(0.55);
  }
  doc.moveDown(0.45);
}

function drawSignatures(doc, a, b, d) {
  room(doc, 178);
  doc.font('Helvetica-Bold').fontSize(10.8).fillColor(C.palm2).text('Acceptance', PAGE.m, doc.y, { width: CW });
  doc.moveDown(0.35);
  doc.font('Helvetica').fontSize(9.6).fillColor(C.text).text(a.acceptance, PAGE.m, doc.y, { width: CW, lineGap: 2.6 });
  doc.moveDown(1.6);
  const gap = 34, colW = (CW - gap) / 2, top = doc.y + 26;
  const col = (x, role, name, lines) => {
    doc.moveTo(x, top).lineTo(x + colW, top).lineWidth(0.8).strokeColor(C.ink).stroke();
    doc.font('Helvetica-Bold').fontSize(6.8).fillColor(C.muted).text(`${role.toUpperCase()} SIGNATURE`, x, top + 6, { width: colW, characterSpacing: 0.9, lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(10).fillColor(C.ink).text(name, x, top + 22, { width: colW });
    doc.font('Helvetica').fontSize(9).fillColor(C.text).text(lines.join('\n'), x, doc.y + 2, { width: colW, lineGap: 2 });
  };
  col(PAGE.m, 'Host', d.owner, ['By its authorized representative', `Date: ${shortDate(d.issued)}`]);
  col(PAGE.m + colW + gap, a.party || 'Guest', safe(b.customer_name), ['Accepted electronically', `Date: ${shortDate(d.paidOn)}`]);
}

function drawFooters(doc, d, code) {
  const range = doc.bufferedPageRange(), s = d.s;
  const line = [d.owner, safe(s.address), safe(s.email)].filter(Boolean).join('  ·  ');
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    // Writing below the bottom margin would otherwise start a new page.
    doc.page.margins.bottom = 0;
    doc.moveTo(PAGE.m, PAGE.h - 52).lineTo(PAGE.w - PAGE.m, PAGE.h - 52).lineWidth(0.5).strokeColor(C.line).stroke();
    doc.font('Helvetica').fontSize(7.4).fillColor(C.muted).text(line, PAGE.m, PAGE.h - 43, { width: CW - 130, lineBreak: false, ellipsis: true });
    doc.text(`Agreement ${code}  ·  Page ${i + 1} of ${range.count}`, PAGE.m, PAGE.h - 43, { width: CW, align: 'right', lineBreak: false });
  }
}

// ---------- entry point ----------
// Builds the agreement for a booking and returns it as a PDF file in memory.
export async function leasePdf(b) {
  const d = await gather(b);
  const a = b.kind === 'rv' ? rvRental(b, d) : siteLease(b, d);
  const code = safe(b.code);
  const doc = new PDFDocument({ size: 'LETTER', bufferPages: true, margins: { top: 46, bottom: 74, left: PAGE.m, right: PAGE.m },
    info: { Title: `${a.title} ${code}`, Author: d.owner, Subject: `${a.title} for booking ${code}` } });
  const chunks = [];
  doc.on('data', c => chunks.push(c));
  const done = new Promise((resolve, reject) => { doc.on('end', resolve); doc.on('error', reject); });
  // Pages after the first carry a slim brand bar instead of the full header.
  // Only body paragraphs run over a page break, so the text colour is put back to theirs after the bar is drawn.
  doc.on('pageAdded', () => { doc.rect(0, 0, PAGE.w, 9).fill(C.palm); doc.rect(0, 9, PAGE.w, 1.5).fill(C.sun); doc.fillColor(C.text); });

  drawHeader(doc, d.owner, a.kicker, code);
  doc.font('Times-Bold').fontSize(24).fillColor(C.ink).text(a.title, PAGE.m, 122, { width: CW });
  doc.font('Helvetica').fontSize(9.2).fillColor(C.muted).text(`Agreement No. ${code}   ·   Issued ${shortDate(d.issued)}`, PAGE.m, doc.y + 2, { width: CW });
  doc.moveDown(1.1);
  doc.font('Helvetica').fontSize(9.8).fillColor(C.text).text(a.intro, PAGE.m, doc.y, { width: CW, lineGap: 2.8 });
  doc.moveDown(1);
  drawFacts(doc, a.facts.map(([k, v]) => [k, safe(v).length ? String(v).split('\n').map(safe).filter(Boolean).join('\n') : '—']));
  a.sections.forEach(([title, parts], i) => drawSection(doc, i + 1, title, parts));
  drawSignatures(doc, a, b, d);
  drawFooters(doc, d, code);
  doc.end();
  await done;
  return { buffer: Buffer.concat(chunks), filename: leaseFileName(b), title: a.title };
}
