// Reads a catalogue .xlsx (pictures placed in cells) entirely in the browser.
// Row 1 is the header; formula-only columns are dropped; the picture column becomes the record photo.
(() => {
  const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const FULL = 1200, THUMB = 360;

  async function openZip(file) {
    const tailLen = Math.min(file.size, 65557);
    const tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('This is not an .xlsx file.');
    const cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
    if (cdOff === 0xffffffff) throw new Error('This spreadsheet is too large to read (zip64).');
    const cd = new DataView(await file.slice(cdOff, cdOff + cdSize).arrayBuffer());
    const dec = new TextDecoder();
    const entries = new Map();
    for (let p = 0; p + 46 <= cd.byteLength && cd.getUint32(p, true) === 0x02014b50;) {
      const nameLen = cd.getUint16(p + 28, true), extra = cd.getUint16(p + 30, true), comment = cd.getUint16(p + 32, true);
      const name = dec.decode(new Uint8Array(cd.buffer, p + 46, nameLen));
      entries.set(name, {
        method: cd.getUint16(p + 10, true),
        size: cd.getUint32(p + 20, true),
        offset: cd.getUint32(p + 42, true),
      });
      p += 46 + nameLen + extra + comment;
    }
    async function blob(name, type = '') {
      const e = entries.get(name);
      if (!e) return null;
      const h = new DataView(await file.slice(e.offset, e.offset + 30).arrayBuffer());
      const start = e.offset + 30 + h.getUint16(26, true) + h.getUint16(28, true);
      const raw = file.slice(start, start + e.size);
      if (e.method === 0) return new Blob([raw], { type });
      if (e.method !== 8) throw new Error(`Unsupported compression in ${name}`);
      const out = await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      return type ? new Blob([out], { type }) : out;
    }
    const xml = async (name) => {
      const b = await blob(name);
      return b ? new DOMParser().parseFromString(await b.text(), 'application/xml') : null;
    };
    return { has: (n) => entries.has(n), blob, xml };
  }

  const kids = (el, name) => (el ? [...el.children].filter((c) => c.localName === name) : []);
  const kid = (el, name) => kids(el, name)[0] || null;
  const all = (el, name) => (el ? [...el.getElementsByTagNameNS('*', name)] : []);

  function resolve(base, target) {
    if (target.startsWith('/')) return target.slice(1);
    const parts = base.split('/').slice(0, -1);
    for (const seg of target.replace(/\\/g, '/').split('/')) {
      if (seg === '..') parts.pop(); else if (seg && seg !== '.') parts.push(seg);
    }
    return parts.join('/');
  }

  async function rels(zip, part) {
    const i = part.lastIndexOf('/');
    const doc = await zip.xml(`${part.slice(0, i)}/_rels/${part.slice(i + 1)}.rels`);
    const out = new Map();
    for (const r of all(doc, 'Relationship')) out.set(r.getAttribute('Id'), resolve(part, r.getAttribute('Target')));
    return out;
  }

  async function imageForVm(zip) {
    const meta = await zip.xml('xl/metadata.xml');
    const rv = await zip.xml('xl/richData/rdrichvalue.xml');
    if (!meta || !rv) return new Map();
    const structs = all(await zip.xml('xl/richData/rdrichvaluestructure.xml'), 's').map((s) => kids(s, 'k').map((k) => k.getAttribute('n')));
    const relTargets = await rels(zip, 'xl/richData/richValueRel.xml');
    const relParts = all(await zip.xml('xl/richData/richValueRel.xml'), 'rel').map((r) => relTargets.get(r.getAttributeNS(R_NS, 'id')));
    const rich = kids(rv.documentElement, 'rv').map((v) => {
      const keys = structs[+v.getAttribute('s')] || [];
      const idx = kids(v, 'v')[keys.indexOf('_rvRel:LocalImageIdentifier')]?.textContent;
      return idx != null ? relParts[+idx] : null;
    });
    const future = kids(meta.documentElement, 'futureMetadata').find((f) => f.getAttribute('name') === 'XLRICHVALUE');
    const fut = kids(future, 'bk').map((bk) => +all(bk, 'rvb')[0]?.getAttribute('i'));
    const out = new Map();
    kids(kid(meta.documentElement, 'valueMetadata'), 'bk').forEach((bk, i) => {
      out.set(i + 1, rich[fut[+kid(bk, 'rc').getAttribute('v')]]);
    });
    return out;
  }

  const colIndex = (ref) => [...ref.match(/^[A-Z]+/)[0]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

  async function shrink(blob) {
    const bmp = await createImageBitmap(blob);
    const out = [];
    for (const size of [FULL, THUMB]) {
      const k = Math.min(1, size / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * k);
      c.height = Math.round(bmp.height * k);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(bmp, 0, 0, c.width, c.height);
      out.push(await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Image encode failed'))), 'image/jpeg', 0.8)));
      c.width = c.height = 0;
    }
    bmp.close?.();
    return out;
  }

  window.importXlsx = async function importXlsx(file, { onProgress = () => {}, saveImage }) {
    onProgress('Opening spreadsheet…');
    const zip = await openZip(file);
    const wbPart = 'xl/workbook.xml';
    const wb = await zip.xml(wbPart);
    const firstSheet = all(wb, 'sheet')[0];
    if (!firstSheet) throw new Error('No worksheet found.');
    const sheetPart = (await rels(zip, wbPart)).get(firstSheet.getAttributeNS(R_NS, 'id'));
    const sst = all(await zip.xml('xl/sharedStrings.xml'), 'si').map((si) =>
      all(si, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join(''));
    const vmImg = await imageForVm(zip);
    onProgress('Reading rows…');
    const sheet = await zip.xml(sheetPart);

    const rows = all(sheet, 'row').map((row) => {
      const cells = new Map();
      for (const c of kids(row, 'c')) {
        const t = c.getAttribute('t'), vm = c.getAttribute('vm');
        const v = kid(c, 'v'), cell = { formula: !!kid(c, 'f') };
        if (vm && vmImg.get(+vm)) cell.image = vmImg.get(+vm);
        else if (t === 's' && v) cell.text = sst[+v.textContent] ?? '';
        else if (t === 'inlineStr') cell.text = all(c, 't').map((x) => x.textContent).join('');
        else if (v && t !== 'e') cell.text = v.textContent;
        cells.set(colIndex(c.getAttribute('r')), cell);
      }
      return cells;
    });
    if (rows.length < 2) throw new Error('No rows found below the header.');

    const header = rows[0];
    const body = rows.slice(1).filter((r) => [...r.values()].some((c) => (c.text || '').trim() || c.image));
    const ncols = Math.max(...[header, ...body].map((r) => Math.max(-1, ...r.keys()))) + 1;
    const range = [...Array(ncols).keys()];
    const names = range.map((i) => (header.get(i)?.text || `Column ${i + 1}`).trim());
    const imageCols = range.filter((i) => body.some((r) => r.get(i)?.image));
    const formulaCols = range.filter((i) => {
      const cs = body.map((r) => r.get(i)).filter(Boolean);
      return cs.length && cs.every((c) => c.formula);
    });
    const fieldCols = range.filter((i) => !imageCols.includes(i) && !formulaCols.includes(i));

    const imageKeys = new Map();
    const records = [];
    let done = 0;
    const totalImages = new Set(body.map((r) => imageCols.map((i) => r.get(i)?.image).find(Boolean)).filter(Boolean)).size;
    for (const [n, r] of body.entries()) {
      const rec = { id: n + 1, f: fieldCols.map((i) => (r.get(i)?.text || '').trim()) };
      const part = imageCols.map((i) => r.get(i)?.image).find(Boolean);
      if (part) {
        if (!imageKeys.has(part)) {
          onProgress(`Preparing photos ${done + 1} of ${totalImages}…`, done / totalImages);
          try {
            const [full, thumb] = await shrink(await zip.blob(part, part.endsWith('.png') ? 'image/png' : 'image/jpeg'));
            const key = String(imageKeys.size + 1);
            await saveImage(key, full, thumb);
            imageKeys.set(part, key);
          } catch (e) {
            console.warn('Skipped picture', part, e);
            imageKeys.set(part, null);
          }
          done++;
        }
        if (imageKeys.get(part)) rec.img = imageKeys.get(part);
      }
      records.push(rec);
    }
    return {
      title: imageCols.length ? names[imageCols[0]] : file.name.replace(/\.xlsx$/i, ''),
      fields: fieldCols.map((i) => names[i]),
      source: file.name,
      imported: new Date().toISOString(),
      records,
    };
  };
})();
