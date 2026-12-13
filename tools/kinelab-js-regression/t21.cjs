const fs=require('fs'),{pathToFileURL}=require('url');
const p=process.env.REPO+'/tools/kinelab-anatomy-offline/T21-qualified-controls/browser-smoke.mjs';
let source=fs.readFileSync(p,'utf8').replaceAll('import.meta.url',JSON.stringify(pathToFileURL(p).href));
source=source.replace('const page = await context.newPage();',`const page = await context.newPage();
  await page.coverage.startJSCoverage({resetOnNavigation:false});
  const close=context.close.bind(context);
  context.close=async()=>{
    const data=await page.coverage.stopJSCoverage();
    (await import('node:fs')).writeFileSync('t21-'+Math.random()+'.json',JSON.stringify(data.filter(a=>a.url.includes('/anatomy/')).map(({url,functions})=>({url,functions}))));
    await close();
  };`);
fs.writeFileSync('t21.mjs',source.replace("await opacity.press('End');","await opacity.click();await opacity.press('End');"))
