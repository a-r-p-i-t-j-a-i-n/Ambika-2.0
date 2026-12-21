/**
 * Shared helpers for the signing-location specs: a controllable geolocation mock for the page, a
 * pdf.js-backed PDF reader (custom fonts make raw PDF text useless), and a tiny check/report harness.
 */
import fs from 'fs';

/** Runs in every page: replaces navigator.geolocation.getCurrentPosition with window.__geo-driven behaviour. */
export const GEO_INIT = () => {
  window.__geo = { mode: 'ok', pos: [19.69, 72.77], acc: 20, calls: 0, opts: null };
  navigator.geolocation.getCurrentPosition = (ok, err, opts) => {
    window.__geo.calls += 1;
    window.__geo.opts = opts;
    const g = window.__geo;
    setTimeout(() => {
      if (g.mode === 'denied') err({ code: 1 });
      else if (g.mode === 'unavailable') err({ code: 2 });
      else if (g.mode === 'timeout') err({ code: 3 });
      else ok({ coords: { latitude: g.pos[0], longitude: g.pos[1], accuracy: g.acc } });
    }, 15);
  };
};

export const COORDS = {
  PALGHAR: [19.69, 72.77],
  MUMBAI: [19.07, 72.87],
  PUNE: [18.52, 73.86],
  DISTRICT_ONLY: [19.0, 73.0],
};

export const makeHarness = () => {
  const results = [];
  const check = (name, pass, detail = '') => {
    results.push(!!pass);
    console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${name}${pass || !detail ? '' : ` — ${String(detail).slice(0, 300)}`}`);
  };
  const section = (t) => console.log(`\n── ${t} ──`);
  const finish = (extra = '') => {
    const failed = results.filter((r) => !r).length;
    console.log(`\n${results.length - failed}/${results.length} checks passed${extra}`);
    return failed;
  };
  return { check, section, finish };
};

/** A pdf.js page in its own context: text of every page, and a PNG of page 1. */
export const startPdfReader = async (browser, outDir) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.setContent('<canvas id="c"></canvas>');
  await page.addScriptTag({
    type: 'module',
    content: `import * as p from 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
      p.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
      window.pdfText = async (b64) => { const d = await p.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise;
        const out = []; for (let i = 1; i <= d.numPages; i++) { const t = await (await d.getPage(i)).getTextContent(); out.push(t.items.map(x => x.str).join(' ')); } return out; };
      window.pdfShot = async (b64, pageNo, scale) => { const d = await p.getDocument({ data: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) }).promise;
        const g = await d.getPage(pageNo); const v = g.getViewport({ scale }); const c = document.getElementById('c'); c.width = v.width; c.height = v.height;
        await g.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; };
      window.ready = true;`,
  });
  await page.waitForFunction('window.ready');
  const fetchPdf = async (url) => Buffer.from(await (await fetch(url.replace('localhost', '127.0.0.1'))).arrayBuffer());
  const pages = (buf) => page.evaluate((b) => window.pdfText(b), buf.toString('base64'));
  const flat = async (buf) => (await pages(buf)).join(' ').replace(/\s+/g, ' ');
  return {
    fetchPdf,
    pages,
    flat,
    hasLocation: async (buf, city) => (await flat(buf)).includes(`Location: ${city}`),
    anyLocation: async (buf) => /Location:/.test(await flat(buf)),
    shot: async (buf, name) => {
      fs.mkdirSync(outDir, { recursive: true });
      await page.evaluate((b) => window.pdfShot(b, 1, 1.6), buf.toString('base64'));
      await page.locator('#c').screenshot({ path: `${outDir}/${name}.png` });
    },
    close: () => ctx.close(),
  };
};
