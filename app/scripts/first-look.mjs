import { openApp } from "./_app.mjs";
const { browser, page, problems, settled, shot, wait } = await openApp();
try {
  await page.waitForSelector(".row", { timeout: 20000 });
  await settled().catch((e) => console.log("settle:", e.message));
  await wait(900);
  await shot("1-planes");
  console.log(await page.evaluate(() => { const g = window.stage.renderer.getContext(); const e = g.getExtension("WEBGL_debug_renderer_info"); return { gpu: g.getParameter(e ? e.UNMASKED_RENDERER_WEBGL : g.RENDERER), s3tc: !!g.getExtension("WEBGL_compressed_texture_s3tc"), max: g.getParameter(g.MAX_TEXTURE_SIZE), pieces: window.stage.pieces.length, err: g.getError() }; }));
} catch (e) { console.log("THREW", e.message); await shot("1-planes"); }
console.log(problems.slice(0, 12).join("\n"));
await browser.close();
