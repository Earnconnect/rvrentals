// Social kit: turns a listing into ready-to-post slides plus a caption and hashtags, for TikTok (1080×1920 photo
// post) or Facebook (1080×1350 feed post). Everything is made in the browser from the listing's photos; nothing is
// posted automatically.
(function () {
  // Slide formats. TikTok covers the bottom of a post with the caption and the right edge with its buttons, so text
  // stays clear of both. Facebook shows the whole picture (4:5 fills the most space in the feed).
  const FORMATS = {
    tiktok: { name: 'TikTok', w: 1080, h: 1920, safe: { left: 84, right: 190, bottom: 440 }, brandY: 120, closeTop: 420, where: 'Link in bio' },
    facebook: { name: 'Facebook', w: 1080, h: 1350, safe: { left: 84, right: 84, bottom: 110 }, brandY: 70, closeTop: 110, where: 'Link in the post' }
  };
  let F, W, H, SAFE, TEXT_W;
  const useFormat = key => { F = FORMATS[key] || FORMATS.tiktok; W = F.w; H = F.h; SAFE = F.safe; TEXT_W = W - SAFE.left - SAFE.right; };
  useFormat('tiktok');
  const C ={ palm: '#0E3B36', sun: '#E4572E', gold: '#F7A55B' };
  const SANS = "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', sans-serif", SERIF = "'Fraunces', Georgia, serif";
  const MAX_PHOTOS = 7;
  const KIND = { rvs: 'rv', lots: 'lot', sales: 'sale', campgrounds: 'camp' };
  const money = n => '$' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 0 });
  const uniq = list => { const seen = new Set(); return list.filter(x => x && !seen.has(x.toLowerCase()) && seen.add(x.toLowerCase())); };

  // ---------- what to say about each kind of listing ----------
  function describe(name, row) {
    const rate = (key, amount, per) => amount ? { key, big: money(amount), small: per } : null;
    if (name === 'rvs') return {
      label: 'RV rental', title: row.name, place: row.pickup_location || '', path: `/rentals/${row.id}`,
      rates: [rate('nightly', row.nightly_rate, '/ night'), rate('weekly', row.weekly_rate, '/ week')].filter(Boolean),
      points: uniq([row.type, row.sleeps && `Sleeps ${row.sleeps}`, row.length_ft && `${row.length_ft} ft long`, [row.year, row.make, row.model].filter(Boolean).join(' '),
        row.miles_per_night > 0 && `${row.miles_per_night} miles included per night`, ...(row.features || [])]),
      tags: ['rvrental', 'rvrentals', 'rvlife', 'roadtrip', 'rvtravel', 'camping', /van/i.test(row.type || '') ? 'vanlife' : 'motorhome']
    };
    if (name === 'campgrounds') return {
      label: 'Campground', title: row.name, place: row.location || '', path: `/sites/park/${row.id}`,
      rates: row.from_rate != null ? [{ key: 'from', big: money(row.from_rate), small: '/ night', lead: 'From' }] : [],
      points: uniq([row.pad_count && `${row.pad_count} RV sites`, ...(row.amenities || []), ...(row.features || [])]),
      tags: ['campground', 'rvpark', 'rvlife', 'camping', 'rvliving', 'rvtravel', 'campinglife']
    };
    if (name === 'sales') {
      const lot = row.category === 'lot';
      return {
        label: row.status === 'sold' ? 'Sold' : lot ? 'RV lot for sale' : 'RV for sale', title: row.title, place: row.location || '', path: `/sales/${row.id}`,
        rates: row.price ? [{ key: 'price', big: money(row.price), small: '' }] : [],
        points: uniq([row.condition, [row.year, row.make, row.model].filter(Boolean).join(' '), row.length_ft && `${row.length_ft} ft long`,
          row.mileage && `${Number(row.mileage).toLocaleString('en-US')} miles`, row.sleeps && `Sleeps ${row.sleeps}`, row.lot_size && `Lot size ${row.lot_size}`, ...(row.features || [])]),
        tags: lot ? ['rvlot', 'rvlotforsale', 'rvlife', 'rvliving', 'landforsale', 'fulltimerv'] : ['rvforsale', 'rvlife', 'rvliving', 'motorhome', 'camperlife', 'rvsales']
      };
    }
    // RV sites, standalone or in a campground.
    const monthlyFirst = row.monthly_rate && (row.min_nights >= 28 || !row.nightly_rate);
    const rates = [rate('nightly', row.nightly_rate, '/ night'), rate('weekly', row.weekly_rate, '/ week'), rate('monthly', row.monthly_rate, '/ month')].filter(Boolean);
    if (monthlyFirst) rates.sort((a, b) => (b.key === 'monthly') - (a.key === 'monthly'));
    const full = row.water && row.sewer;
    const extras = [...(row.amenities || []), ...(row.features || [])].filter(x => !(full && /hookup/i.test(x)) && !/amp electric/i.test(x) && !(row.wifi && /wi-?fi/i.test(x)) && !/^lot size/i.test(x));
    return {
      label: row.monthly_rate && row.min_nights >= 28 ? 'Monthly RV site' : 'RV site for rent',
      title: row.campground_name ? `RV Site ${row.code} at ${row.campground_name}` : (row.name || `RV Site ${row.code}`), place: row.location || '', path: `/sites/${row.id}`,
      rates,
      points: uniq([full ? 'Full hookups' : row.water ? 'Water hookup' : row.sewer ? 'Sewer hookup' : '', row.amps && `${row.amps}-amp electric`, row.wifi && 'Wi-Fi',
        row.max_length && `Fits rigs up to ${row.max_length} ft`, row.site_type === 'Pull-through' && 'Pull-through site', ...extras]),
      tags: ['rvlife', 'rvliving', 'rvsite', 'rvpark', 'rvtravel', 'camping', row.min_nights >= 28 ? 'fulltimerv' : 'rvcamping']
    };
  }

  // TikTok captions can't hold a clickable link, so they point to the bio and lean on hashtags. Facebook posts carry
  // the listing's link and only a few hashtags.
  function caption(info, rate, host, platform = 'tiktok') {
    const facebook = platform === 'facebook';
    const R = window.RFRegions, m = info.place.match(/^(.*?),\s*([A-Z]{2})\b/);
    const squash = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const where = m ? [squash(m[1]) + m[2].toLowerCase(), squash(R?.STATES?.[m[2]]), squash(R?.STATES?.[m[2]]) && squash(R.STATES[m[2]]) + 'rv'] : [];
    const tags = uniq([...info.tags.slice(0, facebook ? 2 : 5), ...where, ...info.tags.slice(5), /pet/i.test(info.points.join(' ')) && 'petfriendly']).slice(0, facebook ? 5 : 12);
    const prices = info.rates.map(r => `${r.lead ? r.lead + ' ' : ''}${r.big}${r.small ? r.small.replace('/ ', '/') : ''}`);
    if (rate) { const lead = `${rate.lead ? rate.lead + ' ' : ''}${rate.big}${rate.small ? rate.small.replace('/ ', '/') : ''}`; prices.sort((a, b) => (b === lead) - (a === lead)); }
    return [
      info.title,
      info.place ? `📍 ${info.place}` : null,
      prices.length ? `💲 ${prices.join(' · ')}` : null,
      '',
      ...info.points.slice(0, 6).map(p => `✅ ${p}`),
      '',
      facebook ? `${info.path.startsWith('/sales') ? 'See the full listing' : 'See photos and book online'} 👉 ${location.protocol}//${location.host}${info.path}` : `Book online at ${host} (link in bio)`,
      '',
      tags.map(t => '#' + t).join(' ')
    ].filter(l => l !== null).filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n');
  }

  // ---------- drawing ----------
  function loadImage(url) {
    return new Promise(resolve => {
      const img = new Image();
      // Photos on other websites can only be drawn when that site allows it; otherwise they're skipped.
      if (/^https?:/i.test(url) && !url.startsWith(location.origin)) img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }
  const cover = (ctx, img) => {
    ctx.fillStyle = C.palm; ctx.fillRect(0, 0, W, H);
    if (!img) return;
    const s = Math.max(W / img.width, H / img.height), w = img.width * s, h = img.height * s;
    ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  };
  const shade = (ctx, y0, y1, a0, a1) => {
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, `rgba(6,22,20,${a0})`); g.addColorStop(1, `rgba(6,22,20,${a1})`);
    ctx.fillStyle = g; ctx.fillRect(0, Math.min(y0, y1), W, Math.abs(y1 - y0));
  };
  function wrap(ctx, text, maxW, maxLines) {
    const lines = []; let line = '';
    for (const word of String(text).split(/\s+/)) {
      const next = line ? line + ' ' + word : word;
      if (ctx.measureText(next).width <= maxW || !line) line = next; else { lines.push(line); line = word; }
    }
    if (line) lines.push(line);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      let last = lines[maxLines - 1];
      while (last && ctx.measureText(last + '…').width > maxW) last = last.slice(0, -1);
      lines[maxLines - 1] = last.replace(/[\s,.;:–-]+$/, '') + '…';
    }
    return lines;
  }
  const roundRect = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); };
  const text = (ctx, s, x, y, font, color = '#fff', align = 'left') => { ctx.font = font; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'top'; ctx.fillText(s, x, y); };
  const softShadow = (ctx, on) => { ctx.shadowColor = on ? 'rgba(0,0,0,.45)' : 'transparent'; ctx.shadowBlur = on ? 18 : 0; ctx.shadowOffsetY = on ? 2 : 0; };
  function brand(ctx, logo) {
    shade(ctx, 0, F.brandY + 300, 0.6, 0);
    if (logo) ctx.drawImage(logo, SAFE.left, F.brandY, 396, 88);
  }
  function priceLine(ctx, rate, x, y, align = 'left') {
    softShadow(ctx, true);
    ctx.font = `600 96px ${SERIF}`;
    const lead = rate.lead ? rate.lead + ' ' : '';
    const wLead = lead ? (ctx.font = `600 44px ${SANS}`, ctx.measureText(lead).width) : 0;
    ctx.font = `600 96px ${SERIF}`;
    const wBig = ctx.measureText(rate.big).width;
    ctx.font = `600 44px ${SANS}`;
    const wSmall = rate.small ? ctx.measureText(' ' + rate.small).width : 0;
    let cx = align === 'center' ? x - (wLead + wBig + wSmall) / 2 : x;
    if (lead) { text(ctx, lead, cx, y + 44, `600 44px ${SANS}`); cx += wLead; }
    text(ctx, rate.big, cx, y, `600 96px ${SERIF}`, C.gold); cx += wBig;
    if (rate.small) text(ctx, ' ' + rate.small, cx, y + 44, `600 44px ${SANS}`);
    softShadow(ctx, false);
    return 112;
  }

  function coverSlide(ctx, info, rate, photo, logo) {
    cover(ctx, photo);
    brand(ctx, logo);
    shade(ctx, Math.round(H * 0.32), H, 0, 0.92);
    ctx.font = `600 92px ${SERIF}`;
    let size = 92, lines = wrap(ctx, info.title, TEXT_W, 9);
    if (lines.length > 3) { size = 72; ctx.font = `600 ${size}px ${SERIF}`; lines = wrap(ctx, info.title, TEXT_W, 4); }
    const lh = Math.round(size * 1.1);
    const total = 66 + 34 + lines.length * lh + (info.place ? 24 + 56 : 0) + (rate ? 34 + 112 : 0);
    let y = H - SAFE.bottom - total;
    // Label pill
    ctx.font = `800 30px ${SANS}`;
    const label = info.label.toUpperCase(), lw = ctx.measureText(label).width + 56;
    ctx.fillStyle = C.sun; roundRect(ctx, SAFE.left, y, lw, 66, 33); ctx.fill();
    text(ctx, label, SAFE.left + 28, y + 19, `800 30px ${SANS}`);
    y += 66 + 34;
    softShadow(ctx, true);
    for (const l of lines) { text(ctx, l, SAFE.left, y, `600 ${size}px ${SERIF}`); y += lh; }
    if (info.place) {
      y += 24;
      ctx.fillStyle = C.gold; ctx.beginPath(); ctx.arc(SAFE.left + 14, y + 30, 13, 0, Math.PI * 2); ctx.fill();
      ctx.font = `600 46px ${SANS}`;
      text(ctx, wrap(ctx, info.place, TEXT_W - 48, 1)[0], SAFE.left + 48, y, `600 46px ${SANS}`);
      y += 56;
    }
    softShadow(ctx, false);
    if (rate) priceLine(ctx, rate, SAFE.left, y + 34);
  }

  function pointsSlide(ctx, info, points, photo, logo, dim) {
    cover(ctx, photo);
    if (dim) { ctx.fillStyle = 'rgba(6,22,20,.45)'; ctx.fillRect(0, 0, W, H); }
    brand(ctx, logo);
    if (!points.length) return;
    shade(ctx, Math.round(H * 0.4), H, 0, 0.9);
    ctx.font = `700 56px ${SANS}`;
    const rows = points.map(p => wrap(ctx, p, TEXT_W - 96, 2));
    const total = rows.reduce((n, r) => n + r.length * 68 + 34, 0) - 34;
    let y = H - SAFE.bottom - total;
    for (const r of rows) {
      // Check mark
      ctx.fillStyle = C.gold; ctx.beginPath(); ctx.arc(SAFE.left + 32, y + 34, 32, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = C.palm; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(SAFE.left + 17, y + 35); ctx.lineTo(SAFE.left + 28, y + 46); ctx.lineTo(SAFE.left + 48, y + 23); ctx.stroke();
      softShadow(ctx, true);
      for (const l of r) { text(ctx, l, SAFE.left + 96, y, `700 56px ${SANS}`); y += 68; }
      softShadow(ctx, false);
      y += 34;
    }
  }

  function closingSlide(ctx, info, rate, photo, mark, host) {
    cover(ctx, photo);
    ctx.fillStyle = 'rgba(14,59,54,.88)'; ctx.fillRect(0, 0, W, H);
    const cx = W / 2, maxW = 820;
    let y = F.closeTop;
    if (mark) { ctx.save(); roundRect(ctx, cx - 110, y, 220, 220, 52); ctx.clip(); ctx.drawImage(mark, cx - 110, y, 220, 220); ctx.restore(); }
    y += 220 + 70;
    text(ctx, info.label.toUpperCase(), cx, y, `800 32px ${SANS}`, C.gold, 'center');
    y += 70;
    ctx.font = `600 104px ${SERIF}`;
    for (const l of wrap(ctx, info.status === 'sale' ? 'See it online' : 'Book it online', maxW, 2)) { text(ctx, l, cx, y, `600 104px ${SERIF}`, '#fff', 'center'); y += 116; }
    y += 20;
    ctx.font = `500 46px ${SANS}`;
    for (const l of wrap(ctx, info.title, maxW, H < 1600 ? 2 : 3)) { text(ctx, l, cx, y, `500 46px ${SANS}`, 'rgba(255,255,255,.88)', 'center'); y += 60; }
    if (rate) { y += 36; y += priceLine(ctx, rate, cx, y, 'center'); }
    y += 60;
    ctx.font = `800 50px ${SANS}`;
    const pw = Math.min(maxW, ctx.measureText(host).width + 110);
    ctx.fillStyle = '#fff'; roundRect(ctx, cx - pw / 2, y, pw, 112, 56); ctx.fill();
    text(ctx, host, cx, y + 30, `800 50px ${SANS}`, C.palm, 'center');
    y += 112 + 34;
    text(ctx, F.where, cx, y, `600 38px ${SANS}`, 'rgba(255,255,255,.8)', 'center');
  }

  // Draws every slide and returns them as JPEG files.
  async function buildSlides(info, rate, images, assets, host, slug) {
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d');
    const photos = images.length ? images : [null];
    const photoSlides = photos.length > 1 ? photos.slice(1) : [photos[0]];
    const jobs = [() => coverSlide(ctx, info, rate, photos[0], assets.logo)];
    photoSlides.forEach((p, i) => jobs.push(() => pointsSlide(ctx, info, info.points.slice(i * 3, i * 3 + 3), p, assets.logo, photos.length === 1)));
    jobs.push(() => closingSlide(ctx, { ...info, status: info.path.startsWith('/sales') ? 'sale' : '' }, rate, photos[0], assets.mark, host));
    const files = [];
    for (const [i, draw] of jobs.entries()) {
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; softShadow(ctx, false);
      draw();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
      if (!blob) throw new Error('This browser couldn’t create the slides.');
      files.push(new File([blob], `${slug}-${String(i + 1).padStart(2, '0')}.jpg`, { type: 'image/jpeg' }));
    }
    return files;
  }

  // ---------- the window ----------
  async function open(name, row, { modal, esc, toast }) {
    const info = describe(name, row);
    const host = location.host.replace(/^www\./, '');
    const base = String(info.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'listing';
    const listingUrl = `${location.protocol}//${location.host}${info.path}`;
    const gal = window.RFArt.gallery(KIND[name], row);
    const stock = gal.representative;
    // A campground or site without its own photos gets its main stock photo only.
    const urls = (stock ? gal.photos.slice(0, name === 'campgrounds' ? 1 : 4) : gal.photos).slice(0, MAX_PHOTOS).map(p => p.url);
    const m = modal('Social media kit', `
      <div class="tabs" style="margin:0 0 1rem"><button type="button" class="active" data-platform="tiktok">TikTok</button><button type="button" data-platform="facebook">Facebook</button></div>
      <div id="ttErr"></div>
      ${stock ? '<div class="alert alert-warn" style="margin-top:0">This listing has no photos of its own, so the slides use stock photos. Add real photos first for a post that shows the actual place.</div>' : ''}
      <p class="small muted" style="margin-top:0" id="ttIntro"></p>
      ${info.rates.length > 1 ? `<div class="field" style="max-width:260px"><label for="ttRate">Price shown on the slides</label><select id="ttRate">${info.rates.map((r, i) => `<option value="${i}">${esc(`${r.big} ${r.small}`)}</option>`).join('')}</select></div>` : ''}
      <div class="tt-strip" id="ttStrip"><div class="loading" style="padding:2rem 0"><div class="spinner"></div>Making your slides…</div></div>
      <div class="field" style="margin-top:1rem"><label for="ttCap">Caption and hashtags (edit as you like)</label><textarea id="ttCap" style="min-height:210px"></textarea></div>
      <ol class="small muted tt-steps" id="ttSteps"></ol>`,
      '<button class="btn btn-ghost left" data-close>Close</button><button class="btn btn-ghost" id="ttCopy">Copy caption</button><button class="btn btn-ghost hidden" id="ttLink">Share the link instead</button><button class="btn btn-ghost" id="ttDown" disabled>Download slides</button><button class="btn btn-primary" id="ttShare" disabled>Share</button>');
    const TEXTS = {
      tiktok: {
        intro: 'Vertical slides and a caption for a TikTok photo post, made from this listing. Nothing is posted for you.',
        steps: ['Tap <strong>Share to TikTok</strong> and choose TikTok (the caption is copied for you).', 'In TikTok, paste the caption, pick a sound and post.', 'On a computer, use <strong>Download slides</strong> and upload them at tiktok.com.']
      },
      facebook: {
        intro: 'Feed-size slides and a caption with the listing’s link, for your Facebook page, a group or Marketplace. Nothing is posted for you.',
        steps: ['Tap <strong>Share to Facebook</strong> and choose Facebook (the caption is copied for you).', 'In Facebook, paste the caption and post.', 'On a computer, use <strong>Download slides</strong>, start a new post, add the photos and paste the caption.', '<strong>Share the link instead</strong> makes a simple link post that shows the listing’s main photo.']
      }
    };
    const $ = s => m.el.querySelector(s);
    const cap = $('#ttCap'), strip = $('#ttStrip'), rateSel = $('#ttRate');
    const rateNow = () => info.rates[rateSel ? Number(rateSel.value) : 0] || null;
    // Each platform keeps its own caption, so edits to one aren't lost when you look at the other.
    let platform = 'tiktok', files = [], previews = [], drawing = 0;
    const captions = {}, edited = {};
    const freshCaption = () => { if (!edited[platform]) captions[platform] = caption(info, rateNow(), host, platform); cap.value = captions[platform]; };
    cap.oninput = () => { edited[platform] = true; captions[platform] = cap.value; };
    freshCaption();
    const copyCaption = async quiet => {
      try { await navigator.clipboard.writeText(cap.value); if (!quiet) toast('Caption copied'); return true; }
      catch { cap.select(); if (!quiet) toast('Select the caption and copy it.', true); return false; }
    };
    $('#ttCopy').onclick = () => copyCaption(false);

    try { await Promise.all([`600 92px Fraunces`, `700 56px "Plus Jakarta Sans"`, `800 30px "Plus Jakarta Sans"`, `500 46px "Plus Jakarta Sans"`].map(f => document.fonts.load(f))); } catch {}
    const [logo, mark, ...loaded] = await Promise.all(['/img/logo-light.svg', '/img/icon-512.png', ...urls].map(loadImage));
    const images = loaded.filter(Boolean);
    if (urls.length && !images.length) $('#ttErr').innerHTML = '<div class="alert alert-warn">This listing’s photos are links to another website that doesn’t allow copying, so the slides have no photos. Upload the photos to the listing instead.</div>';

    const render = async () => {
      const turn = ++drawing, fmt = FORMATS[platform];
      $('#ttDown').disabled = $('#ttShare').disabled = true;
      $('#ttShare').textContent = `Share to ${fmt.name}`;
      $('#ttIntro').textContent = TEXTS[platform].intro;
      $('#ttSteps').innerHTML = TEXTS[platform].steps.map(t => `<li>${t}</li>`).join('');
      $('#ttLink').classList.toggle('hidden', platform !== 'facebook');
      strip.style.setProperty('--tt-ratio', `${fmt.w} / ${fmt.h}`);
      let made;
      try {
        useFormat(platform);
        made = await buildSlides(info, rateNow(), images, { logo, mark }, host, `${platform}-${base}`);
      } catch (e) {
        strip.innerHTML = `<div class="alert alert-error">${esc(/insecure|tainted/i.test(e.message) ? 'One of this listing’s photos can’t be used because it is a link to another website. Upload the photos to the listing instead.' : e.message)}</div>`;
        return;
      }
      // A newer request (the other tab, or another price) started while these were being drawn.
      if (turn !== drawing) return;
      files = made;
      previews.forEach(u => URL.revokeObjectURL(u));
      previews = files.map(f => URL.createObjectURL(f));
      strip.innerHTML = previews.map((u, i) => `<a href="${u}" download="${esc(files[i].name)}" title="Save slide ${i + 1}"><img src="${u}" alt="Slide ${i + 1}"><span>${i + 1}</span></a>`).join('');
      $('#ttDown').disabled = false;
      const canShare = Boolean(navigator.canShare && navigator.canShare({ files }));
      $('#ttShare').disabled = !canShare;
      $('#ttShare').classList.toggle('hidden', !canShare);
    };
    m.el.querySelectorAll('[data-platform]').forEach(b => b.onclick = () => {
      if (b.dataset.platform === platform) return;
      platform = b.dataset.platform;
      m.el.querySelectorAll('[data-platform]').forEach(x => x.classList.toggle('active', x === b));
      freshCaption(); render();
    });
    if (rateSel) rateSel.onchange = () => { freshCaption(); render(); };
    // A plain link post: Facebook builds the preview from the listing page's own photo and title.
    $('#ttLink').onclick = async () => {
      await copyCaption(true);
      window.open(`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(listingUrl)}`, '_blank', 'noopener');
      toast('Caption copied. Paste it into the Facebook post.');
    };
    $('#ttDown').onclick = async () => {
      for (const [i, f] of files.entries()) {
        const a = document.createElement('a');
        a.href = previews[i]; a.download = f.name;
        document.body.appendChild(a); a.click(); a.remove();
        await new Promise(r => setTimeout(r, 350));
      }
      toast(`${files.length} slides downloaded`);
    };
    $('#ttShare').onclick = async () => {
      await copyCaption(true);
      try { await navigator.share({ files }); toast(`Caption copied. Paste it in ${FORMATS[platform].name}.`); }
      catch (e) { if (e.name !== 'AbortError') toast('Sharing didn’t work here. Use Download slides instead.', true); }
    };
    await render();
  }

  window.RFTikTok = { open, describe, caption };
})();
