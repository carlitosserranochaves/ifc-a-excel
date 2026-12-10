/* Núcleo: leer IFC con web-ifc, clasificar por cuenta de control y escribir el Excel (JSZip). */
const Core = (function () {
  const TOL = 0.10;
  const ENTS = ['IFCFOOTING','IFCCOLUMN','IFCBEAM','IFCWALL','IFCWALLSTANDARDCASE','IFCSLAB','IFCSTAIR','IFCSTAIRFLIGHT','IFCMEMBER','IFCRAMP','IFCRAMPFLIGHT','IFCROOF'];
  const PRETTY = {IFCFOOTING:'IfcFooting',IFCCOLUMN:'IfcColumn',IFCBEAM:'IfcBeam',IFCWALL:'IfcWall',IFCWALLSTANDARDCASE:'IfcWall',IFCSLAB:'IfcSlab',IFCSTAIR:'IfcStair',IFCSTAIRFLIGHT:'IfcStairFlight',IFCMEMBER:'IfcMember',IFCRAMP:'IfcRamp',IFCROOF:'IfcRoof',IFCRAMPFLIGHT:'IfcRampFlight'};

  const val = v => (v && typeof v === 'object' && 'value' in v) ? v.value : v;
  const refs = v => (Array.isArray(v) ? v : (v ? [v] : [])).map(val);
  const lst = (vec) => { const a = []; for (let i = 0; i < vec.size(); i++) a.push(vec.get(i)); return a; };

  async function leerIfc(api, W, bytes, progreso) {
    progreso && progreso('Abriendo el IFC…');
    let m;
    try { m = api.OpenModel(bytes, { COORDINATE_TO_ORIGIN: false }); }
    catch (e) { throw new Error('No pude abrir el archivo. ¿Es un IFC exportado de Revit (IFC2x3 o IFC4)?'); }
    if (m < 0) throw new Error('No pude abrir el archivo. ¿Es un IFC exportado de Revit?');
    const schema = api.GetModelSchema ? api.GetModelSchema(m) : '';
    const get = id => api.GetLine(m, id, false);

    progreso && progreso('Leyendo niveles y propiedades…');
    const pisos = lst(api.GetLineIDsWithType(m, W.IFCBUILDINGSTOREY)).map(id => { const l = get(id); return { id, nombre: val(l.Name) || ('Nivel ' + id), cota: Number(val(l.Elevation) || 0) }; }).sort((a, b) => a.cota - b.cota);
    const pisoDe = {};
    for (const id of lst(api.GetLineIDsWithType(m, W.IFCRELCONTAINEDINSPATIALSTRUCTURE))) {
      const r = get(id); let n = null; try { n = val(get(val(r.RelatingStructure)).Name); } catch (e) {}
      for (const e of refs(r.RelatedElements)) pisoDe[e] = n;
    }
    const padre = {};
    for (const id of lst(api.GetLineIDsWithType(m, W.IFCRELAGGREGATES))) {
      const r = get(id); for (const e of refs(r.RelatedObjects)) padre[e] = val(r.RelatingObject);
    }
    const tipoDe = {};
    for (const id of lst(api.GetLineIDsWithType(m, W.IFCRELDEFINESBYTYPE))) {
      const r = get(id); let n = null; try { n = val(get(val(r.RelatingType)).Name); } catch (e) {}
      for (const e of refs(r.RelatedObjects)) tipoDe[e] = n;
    }
    const volDe = {}, ccDe = {}, areaDe = {}, areaMuro = {};
    for (const id of lst(api.GetLineIDsWithType(m, W.IFCRELDEFINESBYPROPERTIES))) {
      const r = get(id); let d; try { d = get(val(r.RelatingPropertyDefinition)); } catch (e) { continue; }
      const objs = refs(r.RelatedObjects);
      if (d.Quantities) {
        let net = null, gross = null, aNet = null, aGross = null, wNet = null, wGross = null;
        for (const q of refs(d.Quantities)) { let ql; try { ql = get(q); } catch (e) { continue; }
          const n = String(val(ql.Name) || '');
          if (ql.VolumeValue != null) { const v = Number(val(ql.VolumeValue)); if (/net/i.test(n)) net = v; else if (gross == null) gross = v; }
          else if (ql.AreaValue != null) { const v = Number(val(ql.AreaValue));
            if (/^NetSideArea$/i.test(n)) wNet = v; else if (/^GrossSideArea$/i.test(n)) wGross = v;
            else if (/^NetArea$/i.test(n)) aNet = v; else if (/^GrossArea$/i.test(n)) aGross = v; } }
        const v = net != null ? net : gross;
        if (v != null) for (const o of objs) if (volDe[o] == null) volDe[o] = v;
        const a = aNet != null ? aNet : aGross, w = wNet != null ? wNet : wGross;
        if (a != null) for (const o of objs) if (areaDe[o] == null) areaDe[o] = a;
        if (w != null) for (const o of objs) if (areaMuro[o] == null) areaMuro[o] = w;
      } else if (d.HasProperties) {
        for (const p of refs(d.HasProperties)) { let pl; try { pl = get(p); } catch (e) { continue; }
          if (val(pl.Name) === 'Cuenta_Control' && pl.NominalValue) for (const o of objs) ccDe[o] = String(val(pl.NominalValue)).trim(); }
      }
    }

    progreso && progreso('Calculando la altura real de cada elemento…');
    const bb = {};
    api.StreamAllMeshes(m, fm => {
      let a = 1e9, b = -1e9, top = 0;
      for (let i = 0; i < fm.geometries.size(); i++) {
        const g = fm.geometries.get(i); const geo = api.GetGeometry(m, g.geometryExpressID);
        const v = api.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize()); const T = g.flatTransformation;
        for (let k = 0; k < v.length; k += 6) { const y = T[1] * v[k] + T[5] * v[k + 1] + T[9] * v[k + 2] + T[13]; if (y < a) a = y; if (y > b) b = y; }
        try { // área de las caras que miran hacia arriba (superficie real de una losa inclinada)
          const ix = api.GetIndexArray(geo.GetIndexData(), geo.GetIndexDataSize());
          const P = k => [T[0] * v[k] + T[4] * v[k + 1] + T[8] * v[k + 2] + T[12], T[1] * v[k] + T[5] * v[k + 1] + T[9] * v[k + 2] + T[13], T[2] * v[k] + T[6] * v[k + 1] + T[10] * v[k + 2] + T[14]];
          for (let t = 0; t + 2 < ix.length; t += 3) {
            const p0 = P(ix[t] * 6), p1 = P(ix[t + 1] * 6), p2 = P(ix[t + 2] * 6);
            const u = [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], w = [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]];
            const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const len = Math.hypot(n[0], n[1], n[2]);
            if (len > 0 && n[1] / len > 0.5) top += len / 2;
          }
        } catch (e) {}
        geo.delete && geo.delete();
      }
      bb[fm.expressID] = [a, b, top];
    });

    const conPartes = new Set(Object.values(padre));
    const elems = []; const visto = new Set();
    for (const E of ENTS) {
      if (W[E] == null) continue;
      for (const id of lst(api.GetLineIDsWithType(m, W[E]))) {
        const l = get(id); visto.add(id);
        let ent = PRETTY[E];
        const p = padre[id]; let pl = null; try { pl = p ? api.GetLine(m, p, false) : null; } catch (e) {}
        const pType = pl ? String(api.GetNameFromTypeCode(pl.type)).toUpperCase() : '';
        if (/^IFC(STAIR|RAMP)$/.test(pType)) ent = 'IfcStair';
        if (/^IFCROOF$/.test(pType) || E === 'IFCROOF') ent = 'IfcRoof';
        if ((E === 'IFCSTAIR' || E === 'IFCRAMP' || E === 'IFCROOF') && conPartes.has(id)) continue; // se cuentan sus partes
        const vol = volDe[id] || 0;
        const area = (ent === 'IfcWall' ? (areaMuro[id] ?? areaDe[id]) : (areaDe[id] ?? areaMuro[id])) || 0;
        const box = bb[id] || (p && bb[p]) || null;
        const sto = pisoDe[id] || (p ? pisoDe[p] : null) || '';
        const cotaPiso = (pisos.find(s => s.nombre === sto) || {}).cota || 0;
        elems.push({ id, ent, entIfc: PRETTY[E], tipo: tipoDe[id] || val(l.ObjectType) || val(l.Name) || PRETTY[E], vol, area,
          zmin: box ? box[0] : cotaPiso, zmax: box ? box[1] : cotaPiso, areaTop: box ? (box[2] || 0) : 0, sinGeom: !box, piso: sto,
          cc: ccDe[id] || (p ? ccDe[p] : null) || null });
      }
    }
    const IGN = new Set(['IFCOPENINGELEMENT', 'IFCSPACE', 'IFCANNOTATION', 'IFCGRID', 'IFCVIRTUALELEMENT']);
    const ign = {};
    for (const k of Object.keys(bb)) {
      const id = +k; if (visto.has(id)) continue;
      let nm = ''; try { nm = api.GetNameFromTypeCode(api.GetLineType(m, id)); } catch (e) { continue; }
      if (!nm || IGN.has(nm.toUpperCase())) continue;
      (ign[nm] = ign[nm] || { n: 0, vol: 0 }).n++; ign[nm].vol += volDe[id] || 0;
    }
    const ignorados = Object.entries(ign).map(([k, v]) => ({ clase: k, n: v.n, vol: v.vol })).sort((a, b) => b.n - a.n);
    api.CloseModel(m);
    return { schema, pisos, elems, ignorados };
  }

  /* ---------- Excel (xlsx = zip de XML) ---------- */
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const unesc = s => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const textoDe = xml => { let t = ''; const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g; let x; while ((x = re.exec(xml))) t += x[1]; return unesc(t); };
  const colNum = c => { let n = 0; for (const ch of c) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
  const colLet = n => { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = (n - 1 - r) / 26; } return s; };

  async function abrirLibro(JSZip, buf) {
    let zip; try { zip = await JSZip.loadAsync(buf); } catch (e) { throw new Error('El Excel base no es un .xlsx válido.'); }
    const wbXml = await zip.file('xl/workbook.xml').async('string');
    const relsXml = await zip.file('xl/_rels/workbook.xml.rels').async('string');
    const rels = {}; relsXml.replace(/<Relationship\b[^>]*>/g, t => { const id = /Id="([^"]+)"/.exec(t)[1]; const tg = /Target="([^"]+)"/.exec(t)[1]; rels[id] = tg.startsWith('/') ? tg.slice(1) : 'xl/' + tg.replace(/^\.\//, ''); });
    const hojas = {}; wbXml.replace(/<sheet\b[^>]*>/g, t => { const n = unesc(/name="([^"]*)"/.exec(t)[1]); const rid = /r:id="([^"]+)"/.exec(t)[1]; hojas[n] = rels[rid]; });
    let ss = []; const ssf = zip.file('xl/sharedStrings.xml');
    if (ssf) { const x = await ssf.async('string'); ss = (x.match(/<si>[\s\S]*?<\/si>/g) || []).map(textoDe); }
    return { zip, hojas, ss, wbXml };
  }

  async function leerHoja(L, nombre) {
    const p = L.hojas[nombre]; if (!p || !L.zip.file(p)) throw new Error(`Al Excel base le falta la hoja "${nombre}". Usa la plantilla v2.`);
    const xml = await L.zip.file(p).async('string');
    const filas = [];
    const reRow = /<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g; let r;
    while ((r = reRow.exec(xml))) {
      const fila = []; const body = r[1] || '';
      const reC = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; let c;
      while ((c = reC.exec(body))) {
        const at = c[1], inner = c[2] || ''; const ref = /r="([A-Z]+)\d+"/.exec(at); const t = (/t="([^"]+)"/.exec(at) || [])[1];
        const v = (/<v>([\s\S]*?)<\/v>/.exec(inner) || [])[1];
        let out = null;
        if (t === 's') out = ss(L, v); else if (t === 'inlineStr') out = textoDe(inner); else if (t === 'str' || t === 'e') out = v != null ? unesc(v) : null;
        else if (t === 'b') out = v === '1'; else if (v != null) out = Number(v);
        fila[ref ? colNum(ref[1]) - 1 : fila.length] = out;
      }
      filas.push(fila);
    }
    const enc = (filas[0] || []).map(x => x == null ? '' : String(x));
    return { xml, path: p, enc, datos: filas.slice(1).filter(f => f[0] != null && f[0] !== '').map(f => Object.fromEntries(enc.map((h, i) => [h, f[i] == null ? null : f[i]]))) };
  }
  const ss = (L, v) => L.ss[Number(v)] ?? '';

  /* ---------- Clasificación ---------- */
  function clasificador(niveles, cuentas) {
    const porElem = {};
    for (const c of cuentas) (porElem[c.ID_Elemento] = porElem[c.ID_Elemento] || []).push(c.ID_Nivel);
    const N = Object.fromEntries(niveles.map(n => [n.ID_Nivel, n]));
    const sup = n => Number(N[n].Cota_Superior_m), inf = n => Number(N[n].Cota_Inferior_m);
    const porTope = (el, z) => { const c = (porElem[el] || []).filter(n => N[n]).sort((a, b) => sup(a) - sup(b)); for (const n of c) if (z <= sup(n) + TOL) return n; return c[c.length - 1] || null; };
    const porBase = (el, z) => { const c = (porElem[el] || []).filter(n => N[n]).sort((a, b) => inf(a) - inf(b)); let s = c[0] || null; for (const n of c) if (z + TOL >= inf(n)) s = n; return s; };
    const n0 = niveles.find(n => n.ID_Nivel === 'N0'); const topeCim = (n0 ? Number(n0.Cota_Superior_m) : 0) + TOL;
    const n1ctp = (porElem.CTP || [])[0] || 'N1';
    const n7inf = N.N7 ? inf('N7') - TOL : Infinity; const niv7 = el => (porElem[el] || [])[0] || 'N7';
    return function (e) {
      const t = String(e.tipo).toUpperCase(), ent = e.ent;
      if (ent === 'IfcStair' || ent === 'IfcStairFlight' || ent === 'IfcRamp' || ent === 'IfcRampFlight' || /ESCALERA|STAIR/.test(t)) return ['ESC', porBase('ESC', e.zmin)];
      if (ent === 'IfcFooting') return ['ZAP', 'N0'];
      if (ent === 'IfcRoof') return ['CUB', niv7('CUB')];
      if (ent === 'IfcWall') return (e.zmin >= n7inf || /CULATA/.test(t)) ? ['CUL', niv7('CUL')] : ['MUR', 'N0'];
      if (ent === 'IfcColumn') {
        if (e.zmin >= n7inf) return ['VAM', niv7('VAM')];
        if (/C-1A\b/.test(t)) return ['DAD', 'N0'];
        if (/C-1\b/.test(t) || e.zmax <= topeCim) return ['PED', 'N0'];
        return ['COL', porTope('COL', e.zmax)];
      }
      if (ent === 'IfcBeam' || ent === 'IfcMember') {
        if (e.zmin >= n7inf || /VAM|AMARRE/.test(t)) return ['VAM', niv7('VAM')];
        if (e.zmax <= topeCim) return ['VCI', 'N0'];
        if (/VGTA|VIGUETA/.test(t)) return ['PLA', porTope('PLA', e.zmax)];
        return ['VAE', porTope('VAE', e.zmax)];
      }
      if (ent === 'IfcSlab') { if (e.zmin >= n7inf || e.zmax > n7inf + 0.25 || /TEJA|DOS AGUAS|INCLINAD/.test(t)) return ['CUB', niv7('CUB')]; if (e.zmax <= topeCim + 0.2) return ['CTP', n1ctp]; return ['PLA', porTope('PLA', e.zmax)]; }
      return [null, null];
    };
  }

  function agrupar(elems, niveles, cuentas, ifcNombre) {
    const ids = new Set(cuentas.map(c => c.ID_Cuenta_Control));
    const clas = clasificador(niveles, cuentas);
    const G = new Map(); let deRevit = 0, porCota = 0, ccOtro = 0; const ccEj = new Set();
    for (const e of elems) {
      if (!(e.vol > 0 || e.area > 0)) continue;
      let cc, fuente;
      if (e.cc && ids.has(e.cc)) { cc = e.cc; fuente = 'Parámetro Cuenta_Control de Revit'; deRevit++; }
      else { if (e.cc) { ccOtro++; if (ccEj.size < 4) ccEj.add(e.cc); } const [el, nv] = clas(e); cc = el && nv ? `CC-${nv}-${el}` : null; if (!ids.has(cc)) cc = 'SIN-CLASIFICAR'; fuente = 'Clasificado por tipo IFC y cota'; porCota++; }
      const k = cc + '|' + e.tipo + '|' + e.ent;
      if (!G.has(k)) G.set(k, { cc, tipo: e.tipo, ent: e.ent, n: 0, vol: 0, area: 0, zmin: 1e9, zmax: -1e9, pisos: new Set(), fuentes: new Set() });
      const g = G.get(k); g.n++; g.vol += e.vol; g.area += (cc === 'CC-N7-CUB' && e.ent === 'IfcSlab' && e.areaTop > 0) ? e.areaTop : e.area; g.zmin = Math.min(g.zmin, e.zmin); g.zmax = Math.max(g.zmax, e.zmax); if (e.piso) g.pisos.add(e.piso); g.fuentes.add(fuente);
    }
    const cmap = Object.fromEntries(cuentas.map(c => [c.ID_Cuenta_Control, c]));
    const filas = [...G.values()].map(g => [g.cc, cmap[g.cc]?.ID_Actividad || '', cmap[g.cc]?.ID_Nivel || '', g.tipo, g.ent, [...g.pisos].sort().join(', '),
      +g.zmin.toFixed(2), +g.zmax.toFixed(2), g.n, +g.vol.toFixed(3), +g.area.toFixed(2), `IFC ${ifcNombre} (${[...g.fuentes].sort().join('; ')})`]);
    return { filas, deRevit, porCota, ccOtro, ccEj: [...ccEj] };
  }

  /* ---------- Escritura ---------- */
  function celda(ref, v, s) {
    const sa = s ? ` s="${s}"` : '';
    if (v == null || v === '') return '';
    if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"${sa} t="n"><v>${v}</v></c>`;
    return `<c r="${ref}"${sa} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
  }

  async function escribir(L, hojaRA, hojaCC, filas, tiposPorCC, hojaAPU, precios) {
    const z = L.zip;
    // estilos de la fila 2 de la plantilla, por columna
    const estilos = {}; const r2 = /<row\b[^>]*\br="2"[^>]*>([\s\S]*?)<\/row>/.exec(hojaRA.xml);
    if (r2) r2[1].replace(/<c\b([^>]*?)(?:\/>|>)/g, (_, at) => { const ref = /r="([A-Z]+)/.exec(at); const s = /\bs="(\d+)"/.exec(at); if (ref && s) estilos[ref[1]] = s[1]; });
    const fila1 = (/<row\b[^>]*\br="1"[^>]*>[\s\S]*?<\/row>/.exec(hojaRA.xml) || [''])[0];
    const nc = hojaRA.enc.length;
    let body = fila1;
    filas.forEach((f, i) => { const r = i + 2; body += `<row r="${r}">` + f.slice(0, nc).map((v, j) => celda(colLet(j + 1) + r, v, estilos[colLet(j + 1)])).join('') + '</row>'; });
    let x = hojaRA.xml.replace(/<sheetData>[\s\S]*<\/sheetData>|<sheetData\/>/, `<sheetData>${body}</sheetData>`);
    const ult = `${colLet(nc)}${filas.length + 1}`;
    x = x.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:${ult}"/>`).replace(/<autoFilter ref="[^"]*"/, `<autoFilter ref="A1:${ult}"`);
    z.file(hojaRA.path, x);

    // Tipos_Revit en Cuentas_Control
    const col = colLet(hojaCC.enc.indexOf('Tipos_Revit') + 1);
    if (col) {
      let y = hojaCC.xml; const rowsIdx = {};
      y = y.replace(/<row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g, (full, rn, inner) => {
        const a = /<c\b[^>]*\br="A\d+"[^>]*?(?:\/>|>([\s\S]*?)<\/c>)/.exec(inner); if (!a || rn === '1') return full;
        const atA = /<c\b([^>]*)/.exec(a[0])[1]; const tA = (/t="([^"]+)"/.exec(atA) || [])[1];
        const id = tA === 's' ? ss(L, (/<v>(.*?)<\/v>/.exec(a[1] || '') || [])[1]) : textoDe(a[1] || '');
        if (!tiposPorCC[id]) return full;
        const reG = new RegExp(`<c\\b([^>]*\\br="${col}${rn}"[^>]*?)(?:\\/>|>[\\s\\S]*?<\\/c>)`);
        const mG = reG.exec(inner); const s = mG ? (/\bs="(\d+)"/.exec(mG[1]) || [])[1] : null;
        const nueva = celda(col + rn, tiposPorCC[id], s);
        return full.replace(inner, mG ? inner.replace(mG[0], nueva) : inner);
      });
      z.file(hojaCC.path, y);
    }
    // precios editados en la página -> hoja APU_PUC
    if (hojaAPU && precios && Object.keys(precios).length) {
      const cv = colLet(hojaAPU.enc.indexOf('Valor_Unitario_COP') + 1);
      let y = hojaAPU.xml;
      y = y.replace(/<row\b[^>]*\br="(\d+)"[^>]*>([\s\S]*?)<\/row>/g, (full, rn, inner) => {
        if (rn === '1') return full;
        const a = /<c\b[^>]*\br="A\d+"[^>]*?(?:\/>|>([\s\S]*?)<\/c>)/.exec(inner); if (!a) return full;
        const atA = /<c\b([^>]*)/.exec(a[0])[1]; const tA = (/t="([^"]+)"/.exec(atA) || [])[1];
        const id = tA === 's' ? ss(L, (/<v>(.*?)<\/v>/.exec(a[1] || '') || [])[1]) : textoDe(a[1] || '');
        if (precios[id] == null) return full;
        const reG = new RegExp(`<c\\b([^>]*\\br="${cv}${rn}"[^>]*?)(?:\\/>|>[\\s\\S]*?<\\/c>)`);
        const mG = reG.exec(inner); const st = mG ? (/\bs="(\d+)"/.exec(mG[1]) || [])[1] : null;
        const nueva = celda(cv + rn, Number(precios[id]), st);
        return full.replace(inner, mG ? inner.replace(mG[0], nueva) : inner + nueva);
      });
      z.file(hojaAPU.path, y);
    }
    // recálculo completo al abrir
    let wb = L.wbXml;
    if (/<calcPr\b/.test(wb)) wb = wb.replace(/<calcPr\b([^>]*?)\/>/, (t, at) => /fullCalcOnLoad/.test(at) ? t.replace(/fullCalcOnLoad="[^"]*"/, 'fullCalcOnLoad="1"') : `<calcPr${at} fullCalcOnLoad="1"/>`);
    else wb = wb.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
    z.file('xl/workbook.xml', wb);
    return z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  /* ---------- CSV para la página de Oscar ---------- */
  const csvCelda = v => { const t = v == null ? '' : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const csv = (enc, filas) => [enc, ...filas].map(f => f.map(csvCelda).join(',')).join('\r\n') + '\r\n';
  const d2 = n => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

  async function generarCsv(JSZip, L, ctx) {
    const { cuentas, niveles, porCC, apuRows, precios, ifcNombre } = ctx;
    const crono = await leerHoja(L, 'Cronograma'), catPuc = await leerHoja(L, 'Cat_PUC'), elems = await leerHoja(L, 'Elementos');
    const descEl = Object.fromEntries(elems.datos.map(e => [e.ID_Elemento, e.Descripcion_Item]));
    const cm = Object.fromEntries(cuentas.map(c => [c.ID_Cuenta_Control, c]));
    const vol = Object.fromEntries(porCC.map(c => [c.id, c.cant]));
    const uni = Object.fromEntries(elems.datos.map(e => [e.ID_Elemento, e.Unidad || 'm3']));
    const valor = r => precios[r.id] != null ? Number(precios[r.id]) : r.valor;
    const precioEl = {}; for (const r of apuRows) precioEl[r.el] = (precioEl[r.el] || 0) + valor(r);
    const precioCC = id => precioEl[cm[id].ID_Elemento] || 0;
    const pucInfo = Object.fromEntries(catPuc.datos.map(r => [String(r.Codigo_PUC), r]));
    // cronograma: mismas reglas de las fórmulas del Excel
    const info = {}; const filasCr = [];
    for (const r of crono.datos) {
      const v = vol[r.ID_Cuenta_Control] || 0, prod = Number(r.Produccion_dia) || 1, cuad = Number(r.Cuadrillas) || 1;
      const dur = Math.max(1, Math.ceil(+(v / (prod * cuad)).toFixed(9)));
      let ini = 1; const preds = [];
      for (let j = 1; j <= 3; j++) {
        const pr = r['Predecesora_' + j]; if (!pr || !info[pr]) continue;
        const tipo = r['Tipo_' + j] || 'FC', d = Number(r['Desfase_' + j + '_dias']) || 0;
        ini = Math.max(ini, tipo === 'CC' ? info[pr].ini + d : info[pr].fin + 1 + d);
        preds.push(pr + ' (' + tipo + (d ? '+' + d : '') + ')');
      }
      info[r.ID_Actividad] = { ini, fin: ini + dur - 1, dur };
      const c = cm[r.ID_Cuenta_Control];
      filasCr.push([r.ID_Actividad, r.ID_Cuenta_Control, c.Codigo_OmniClass, c.Nombre_Cuenta_Control, preds.join('; ') || 'Inicio de obra', ini, ini + dur - 1, dur, d2(v * precioCC(r.ID_Cuenta_Control))]);
    }
    const archivos = {};
    // EDT mínimo: obra > piso > cuenta de control (la página de Oscar lo pide)
    const edt = [['1', 1, '', '', '', 'Construcción del edificio (estructura en concreto reforzado)']];
    niveles.forEach((n, i) => {
      edt.push([`1.${i + 1}`, 2, '', '', '', n.Nombre_Nivel]);
      cuentas.filter(c => c.ID_Nivel === n.ID_Nivel).forEach((c, j) => edt.push([`1.${i + 1}.${j + 1}`, 3, c.ID_Cuenta_Control, c.ID_Cuenta_Control, c.Codigo_OmniClass, c.Nombre_Cuenta_Control]));
    });
    archivos['tabla_edt.csv'] = csv(['Código EDT', 'Nivel', 'Cuenta Control', 'Centro Costo ERP', 'OmniClass Tabla 21', 'Descripción del Paquete de Trabajo'], edt);
    archivos['tabla_presupuesto.csv'] = csv(['Ítem', 'Cuenta Control', 'Centro Costo ERP', 'Descripción (Concreto, acero y formaleta)', 'Unidad', 'Cantidad IFC', 'Precio Unitario', 'Costo Total (BAC)'],
      cuentas.map(c => { const id = c.ID_Cuenta_Control, v = vol[id] || 0; return [id, id, id, descEl[c.ID_Elemento] || c.Nombre_Cuenta_Control, uni[c.ID_Elemento] || 'm3', d2(v), d2(precioCC(id)), d2(v * precioCC(id))]; }));
    archivos['tabla_cronograma.csv'] = csv(['ID Actividad', 'Cuenta Control', 'OmniClass 21', 'Actividad', 'Predecesora', 'Inicio', 'Fin', 'Duración', 'Valor Planificado (PV)'], filasCr);
    archivos['tabla_puc_construccion.csv'] = csv(['Código PUC', 'Clase PUC', 'Nombre Cuenta Contable', 'Tabla OmniClass Equivalente', 'Código OmniClass', 'Afecta AC', 'Regla de Imputación en Obra'],
      catPuc.datos.map(r => [r.Codigo_PUC, r.Clase_PUC, r.Nombre_Cuenta_PUC, r.Tabla_OmniClass_Equivalente, r.Codigo_OmniClass_Recurso, r.Afecta_AC_Directo, r.Regla_Imputacion_Obra]));
    const puente = [];
    for (const c of cuentas) {
      const id = c.ID_Cuenta_Control, tot = precioCC(id);
      for (const r of apuRows.filter(a => a.el === c.ID_Elemento)) {
        const u = pucInfo[r.puc] || {};
        puente.push([id, c.Codigo_OmniClass, id, r.puc, u.Codigo_OmniClass_Recurso || '', r.desc, tot ? d2(valor(r) / tot * 100) + '%' : '0.00%', d2((vol[id] || 0) * valor(r))]);
      }
    }
    archivos['tabla_puente_apu_puc.csv'] = csv(['Ítem', 'OmniClass T21 (Elemento)', 'Centro Costo ERP', 'Cuenta PUC', 'OmniClass Recurso (T22-41)', 'Recurso en el APU', '% Cap.', 'Presupuesto (BAC)'], puente);
    const z = new JSZip();
    for (const [k, t] of Object.entries(archivos)) z.file(k, t);
    z.file('LEEME.txt', `Archivos para la página de Control Integrado de Obra (BIM + PUC).\r\nGenerados desde el IFC: ${ifcNombre}\r\nUTF-8, separador coma, sin BOM.\r\n\r\nCuenta Control = ID_Cuenta_Control del Excel (CC-<nivel>-<elemento>), el mismo valor del parámetro Cuenta_Control de Revit.\r\nCentro Costo ERP y Ítem repiten ese mismo ID porque en Revit solo se usan Cuenta_Control e ID_Actividad.\r\nLa EDT es mínima: obra > piso > cuenta de control.\r\nNo incluye tabla_auxiliar_contable_puc.csv: son costos reales causados y no salen del modelo.\r\ntabla_puente_apu_puc.csv: nombre propuesto, la página no indica el nombre de ese archivo.\r\n`);
    const cronoOut = filasCr.map(f => ({ act: f[0], cc: f[1], nombre: f[3], ini: f[5], fin: f[6], dur: f[7], pv: Number(f[8]) || 0 }));
    return { zip: await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), archivos, info, crono: cronoOut };
  }

  async function leerPlantilla(JSZip, buf) {
    const L = await abrirLibro(JSZip, buf);
    const apu = await leerHoja(L, 'APU_PUC'), el = await leerHoja(L, 'Elementos');
    const nombres = Object.fromEntries(el.datos.map(e => [e.ID_Elemento, e.Nombre_Elemento]));
    const unidadDe = Object.fromEntries(el.datos.map(e => [e.ID_Elemento, e.Unidad]));
    return apu.datos.map(r => ({ id: r.ID_APU, el: r.ID_Elemento, nombreEl: nombres[r.ID_Elemento] || r.ID_Elemento, puc: String(r.Codigo_PUC), desc: r.Descripcion_Recurso_APU, unidad: unidadDe[r.ID_Elemento] || 'm3', valor: Number(r.Valor_Unitario_COP) || 0 }));
  }

  async function procesar({ api, W, JSZip, ifcBytes, ifcNombre, xlsxBuf, progreso, precios, ifcData }) {
    precios = precios || {};
    const L = await abrirLibro(JSZip, xlsxBuf);
    const niv = await leerHoja(L, 'Niveles'), cc = await leerHoja(L, 'Cuentas_Control'), ra = await leerHoja(L, 'Revit_Asignacion');
    const apuH = await leerHoja(L, 'APU_PUC');
    const eleH = await leerHoja(L, 'Elementos');
    const unidadEl = Object.fromEntries(eleH.datos.map(e => [e.ID_Elemento, String(e.Unidad || 'm3')]));
    if (apuH.datos.length && apuH.datos.filter(r => !(Number(r.Valor_Unitario_COP) > 0)).length > apuH.datos.length / 2)
      throw new Error('El Excel base no trae los precios del APU calculados (se guardó sin calcular fórmulas). Ábrelo en Excel, guárdalo y vuelve a cargarlo.');
    const ifc = ifcData || await leerIfc(api, W, ifcBytes, progreso);
    progreso && progreso('Asignando cuentas de control…');
    if (!ifc.elems.length) throw new Error('El IFC no trae zapatas, columnas, vigas, muros, losas ni escaleras con geometría.');
    const conVol = ifc.elems.filter(e => e.vol > 0 || e.area > 0).length;
    if (!conVol) throw new Error('El IFC no trae cantidades (volúmenes ni áreas). En Revit, al exportar, marca "Exportar cantidades base" (Qto).');
    const { filas, deRevit, porCota, ccOtro, ccEj } = agrupar(ifc.elems, niv.datos, cc.datos, ifcNombre);
    const conV = new Set(filas.map(f => f[0]));
    const estimados = ra.datos.filter(r => String(r.Fuente || '').startsWith('ESTIMADO') && !conV.has(r.ID_Cuenta_Control));
    for (const r of estimados) filas.push(ra.enc.map(h => r[h]));
    const orden = cc.datos.map(c => c.ID_Cuenta_Control);
    filas.sort((a, b) => ((orden.indexOf(a[0]) + 1 || 999) - (orden.indexOf(b[0]) + 1 || 999)) || String(a[3]).localeCompare(String(b[3])));
    const tipos = {}; for (const f of filas) (tipos[f[0]] = tipos[f[0]] || new Set()).add(String(f[3]).split(':').pop());
    const tiposPorCC = Object.fromEntries(Object.entries(tipos).map(([k, s]) => [k, [...s].sort().join(', ')]));
    progreso && progreso('Escribiendo el Excel…');
    const salida = await escribir(L, ra, cc, filas, tiposPorCC, apuH, precios);
    // resumen
    const precioEl = {};
    for (const r of apuH.datos) { const v = precios[r.ID_APU] != null ? Number(precios[r.ID_APU]) : Number(r.Valor_Unitario_COP); precioEl[r.ID_Elemento] = (precioEl[r.ID_Elemento] || 0) + (v || 0); }
    const volF = {}, areaF = {}; for (const f of filas) { volF[f[0]] = (volF[f[0]] || 0) + (Number(f[9]) || 0); areaF[f[0]] = (areaF[f[0]] || 0) + (Number(f[10]) || 0); }
    const porCC = cc.datos.map(c => { const u = unidadEl[c.ID_Elemento] || 'm3', q = (u === 'm2' ? areaF : volF)[c.ID_Cuenta_Control] || 0; return { id: c.ID_Cuenta_Control, nivel: c.ID_Nivel, nombre: c.Nombre_Cuenta_Control, cant: q, unidad: u, vol: u === 'm3' ? q : 0, area: u === 'm2' ? q : 0,
      costo: q * (precioEl[c.ID_Elemento] || 0), estimado: estimados.some(r => r.ID_Cuenta_Control === c.ID_Cuenta_Control) }; });
    const porNivel = niv.datos.map(n => { const cs = porCC.filter(c => c.nivel === n.ID_Nivel); return { id: n.ID_Nivel, nombre: n.Nombre_Nivel, vol: cs.reduce((s, c) => s + c.vol, 0), area: cs.reduce((s, c) => s + c.area, 0), costo: cs.reduce((s, c) => s + c.costo, 0) }; });
    const sin = filas.filter(f => f[0] === 'SIN-CLASIFICAR').map(f => ({ tipo: f[3], ent: f[4], n: f[8], vol: f[9], zmin: f[6], zmax: f[7] }));
    const apuRows = apuH.datos.map(r => ({ id: r.ID_APU, el: r.ID_Elemento, puc: String(r.Codigo_PUC), desc: r.Descripcion_Recurso_APU, valor: Number(r.Valor_Unitario_COP) || 0 }));
    const gen = await generarCsv(JSZip, L, { cuentas: cc.datos, niveles: niv.datos, porCC, apuRows, precios, ifcNombre });
    const catP = await leerHoja(L, 'Cat_PUC'); const nomP = Object.fromEntries(catP.datos.map(r => [String(r.Codigo_PUC), r.Nombre_Cuenta_PUC]));
    const qCC = Object.fromEntries(porCC.map(c => [c.id, c.cant])), elDe = Object.fromEntries(cc.datos.map(c => [c.ID_Cuenta_Control, c.ID_Elemento]));
    const pucTot = {}, pucNiv = {};
    for (const c of porCC) for (const a of apuRows.filter(a => a.el === elDe[c.id])) { const v = (precios[a.id] != null ? Number(precios[a.id]) : a.valor) * c.cant; pucTot[a.puc] = (pucTot[a.puc] || 0) + v; (pucNiv[c.nivel] = pucNiv[c.nivel] || {})[a.puc] = ((pucNiv[c.nivel] || {})[a.puc] || 0) + v; }
    const porPuc = Object.keys(pucTot).sort().map(p => ({ puc: p, nombre: nomP[p] || p, costo: pucTot[p] }));
    return { salida, csvZip: gen.zip, csvInfo: gen.info, ifcData: ifc, resumen: { crono: gen.crono, porPuc, pucNiv, modulo: 'Estructural', ignorados: ifc.ignorados || [], preciosCambiados: Object.keys(precios).length, schema: ifc.schema, pisos: ifc.pisos, niveles: niv.datos, nElem: ifc.elems.length, deRevit, porCota, ccOtro, ccEj, porCC, porNivel, sin,
      sinVol: ifc.elems.filter(e => !(e.vol > 0 || e.area > 0)).length, volSin: sin.reduce((s, x) => s + x.vol, 0) } };
  }
  return { procesar, leerPlantilla };
})();
if (typeof module !== 'undefined') module.exports = Core;
