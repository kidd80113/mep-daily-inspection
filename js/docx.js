'use strict';
/* 產生 Word（.docx）日報：照片以原始檔案嵌入，不壓縮、不降解析度 */
const Docx = (() => {
  const FONT = '<w:rFonts w:ascii="Microsoft JhengHei" w:hAnsi="Microsoft JhengHei" w:eastAsia="微軟正黑體" w:cs="Microsoft JhengHei"/>';
  const x = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const PAGE_W = 11906, PAGE_H = 16838, MARGIN = 1020, CONTENT_W = PAGE_W - MARGIN * 2; // twips
  const EMU_PER_TWIP = 635;

  function run(text, o = {}) {
    const pr = [FONT];
    if (o.bold) pr.push('<w:b/>');
    if (o.color) pr.push(`<w:color w:val="${o.color}"/>`);
    pr.push(`<w:sz w:val="${o.size || 22}"/><w:szCs w:val="${o.size || 22}"/>`);
    const lines = String(text ?? '').split('\n');
    const body = lines.map((l, i) => (i ? '<w:br/>' : '') + `<w:t xml:space="preserve">${x(l)}</w:t>`).join('');
    return `<w:r><w:rPr>${pr.join('')}</w:rPr>${body}</w:r>`;
  }
  function para(content, o = {}) {
    const pr = [];
    if (o.align) pr.push(`<w:jc w:val="${o.align}"/>`);
    pr.push(`<w:spacing w:before="${o.before || 0}" w:after="${o.after ?? 60}"/>`);
    if (o.border) pr.push(`<w:pBdr><w:left w:val="single" w:sz="24" w:space="6" w:color="F07800"/></w:pBdr>`);
    if (o.bottomLine) pr.push(`<w:pBdr><w:bottom w:val="single" w:sz="18" w:space="4" w:color="F07800"/></w:pBdr>`);
    if (o.keepNext) pr.push('<w:keepNext/>');
    const inner = typeof content === 'string' ? run(content, o) : content.join('');
    return `<w:p><w:pPr>${pr.join('')}</w:pPr>${inner}</w:p>`;
  }
  function cell(content, w, o = {}) {
    const shade = o.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.fill}"/>` : '';
    const span = o.span ? `<w:gridSpan w:val="${o.span}"/>` : '';
    const ps = Array.isArray(content) ? content.join('') : para(content, { size: o.size || 21, bold: o.bold, align: o.align, after: 0 });
    return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span}${shade}<w:vAlign w:val="${o.valign || 'top'}"/></w:tcPr>${ps}</w:tc>`;
  }
  function table(cols, rows, o = {}) {
    const b = o.noBorder ? 'nil' : 'single';
    const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map(k => `<w:${k} w:val="${b}" w:sz="4" w:space="0" w:color="BFBFBF"/>`).join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="${CONTENT_W}" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>`
      + `<w:tblGrid>${cols.map(c => `<w:gridCol w:w="${c}"/>`).join('')}</w:tblGrid>`
      + rows.map(r => `<w:tr><w:trPr><w:cantSplit/></w:trPr>${r}</w:tr>`).join('') + '</w:tbl>';
  }
  function image(relId, docPrId, wTwip, hTwip) {
    const cx = Math.round(wTwip * EMU_PER_TWIP), cy = Math.round(hTwip * EMU_PER_TWIP);
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${docPrId}" name="Picture ${docPrId}"/>`
      + `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">`
      + `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="img${docPrId}"/><pic:cNvPicPr/></pic:nvPicPr>`
      + `<pic:blipFill><a:blip r:embed="${relId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
      + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>`
      + `</a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }
  const EXT = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/webp': 'webp', 'image/heic': 'heic', 'image/heif': 'heif', 'image/tiff': 'tiff' };

  /**
   * d = { site, rec, signerTitle, crewTotal, wxText, duration, defectRows:[{no,loc,cat,sev,desc,status,due}],
   *       defectPhotos:[photo+{label}], sitePhotos:[photo+{label}], logo: {data:Uint8Array,w,h}|null }
   * photo = { data:ArrayBuffer, type, width, height }
   */
  async function build(d) {
    const media = []; // {name, data, ext}
    const rels = [];
    let rid = 10, pid = 1;
    function addMedia(data, type) {
      const ext = EXT[type] || 'jpg';
      const name = `image${media.length + 1}.${ext}`;
      const id = `rId${rid++}`;
      media.push({ name, data, ext });
      rels.push(`<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`);
      return id;
    }
    const body = [];
    const r = d.rec;

    // 抬頭
    const headCells = [];
    if (d.logo) {
      const id = addMedia(d.logo.data, 'image/png');
      const h = 620, w = Math.round(h * d.logo.w / d.logo.h);
      headCells.push(cell([`<w:p><w:pPr><w:spacing w:after="0"/></w:pPr>${image(id, pid++, w, h)}</w:p>`], 4400, { valign: 'center' }));
    } else {
      headCells.push(cell([para([run('東唐建設機構', { bold: true, size: 32, color: '403838' }), run('\nDONG TANG CONSTRUCTION GROUP', { size: 14, color: 'D96A00' })], { after: 0 })], 4400, { valign: 'center' }));
    }
    headCells.push(cell([para([run('機電主任每日巡查日報', { bold: true, size: 34, color: '403838' })], { align: 'right', after: 0 }),
      para([run(`${d.rocDate}（${d.weekday}）`, { size: 20, color: '6B7280' })], { align: 'right', after: 0 })], CONTENT_W - 4400, { valign: 'center' }));
    body.push(table([4400, CONTENT_W - 4400], [headCells.join('')], { noBorder: true }));
    body.push(para('', { bottomLine: true, after: 160, size: 4 }));

    // 基本資料
    const c1 = 1500, c2 = CONTENT_W / 2 - 1500;
    const L = t => cell(t, c1, { fill: 'FFF3E5', bold: true });
    body.push(table([c1, c2, c1, c2], [
      L('工地名稱') + cell(d.site.name, c2) + L('巡查日期') + cell(`${d.rocDate}（${d.weekday}）`, c2),
      L('巡查時間') + cell(`${r.startTime || '—'} ～ ${r.endTime || '—'}${d.duration ? `（${d.duration}）` : ''}`, c2) + L('當日天氣') + cell(d.wxText || '—', c2),
      L('水電出工') + cell(d.crewText, c2) + L('巡查人員') + cell(`${d.signerTitle} ${r.signature?.name || d.signerName || ''}`.trim(), c2),
      L('工地地址') + cell(d.site.address || '—', CONTENT_W - c1, { span: 3 }),
    ]));

    // 一、施工項目
    body.push(para('一、當日水電主要施工項目', { bold: true, size: 24, color: 'B85900', border: true, before: 240, keepNext: true }));
    body.push(para(r.workItems.length ? r.workItems.join('、') : '（未填寫）', { size: 22 }));
    if (r.workNote) body.push(para(r.workNote, { size: 22 }));

    // 二、缺失
    body.push(para(`二、巡檢缺失紀錄（共 ${d.defectRows.length} 項）`, { bold: true, size: 24, color: 'B85900', border: true, before: 240, keepNext: true }));
    if (d.defectRows.length) {
      const w = [600, 1700, 1050, 3518, 900, 1250];
      const sum = w.reduce((a, b) => a + b, 0); w[3] += CONTENT_W - sum;
      const hd = ['項次', '位置', '類別', '缺失說明', '等級', '改善狀態'].map((t, i) => cell(t, w[i], { fill: 'FFF3E5', bold: true, align: 'center' })).join('');
      const rows = d.defectRows.map(f => cell(String(f.no), w[0], { align: 'center' }) + cell(f.loc, w[1]) + cell(f.cat, w[2], { align: 'center' })
        + cell(f.desc + (f.due ? `\n改善期限：${f.due}` : ''), w[3]) + cell(f.sev, w[4], { align: 'center' }) + cell(f.status, w[5], { align: 'center' }));
      body.push(table(w, [hd, ...rows]));
    } else body.push(para('本日巡查無缺失。', { size: 22 }));

    // 照片（兩欄）
    function photoSection(title, list) {
      body.push(para(title, { bold: true, size: 24, color: 'B85900', border: true, before: 240, keepNext: true }));
      if (!list.length) { body.push(para('（無）', { size: 22 })); return; }
      const colW = CONTENT_W / 2;
      const imgW = colW - 220;
      const rows = [];
      for (let i = 0; i < list.length; i += 2) {
        const cells = [list[i], list[i + 1]].map(p => {
          if (!p) return cell('', colW);
          const id = addMedia(p.data, p.type);
          const ratio = p.width && p.height ? p.height / p.width : 0.75;
          let w = imgW, h = Math.round(imgW * ratio);
          const maxH = 5600; if (h > maxH) { h = maxH; w = Math.round(maxH / ratio); }
          return cell([`<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="40"/></w:pPr>${image(id, pid++, w, h)}</w:p>`,
            para(p.label, { size: 18, align: 'center', after: 0, color: '403838' })], colW);
        });
        rows.push(cells.join(''));
      }
      body.push(table([colW, colW], rows));
    }
    photoSection('三、缺失照片', d.defectPhotos);
    photoSection('四、現場照片', d.sitePhotos);

    // 五、備註
    body.push(para('五、備註', { bold: true, size: 24, color: 'B85900', border: true, before: 240, keepNext: true }));
    body.push(para(r.notes || '（無）', { size: 22 }));

    // 簽名
    body.push(para('', { before: 200 }));
    const half = CONTENT_W / 2;
    let sigCell;
    if (r.signature?.dataUrl) {
      const bin = Uint8Array.from(atob(r.signature.dataUrl.split(',')[1]), c => c.charCodeAt(0));
      const id = addMedia(bin, 'image/png');
      const ratio = (r.signature.w || 3) / (r.signature.h || 1);
      let h = 1100, w = Math.round(h * ratio);
      if (w > half - 300) { w = half - 300; h = Math.round(w / ratio); }
      sigCell = cell([para(`巡查人簽名（${d.signerTitle}）`, { size: 18, color: '6B7280', after: 0 }),
        `<w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="0"/></w:pPr>${image(id, pid++, w, h)}</w:p>`,
        para(`${r.signature.name}　簽名時間：${d.signedAt}`, { size: 18, align: 'right', color: '6B7280', after: 0 })], half);
    } else {
      sigCell = cell([para(`巡查人簽名（${d.signerTitle}）`, { size: 18, color: '6B7280', after: 0 }), para('\n\n\n', { after: 0 }),
        para('日期：　　　年　　月　　日', { size: 18, align: 'right', color: '6B7280', after: 0 })], half);
    }
    const reviewCell = cell([para('主管核閱', { size: 18, color: '6B7280', after: 0 }), para('\n\n\n', { after: 0 }),
      para('日期：　　　年　　月　　日', { size: 18, align: 'right', color: '6B7280', after: 0 })], half);
    body.push(table([half, half], [sigCell + reviewCell]));
    body.push(para(`本日報由「機電每日巡查」個人工具產生　${d.generatedAt}`, { size: 16, color: '9CA3AF', align: 'center', before: 200 }));

    const sect = `<w:sectPr><w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/><w:pgMar w:top="${MARGIN}" w:right="${MARGIN}" w:bottom="${MARGIN}" w:left="${MARGIN}" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr>`;
    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body.join('')}${sect}</w:body></w:document>`;

    const exts = [...new Set(media.map(m => m.ext))];
    const mimeOf = e => Object.keys(EXT).find(k => EXT[k] === e) || 'image/jpeg';
    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.map(e => `<Default Extension="${e}" ContentType="${mimeOf(e)}"/>`).join('')}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
    const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${rels.join('')}</Relationships>`;
    const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr>${FONT}<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:eastAsia="zh-TW"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style></w:styles>`;
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${x(`${d.site.name} 機電主任每日巡查日報 ${d.rocDate}`)}</dc:title><dc:creator>${x(r.signature?.name || d.signerName || '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;

    return Zip.build([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rootRels },
      { name: 'docProps/core.xml', data: core },
      { name: 'word/document.xml', data: documentXml },
      { name: 'word/styles.xml', data: styles },
      { name: 'word/_rels/document.xml.rels', data: docRels },
      ...media.map(m => ({ name: `word/media/${m.name}`, data: m.data })),
    ], 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  }
  return { build };
})();
